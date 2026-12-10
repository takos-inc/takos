/**
 * History normalization and strict terminal transcript assembly for the
 * pure JS/TS agent loop.
 *
 * Keeps prior conversation history structurally coherent (no orphan or
 * incomplete tool batches, no duplicate current user prompt) and guarantees
 * every terminal transcript satisfies `parseCompleteRunMessages`.
 */

import type { AgentMessage, ToolCall } from "./agent-models.ts";
import type { CompleteRunMessage } from "./complete-run.ts";

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Resolve the latest non-empty user message from conversation history. */
export function lastUserMessage(
  history: readonly AgentMessage[],
  fallback?: string | null,
): string | null {
  for (let i = history.length - 1; i >= 0; i--) {
    const msg = history[i];
    if (msg.role === "user" && msg.content.trim().length > 0) {
      return msg.content;
    }
  }
  if (typeof fallback === "string" && fallback.trim().length > 0) {
    return fallback;
  }
  return null;
}

function normalizeHistoryToolCall(raw: unknown): ToolCall | null {
  if (!isPlainRecord(raw)) return null;
  const legacyFn = isPlainRecord(raw.function) ? raw.function : undefined;
  const rawName =
    typeof raw.name === "string"
      ? raw.name
      : typeof legacyFn?.name === "string"
        ? legacyFn.name
        : "";
  const name = rawName.trim();
  if (!name) return null;

  const rawArgs =
    raw.arguments !== undefined ? raw.arguments : legacyFn?.arguments;
  let parsedArgs: unknown;
  if (typeof rawArgs === "string") {
    const trimmed = rawArgs.trim();
    if (trimmed.length === 0) {
      parsedArgs = {};
    } else {
      try {
        parsedArgs = JSON.parse(trimmed);
      } catch {
        parsedArgs = { _raw: rawArgs };
      }
    }
  } else if (rawArgs === undefined || rawArgs === null) {
    parsedArgs = {};
  } else {
    parsedArgs = rawArgs;
  }

  const args: Record<string, unknown> = isPlainRecord(parsedArgs)
    ? parsedArgs
    : { _raw: parsedArgs };

  return {
    id: typeof raw.id === "string" ? raw.id : "",
    name,
    arguments: args,
  };
}

function coherentConversationHistory(
  messages: readonly AgentMessage[],
): AgentMessage[] {
  const coherent: AgentMessage[] = [];
  let index = 0;

  while (index < messages.length) {
    const message = messages[index];
    if (message.role === "tool") {
      index += 1;
      continue;
    }
    if (
      message.role !== "assistant" ||
      !message.tool_calls ||
      message.tool_calls.length === 0
    ) {
      coherent.push({
        role: message.role,
        content: message.content,
        ...(message.cacheControl ? { cacheControl: message.cacheControl } : {}),
      });
      index += 1;
      continue;
    }

    const normalizedCalls = message.tool_calls
      .map((call) => normalizeHistoryToolCall(call))
      .filter((call): call is ToolCall => call !== null);
    const callIds = normalizedCalls
      .map((call) => call.id)
      .filter((id) => id.length > 0);
    const expectedIds = new Set(callIds);
    const seenIds = new Set<string>();
    const matchedResults: AgentMessage[] = [];

    let nextIndex = index + 1;
    while (
      nextIndex < messages.length &&
      messages[nextIndex].role === "tool"
    ) {
      const result = messages[nextIndex];
      const id = result.tool_call_id;
      if (id && expectedIds.has(id) && !seenIds.has(id)) {
        seenIds.add(id);
        matchedResults.push({
          role: "tool",
          content: result.content,
          tool_call_id: id,
        });
      }
      nextIndex += 1;
    }

    const complete =
      normalizedCalls.length === message.tool_calls.length &&
      callIds.length === normalizedCalls.length &&
      expectedIds.size === callIds.length &&
      seenIds.size === expectedIds.size;

    if (complete) {
      coherent.push({
        role: "assistant",
        content: message.content,
        tool_calls: normalizedCalls,
      });
      coherent.push(...matchedResults);
    } else if (message.content.trim().length > 0) {
      coherent.push({
        role: "assistant",
        content: message.content,
      });
    }
    index = nextIndex;
  }

  return coherent;
}

/**
 * Return prior durable conversation history excluding the trailing current
 * user message (which is appended separately when assembling model turns).
 */
