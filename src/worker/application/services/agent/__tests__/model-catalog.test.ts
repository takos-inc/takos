import {
  deepStrictEqual as assertEquals,
  strictEqual as assertStrictEquals,
  throws as assertThrows,
} from "node:assert/strict";
import { test } from "bun:test";
import {
  clearModelCatalogCacheForTests,
  DEFAULT_MODEL_ID,
  getConfiguredBackends,
  isModelSelectable,
  normalizeModelId,
  resolveDefaultModel,
  resolveExecutionModel,
  resolveModelCatalog,
  usesTakosumiManagedAiGateway,
} from "../model-catalog.ts";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

test("model catalog returns fallback across all 3 providers when unconfigured", async () => {
  clearModelCatalogCacheForTests();
  const catalog = await resolveModelCatalog({});

  assertStrictEquals(catalog.status, "unconfigured");
  assertEquals(catalog.configuredBackends, []);
  assertStrictEquals(catalog.allowsCustomModel, true);
  assertEquals(
    catalog.availableModelsByBackend.openai.map((model) => model.id),
    ["gpt-5.4", "gpt-5.4-mini", "gpt-4.1", "gpt-4.1-mini", "o4-mini"],
  );
  assertEquals(
    catalog.availableModelsByBackend.anthropic.map((model) => model.id),
    ["claude-opus-4-6", "claude-sonnet-4-6", "claude-haiku-4-5"],
  );
  assertEquals(
    catalog.availableModelsByBackend.google.map((model) => model.id),
    ["gemini-2.5-pro", "gemini-2.5-flash"],
  );
  assertStrictEquals(DEFAULT_MODEL_ID, "gpt-5.4");
});

test("managed Takosumi Gateway exposes only its safe default when no direct keys exist", async () => {
  clearModelCatalogCacheForTests();
  const env = {
    OIDC_ISSUER_URL: "https://app.takosumi.test",
    OIDC_CLIENT_ID: "toc_test",
    ENCRYPTION_KEY: "test-encryption-key",
    TAKOSUMI_ACCOUNTS_URL: "https://app.takosumi.test",
  };

  assertStrictEquals(usesTakosumiManagedAiGateway(env), true);
  const catalog = await resolveModelCatalog(env, { currentModel: "gpt-5.4" });
  assertStrictEquals(catalog.status, "fallback");
  assertEquals(catalog.configuredBackends, ["openai"]);
  assertStrictEquals(catalog.allowsCustomModel, false);
  assertEquals(
    catalog.availableModelsByBackend.openai.map((model) => ({
      id: model.id,
      disabled: model.disabled ?? false,
    })),
    [
      { id: "gpt-5.4", disabled: true },
      { id: "takoserver-text", disabled: false },
    ],
  );
  assertEquals(catalog.availableModelsByBackend.anthropic, []);
  assertEquals(catalog.availableModelsByBackend.google, []);
  assertStrictEquals(resolveExecutionModel(env, "gpt-5.4"), "takoserver-text");
});

test("explicit Anthropic or Google API keys disable managed Takosumi Gateway override", () => {
  const anthropicOnly = {
    ANTHROPIC_API_KEY: "sk-ant-test",
    OIDC_ISSUER_URL: "https://app.takosumi.test",
    OIDC_CLIENT_ID: "toc_test",
    ENCRYPTION_KEY: "test-encryption-key",
    TAKOSUMI_ACCOUNTS_URL: "https://app.takosumi.test",
  };

  assertStrictEquals(usesTakosumiManagedAiGateway(anthropicOnly), false);
  assertEquals(getConfiguredBackends(anthropicOnly), ["anthropic"]);
  assertStrictEquals(
    resolveExecutionModel(anthropicOnly, "claude-sonnet-4-6"),
    "claude-sonnet-4-6",
  );
  assertEquals(resolveDefaultModel(anthropicOnly), {
    model: "claude-sonnet-4-6",
    backend: "anthropic",
  });

  const googleOnly = {
    GOOGLE_API_KEY: "AIza-test",
    OIDC_ISSUER_URL: "https://app.takosumi.test",
    OIDC_CLIENT_ID: "toc_test",
    ENCRYPTION_KEY: "test-encryption-key",
    TAKOSUMI_ACCOUNTS_URL: "https://app.takosumi.test",
  };
  assertStrictEquals(usesTakosumiManagedAiGateway(googleOnly), false);
  assertEquals(getConfiguredBackends(googleOnly), ["google"]);
  assertStrictEquals(
    resolveExecutionModel(googleOnly, "gemini-2.5-pro"),
    "gemini-2.5-pro",
  );
  assertEquals(resolveDefaultModel(googleOnly), {
    model: "gemini-2.5-pro",
    backend: "google",
  });
});

