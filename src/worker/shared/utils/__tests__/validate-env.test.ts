import { test } from "bun:test";
import { assertEquals } from "@takos/test/assert";

import { validateRunnerEnv, validateWebEnv } from "../validate-env.ts";

function completeWebEnv(): Record<string, unknown> {
  return {
    DB: {},
    HOSTNAME_ROUTING: {},
    SESSION_DO: {},
    RUN_NOTIFIER: {},
    RUN_QUEUE: {},
    OIDC_ISSUER_URL: "https://accounts.example",
    OIDC_CLIENT_ID: "takos-public-client",
    ADMIN_DOMAIN: "takos.example",
    TENANT_BASE_DOMAIN: "tenant.example",
    PLATFORM_PRIVATE_KEY: "private-key",
    PLATFORM_PUBLIC_KEY: "public-key",
    TAKOS_AGENT_START_TOKEN: "agent-start-token",
    ENCRYPTION_KEY: "encryption-key",
  };
}

test("public PKCE OIDC clients do not require a client secret", () => {
  assertEquals(validateWebEnv(completeWebEnv()), null);
});

test("confidential OIDC clients remain valid when a client secret is present", () => {
  const env = completeWebEnv();
  env.OIDC_CLIENT_SECRET = "confidential-client-secret";

  assertEquals(validateWebEnv(env), null);
});

test("edge-v1 runtime lane validates portable Edge bindings without Cloudflare Durable Objects", () => {
  const edgeEnv: Record<string, unknown> = {
    TAKOS_RUNTIME_LANE: "edge-v1",
    DB: {},
    HOSTNAME_ROUTING: {},
    RUN_QUEUE: {},
    PLATFORM_PRIVATE_KEY: "private-key",
    PLATFORM_PUBLIC_KEY: "public-key",
    TAKOS_AGENT_START_TOKEN: "agent-start-token",
    ENCRYPTION_KEY: "encryption-key",
  };
  assertEquals(validateWebEnv(edgeEnv), null);

  const missingEncryption = { ...edgeEnv };
  delete missingEncryption.ENCRYPTION_KEY;
  assertEquals(
    validateWebEnv(missingEncryption),
    "[takos] Missing required environment bindings: ENCRYPTION_KEY",
  );
});

test("Edge runner requires durable SQL and both work queues without requiring a Cloudflare DO", () => {
  const env = {
    TAKOS_RUNTIME_LANE: "edge-v1",
    DB: {},
    RUN_QUEUE: {},
    INDEX_QUEUE: {},
  };
  assertEquals(validateRunnerEnv(env), null);
  assertEquals(
    validateRunnerEnv({ ...env, INDEX_QUEUE: undefined }),
    "[takos-worker] Missing required environment bindings: INDEX_QUEUE",
  );
  assertEquals(
    validateRunnerEnv({ ...env, TAKOS_RUNTIME_LANE: "cloudflare" }),
    "[takos-worker] Missing required environment bindings: RUN_NOTIFIER",
  );
});
