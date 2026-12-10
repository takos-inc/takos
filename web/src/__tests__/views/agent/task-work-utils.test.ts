import {
  deepStrictEqual as assertEquals,
  strictEqual as assertStrictEquals,
} from "node:assert/strict";
import { test } from "bun:test";
import {
  ensureModelOption,
  getAllSelectableModels,
  getModelsForModelBackend,
} from "../../../views/agent/work/task-work-utils.ts";

test("agent task model helpers preserve dynamic catalog metadata", () => {
  const options = getModelsForModelBackend({
    ai_model: "retired/model",
    model_backend: "openai",
    available_models: {
      openai: [
        {
          id: "retired/model",
          name: "Retired Model",
          description: "Saved model is not in the current model catalog",
          source: "fallback",
          disabled: true,
        },
        { id: "gpt-5.4", name: "GPT-5.4", source: "models_api" },
      ],
      anthropic: [],
      google: [],
    },
  });

  assertEquals(options, [
    {
      id: "retired/model",
      label: "Retired Model",
      description: "Saved model is not in the current model catalog",
      backend: "openai",
      source: "fallback",
      disabled: true,
    },
    {
      id: "gpt-5.4",
      label: "GPT-5.4",
      description: undefined,
      backend: "openai",
      source: "models_api",
      disabled: undefined,
    },
  ]);
});

test("agent task model helpers aggregate across configured backends", () => {
  const options = getAllSelectableModels({
    ai_model: "claude-sonnet-4-6",
    model_backend: "anthropic",
    configured_backends: ["openai", "anthropic", "google"],
    allows_custom_model: true,
    available_models: {
      openai: [{ id: "gpt-5.4", name: "GPT-5.4" }],
      anthropic: [{ id: "claude-sonnet-4-6", name: "Claude Sonnet 4.6" }],
      google: [{ id: "gemini-2.5-pro", name: "Gemini 2.5 Pro" }],
    },
  });

  assertEquals(
    options.map((o) => ({ id: o.id, backend: o.backend })),
    [
      { id: "gpt-5.4", backend: "openai" },
      { id: "claude-sonnet-4-6", backend: "anthropic" },
      { id: "gemini-2.5-pro", backend: "google" },
    ],
  );
});

test("agent task model helpers add missing current model as disabled unless custom models are allowed", () => {
  const restricted = ensureModelOption(
    [{ id: "gpt-5.4", label: "GPT-5.4" }],
    "legacy/model",
  );
  assertStrictEquals(restricted[0].id, "legacy/model");
  assertStrictEquals(restricted[0].disabled, true);

  const customAllowed = ensureModelOption(
    [{ id: "gpt-5.4", label: "GPT-5.4" }],
    "custom/my-local-model",
    true,
  );
  assertStrictEquals(customAllowed[0].id, "custom/my-local-model");
  assertStrictEquals(customAllowed[0].disabled, undefined);
});
