/**
 * In-process LLM credential resolution for the pure JS/TS agent loop.
 *
 * Because the agent loop executes directly inside the Takos Worker isolate
 * (never crossing a network boundary into an untrusted container), provider
 * credentials stay strictly in-process. When `APP_CAPSULE_ID` is configured,
 * shared deployment provider keys remain gated behind active app membership,
 * and Takosumi AI Gateway short-lived tokens remain the preferred credential
 * path when no direct provider key is configured (or when shared keys are
 * explicitly disabled).
 */

import { eq } from "drizzle-orm";
import { getDb } from "../../../infra/db/index.ts";
import { runs } from "../../../infra/db/schema.ts";
import type { Env } from "../../../shared/types/index.ts";
import { logError } from "../../../shared/utils/logger.ts";
import {
  resolveRunOpenAiRuntimeCredential,
  userHasAiGateway,
} from "../../../runtime/executor-proxy-api.ts";
import { userHasCurrentAppMembership } from "../platform/operator-ai-authorization.ts";
import { getRunBootstrap } from "../runs/run-execution-read.ts";
import {
  getConfiguredBackends,
  getModelBackend,
  type ModelBackend,
  usesTakosumiManagedAiGateway,
} from "./model-catalog.ts";

const TERMINAL_RUN_STATUSES = new Set(["completed", "failed", "cancelled"]);

export interface ResolvedModelCredential {
  readonly backend: ModelBackend;
  readonly apiKey: string;
  readonly baseUrl?: string;
}

export interface ModelCredentialDeps {
  readonly getRunBootstrap: typeof getRunBootstrap;
  readonly resolveRunOpenAiRuntimeCredential: typeof resolveRunOpenAiRuntimeCredential;
  readonly userHasCurrentAppMembership: typeof userHasCurrentAppMembership;
}

const defaultDeps: ModelCredentialDeps = {
  getRunBootstrap,
  resolveRunOpenAiRuntimeCredential,
  userHasCurrentAppMembership,
};

function nonEmpty(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0
    ? value.trim()
    : undefined;
}

async function assertRunActive(env: Env, runId: string): Promise<void> {
  const row = await getDb(env.DB)
    .select({ status: runs.status })
    .from(runs)
    .where(eq(runs.id, runId))
    .get();
  if (!row || TERMINAL_RUN_STATUSES.has(row.status)) {
    throw new Error("Run is not active");
  }
}

async function assertSharedProviderFundingAccess(
  env: Env,
  runId: string,
  deps: ModelCredentialDeps,
): Promise<void> {
  if (!nonEmpty(env.APP_CAPSULE_ID)) return;
  const bootstrap = await deps.getRunBootstrap(env, runId);
  if (
    bootstrap.status === null ||
    TERMINAL_RUN_STATUSES.has(bootstrap.status)
  ) {
    throw new Error("Run is not active");
  }
  const hasMembership = await deps.userHasCurrentAppMembership(
    env,
    bootstrap.userId,
  );
  if (!hasMembership) {
    throw new Error("App membership is required for shared provider funding");
  }
}

/**
 * Resolve the model backend, API key, and optional custom base URL
 * for an active run.
 */
