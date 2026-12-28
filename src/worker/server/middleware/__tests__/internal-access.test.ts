import { expect, test } from "bun:test";
import type { AddressInfo } from "node:net";

import type { Env } from "../../../shared/types/index.ts";
import type { PlatformExecutionContext } from "../../../shared/types/bindings.ts";
import { validateInternalApiAccess } from "../internal-access.ts";
import { startNodeFetchServer } from "../../../local-platform/node-fetch-server.ts";
import { createWebWorker } from "../../../web-core.ts";
import { buildWorkersWebPlatform } from "../../../platform/adapters/workers.ts";

test("validateInternalApiAccess fails closed when TAKOS_INTERNAL_API_SECRET is unset even for loopback Host URLs", () => {
  const emptyEnv = {} as Env;
  for (const url of [
    "http://127.0.0.1:8787/internal/scheduled",
    "http://localhost:8787/internal/featured-app-catalog",
    "http://[::1]:8787/internal/runtime/migrate",
    "https://takos.example/internal/scheduled",
  ]) {
    const denied = validateInternalApiAccess(url, emptyEnv, () => undefined);
    expect(denied.ok).toBe(false);
    if (!denied.ok) {
      expect(denied.status).toBe(403);
    }
  }
});

test("validateInternalApiAccess requires exact matching X-Takos-Internal-Secret", () => {
  const env = { TAKOS_INTERNAL_API_SECRET: "shared-secret-value" } as Env;

  expect(
    validateInternalApiAccess(
      "http://127.0.0.1:8787/internal/scheduled",
      env,
      () => undefined,
    ),
  ).toEqual({ ok: false, status: 403, message: "forbidden" });

  expect(
    validateInternalApiAccess(
      "http://127.0.0.1:8787/internal/scheduled",
      env,
      () => "wrong-secret",
    ),
  ).toEqual({ ok: false, status: 403, message: "forbidden" });

  expect(
    validateInternalApiAccess(
      "https://takos.example/internal/scheduled",
      env,
      (name) =>
        name === "X-Takos-Internal-Secret" ? "shared-secret-value" : undefined,
    ),
  ).toEqual({ ok: true });
});

test("startNodeFetchServer binds 127.0.0.1 by default unless an explicit host is configured", async () => {
  const server = startNodeFetchServer({
    port: 0,
    fetch: () => new Response("ok"),
  });
  try {
    await new Promise<void>((resolve, reject) => {
      server.once("listening", () => resolve());
      server.once("error", reject);
    });
    const addr = server.address() as AddressInfo | null;
    expect(addr?.address).toBe("127.0.0.1");
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("web worker host gate blocks loopback hostnames in production except /health while permitting local development", async () => {
  const noopCtx: PlatformExecutionContext = {
    waitUntil() {},
    passThroughOnException() {},
    props: {},
  };
  const makeEnv = (environment: string): Env =>
    ({
      DB: {},
      HOSTNAME_ROUTING: {},
      SESSION_DO: {},
      RUN_NOTIFIER: {},
      RUN_QUEUE: {},
      OIDC_ISSUER_URL: "https://accounts.takos.jp",
      OIDC_CLIENT_ID: "takos-client",
      ADMIN_DOMAIN: "takos.example",
      TENANT_BASE_DOMAIN: "tenant.example",
      PLATFORM_PRIVATE_KEY: "private-key",
      PLATFORM_PUBLIC_KEY: "public-key",
      TAKOS_AGENT_START_TOKEN: "agent-start-token",
      ENCRYPTION_KEY: "encryption-key",
      TAKOS_SCHEMA_MANAGED_EXTERNALLY: "1",
      ENVIRONMENT: environment,
    }) as unknown as Env;

  const worker = createWebWorker(buildWorkersWebPlatform);

  const prodInternal = await worker.fetch(
    new Request("http://127.0.0.1:8787/internal/scheduled", { method: "POST" }),
    makeEnv("production"),
    noopCtx,
  );
  expect(prodInternal.status).toBe(404);

  const prodHealth = await worker.fetch(
    new Request("http://127.0.0.1:8787/health"),
    makeEnv("production"),
    noopCtx,
  );
  expect(prodHealth.status).toBe(200);

  // Even in development, /internal/scheduled without TAKOS_INTERNAL_API_SECRET fails closed (403).
  const devInternal = await worker.fetch(
    new Request("http://127.0.0.1:8787/internal/scheduled", { method: "POST" }),
    makeEnv("development"),
    noopCtx,
  );
  expect(devInternal.status).toBe(403);
});
