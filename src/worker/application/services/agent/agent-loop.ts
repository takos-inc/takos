/**
 * Pure JS/TS Self-Contained Agent Execution Loop.
 *
 * Runs directly inside the Takos Worker / Bun runtime using standard `fetch`
 * for OpenAI-compatible, Anthropic, and Google LLM backends plus in-process
 * tool execution, Workspace skill loading, lease heartbeats, live run events,
 * and atomic transcript/outcome persistence. Requires zero Rust binaries,
 * zero Docker containers, and zero Cloudflare Container bindings.
 */

import { combineSignals } from "@takos/worker-platform-utils/abort";
import { AuthorizationError } from "@takos/worker-platform-utils/errors";
import { MAX_PARALLEL_TOOL_EXECUTIONS } from "../../../shared/config/limits.ts";
import type { Env } from "../../../shared/types/index.ts";
import { logWarn } from "../../../shared/utils/logger.ts";
import { handleCompleteRun } from "../../../runtime/container-hosts/executor-completion.ts";
import { handleRunEvent } from "../../../runtime/container-hosts/executor-control-rpc.ts";
import { ensureRunLease } from "../../../runtime/container-hosts/executor-run-lease.ts";
import { handleHeartbeat } from "../../../runtime/container-hosts/executor-run-state.ts";
import { createRemoteToolExecutorDependencies } from "../../../runtime/container-hosts/executor-tool-rpc.ts";
import type { ToolExecutorLike } from "../../tools/executor.ts";
import type {
  ToolCall,
  ToolDefinition,
  ToolResult,
} from "../../tools/tool-definitions.ts";
import { recordRunUsageBatch } from "../app-usage/usage-recorder.ts";
import {
  assertRunExecutionAccess,
  getRunBootstrap,
} from "../runs/run-execution-read.ts";
import type {
  AgentMessage,
  AgentTool,
  AgentUsage,
} from "./agent-models.ts";
import {
  sanitizeFailureErrorMessage,
  userVisibleFailureMessage,
} from "./agent-redaction.ts";
import { resolveInProcessModelCredential } from "./agent-runtime-credentials.ts";
import { loadInProcessSkillContext } from "./agent-skills-context.ts";
import {
  buildTerminalTranscriptMessages,
  durableHistoryBeforeCurrent,
  lastUserMessage,
} from "./agent-transcript.ts";
import {
  createBackend,
  LLMHttpError,
  type LLMBackend,
  type LLMResponse,
  type ModelConfig,
} from "./llm-backends.ts";
import { getAgentConfig } from "./runner-config.ts";
import { buildConversationHistory } from "./runner-history.ts";

export const UNCERTAIN_SIDE_EFFECT_FATAL_ERROR =
  "side-effect outcome is uncertain; verify remote state before issuing a new operation; automatic replay is blocked";

const DEFAULT_MAX_TOOL_ROUNDS = 8;
const MAX_TOOL_ROUNDS_CAP = 16;
const DEFAULT_MAX_GRAPH_STEPS = 64;
const MAX_GRAPH_STEPS_CAP = 128;
const DEFAULT_MODEL_TIMEOUT_MS = 125_000;
const DEFAULT_HEARTBEAT_INTERVAL_MS = 15_000;
const MIN_HEARTBEAT_INTERVAL_MS = 50;
const MAX_MODEL_ATTEMPTS = 3;
const MAX_FINALIZATION_ATTEMPTS = 3;
const MAX_RETRY_DELAY_MS = 10_000;
const EVENT_PREVIEW_BYTES = 4 * 1024;
const SUMMARY_CHAR_LIMIT = 280;
const MAX_CONSECUTIVE_IDENTICAL_TOOL_FAILURES = 2;

/**
 * Thrown when the terminal `complete-run` commit could not be confirmed after
 * bounded retries. Callers must NOT overwrite a potentially committed run with
 * a second zero-usage failure.
 */
export class AgentFinalizationError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "AgentFinalizationError";
  }
}

class LeaseLostError extends Error {
  constructor(message = "operation cancelled: executor lease lost") {
    super(message);
    this.name = "LeaseLostError";
  }
}

class AccessRevokedError extends Error {
  constructor(
    message = "Run requester no longer has access to this Workspace",
  ) {
    super(message);
    this.name = "AccessRevokedError";
  }
}

class UncertainSideEffectError extends Error {
  constructor(message = UNCERTAIN_SIDE_EFFECT_FATAL_ERROR) {
    super(message);
    this.name = "UncertainSideEffectError";
  }
}