test("TAKOS_DEFAULT_MODEL overrides default model selection", () => {
  const env = {
    OPENAI_API_KEY: "sk-test",
    ANTHROPIC_API_KEY: "sk-ant-test",
    TAKOS_DEFAULT_MODEL: "claude-opus-4-6",
  };
  assertEquals(resolveDefaultModel(env), {
    model: "claude-opus-4-6",
    backend: "anthropic",
  });
  assertStrictEquals(resolveExecutionModel(env, undefined), "claude-opus-4-6");
});

test("managed Takosumi Gateway accepts only aliases the operator explicitly allows", () => {
  const env = {
    OIDC_ISSUER_URL: "https://app.takosumi.test",
    OIDC_CLIENT_ID: "toc_test",
    ENCRYPTION_KEY: "test-encryption-key",
    TAKOSUMI_ACCOUNTS_URL: "https://app.takosumi.test",
    TAKOS_ALLOWED_MODELS: "deepseek/chat",
  };

  assertStrictEquals(
    resolveExecutionModel(env, "deepseek/chat"),
    "deepseek/chat",
  );
  assertStrictEquals(resolveExecutionModel(env, "gpt-5.4"), "takoserver-text");
});

test("direct and custom paths enforce the operator model allowlist", async () => {
  const direct = {
    OPENAI_API_KEY: "sk-test",
    TAKOS_ALLOWED_MODELS: "o4-mini,gpt-5.4",
  };
  assertStrictEquals(resolveExecutionModel(direct, "o4-mini"), "o4-mini");
  assertStrictEquals(resolveExecutionModel(direct, "gpt-unapproved"), "o4-mini");

  clearModelCatalogCacheForTests();
  const fallback = await resolveModelCatalog(
    {
      OPENAI_API_KEY: "gateway-key",
      OPENAI_BASE_URL: "https://gateway.example.test/v1",
      TAKOS_ALLOWED_MODELS: "private/chat",
    },
    {
      fetchImpl: async () => jsonResponse({ error: "offline" }, 503),
    },
  );
  assertStrictEquals(fallback.allowsCustomModel, false);
  assertEquals(
    fallback.availableModelsByBackend.openai.map((model) => model.id),
    ["private/chat"],
  );
  assertStrictEquals(isModelSelectable(fallback, "private/chat", "openai"), true);
  assertStrictEquals(isModelSelectable(fallback, "unapproved/chat", "openai"), false);
  assertStrictEquals(
    resolveExecutionModel(
      {
        OPENAI_API_KEY: "gateway-key",
        OPENAI_BASE_URL: "https://gateway.example.test/v1",
        TAKOS_ALLOWED_MODELS: "private/chat",
      },
      "unapproved/chat",
    ),
    "private/chat",
  );
  assertThrows(
    () =>
      resolveExecutionModel(
        { OPENAI_API_KEY: "sk-test", TAKOS_ALLOWED_MODELS: "[]" },
        "gpt-5.4",
      ),
    /contains no valid model IDs/,
  );
});

