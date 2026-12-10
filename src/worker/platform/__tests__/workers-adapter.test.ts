import { test } from "bun:test";
import { assertEquals } from "@takos/test/assert";
import { buildWorkersWebPlatform } from "../adapters/workers.ts";
import type { Env } from "../../shared/types/index.ts";

test("workers adapter preserves optional external host bindings and runs agent in-process by default", async () => {
  const env = {
    ADMIN_DOMAIN: "admin.example.com",
    TENANT_BASE_DOMAIN: "app.example.com",
    AUTH_PUBLIC_BASE_URL: "https://admin.example.com",
  } as unknown as Env;

  const platform = buildWorkersWebPlatform(env);

  assertEquals(platform.bindings.RUNTIME_HOST, undefined);
  assertEquals(platform.bindings.EXECUTOR_HOST, undefined);
  assertEquals(platform.services.hosts.runtimeHost, undefined);
  assertEquals(platform.services.hosts.executorHost, undefined);

  const explicitHost = { fetch: async () => new Response("ok", { status: 200 }) };
  const externalPlatform = buildWorkersWebPlatform({
    ...env,
    EXECUTOR_HOST: explicitHost,
  } as unknown as Env);
  assertEquals(externalPlatform.bindings.EXECUTOR_HOST, explicitHost);
  assertEquals(externalPlatform.services.hosts.executorHost, explicitHost);
});