export interface ExecuteAgentRunInput {
  readonly env: Env;
  readonly runId: string;
  readonly serviceId: string;
  readonly leaseVersion: number;
  readonly model: string;
}

export interface ExecuteAgentRunResult {
  readonly outcome: "completed" | "failed" | "lease_lost";
  readonly output?: string;
  readonly error?: string;
  readonly usage: AgentUsage;
}

export interface AgentLoopDependencies {
  readonly createBackend: (config: ModelConfig) => LLMBackend;
  readonly resolveModelCredential: typeof resolveInProcessModelCredential;
  readonly createToolExecutor: (
    runId: string,
    env: Env,
    abortSignal?: AbortSignal,
  ) => Promise<ToolExecutorLike>;
  readonly getRunBootstrap: typeof getRunBootstrap;
  readonly assertRunExecutionAccess: typeof assertRunExecutionAccess;
  readonly buildConversationHistory: typeof buildConversationHistory;
  readonly loadSkillContext: typeof loadInProcessSkillContext;
  readonly handleHeartbeat: typeof handleHeartbeat;
  readonly ensureRunLease: typeof ensureRunLease;
  readonly handleRunEvent: typeof handleRunEvent;
  readonly handleCompleteRun: typeof handleCompleteRun;
  readonly recordRunUsageBatch: typeof recordRunUsageBatch;
  readonly sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  readonly now: () => number;
  readonly heartbeatIntervalMs?: number;
  readonly modelTimeoutMs?: number;
}

const defaultToolExecutorDeps = createRemoteToolExecutorDependencies();

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(new LeaseLostError());
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new LeaseLostError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

const defaultDependencies: AgentLoopDependencies = {
  createBackend,
  resolveModelCredential: resolveInProcessModelCredential,
  createToolExecutor: (runId, env, abortSignal) =>
    defaultToolExecutorDeps.createExecutor(runId, env, abortSignal),
  getRunBootstrap,
  assertRunExecutionAccess,
  buildConversationHistory,
  loadSkillContext: loadInProcessSkillContext,
  handleHeartbeat,
  ensureRunLease,
  handleRunEvent,
  handleCompleteRun,
  recordRunUsageBatch,
  sleep: defaultSleep,
  now: () => Date.now(),
};

function parseAllowlist(raw: string | undefined): Set<string> | null {
  if (!raw || !raw.trim()) return null;
  const entries = raw
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
  if (entries.length === 0 || entries.includes("*")) return null;
  return new Set(entries);
}

function isToolPermitted(
  toolName: string,
  allowlist: ReadonlySet<string> | null,
): boolean {
  if (allowlist === null) return true;
  return allowlist.has(toolName);
}

function isParallelSafeTool(definition: ToolDefinition | undefined): boolean {
  return (
    definition !== undefined &&
    definition.side_effects === false &&
    definition.risk_level === "low"
  );
}

function toAgentTool(definition: ToolDefinition): AgentTool {
  const properties: AgentTool["parameters"]["properties"] = {};
  for (const [key, prop] of Object.entries(
    definition.parameters.properties ?? {},
  )) {
    properties[key] = {
      type: prop.type,
      description: prop.description,
      ...(prop.enum ? { enum: prop.enum } : {}),
    };
  }
  return {
    name: definition.name,
    description: definition.description,
    parameters: {
      type: "object",
      properties,
      ...(definition.parameters.required
        ? { required: definition.parameters.required }
        : {}),
    },
  };
}

function truncateUtf8(value: string, maxBytes: number): string {
  const encoder = new TextEncoder();
  const encoded = encoder.encode(value);
  if (encoded.byteLength <= maxBytes) return value;
  const budget = Math.max(0, maxBytes - 3);
  const decoder = new TextDecoder("utf-8", { fatal: true });
  for (let end = Math.min(encoded.byteLength, budget); end >= 0; end--) {
    try {
      return `${decoder.decode(encoded.subarray(0, end))}...`;
    } catch {
      // Back up to UTF-8 code-point boundary.
    }
  }
  return "...";
}

function boundedEventJson(value: unknown): unknown {
  const serialized = JSON.stringify(value);
  if (new TextEncoder().encode(serialized).byteLength <= EVENT_PREVIEW_BYTES) {
    return value;
  }
  return {
    _truncated: true,
    preview: truncateUtf8(serialized, EVENT_PREVIEW_BYTES),
  };
}

