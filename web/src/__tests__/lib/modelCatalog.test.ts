import { deepStrictEqual as assertEquals } from "node:assert/strict";
import {
  ANTHROPIC_MODEL_OPTIONS,
  DEFAULT_MODEL_ID,
  ensureSelectedModelOption,
  FALLBACK_MODELS,
  flattenAvailableModels,
  getModelLabel,
  GOOGLE_MODEL_OPTIONS,
  groupModelOptionsByBackend,
  inferModelBackend,
  MODEL_OPTIONS,
  OPENAI_MODEL_OPTIONS,
} from "../../lib/modelCatalog.ts";
import { test } from "bun:test";

test("frontend model catalog - defines real defaults for OpenAI, Anthropic, and Google", () => {
  assertEquals(DEFAULT_MODEL_ID, "gpt-5.4");
  assertEquals(
    FALLBACK_MODELS.map((model) => model.id),
    ["gpt-5.4", "gpt-5.4-mini", "gpt-4.1", "gpt-4.1-mini", "o4-mini"],
  );
  assertEquals(
    ANTHROPIC_MODEL_OPTIONS.map((model) => model.id),
    ["claude-opus-4-6", "claude-sonnet-4-6", "claude-haiku-4-5"],
  );
  assertEquals(
    GOOGLE_MODEL_OPTIONS.map((model) => model.id),
    ["gemini-2.5-pro", "gemini-2.5-flash"],
  );
});

test("frontend model catalog - lists all default models across providers", () => {
  assertEquals(
    MODEL_OPTIONS.map((m) => m.id),
    [
      ...OPENAI_MODEL_OPTIONS.map((m) => m.id),
      ...ANTHROPIC_MODEL_OPTIONS.map((m) => m.id),
      ...GOOGLE_MODEL_OPTIONS.map((m) => m.id),
    ],
  );
});

test("frontend model catalog - returns model labels and infers backends", () => {
  assertEquals(getModelLabel("gpt-5.4"), "GPT-5.4");
  assertEquals(getModelLabel("claude-sonnet-4-6"), "Claude Sonnet 4.6");
  assertEquals(getModelLabel("gemini-2.5-pro"), "Gemini 2.5 Pro");
  assertEquals(getModelLabel("custom/my-local-model"), "custom/my-local-model");

  assertEquals(inferModelBackend("gpt-5.4"), "openai");
  assertEquals(inferModelBackend("claude-sonnet-4-6"), "anthropic");
  assertEquals(inferModelBackend("gemini-2.5-pro"), "google");
  assertEquals(inferModelBackend("qwen2.5-coder:32b"), "openai");
});

test("frontend model catalog - flattens models across configured backends", () => {
  const flattened = flattenAvailableModels(
    {
      openai: [{ id: "gpt-5.4", name: "GPT-5.4" }],
      anthropic: [{ id: "claude-sonnet-4-6", name: "Claude Sonnet 4.6" }],
      google: [{ id: "gemini-2.5-pro", name: "Gemini 2.5 Pro" }],
    },
    ["openai", "anthropic", "google"],
    "anthropic",
  );

  assertEquals(
    flattened.map((opt) => ({ id: opt.id, backend: opt.backend })),
    [
      { id: "gpt-5.4", backend: "openai" },
      { id: "claude-sonnet-4-6", backend: "anthropic" },
      { id: "gemini-2.5-pro", backend: "google" },
    ],
  );
});

test("frontend model catalog - preserves custom selectedModel and ungrouped options when grouping", () => {
  const withCustom = ensureSelectedModelOption(
    [
      { id: "gpt-5.4", label: "GPT-5.4", backend: "openai" },
      { id: "claude-sonnet-4-6", label: "Claude Sonnet 4.6", backend: "anthropic" },
    ],
    "qwen2.5-coder:32b",
  );
  assertEquals(withCustom[0], {
    id: "qwen2.5-coder:32b",
    label: "qwen2.5-coder:32b",
    backend: "openai",
  });

  const groups = groupModelOptionsByBackend([
    { id: "gpt-5.4", label: "GPT-5.4", backend: "openai" },
    { id: "claude-sonnet-4-6", label: "Claude Sonnet 4.6", backend: "anthropic" },
    { id: "local-custom", label: "Local Custom" },
  ]);
  assertEquals(
    groups?.map((g) => ({ key: g.key, ids: g.options.map((o) => o.id) })),
    [
      { key: "openai", ids: ["gpt-5.4"] },
      { key: "anthropic", ids: ["claude-sonnet-4-6"] },
      { key: "custom", ids: ["local-custom"] },
    ],
  );
});
