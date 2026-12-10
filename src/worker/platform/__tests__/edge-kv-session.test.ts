import { expect, test } from "bun:test";
import {
  createOIDCState,
  createSession,
  deleteOIDCState,
  deleteSession,
  getOIDCState,
  getSession,
} from "../../application/services/identity/session.ts";
import { createEdgeKvSessionStoreNamespace } from "../adapters/edge-kv-session.ts";

function createMemoryEdgeKv() {
  const store = new Map<string, { value: Uint8Array; ttl?: number }>();
  return {
    store,
    async get(key: string): Promise<Uint8Array | null> {
      return store.get(key)?.value ?? null;
    },
    async put(
      key: string,
      value: string | Uint8Array,
      options?: { expirationTtlSeconds?: number },
    ): Promise<void> {
      const bytes =
        typeof value === "string" ? new TextEncoder().encode(value) : value;
      store.set(key, { value: bytes, ttl: options?.expirationTtlSeconds });
    },
    async delete(key: string): Promise<void> {
      store.delete(key);
    },
  };
}

test("edge-kv session store persists and deletes sessions and OIDC state via EdgeKV bytes", async () => {
  const kv = createMemoryEdgeKv();
  const ns = createEdgeKvSessionStoreNamespace(kv);

  const oidcState = {
    state: "state-edge-1",
    code_verifier: "verifier-edge-1",
    nonce: "nonce-edge-1",
    return_to: "/chat",
    expires_at: Date.now() + 300_000,
  };
  await createOIDCState(ns, oidcState);
  expect(await getOIDCState(ns, oidcState.state)).toEqual(oidcState);
  await deleteOIDCState(ns, oidcState.state);
  expect(await getOIDCState(ns, oidcState.state)).toBeNull();

  const session = await createSession(ns, "user-1");
  expect(await getSession(ns, session.id)).toMatchObject({
    id: session.id,
    user_id: "user-1",
  });
  await deleteSession(ns, session.id);
  expect(await getSession(ns, session.id)).toBeNull();
});
