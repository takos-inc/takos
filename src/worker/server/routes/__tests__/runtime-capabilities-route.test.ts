import { describe, expect, test } from "bun:test";

import type { Env } from "../../../shared/types/index.ts";
import runtime from "../runtime.ts";

function envWith(overrides: Partial<Env>): Env {
  return overrides as Env;
}

describe("GET /api/runtime/capabilities", () => {
  test("reports vectorize and in-process JS agent execution when the index is bound", async () => {
    const response = await runtime.request(
      "/capabilities",
      {},
      envWith({
        AI: { run: async () => undefined },
        VECTORIZE: {
          query: async () => ({ matches: [] }),
          insert: async () => undefined,
          upsert: async () => undefined,
          deleteByIds: async () => undefined,
        },
      } as Partial<Env>),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      capabilities: {
        vectorSearch: "vectorize",
        agentContainers: "in-process",
      },
    });
  });

  test("reports disabled vectorSearch and in-process agent execution without extra bindings", async () => {
    const response = await runtime.request("/capabilities", {}, envWith({}));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      capabilities: { vectorSearch: "disabled", agentContainers: "in-process" },
    });
  });
});