export async function resolveInProcessModelCredential(
  input: {
    readonly env: Env;
    readonly runId: string;
    readonly model: string;
    readonly preferredBackend?: ModelBackend;
  },
  deps: ModelCredentialDeps = defaultDeps,
): Promise<ResolvedModelCredential> {
  const { env, runId, model } = input;
  await assertRunActive(env, runId);

  const sharedKeyExplicitlyDisabled =
    nonEmpty(env.TAKOS_AGENT_ALLOW_SHARED_PROVIDER_KEY)?.toLowerCase() ===
    "false";
  const explicitBackend = input.preferredBackend;
  const targetBackend = explicitBackend ?? getModelBackend(model);

  // Native Anthropic / Google backends when configured with direct keys.
  // An explicit preferredBackend of "anthropic" or "google" always fails closed
  // rather than falling through to an OpenAI-compatible gateway.
  if (targetBackend === "anthropic") {
    const anthropicKey = sharedKeyExplicitlyDisabled
      ? undefined
      : nonEmpty(env.ANTHROPIC_API_KEY);
    if (anthropicKey) {
      await assertSharedProviderFundingAccess(env, runId, deps);
      return {
        backend: "anthropic",
        apiKey: anthropicKey,
        baseUrl: nonEmpty(env.ANTHROPIC_BASE_URL),
      };
    }
    if (explicitBackend === "anthropic") {
      throw new Error(
        sharedKeyExplicitlyDisabled
          ? "Anthropic backend is unavailable when shared provider keys are disabled"
          : "Anthropic API key is not configured",
      );
    }
  }
  if (targetBackend === "google") {
    const googleKey = sharedKeyExplicitlyDisabled
      ? undefined
      : nonEmpty(env.GOOGLE_API_KEY);
    if (googleKey) {
      await assertSharedProviderFundingAccess(env, runId, deps);
      return {
        backend: "google",
        apiKey: googleKey,
        baseUrl: nonEmpty(env.GOOGLE_BASE_URL),
      };
    }
    if (explicitBackend === "google") {
      throw new Error(
        sharedKeyExplicitlyDisabled
          ? "Google backend is unavailable when shared provider keys are disabled"
          : "Google API key is not configured",
      );
    }
  }

  // OpenAI-compatible direct key (supports OpenAI, OpenRouter, Ollama, LiteLLM, self-host gateways, and local mock LLM).
  // Only allow cross-backend fallback (e.g. claude-* or gemini-* via OpenAI-compatible)
  // when an explicit custom OPENAI_BASE_URL gateway is configured, never against direct api.openai.com.
  const directOpenAiKey = sharedKeyExplicitlyDisabled
    ? undefined
    : nonEmpty(env.OPENAI_API_KEY);
  const openAiBaseUrl = nonEmpty(env.OPENAI_BASE_URL);
  if (
    directOpenAiKey &&
    (targetBackend === "openai" || Boolean(openAiBaseUrl))
  ) {
    await assertSharedProviderFundingAccess(env, runId, deps);
    return {
      backend: "openai",
      apiKey: directOpenAiKey,
      baseUrl: openAiBaseUrl,
    };
  }

  // Short-lived Takosumi AI Gateway OAuth2 token.
  let gatewayCredential:
    | Awaited<ReturnType<typeof resolveRunOpenAiRuntimeCredential>>
    | undefined;
  try {
    gatewayCredential = await deps.resolveRunOpenAiRuntimeCredential({
      runId,
      env,
    });
  } catch (error) {
    logError("Takosumi AI Gateway runtime credential mint failed", error, {
      module: "services/agent/agent-runtime-credentials",
      runId,
    });
    const detail = error instanceof Error ? error.message : String(error);
    if (
      detail.toLowerCase().includes("authorization must be renewed") ||
      detail.toLowerCase().includes("authenticationerror")
    ) {
      throw new Error(`model error: ${detail}`);
    }
    throw new Error("Takosumi AI Gateway authorization is unavailable");
  }

  if (gatewayCredential) {
    return {
      backend: "openai",
      apiKey: gatewayCredential.apiKey,
      baseUrl: gatewayCredential.endpoint,
    };
  }

  if (targetBackend === "anthropic") {
    throw new Error("Anthropic API key is not configured");
  }
  if (targetBackend === "google") {
    throw new Error("Google API key is not configured");
  }
  throw new Error("OpenAI-compatible API key is not configured");
}

/** The chat waits for this answer, so a slow Accounts service must not hold it. */
const CREDENTIAL_CHECK_TIMEOUT_MS = 3_000;

/**
 * Whether a message of this user would fail because no model credential exists.
 * The chat shows it before the user sends anything. A check that fails or takes
 * too long proves nothing, so it does not count as missing.
 */
export async function isModelCredentialMissing(
  env: Env,
  userId: string,
  deps: { readonly userHasAiGateway: typeof userHasAiGateway } = {
    userHasAiGateway,
  },
): Promise<boolean> {
  if (!usesTakosumiManagedAiGateway(env)) {
    return getConfiguredBackends(env).length === 0;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(true), CREDENTIAL_CHECK_TIMEOUT_MS);
  });
  try {
    return !(await Promise.race([
      deps.userHasAiGateway({ env, userId }),
      timeout,
    ]));
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}