export function durableHistoryBeforeCurrent(
  history: readonly AgentMessage[],
  currentUserMessage: string,
): AgentMessage[] {
  let lastUserIndex = -1;
  for (let i = history.length - 1; i >= 0; i--) {
    if (history[i].role === "user" && history[i].content.trim().length > 0) {
      lastUserIndex = i;
      break;
    }
  }
  const currentUserIndex =
    lastUserIndex >= 0 &&
    history[lastUserIndex].content.trim() === currentUserMessage.trim()
      ? lastUserIndex
      : -1;
  const prior =
    currentUserIndex >= 0 ? history.slice(0, currentUserIndex) : history;
  return coherentConversationHistory(prior);
}

function validateTurnToolCalls(
  calls: readonly ToolCall[],
  seenToolCallIds: ReadonlySet<string>,
): ToolCall[] {
  const batchIds = new Set<string>();
  const validated: ToolCall[] = [];
  for (const call of calls) {
    if (typeof call.id !== "string" || call.id.length === 0) {
      throw new Error("engine returned a tool call without a correlation id");
    }
    if (!isPlainRecord(call.arguments)) {
      throw new Error("engine returned non-object tool call arguments");
    }
    if (seenToolCallIds.has(call.id) || batchIds.has(call.id)) {
      throw new Error("engine reused a tool call correlation id");
    }
    batchIds.add(call.id);
    validated.push({
      id: call.id,
      name: call.name,
      arguments: call.arguments,
    });
  }
  return validated;
}

/**
 * Validate and build the exact terminal transcript array persisted by
 * `completeRunAtomically` / `handleCompleteRun`.
 *
 * When `incompleteToolResult` is provided (failure path), any trailing
 * unresolved tool calls are closed in their original provider order so the
 * thread never retains an unclosed tool-call batch.
 */
export function buildTerminalTranscriptMessages(
  turnMessages: readonly AgentMessage[],
  finalMessage?: string | null,
  incompleteToolResult?: string | null,
): CompleteRunMessage[] {
  const transcript: CompleteRunMessage[] = [];
  const pendingToolCallIds: string[] = [];
  const seenToolCallIds = new Set<string>();

  for (const message of turnMessages) {
    if (message.role === "assistant") {
      if (pendingToolCallIds.length > 0) {
        throw new Error(
          "engine started a new assistant turn before recording every tool result",
        );
      }
      const calls = validateTurnToolCalls(
        message.tool_calls ?? [],
        seenToolCallIds,
      );
      if (message.tool_call_id !== undefined) {
        throw new Error(
          "engine returned a tool-result id on an assistant message",
        );
      }
      for (const call of calls) {
        seenToolCallIds.add(call.id);
        pendingToolCallIds.push(call.id);
      }
      transcript.push({
        role: "assistant",
        content: message.content,
        ...(calls.length > 0 ? { tool_calls: calls } : {}),
      });
    } else if (message.role === "tool") {
      if (message.tool_calls && message.tool_calls.length > 0) {
        validateTurnToolCalls(message.tool_calls, seenToolCallIds);
        throw new Error("engine returned tool calls on a tool-result message");
      }
      const toolCallId = message.tool_call_id;
      if (!toolCallId) {
        throw new Error(
          "engine returned a tool result without a correlation id",
        );
      }
      const pendingIndex = pendingToolCallIds.indexOf(toolCallId);
      if (pendingIndex === -1) {
        throw new Error(
          "engine returned a tool result for an unknown correlation id",
        );
      }
      pendingToolCallIds.splice(pendingIndex, 1);
      transcript.push({
        role: "tool",
        content: message.content,
        tool_call_id: toolCallId,
      });
    } else {
      throw new Error("engine returned a non-terminal role in turn_messages");
    }
  }

  if (pendingToolCallIds.length > 0) {
    if (!incompleteToolResult) {
      throw new Error(
        "engine completed with tool calls that have no recorded result",
      );
    }
    for (const toolCallId of pendingToolCallIds) {
      transcript.push({
        role: "tool",
        content: incompleteToolResult,
        tool_call_id: toolCallId,
      });
    }
  }

  if (typeof finalMessage === "string") {
    transcript.push({
      role: "assistant",
      content: finalMessage,
    });
  }

  return transcript;
}
