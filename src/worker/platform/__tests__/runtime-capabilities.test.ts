import { describe, expect, test } from "bun:test";

import { AppError } from "@takos/worker-platform-utils/errors";
import type {
  VectorIndexBinding,
  VectorizeMatch,
} from "../../shared/types/bindings.ts";
import {
  type RuntimeCapabilityEnv,
  areAgentContainersAvailable,
  describeMissingCapability,
  isVectorSearchAvailable,
  requireAgentContainers,
  requireVectorSearch,
  resolveRuntimeCapabilities,
} from "../runtime-capabilities.ts";

function vectorIndex(
  backend?: "pgvector",
): VectorIndexBinding {
  const matches: VectorizeMatch[] = [];
  return {
    ...(backend ? { backend } : {}),
    query: async () => ({ matches }),
    insert: async () => undefined,
    upsert: async () => undefined,
    deleteByIds: async () => undefined,
  };
}

const workersAi = { run: async () => undefined };
const externalHost = { fetch: async () => new Response("ok") };

describe("vector search capability", () => {
  test("is vectorize when a provider-native index and Workers AI are bound", () => {
    const env: RuntimeCapabilityEnv = {
      VECTORIZE: vectorIndex(),
      AI: workersAi,
    };
    expect(resolveRuntimeCapabilities(env).vectorSearch).toBe("vectorize");
    expect(isVectorSearchAvailable(env)).toBe(true);
  });

  test("is pgvector when the node adapter describes itself", () => {
    const env: RuntimeCapabilityEnv = {
      VECTORIZE: vectorIndex("pgvector"),
      OPENAI_API_KEY: "sk-test",
    };
    expect(resolveRuntimeCapabilities(env).vectorSearch).toBe("pgvector");
  });

  test("is disabled without an index — the ordinary production apply", () => {
    const env: RuntimeCapabilityEnv = { AI: workersAi };
    expect(resolveRuntimeCapabilities(env).vectorSearch).toBe("disabled");
    expect(isVectorSearchAvailable(env)).toBe(false);
    expect(describeMissingCapability("vectorSearch", env)).toBe(
      "no vector index binding (VECTORIZE)",
    );
  });

  test("is disabled without an embedding model, even with an index", () => {
    const env: RuntimeCapabilityEnv = { VECTORIZE: vectorIndex() };
    expect(resolveRuntimeCapabilities(env).vectorSearch).toBe("disabled");
    expect(describeMissingCapability("vectorSearch", env)).toBe(
      "no embedding model (AI or OPENAI_API_KEY)",
    );
  });

  test("names both gaps when neither is bound", () => {
    expect(describeMissingCapability("vectorSearch", {})).toBe(
      "no vector index binding (VECTORIZE) and no embedding model (AI or OPENAI_API_KEY)",
    );
  });
});

describe("agent container capability", () => {
  test("is in-process by default without any container or external host binding", () => {
    expect(resolveRuntimeCapabilities({}).agentContainers).toBe("in-process");
    expect(areAgentContainersAvailable({})).toBe(true);
  });

  test("is external-host when an explicit forwarding host is configured", () => {
    const env: RuntimeCapabilityEnv = { EXECUTOR_HOST: externalHost };
    expect(resolveRuntimeCapabilities(env).agentContainers).toBe(
      "external-host",
    );
    expect(areAgentContainersAvailable(env)).toBe(true);
  });
});

describe("resolution is memoized per environment object", () => {
  test("the same env yields the identical answer object", () => {
    const env: RuntimeCapabilityEnv = { AI: workersAi };
    expect(resolveRuntimeCapabilities(env)).toBe(
      resolveRuntimeCapabilities(env),
    );
  });
});

describe("guards", () => {
  test("requireVectorSearch returns the mode when available", () => {
    expect(
      requireVectorSearch({ VECTORIZE: vectorIndex(), AI: workersAi }),
    ).toBe("vectorize");
  });

  test("requireVectorSearch throws a 501 with a stable code and details", () => {
    let thrown: unknown;
    try {
      requireVectorSearch({});
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(AppError);
    const error = thrown as AppError;
    expect(error.statusCode).toBe(501);
    expect(error.code).toBe("CAPABILITY_UNAVAILABLE");
    expect(error.toResponse()).toEqual({
      error: {
        code: "CAPABILITY_UNAVAILABLE",
        message: "Vector search is not available in this deployment",
        details: {
          capability: "vectorSearch",
          reason:
            "no vector index binding (VECTORIZE) and no embedding model (AI or OPENAI_API_KEY)",
          mode: "disabled",
        },
      },
    });
  });

  test("requireAgentContainers returns in-process by default and external-host when configured", () => {
    expect(requireAgentContainers({})).toBe("in-process");
    expect(requireAgentContainers({ EXECUTOR_HOST: externalHost })).toBe(
      "external-host",
    );
  });
});
