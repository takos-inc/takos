import { expect, test } from "bun:test";

import type { KvStoreBinding } from "../shared/types/bindings.ts";
import {
  PINNED_ORIGIN_KEY,
  pinWorkerEndpointOrigin,
  withPinnedWorkerEndpointOriginEnv,
} from "../worker-endpoint-origin.ts";

function createEnv(options: { source?: string; fail?: boolean } = {}) {
  const stored = new Map<string, string>();
  const kv = {
    get: async (key: string) => {
      if (options.fail) throw new Error("KV is down");
      return stored.get(key) ?? null;
    },
    put: async (key: string, value: string) => {
      stored.set(key, value);
    },
  } as unknown as KvStoreBinding;
  // A new isolate sees the same data through another binding object.
  const env = () => ({
    APP_ORIGIN_SOURCE: options.source ?? "worker_endpoint",
    HOSTNAME_ROUTING: { ...kv },
  });
  return { env, stored };
}

const pinned = async (...urls: string[]) => {
  const { env, stored } = createEnv();
  for (const url of urls) await pinWorkerEndpointOrigin(env(), new URL(url));
  return stored.get(PINNED_ORIGIN_KEY) ?? null;
};

test("the first public address stays", async () => {
  expect(
    await pinned(
      "https://w-1.apps.example.com/api/me?x=1",
      "https://w-2.apps.example.com/",
    ),
  ).toBe("https://w-1.apps.example.com");
});

test.each([
  "http://w-1.apps.example.com/",
  "https://w-1.apps.example.com:8443/",
  "https://user:secret@w-1.apps.example.com/",
  "https://takos.account.workers.dev/",
  "https://internal/",
  "https://control-web/",
  "https://localhost/",
  "https://10.0.0.1/",
  "https://[::1]/",
])("%s is never kept", async (url) => {
  expect(await pinned(url)).toBeNull();
});

test("background work gets every address the deployment left empty", async () => {
  const { env } = createEnv();
  await pinWorkerEndpointOrigin(
    env(),
    new URL("https://w-1.apps.example.com/"),
  );
  expect(
    await withPinnedWorkerEndpointOriginEnv({
      ...env(),
      AUTH_PUBLIC_BASE_URL: "https://takos.example.org",
    }),
  ).toMatchObject({
    ADMIN_DOMAIN: "w-1.apps.example.com",
    TENANT_BASE_DOMAIN: "w-1.apps.example.com",
    AUTH_PUBLIC_BASE_URL: "https://takos.example.org",
    PROXY_BASE_URL: "https://w-1.apps.example.com",
    TAKOS_AGENT_CONTROL_RPC_BASE_URL: "https://w-1.apps.example.com",
  });
});

test("background work still runs without a kept address", async () => {
  for (const options of [{}, { fail: true }, { source: "" }]) {
    const env = createEnv(options).env();
    expect(await withPinnedWorkerEndpointOriginEnv(env)).toBe(env);
  }
});

test("a stored value that no Host could assign is ignored", async () => {
  const { env, stored } = createEnv();
  stored.set(PINNED_ORIGIN_KEY, "http://10.0.0.1");
  const current = env();
  expect(await withPinnedWorkerEndpointOriginEnv(current)).toBe(current);
});