function truncateSummary(output: string): string {
  const trimmed = output.trim();
  const chars = Array.from(trimmed);
  if (chars.length <= SUMMARY_CHAR_LIMIT) return trimmed;
  return `${chars.slice(0, SUMMARY_CHAR_LIMIT - 3).join("")}...`;
}

function buildToolGuidance(tools: readonly ToolDefinition[]): string | null {
  if (tools.length === 0) return null;
  const names = tools.map((tool) => tool.name).join(", ");
  return `Direct tools available: ${names}. Use direct tools for obvious work. If a useful capability, manual, or extension is not obvious, use toolbox action=search early, describe likely candidates, then call the tool when it advances the task.`;
}

function isAbortError(error: unknown): boolean {
  if (error instanceof LeaseLostError) return true;
  if (error instanceof Error && error.name === "AbortError") return true;
  return false;
}

function isRetryableModelError(error: unknown): boolean {
  if (isAbortError(error)) return false;
  if (error instanceof LLMHttpError) {
    return error.status === 429 || error.status === 408 || error.status >= 500;
  }
  if (error instanceof TypeError) {
    // Transient network failures surfaced by fetch().
    return true;
  }
  return false;
}

function computeRetryDelayMs(attempt: number, error: unknown): number {
  if (error instanceof LLMHttpError && error.retryAfterMs !== undefined) {
    return Math.min(MAX_RETRY_DELAY_MS, Math.max(50, error.retryAfterMs));
  }
  const base = 250 * 2 ** (attempt - 1);
  return Math.min(MAX_RETRY_DELAY_MS, base);
}

function parseHeartbeatIntervalMs(
  env: Env,
  override?: number,
): number {
  if (typeof override === "number" && Number.isFinite(override)) {
    return Math.max(MIN_HEARTBEAT_INTERVAL_MS, override);
  }
  const raw = env.TAKOS_AGENT_HEARTBEAT_INTERVAL_MS?.trim();
  if (raw) {
    const parsed = Number.parseInt(raw, 10);
    if (Number.isFinite(parsed) && parsed >= MIN_HEARTBEAT_INTERVAL_MS) {
      return parsed;
    }
  }
  return DEFAULT_HEARTBEAT_INTERVAL_MS;
}

function isLocalSmokeOptIn(env: Env): boolean {
  const raw = env.TAKOS_AGENT_ALLOW_LOCAL_SMOKE?.trim().toLowerCase();
  return raw === "true" || raw === "1";
}

function isLeaseLostStatus(status: number): boolean {
  return status === 409 || status === 404;
}

function normalizeModelToolCalls(
  calls: readonly ToolCall[],
  seenIds: ReadonlySet<string>,
  nextSequence: () => number,
): ToolCall[] {
  const batchSeen = new Set<string>();
  return calls.map((call) => {
    let id = call.id?.trim() || "";
    if (!id || seenIds.has(id) || batchSeen.has(id)) {
      id = `tool_${nextSequence()}_${crypto.randomUUID().slice(0, 8)}`;
    }
    batchSeen.add(id);
    const args =
      call.arguments !== null &&
      typeof call.arguments === "object" &&
      !Array.isArray(call.arguments)
        ? call.arguments
        : { _raw: call.arguments };
    return {
      id,
      name: call.name,
      arguments: args,
    };
  });
}

function addUsage(target: AgentUsage, delta: AgentUsage): void {
  target.inputTokens += Math.max(0, Math.trunc(delta.inputTokens || 0));
  target.outputTokens += Math.max(0, Math.trunc(delta.outputTokens || 0));
  if (delta.cacheReadTokens) {
    target.cacheReadTokens =
      (target.cacheReadTokens ?? 0) +
      Math.max(0, Math.trunc(delta.cacheReadTokens));
  }
  if (delta.cacheWriteTokens) {
    target.cacheWriteTokens =
      (target.cacheWriteTokens ?? 0) +
      Math.max(0, Math.trunc(delta.cacheWriteTokens));
  }
}

function toolFailureSignature(
  call: ToolCall,
  error: string,
): string {
  return JSON.stringify({
    name: call.name,
    arguments: call.arguments,
    error,
  });
}

/**
 * Execute one claimed Run completely in-process in pure JS/TS.
 */
