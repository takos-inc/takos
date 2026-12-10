import {
  deepStrictEqual as assertEquals,
  rejects as assertRejects,
  strictEqual as assertStrictEquals,
  throws as assertThrows,
} from "node:assert/strict";
import { test } from "bun:test";
import {
  anthropicMessagesUrl,
  createBackend,
  googleGenerateContentUrl,
  openAiChatCompletionsUrl,
} from "../llm-backends.ts";
import { resolveInProcessModelCredential } from "../agent-runtime-credentials.ts";
import {
  chooseWorkspaceModel,
  validateSelectableWorkspaceModel,
} from "../../identity/space-models.ts";
import {
  anthropicModelsUrl,
  clearModelCatalogCacheForTests,
  googleModelsUrl,
  openAiModelsUrl,
} from "../model-catalog.ts";
import type { Env } from "../../../../shared/types/index.ts";

function makeActiveRunDb() {
  const row = { status: "running" };
  return {
    prepare() {
      return {
        bind() {
          return {
            async first() {
              return row;
            },
            async all() {
              return { results: [row], success: true };
            },
            async raw() {
              return [["running"]];
            },
            async run() {
              return { success: true };
            },
          };
        },
        async first() {
          return row;
        },
        async all() {
          return { results: [row], success: true };
        },
        async raw() {
          return [["running"]];
        },
      };
    },
    async batch() {
      return [];
    },
    async exec() {
      return { count: 0, duration: 0 };
    },
  };
}

test("OpenAI, Anthropic, and Google URL builders normalize paths and reject unsafe base URLs", () => {
  assertStrictEquals(
    openAiChatCompletionsUrl(undefined),
    "https://api.openai.com/v1/chat/completions",
  );
  assertStrictEquals(
    openAiChatCompletionsUrl("http://127.0.0.1:4100/v1/"),
    "http://127.0.0.1:4100/v1/chat/completions",
  );
  assertStrictEquals(
    openAiChatCompletionsUrl("http://127.0.0.1:4100/v1/chat/completions"),
    "http://127.0.0.1:4100/v1/chat/completions",
  );
  assertStrictEquals(
    openAiModelsUrl("http://127.0.0.1:4100/v1/"),
    "http://127.0.0.1:4100/v1/models",
  );

  assertStrictEquals(
    anthropicMessagesUrl(undefined),
    "https://api.anthropic.com/v1/messages",
  );
  assertStrictEquals(
    anthropicMessagesUrl("http://127.0.0.1:4101"),
    "http://127.0.0.1:4101/v1/messages",
  );
  assertStrictEquals(
    anthropicMessagesUrl("http://127.0.0.1:4101/v1/"),
    "http://127.0.0.1:4101/v1/messages",
  );
  assertStrictEquals(
    anthropicMessagesUrl("http://127.0.0.1:4101/v1/messages"),
    "http://127.0.0.1:4101/v1/messages",
  );
  assertStrictEquals(
    anthropicModelsUrl("http://127.0.0.1:4101/v1/"),
    "http://127.0.0.1:4101/v1/models",
  );

  assertStrictEquals(
    googleGenerateContentUrl("gemini-2.5-pro", undefined),
    "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro:generateContent",
  );
  assertStrictEquals(
    googleGenerateContentUrl("models/gemini-2.5-flash", "http://127.0.0.1:4102"),
    "http://127.0.0.1:4102/v1beta/models/gemini-2.5-flash:generateContent",
  );
  assertStrictEquals(
    googleGenerateContentUrl("gemini-2.5-pro", "http://127.0.0.1:4102/v1beta/"),
    "http://127.0.0.1:4102/v1beta/models/gemini-2.5-pro:generateContent",
  );
  assertStrictEquals(
    googleGenerateContentUrl("gemini-2.5-pro", "http://127.0.0.1:4102/v1beta/models"),
    "http://127.0.0.1:4102/v1beta/models/gemini-2.5-pro:generateContent",
  );
  assertStrictEquals(
    googleModelsUrl("http://127.0.0.1:4102/v1beta/"),
    "http://127.0.0.1:4102/v1beta/models",
  );

  const builders: ReadonlyArray<{
    name: string;
    build: (baseUrl: string) => string;
  }> = [
    { name: "openAiChatCompletionsUrl", build: (u) => openAiChatCompletionsUrl(u) },
    { name: "anthropicMessagesUrl", build: (u) => anthropicMessagesUrl(u) },
    {
      name: "googleGenerateContentUrl",
      build: (u) => googleGenerateContentUrl("gemini-2.5-pro", u),
    },
    { name: "openAiModelsUrl", build: (u) => openAiModelsUrl(u) },
    { name: "anthropicModelsUrl", build: (u) => anthropicModelsUrl(u) },
    { name: "googleModelsUrl", build: (u) => googleModelsUrl(u) },
  ];

  const rejectedCases: ReadonlyArray<{ url: string; pattern: RegExp }> = [
    { url: "file:///etc/passwd", pattern: /must use http or https/ },
    { url: "ftp://proxy.example.com/v1", pattern: /must use http or https/ },
    { url: "https://user:pass@proxy.example.com", pattern: /must not embed credentials/ },
    {
      url: "https://proxy.example.com/v1?query=1",
      pattern: /must not include query parameters or fragments/,
    },
    {
      url: "https://proxy.example.com/v1#frag",
      pattern: /must not include query parameters or fragments/,
    },
    {
      url: "https://proxy.example.com/v1?",
      pattern: /must not include query parameters or fragments/,
    },
    {
      url: "https://proxy.example.com/v1#",
      pattern: /must not include query parameters or fragments/,
    },
  ];

  for (const { build } of builders) {
    for (const { url, pattern } of rejectedCases) {
      assertThrows(() => build(url), pattern);
    }
  }
});