test("model catalog fetches live models across OpenAI, Anthropic, and Google", async () => {
  clearModelCatalogCacheForTests();
  const urls: string[] = [];
  const catalog = await resolveModelCatalog(
    {
      OPENAI_API_KEY: "sk-openai",
      ANTHROPIC_API_KEY: "sk-ant",
      ANTHROPIC_BASE_URL: "https://anthropic.proxy.test",
      GOOGLE_API_KEY: "AIza-google",
      GOOGLE_BASE_URL: "https://google.proxy.test",
    },
    {
      fetchImpl: async (url) => {
        const str = String(url);
        urls.push(str);
        if (str.includes("api.openai.com")) {
          return jsonResponse({
            data: [
              { id: "gpt-5.4" },
              { id: "gpt-5.4" },
              { id: "text-embedding-3-large" },
              { id: "o4-mini" },
            ],
          });
        }
        if (str.includes("anthropic.proxy.test")) {
          return jsonResponse({
            data: [
              { id: "claude-sonnet-4-6", display_name: "Claude Sonnet 4.6" },
              { id: "claude-opus-4-6", display_name: "Claude Opus 4.6" },
            ],
          });
        }
        return jsonResponse({
          models: [
            {
              name: "models/gemini-2.5-pro",
              displayName: "Gemini 2.5 Pro",
              supportedGenerationMethods: ["generateContent"],
            },
            {
              name: "models/text-embedding-004",
              displayName: "Embedding",
              supportedGenerationMethods: ["embedContent"],
            },
          ],
        });
      },
    },
  );

  assertEquals(urls, [
    "https://api.openai.com/v1/models",
    "https://anthropic.proxy.test/v1/models",
    "https://google.proxy.test/v1beta/models",
  ]);
  assertStrictEquals(catalog.status, "fresh");
  assertEquals(catalog.configuredBackends, ["openai", "anthropic", "google"]);
  assertStrictEquals(catalog.allowsCustomModel, true);
  assertEquals(
    catalog.availableModelsByBackend.openai.map((model) => model.id),
    ["gpt-5.4", "o4-mini"],
  );
  assertEquals(
    catalog.availableModelsByBackend.anthropic.map((model) => model.id),
    ["claude-sonnet-4-6", "claude-opus-4-6"],
  );
  assertEquals(
    catalog.availableModelsByBackend.google.map((model) => model.id),
    ["gemini-2.5-pro"],
  );
  assertStrictEquals(catalog.availableModelsByBackend.openai[0].source, "models_api");
  assertStrictEquals(catalog.availableModelsByBackend.anthropic[0].source, "gateway");
  assertStrictEquals(catalog.availableModelsByBackend.google[0].source, "gateway");
});

test("model catalog trusts OpenAI-compatible gateway aliases and supports allowlists", async () => {
  clearModelCatalogCacheForTests();
  const urls: string[] = [];
  const catalog = await resolveModelCatalog(
    {
      OPENAI_API_KEY: "gateway-key",
      OPENAI_BASE_URL: "https://gateway.example.test/api/v1/ai",
      TAKOS_ALLOWED_MODELS: "takoserver-text,deepseek/chat",
    },
    {
      fetchImpl: async (url) => {
        urls.push(String(url));
        return jsonResponse({
          data: [
            { id: "takoserver-text" },
            { id: "deepseek/chat" },
            { id: "not-allowed/chat" },
          ],
        });
      },
    },
  );

  assertEquals(urls, ["https://gateway.example.test/api/v1/ai/models"]);
  assertEquals(
    catalog.availableModelsByBackend.openai.map((model) => model.id),
    ["takoserver-text", "deepseek/chat"],
  );
  assertStrictEquals(
    catalog.availableModelsByBackend.openai[0].source,
    "gateway",
  );
});

