import type {
  DurableNamespaceBinding,
  DurableObjectStubBinding,
} from "../../shared/types/bindings.ts";
import type { OIDCState, Session } from "../../shared/types/index.ts";

interface EdgeKvLike {
  get(key: string): Promise<string | ArrayBuffer | ArrayBufferView | null>;
  put(
    key: string,
    value: string | Uint8Array,
    options?: { expirationTtlSeconds?: number },
  ): Promise<void>;
  delete(key: string): Promise<void>;
}

const SESSION_KEY_PREFIX = "__takos_edge_session:";
const OIDC_KEY_PREFIX = "__takos_edge_oidc:";
const MIN_KV_TTL_SECONDS = 60;
const MAX_KV_TTL_SECONDS = 315_360_000;
const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder();

function decodeKvValue(
  raw: string | ArrayBuffer | ArrayBufferView | null,
): string | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "string") return raw;
  if (raw instanceof ArrayBuffer) return utf8Decoder.decode(new Uint8Array(raw));
  return utf8Decoder.decode(
    new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength),
  );
}

function ttlSecondsFromExpiry(expiresAtMs: number): number {
  const remaining = Math.ceil((expiresAtMs - Date.now()) / 1000);
  if (!Number.isFinite(remaining) || remaining < MIN_KV_TTL_SECONDS) {
    return MIN_KV_TTL_SECONDS;
  }
  return Math.min(remaining, MAX_KV_TTL_SECONDS);
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function readJsonEntry<T extends { expires_at: number }>(
  kv: EdgeKvLike,
  key: string,
): Promise<T | null> {
  const raw = decodeKvValue(await kv.get(key));
  if (!raw) return null;
  let parsed: T;
  try {
    parsed = JSON.parse(raw) as T;
  } catch {
    await kv.delete(key);
    return null;
  }
  if (typeof parsed.expires_at === "number" && parsed.expires_at < Date.now()) {
    await kv.delete(key);
    return null;
  }
  return parsed;
}

async function writeJsonEntry<T extends { expires_at: number }>(
  kv: EdgeKvLike,
  key: string,
  entry: T,
): Promise<void> {
  const bytes = utf8Encoder.encode(JSON.stringify(entry));
  const expirationTtlSeconds = ttlSecondsFromExpiry(entry.expires_at);
  await kv.put(key, bytes, { expirationTtlSeconds });
}

/**
 * Portable EdgeKV-backed stand-in for `SessionDO` used on the `edge-v1`
 * runtime lane where Cloudflare Durable Objects are not bound.
 */
export function createEdgeKvSessionStoreNamespace(
  kv: EdgeKvLike,
): DurableNamespaceBinding {
  const stub: DurableObjectStubBinding = {
    async fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
      const request = input instanceof Request ? input : new Request(input, init);
      const path = new URL(request.url).pathname;

      if (path === "/session/create" && request.method === "POST") {
        const { session } = (await request.json()) as { session: Session };
        const key = `${SESSION_KEY_PREFIX}${session.id}`;
        const existing = await readJsonEntry<Session>(kv, key);
        if (existing) {
          return jsonResponse({ success: true, existing: true });
        }
        await writeJsonEntry(kv, key, session);
        return jsonResponse({ success: true });
      }

      if (path === "/session/get" && request.method === "POST") {
        const { sessionId } = (await request.json()) as { sessionId: string };
        const session = await readJsonEntry<Session>(
          kv,
          `${SESSION_KEY_PREFIX}${sessionId}`,
        );
        return jsonResponse({ session });
      }

      if (path === "/session/delete" && request.method === "POST") {
        const { sessionId } = (await request.json()) as { sessionId: string };
        await kv.delete(`${SESSION_KEY_PREFIX}${sessionId}`);
        return jsonResponse({ success: true });
      }

      if (path === "/oidc-state/create" && request.method === "POST") {
        const { oidcState } = (await request.json()) as {
          oidcState: OIDCState;
        };
        await writeJsonEntry(kv, `${OIDC_KEY_PREFIX}${oidcState.state}`, oidcState);
        return jsonResponse({ success: true });
      }

      if (path === "/oidc-state/get" && request.method === "POST") {
        const { state } = (await request.json()) as { state: string };
        const oidcState = await readJsonEntry<OIDCState>(
          kv,
          `${OIDC_KEY_PREFIX}${state}`,
        );
        return jsonResponse({ oidcState });
      }

      if (path === "/oidc-state/delete" && request.method === "POST") {
        const { state } = (await request.json()) as { state: string };
        await kv.delete(`${OIDC_KEY_PREFIX}${state}`);
        return jsonResponse({ success: true });
      }

      return new Response("Not Found", { status: 404 });
    },
  };

  return {
    idFromName(name: string) {
      return { toString: () => name };
    },
    get(): DurableObjectStubBinding {
      return stub;
    },
  } as unknown as DurableNamespaceBinding;
}