test("GoogleBackend treats functionCall parts as tool_calls even when finishReason is STOP", async () => {
  const originalFetch = globalThis.fetch;
  let capturedUrl = "";
  let capturedKey = "";
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    capturedUrl = String(input);
    capturedKey = new Headers(init?.headers).get("x-goog-api-key") ?? "";
    return new Response(
      JSON.stringify({
        candidates: [
          {
            content: {
              parts: [
                {
                  functionCall: {
                    name: "memory_search",
                    args: { query: "hello" },
                  },
                },
              ],
            },
            finishReason: "STOP",
          },
        ],
        usageMetadata: {
          promptTokenCount: 25,
          candidatesTokenCount: 10,
        },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }) as unknown as typeof fetch;

  try {
    const backend = createBackend({
      backend: "google",
      model: "gemini-2.5-pro",
      apiKey: "AIza-local-test",
      baseUrl: "http://127.0.0.1:4999",
    });
    const res = await backend.chat([{ role: "user", content: "Search memory" }]);
    assertStrictEquals(
      capturedUrl,
      "http://127.0.0.1:4999/v1beta/models/gemini-2.5-pro:generateContent",
    );
    assertStrictEquals(capturedKey, "AIza-local-test");
    assertStrictEquals(res.stopReason, "tool_calls");
    assertStrictEquals(res.toolCalls?.length, 1);
    assertStrictEquals(res.toolCalls?.[0].name, "memory_search");
    assertEquals(res.toolCalls?.[0].arguments, { query: "hello" });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("AnthropicBackend respects custom baseUrl", async () => {
  const originalFetch = globalThis.fetch;
  let capturedUrl = "";
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    capturedUrl = String(input);
    return new Response(
      JSON.stringify({
        content: [{ type: "text", text: "Hello from stub Anthropic" }],
        stop_reason: "end_turn",
        usage: { input_tokens: 12, output_tokens: 6 },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }) as unknown as typeof fetch;

  try {
    const backend = createBackend({
      backend: "anthropic",
      model: "claude-sonnet-4-6",
      apiKey: "sk-ant-local-test",
      baseUrl: "http://127.0.0.1:4998",
    });
    const res = await backend.chat([{ role: "user", content: "Hi" }]);
    assertStrictEquals(capturedUrl, "http://127.0.0.1:4998/v1/messages");
    assertStrictEquals(res.content, "Hello from stub Anthropic");
    assertStrictEquals(res.stopReason, "stop");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("resolveInProcessModelCredential routes explicit preferredBackend and custom baseUrls", async () => {
  const env = {
    DB: makeActiveRunDb(),
    OPENAI_API_KEY: "sk-openai-key",
    OPENAI_BASE_URL: "http://127.0.0.1:5001/v1",
    ANTHROPIC_API_KEY: "sk-ant-key",
    ANTHROPIC_BASE_URL: "http://127.0.0.1:5002",
    GOOGLE_API_KEY: "AIza-google-key",
    GOOGLE_BASE_URL: "http://127.0.0.1:5003",
  } as unknown as Env;

  const customOnOpenAi = await resolveInProcessModelCredential({
    env,
    runId: "run_1",
    model: "claude-sonnet-4-6",
    preferredBackend: "openai",
  });
  assertEquals(customOnOpenAi, {
    backend: "openai",
    apiKey: "sk-openai-key",
    baseUrl: "http://127.0.0.1:5001/v1",
  });

  const customOnAnthropic = await resolveInProcessModelCredential({
    env,
    runId: "run_1",
    model: "custom/my-claude-alias",
    preferredBackend: "anthropic",
  });
  assertEquals(customOnAnthropic, {
    backend: "anthropic",
    apiKey: "sk-ant-key",
    baseUrl: "http://127.0.0.1:5002",
  });

  const customOnGoogle = await resolveInProcessModelCredential({
    env,
    runId: "run_1",
    model: "custom/my-gemini-alias",
    preferredBackend: "google",
  });
  assertEquals(customOnGoogle, {
    backend: "google",
    apiKey: "AIza-google-key",
    baseUrl: "http://127.0.0.1:5003",
  });

  const missingAnthropicEnv = {
    DB: makeActiveRunDb(),
    OPENAI_API_KEY: "sk-openai-key",
  } as unknown as Env;
  await assertRejects(
    () =>
      resolveInProcessModelCredential({
        env: missingAnthropicEnv,
        runId: "run_1",
        model: "claude-sonnet-4-6",
        preferredBackend: "anthropic",
      }),
    /Anthropic API key is not configured/,
  );
});

test("resolveInProcessModelCredential fails closed for explicit anthropic/google when shared provider keys are disabled", async () => {
  let gatewayCalls = 0;
  const deps = {
    getRunBootstrap: async () => ({
      runId: "run_1",
      userId: "user_1",
      status: "running",
    }),
    resolveRunOpenAiRuntimeCredential: async () => {
      gatewayCalls += 1;
      return {
        apiKey: "gateway-token",
        endpoint: "https://gateway.takosumi.example/api/v1/ai",
      };
    },
    userHasCurrentAppMembership: async () => true,
  } as unknown as Parameters<typeof resolveInProcessModelCredential>[1];

  const env = {
    DB: makeActiveRunDb(),
    TAKOS_AGENT_ALLOW_SHARED_PROVIDER_KEY: "false",
    ANTHROPIC_API_KEY: "sk-ant-key",
    GOOGLE_API_KEY: "AIza-google-key",
    OPENAI_API_KEY: "sk-openai-key",
  } as unknown as Env;

  await assertRejects(
    () =>
      resolveInProcessModelCredential(
        {
          env,
          runId: "run_1",
          model: "claude-sonnet-4-6",
          preferredBackend: "anthropic",
        },
        deps,
      ),
    /Anthropic backend is unavailable when shared provider keys are disabled/,
  );

  await assertRejects(
    () =>
      resolveInProcessModelCredential(
        {
          env,
          runId: "run_1",
          model: "gemini-2.5-pro",
          preferredBackend: "google",
        },
        deps,
      ),
    /Google backend is unavailable when shared provider keys are disabled/,
  );
  assertStrictEquals(gatewayCalls, 0);

  // OpenAI-compatible gateway path still works when no non-OpenAI backend is explicitly forced.
  const gatewayCred = await resolveInProcessModelCredential(
    {
      env,
      runId: "run_1",
      model: "takoserver-text",
    },
    deps,
  );
  assertEquals(gatewayCred, {
    backend: "openai",
    apiKey: "gateway-token",
    baseUrl: "https://gateway.takosumi.example/api/v1/ai",
  });
  assertStrictEquals(gatewayCalls, 1);
});

test("resolveInProcessModelCredential does not send claude-* or gemini-* to direct api.openai.com without OPENAI_BASE_URL", async () => {
  const directOpenAiOnlyEnv = {
    DB: makeActiveRunDb(),
    OPENAI_API_KEY: "sk-direct-openai",
  } as unknown as Env;

  await assertRejects(
    () =>
      resolveInProcessModelCredential({
        env: directOpenAiOnlyEnv,
        runId: "run_1",
        model: "claude-sonnet-4-6",
      }),
    /Anthropic API key is not configured/,
  );

  await assertRejects(
    () =>
      resolveInProcessModelCredential({
        env: directOpenAiOnlyEnv,
        runId: "run_1",
        model: "gemini-2.5-pro",
      }),
    /Google API key is not configured/,
  );

  const openAiDirect = await resolveInProcessModelCredential({
    env: directOpenAiOnlyEnv,
    runId: "run_1",
    model: "gpt-5.4",
  });
  assertEquals(openAiDirect, {
    backend: "openai",
    apiKey: "sk-direct-openai",
    baseUrl: undefined,
  });

  // With an explicit OpenAI-compatible gateway OPENAI_BASE_URL, cross-backend aliases are allowed.
  const gatewayOpenAiEnv = {
    DB: makeActiveRunDb(),
    OPENAI_API_KEY: "sk-openrouter-key",
    OPENAI_BASE_URL: "https://openrouter.ai/api/v1",
  } as unknown as Env;

  const claudeViaGateway = await resolveInProcessModelCredential({
    env: gatewayOpenAiEnv,
    runId: "run_1",
    model: "claude-sonnet-4-6",
  });
  assertEquals(claudeViaGateway, {
    backend: "openai",
    apiKey: "sk-openrouter-key",
    baseUrl: "https://openrouter.ai/api/v1",
  });

  const geminiViaGateway = await resolveInProcessModelCredential({
    env: gatewayOpenAiEnv,
    runId: "run_1",
    model: "gemini-2.5-pro",
  });
  assertEquals(geminiViaGateway, {
    backend: "openai",
    apiKey: "sk-openrouter-key",
    baseUrl: "https://openrouter.ai/api/v1",
  });
});

test("workspace model selection supports switching providers and custom model IDs", async () => {
  clearModelCatalogCacheForTests();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ error: "fallback" }), { status: 503 })) as unknown as typeof fetch;

  try {
    const env = {
      OPENAI_API_KEY: "sk-openai",
      ANTHROPIC_API_KEY: "sk-ant",
      GOOGLE_API_KEY: "AIza-google",
    };

    const openAiSelection = chooseWorkspaceModel(
      await validateSelectableWorkspaceModel(env, "gpt-5.4", "openai"),
      "openai",
    );
    assertStrictEquals(openAiSelection.model, "gpt-5.4");
    assertStrictEquals(openAiSelection.backend, "openai");

    const anthropicSelection = chooseWorkspaceModel(
      await validateSelectableWorkspaceModel(env, "claude-sonnet-4-6", "anthropic"),
      "anthropic",
    );
    assertStrictEquals(anthropicSelection.model, "claude-sonnet-4-6");
    assertStrictEquals(anthropicSelection.backend, "anthropic");

    const googleSelection = chooseWorkspaceModel(
      await validateSelectableWorkspaceModel(env, "gemini-2.5-pro", "google"),
      "google",
    );
    assertStrictEquals(googleSelection.model, "gemini-2.5-pro");
    assertStrictEquals(googleSelection.backend, "google");

    const customOpenRouter = chooseWorkspaceModel(
      await validateSelectableWorkspaceModel(
        env,
        "anthropic/claude-sonnet-4.6",
        "openai",
      ),
      "openai",
    );
    assertStrictEquals(customOpenRouter.model, "anthropic/claude-sonnet-4.6");
    assertStrictEquals(customOpenRouter.backend, "openai");

    const customOllama = chooseWorkspaceModel(
      await validateSelectableWorkspaceModel(
        env,
        "qwen2.5-coder:32b",
        "openai",
      ),
      "openai",
    );
    assertStrictEquals(customOllama.model, "qwen2.5-coder:32b");
    assertStrictEquals(customOllama.backend, "openai");
  } finally {
    globalThis.fetch = originalFetch;
  }
});