test("model catalog reuses stale cache when refresh fails", async () => {
  clearModelCatalogCacheForTests();
  let shouldFail = false;
  const fetchImpl = async () => {
    if (shouldFail) return jsonResponse({ error: "nope" }, 500);
    return jsonResponse({ data: [{ id: "gpt-5.4" }] });
  };

  const first = await resolveModelCatalog(
    { OPENAI_API_KEY: "sk-test" },
    { fetchImpl, now: 1 },
  );
  shouldFail = true;
  const second = await resolveModelCatalog(
    { OPENAI_API_KEY: "sk-test" },
    { fetchImpl, now: 1 + 10 * 60 * 1000 },
  );

  assertStrictEquals(first.status, "fresh");
  assertStrictEquals(second.status, "cached");
  assertEquals(
    second.availableModelsByBackend.openai.map((model) => model.id),
    ["gpt-5.4"],
  );
});

test("custom model IDs are selectable on configured backends unless restricted by TAKOS_ALLOWED_MODELS", async () => {
  clearModelCatalogCacheForTests();
  const openCatalog = await resolveModelCatalog(
    { OPENAI_API_KEY: "sk-test" },
    {
      currentModel: "custom/my-local-model",
      currentBackend: "openai",
      fetchImpl: async () => jsonResponse({ data: [{ id: "gpt-5.4" }] }),
    },
  );

  assertStrictEquals(openCatalog.allowsCustomModel, true);
  assertEquals(
    openCatalog.availableModelsByBackend.openai.map((model) => ({
      id: model.id,
      disabled: model.disabled ?? false,
    })),
    [
      { id: "custom/my-local-model", disabled: false },
      { id: "gpt-5.4", disabled: false },
    ],
  );
  assertStrictEquals(isModelSelectable(openCatalog, "custom/my-local-model", "openai"), true);
  assertStrictEquals(isModelSelectable(openCatalog, "qwen2.5-coder:32b", "openai"), true);
  assertStrictEquals(isModelSelectable(openCatalog, "anthropic/claude-sonnet-4.6", "openai"), true);
  // Unconfigured backend is not selectable when OpenAI is configured
  assertStrictEquals(isModelSelectable(openCatalog, "claude-sonnet-4-6", "anthropic"), false);

  // When TAKOS_ALLOWED_MODELS is configured, unlisted models are disabled and rejected
  clearModelCatalogCacheForTests();
  const restrictedCatalog = await resolveModelCatalog(
    { OPENAI_API_KEY: "sk-test", TAKOS_ALLOWED_MODELS: "gpt-5.4" },
    {
      currentModel: "retired/model",
      currentBackend: "openai",
      fetchImpl: async () => jsonResponse({ data: [{ id: "gpt-5.4" }] }),
    },
  );
  assertStrictEquals(restrictedCatalog.allowsCustomModel, false);
  assertEquals(
    restrictedCatalog.availableModelsByBackend.openai.map((model) => ({
      id: model.id,
      disabled: model.disabled ?? false,
    })),
    [
      { id: "retired/model", disabled: true },
      { id: "gpt-5.4", disabled: false },
    ],
  );
  assertStrictEquals(isModelSelectable(restrictedCatalog, "retired/model", "openai"), false);
  assertStrictEquals(isModelSelectable(restrictedCatalog, "gpt-5.4", "openai"), true);
});

test("model id normalization allows dynamic aliases but rejects suspicious input", () => {
  assertStrictEquals(normalizeModelId(" DeepSeek/Chat "), "deepseek/chat");
  assertStrictEquals(normalizeModelId("qwen2.5-coder:32b"), "qwen2.5-coder:32b");
  assertStrictEquals(normalizeModelId("anthropic/claude-sonnet-4.6"), "anthropic/claude-sonnet-4.6");
  assertStrictEquals(normalizeModelId("gpt-5.4; rm -rf /"), null);
  assertStrictEquals(normalizeModelId("../gpt-5"), null);
});