export async function executeAgentRun(
  input: ExecuteAgentRunInput,
  overrides: Partial<AgentLoopDependencies> = {},
): Promise<ExecuteAgentRunResult> {
  const deps: AgentLoopDependencies = {
    ...defaultDependencies,
    ...overrides,
  };
  const { env, runId, serviceId, leaseVersion } = input;
  const trimmedModel = input.model.trim();
  const totalUsage: AgentUsage = { inputTokens: 0, outputTokens: 0 };

  if (
    (!trimmedModel || trimmedModel === "local-smoke") &&
    !isLocalSmokeOptIn(env)
  ) {
    throw new Error(
      "run started without a concrete model; refusing to run without a resolved model",
    );
  }

  let eventSequence = 0;
  const emitEvent = async (
    type:
      | "started"
      | "thinking"
      | "tool_call"
      | "tool_result"
      | "progress",
    data: Record<string, unknown>,
  ): Promise<void> => {
    eventSequence += 1;
    try {
      const response = await deps.handleRunEvent(
        {
          runId,
          serviceId,
          leaseVersion,
          type,
          sequence: eventSequence,
          data,
        },
        env,
      );
      if (isLeaseLostStatus(response.status)) {
        runAbortController.abort(new LeaseLostError());
      }
    } catch (error) {
      logWarn("In-process run event emit failed", {
        module: "services/agent/agent-loop",
        runId,
        type,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  };

  // Validate and renew the claimed lease synchronously before loading context.
  const initialHeartbeat = await deps.handleHeartbeat(
    { runId, serviceId, leaseVersion },
    env,
  );
  if (isLeaseLostStatus(initialHeartbeat.status)) {
    return { outcome: "lease_lost", usage: totalUsage };
  }
  if (!initialHeartbeat.ok) {
    throw new Error(
      `Initial run heartbeat failed with status ${initialHeartbeat.status}`,
    );
  }

  const runAbortController = new AbortController();
  const stopHeartbeat = new AbortController();
  const heartbeatIntervalMs = parseHeartbeatIntervalMs(
    env,
    deps.heartbeatIntervalMs,
  );
  const modelTimeoutMs = deps.modelTimeoutMs ?? DEFAULT_MODEL_TIMEOUT_MS;

  const abortReasonError = (): Error =>
    runAbortController.signal.reason instanceof Error
      ? runAbortController.signal.reason
      : new LeaseLostError();

  const checkLeaseOrAbort = async (): Promise<boolean> => {
    if (runAbortController.signal.aborted) return false;
    const leaseErr = await deps.ensureRunLease(env, runId, {
      serviceId,
      leaseVersion,
    });
    if (leaseErr && isLeaseLostStatus(leaseErr.status)) {
      runAbortController.abort(new LeaseLostError());
      return false;
    }
    try {
      await deps.assertRunExecutionAccess(env, runId);
    } catch (accessErr) {
      if (accessErr instanceof AuthorizationError) {
        runAbortController.abort(new AccessRevokedError());
        return false;
      }
    }
    return !runAbortController.signal.aborted;
  };

  const heartbeatLoop = (async () => {
    while (!stopHeartbeat.signal.aborted && !runAbortController.signal.aborted) {
      try {
        await deps.sleep(heartbeatIntervalMs, stopHeartbeat.signal);
      } catch {
        break;
      }
      if (stopHeartbeat.signal.aborted || runAbortController.signal.aborted) {
        break;
      }
      try {
        const res = await deps.handleHeartbeat(
          { runId, serviceId, leaseVersion },
          env,
        );
        if (isLeaseLostStatus(res.status)) {
          logWarn("Executor lease lost during heartbeat; cancelling run", {
            module: "services/agent/agent-loop",
            runId,
          });
          runAbortController.abort(new LeaseLostError());
          break;
        }
        await deps.assertRunExecutionAccess(env, runId);
      } catch (err) {
        if (err instanceof AuthorizationError) {
          runAbortController.abort(new AccessRevokedError());
          break;
        }
        logWarn("Heartbeat renewal failed (transient)", {
          module: "services/agent/agent-loop",
          runId,
          error: sanitizeFailureErrorMessage(
            err instanceof Error ? err.message : String(err),
          ),
        });
      }
    }
  })();

  let toolExecutor: ToolExecutorLike | null = null;
  const turnMessages: AgentMessage[] = [];
  let fatalUncertainError: string | null = null;

  const finalizeAtomically = async (params: {
    status: "completed" | "failed";
    output?: string;
    error?: string;
    messages: ReturnType<typeof buildTerminalTranscriptMessages>;
  }): Promise<"committed" | "lease_lost"> => {
    const cachedInputTokens =
      totalUsage.cacheReadTokens !== undefined
        ? Math.min(totalUsage.cacheReadTokens, totalUsage.inputTokens)
        : undefined;
    const payload: Record<string, unknown> = {
      runId,
      serviceId,
      leaseVersion,
      status: params.status,
      usage: {
        inputTokens: totalUsage.inputTokens,
        outputTokens: totalUsage.outputTokens,
        ...(cachedInputTokens !== undefined ? { cachedInputTokens } : {}),
      },
      ...(params.output !== undefined ? { output: params.output } : {}),
      ...(params.error !== undefined ? { error: params.error } : {}),
      messages: params.messages,
    };

    let lastStatus = 500;
    let lastError = "Unknown finalization error";
    for (let attempt = 1; attempt <= MAX_FINALIZATION_ATTEMPTS; attempt++) {
      try {
        const response = await deps.handleCompleteRun(payload, env);
        if (response.ok) {
          try {
            await deps.recordRunUsageBatch(env, runId);
          } catch (usageErr) {
            logWarn("Best-effort usage recording failed after run commit", {
              module: "services/agent/agent-loop",
              runId,
              error: sanitizeFailureErrorMessage(
                usageErr instanceof Error ? usageErr.message : String(usageErr),
              ),
            });
          }
          return "committed";
        }
        if (isLeaseLostStatus(response.status)) {
          return "lease_lost";
        }
        lastStatus = response.status;
        lastError = sanitizeFailureErrorMessage(
          await response.text().catch(() => `HTTP ${response.status}`),
        );
        if (response.status >= 400 && response.status < 500) {
          break;
        }
      } catch (err) {
        lastError = sanitizeFailureErrorMessage(
          err instanceof Error ? err.message : String(err),
        );
      }
      if (attempt < MAX_FINALIZATION_ATTEMPTS) {
        await deps.sleep(200 * attempt).catch(() => undefined);
      }
    }
    throw new AgentFinalizationError(
      `run finalization remained unconfirmed (status ${lastStatus}): ${sanitizeFailureErrorMessage(lastError)}`,
    );
  };

  try {
    const bootstrap = await deps.getRunBootstrap(env, runId);
    const agentType = bootstrap.agentType?.trim() || "default";
    const runConfig = getAgentConfig(agentType, env);
    if (!runConfig.systemPrompt.trim()) {
      throw new Error(
        "Takos Worker returned an empty system prompt for the agent run",
      );
    }

    toolExecutor = await deps.createToolExecutor(
      runId,
      env,
      runAbortController.signal,
    );
    const rawCatalog = toolExecutor.getAvailableTools();
    const allowlist = parseAllowlist(env.TAKOS_AGENT_TOOL_ALLOWLIST);
    const permittedDefinitions = rawCatalog.filter((tool) =>
      isToolPermitted(tool.name, allowlist),
    );
    const toolDefinitionsByName = new Map(
      permittedDefinitions.map((tool) => [tool.name, tool] as const),
    );
    const modelTools = permittedDefinitions.map(toAgentTool);

    const history = await deps.buildConversationHistory({
      db: env.DB,
      env,
      threadId: bootstrap.threadId,
      runId,
      spaceId: bootstrap.spaceId,
      aiModel: trimmedModel,
    });

    const skillContext = await deps.loadSkillContext({
      env,
      runId,
      threadId: bootstrap.threadId,
      spaceId: bootstrap.spaceId,
      agentType,
      history,
      availableToolNames: permittedDefinitions.map((tool) => tool.name),
    });

    const currentUserMessage = lastUserMessage(history, null);
    if (!currentUserMessage) {
      throw new Error(
        "failed to resolve the current user message for this run",
      );
    }
    const priorHistory = durableHistoryBeforeCurrent(
      history,
      currentUserMessage,
    );

    if (!(await checkLeaseOrAbort())) {
      return { outcome: "lease_lost", usage: totalUsage };
    }

    const credential = await deps.resolveModelCredential({
      env,
      runId,
      model: trimmedModel,
      ...(bootstrap.modelBackend
        ? { preferredBackend: bootstrap.modelBackend }
        : {}),
    });
    const backend = deps.createBackend({
      backend: credential.backend,
      model: trimmedModel,
      apiKey: credential.apiKey,
      baseUrl: credential.baseUrl,
      temperature: runConfig.temperature,
    });

    const maxToolRounds = Math.min(
      MAX_TOOL_ROUNDS_CAP,
      Math.max(1, runConfig.maxToolRounds ?? DEFAULT_MAX_TOOL_ROUNDS),
    );
    const maxGraphSteps = Math.min(
      MAX_GRAPH_STEPS_CAP,
      Math.max(2, runConfig.maxGraphSteps ?? DEFAULT_MAX_GRAPH_STEPS),
    );

    await emitEvent("thinking", {
      message: "Loaded context and configuration for this run.",
    });
    await emitEvent("started", {
      message: "JavaScript agent execution started",
      runtime: "js-in-process",
      agent_type: agentType,
      space_id: bootstrap.spaceId,
      capsule_id: bootstrap.capsuleId ?? null,
      runtime_namespace: bootstrap.runtimeNamespace ?? null,
      thread_id: bootstrap.threadId,
      manual_count: skillContext.manualCount,
      remote_tool_count: rawCatalog.length,
      model_tool_count: modelTools.length,
    });
    await emitEvent("thinking", {
      message: "Starting model execution.",
    });

    const stableSystemParts = [runConfig.systemPrompt.trim()];
    const guidance = buildToolGuidance(permittedDefinitions);
    if (guidance) stableSystemParts.push(guidance);

    const baseMessages: AgentMessage[] = [
      {
        role: "system",
        content: stableSystemParts.join("\n\n"),
        cacheControl: "ephemeral",
      },
      ...priorHistory,
    ];
    if (skillContext.renderedContext) {
      baseMessages.push({
        role: "system",
        content: skillContext.renderedContext,
      });
    }
    baseMessages.push({
      role: "user",
      content: currentUserMessage,
    });

    const invokeModelWithRetry = async (
      messages: AgentMessage[],
      tools: AgentTool[] | undefined,
    ): Promise<LLMResponse> => {
      for (let attempt = 1; attempt <= MAX_MODEL_ATTEMPTS; attempt++) {
        if (!(await checkLeaseOrAbort())) {
          throw abortReasonError();
        }
        const timeoutController = new AbortController();
        const timeoutId = setTimeout(
          () => timeoutController.abort(),
          modelTimeoutMs,
        );
        const callSignal = combineSignals(
          runAbortController.signal,
          timeoutController.signal,
        );
        try {
          const response = await backend.chat(messages, tools, callSignal);
          addUsage(totalUsage, response.usage);
          return response;
        } catch (error) {
          if (runAbortController.signal.aborted) {
            throw abortReasonError();
          }
          if (timeoutController.signal.aborted) {
            if (attempt < MAX_MODEL_ATTEMPTS) {
              await deps.sleep(
                computeRetryDelayMs(attempt, error),
                runAbortController.signal,
              );
              continue;
            }
            throw new Error(
              `model error: model request timed out after ${modelTimeoutMs}ms`,
            );
          }
          if (attempt < MAX_MODEL_ATTEMPTS && isRetryableModelError(error)) {
            const delayMs = computeRetryDelayMs(attempt, error);
            logWarn("Retrying transient LLM provider error", {
              module: "services/agent/agent-loop",
              runId,
              attempt,
              delayMs,
              error: sanitizeFailureErrorMessage(
                error instanceof Error ? error.message : String(error),
              ),
            });
            await deps.sleep(delayMs, runAbortController.signal);
            continue;
          }
          throw error;
        } finally {
          clearTimeout(timeoutId);
        }
      }
      throw new Error("model error: exhausted retry budget");
    };

    const executeOneToolCall = async (
      call: ToolCall,
      round: number,
    ): Promise<{ call: ToolCall; result: ToolResult; durationMs: number }> => {
      if (!(await checkLeaseOrAbort())) {
        throw abortReasonError();
      }
      const startedAt = deps.now();

      if (!isToolPermitted(call.name, allowlist)) {
        const errorText = `tool_not_permitted: ${call.name}`;
        await emitEvent("tool_result", {
          id: call.id,
          tool_call_id: call.id,
          name: call.name,
          summary: `${call.name} error=${errorText}`,
          result: null,
          error: truncateUtf8(errorText, EVENT_PREVIEW_BYTES),
          duration_ms: 0,
        });
        return {
          call,
          result: {
            tool_call_id: call.id,
            output: "",
            error: errorText,
          },
          durationMs: 0,
        };
      }

      await emitEvent("tool_call", {
        id: call.id,
        tool_call_id: call.id,
        name: call.name,
        arguments: boundedEventJson(call.arguments),
      });
      await emitEvent("thinking", {
        message: `Running tool ${call.name}`,
      });

      const idempotencyKey = `run:${runId}:round:${round}:call:${call.id}`;
      const result = await toolExecutor!.execute(call, { idempotencyKey });
      const durationMs = Math.max(0, deps.now() - startedAt);

      if (runAbortController.signal.aborted) {
        if (
          result.outcome_uncertain &&
          runAbortController.signal.reason instanceof AccessRevokedError
        ) {
          fatalUncertainError = UNCERTAIN_SIDE_EFFECT_FATAL_ERROR;
          throw new UncertainSideEffectError(UNCERTAIN_SIDE_EFFECT_FATAL_ERROR);
        }
        throw abortReasonError();
      }

      if (result.outcome_uncertain) {
        fatalUncertainError = UNCERTAIN_SIDE_EFFECT_FATAL_ERROR;
        await emitEvent("tool_result", {
          id: call.id,
          tool_call_id: call.id,
          name: call.name,
          summary: `${call.name} error=${UNCERTAIN_SIDE_EFFECT_FATAL_ERROR}`,
          result: null,
          error: truncateUtf8(
            UNCERTAIN_SIDE_EFFECT_FATAL_ERROR,
            EVENT_PREVIEW_BYTES,
          ),
          duration_ms: durationMs,
        });
        throw new UncertainSideEffectError(UNCERTAIN_SIDE_EFFECT_FATAL_ERROR);
      }

      const summary = result.error
        ? `${call.name} error=${result.error}`
        : `${call.name} output=${truncateSummary(result.output)}`;
      await emitEvent("tool_result", {
        id: call.id,
        tool_call_id: call.id,
        name: call.name,
        summary,
        result: result.error
          ? null
          : truncateUtf8(result.output, EVENT_PREVIEW_BYTES),
        error: result.error
          ? truncateUtf8(result.error, EVENT_PREVIEW_BYTES)
          : null,
        duration_ms: durationMs,
      });
      await emitEvent("thinking", {
        message: `Tool ${call.name} finished`,
      });

      return { call, result, durationMs };
    };

    const seenToolCallIds = new Set<string>();
    let toolCallCounter = 0;
    const nextToolCallSeq = () => {
      toolCallCounter += 1;
      return toolCallCounter;
    };

    let finalOutput: string | null = null;
    let toolRoundsExecuted = 0;
    let graphSteps = 0;
    let lastFailureSignature: string | null = null;
    let consecutiveFailureCount = 0;
    let recoveryInstruction: string | null = null;

    while (graphSteps < maxGraphSteps) {
      graphSteps += 1;
      const modelMessages: AgentMessage[] = [...baseMessages, ...turnMessages];
      const forceToolLessTurn = recoveryInstruction !== null;
      if (recoveryInstruction) {
        modelMessages.push({
          role: "system",
          content: recoveryInstruction,
        });
      }

      const response = await invokeModelWithRetry(
        modelMessages,
        forceToolLessTurn || modelTools.length === 0 ? undefined : modelTools,
      );

      const requestedCalls =
        forceToolLessTurn ? [] : (response.toolCalls ?? []);

      if (requestedCalls.length === 0) {
        finalOutput = response.content;
        break;
      }

      if (toolRoundsExecuted >= maxToolRounds || graphSteps + 1 >= maxGraphSteps) {
        recoveryInstruction =
          "Tool execution budget reached. Provide your best complete answer now using the information already gathered, without calling any additional tools.";
        continue;
      }

      toolRoundsExecuted += 1;
      const normalizedCalls = normalizeModelToolCalls(
        requestedCalls,
        seenToolCallIds,
        nextToolCallSeq,
      );
      for (const call of normalizedCalls) {
        seenToolCallIds.add(call.id);
      }

      turnMessages.push({
        role: "assistant",
        content: response.content,
        tool_calls: normalizedCalls,
      });

      const allParallelSafe =
        normalizedCalls.length > 1 &&
        normalizedCalls.every((call) =>
          isParallelSafeTool(toolDefinitionsByName.get(call.name)),
        );

      let roundAllFailed = normalizedCalls.length > 0;
      const roundFailureSignatures: string[] = [];

      const recordExecutedTool = ({
        call,
        result,
      }: {
        call: ToolCall;
        result: ToolResult;
      }) => {
        const serialized = JSON.stringify(
          result.error
            ? { output: result.output, error: result.error }
            : { output: result.output },
        );
        turnMessages.push({
          role: "tool",
          tool_call_id: call.id,
          content: serialized,
        });

        if (result.error) {
          roundFailureSignatures.push(toolFailureSignature(call, result.error));
        } else {
          roundAllFailed = false;
        }
      };

      if (allParallelSafe) {
        for (
          let start = 0;
          start < normalizedCalls.length;
          start += MAX_PARALLEL_TOOL_EXECUTIONS
        ) {
          const chunk = normalizedCalls.slice(
            start,
            start + MAX_PARALLEL_TOOL_EXECUTIONS,
          );
          const chunkResults = await Promise.all(
            chunk.map((call) => executeOneToolCall(call, toolRoundsExecuted)),
          );
          for (const executed of chunkResults) {
            recordExecutedTool(executed);
          }
        }
      } else {
        for (const call of normalizedCalls) {
          const executed = await executeOneToolCall(call, toolRoundsExecuted);
          recordExecutedTool(executed);
        }
      }

      if (roundAllFailed) {
        const batchSignature = roundFailureSignatures.join("|");
        if (batchSignature === lastFailureSignature) {
          consecutiveFailureCount += 1;
        } else {
          lastFailureSignature = batchSignature;
          consecutiveFailureCount = 1;
        }
        if (consecutiveFailureCount >= MAX_CONSECUTIVE_IDENTICAL_TOOL_FAILURES) {
          recoveryInstruction =
            "The repeated tool call failed again with the same error. Stop retrying the failing tool and respond clearly to the user explaining what succeeded, what failed, and what they can do next.";
        }
      } else {
        lastFailureSignature = null;
        consecutiveFailureCount = 0;
      }
    }

    if (finalOutput === null) {
      throw new Error(
        "agent execution reached step limit without producing a final response",
      );
    }

    await emitEvent("progress", { message: "Cleaning up tool state." });
    let cleanupSucceeded = true;
    try {
      await toolExecutor.cleanup();
      toolExecutor = null;
    } catch {
      cleanupSucceeded = false;
    }
    await emitEvent("progress", {
      message: cleanupSucceeded
        ? "Tool cleanup completed."
        : "Tool cleanup encountered an error.",
    });

    const terminalMessages = buildTerminalTranscriptMessages(
      turnMessages,
      finalOutput,
      null,
    );
    const committed = await finalizeAtomically({
      status: "completed",
      output: finalOutput,
      messages: terminalMessages,
    });
    if (committed === "lease_lost") {
      return { outcome: "lease_lost", usage: totalUsage };
    }
    return {
      outcome: "completed",
      output: finalOutput,
      usage: totalUsage,
    };
  } catch (error) {
    if (error instanceof AgentFinalizationError) {
      throw error;
    }
    const abortReason = runAbortController.signal.aborted
      ? runAbortController.signal.reason
      : undefined;
    const revokedError =
      error instanceof AccessRevokedError
        ? error
        : abortReason instanceof AccessRevokedError
          ? abortReason
          : null;
    if (
      !revokedError &&
      (error instanceof LeaseLostError || runAbortController.signal.aborted)
    ) {
      return { outcome: "lease_lost", usage: totalUsage };
    }

    const rawError =
      fatalUncertainError ??
      revokedError?.message ??
      (error instanceof Error ? error.message : String(error));
    const sanitizedError = sanitizeFailureErrorMessage(rawError);
    const userMessage = userVisibleFailureMessage(sanitizedError);

    const terminalMessages = buildTerminalTranscriptMessages(
      turnMessages,
      userMessage,
      "Tool execution failed before a result was recorded.",
    );
    const committed = await finalizeAtomically({
      status: "failed",
      error: sanitizedError,
      messages: terminalMessages,
    });
    if (committed === "lease_lost") {
      return { outcome: "lease_lost", usage: totalUsage };
    }
    return {
      outcome: "failed",
      error: sanitizedError,
      usage: totalUsage,
    };
  } finally {
    stopHeartbeat.abort();
    await heartbeatLoop.catch(() => undefined);
    if (toolExecutor) {
      try {
        await toolExecutor.cleanup();
      } catch (cleanupErr) {
        logWarn("Agent tool executor cleanup failed", {
          module: "services/agent/agent-loop",
          runId,
          error: sanitizeFailureErrorMessage(
            cleanupErr instanceof Error
              ? cleanupErr.message
              : String(cleanupErr),
          ),
        });
      }
    }
  }
}
