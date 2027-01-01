// Public origin of a Worker whose Host assigns the address
// (`APP_ORIGIN_SOURCE=worker_endpoint`).
//
// A request carries that address in its URL. Queue and cron work has no
// request, so the first address seen on a request is kept in KV and read back
// there.
//
// Why a visitor cannot choose the address: the Host routes a public request to
// this Worker only by a hostname it assigned to it, so `request.url` can hold
// no other public name. Forwarded headers never take part. A caller with a
// service binding can write any URL, but only the owner of this deployment can
// make such a binding. The first address still wins: a later call cannot
// replace it, and the names used for internal calls are refused.
import type { KvStoreBinding } from "./shared/types/bindings.ts";
import { logWarn } from "./shared/utils/logger.ts";

type OriginEnv = {
  APP_ORIGIN_SOURCE?: string;
  ADMIN_DOMAIN?: string;
  TENANT_BASE_DOMAIN?: string;
  AUTH_PUBLIC_BASE_URL?: string;
  PROXY_BASE_URL?: string;
  TAKOS_AGENT_CONTROL_RPC_BASE_URL?: string;
  HOSTNAME_ROUTING?: KvStoreBinding;
};

/**
 * The other keys in `HOSTNAME_ROUTING` are hostnames. A hostname cannot contain
 * a slash, so this key never collides with one.
 */
export const PINNED_ORIGIN_KEY = "__takos/public-origin/v1";

/** Spare the KV lookup on later events of the same isolate. */
const pinnedOrigins = new WeakMap<KvStoreBinding, string>();

export function resolveWorkerEndpointOrigin(
  url: URL,
): { origin: string; hostname: string } | null {
  if (
    url.protocol !== "https:" ||
    url.username !== "" ||
    url.password !== "" ||
    url.port !== "" ||
    !url.hostname
  ) {
    return null;
  }
  const hostname = url.hostname.toLowerCase();
  if (hostname === "workers.dev" || hostname.endsWith(".workers.dev")) {
    return null;
  }
  return { origin: url.origin, hostname };
}

/** Fill the address variables that the deployment left empty. */
export function withWorkerEndpointOriginEnv<T extends OriginEnv>(
  env: T,
  url: URL,
): T {
  if (env.APP_ORIGIN_SOURCE !== "worker_endpoint") return env;
  const endpoint = resolveWorkerEndpointOrigin(url);
  if (!endpoint) return env;
  const derived = {
    ADMIN_DOMAIN: endpoint.hostname,
    TENANT_BASE_DOMAIN: endpoint.hostname,
    AUTH_PUBLIC_BASE_URL: endpoint.origin,
    PROXY_BASE_URL: endpoint.origin,
    TAKOS_AGENT_CONTROL_RPC_BASE_URL: endpoint.origin,
  };
  const missing = Object.entries(derived).filter(([name]) => {
    const value = env[name as keyof typeof derived];
    return typeof value !== "string" || value.trim().length === 0;
  });
  return missing.length === 0
    ? env
    : { ...env, ...Object.fromEntries(missing) };
}

/**
 * A public DNS name: it has a dot and its last label starts with a letter.
 * This refuses `internal`, `control-web`, `localhost` and IP addresses, which
 * internal callers use and no Host assigns.
 */
function isPublicDnsName(hostname: string): boolean {
  return /\.[a-z][a-z0-9-]*$/.test(hostname);
}

function resolvePinnableOrigin(url: URL): string | null {
  const endpoint = resolveWorkerEndpointOrigin(url);
  return endpoint && isPublicDnsName(endpoint.hostname)
    ? endpoint.origin
    : null;
}

async function readPinnedOrigin(kv: KvStoreBinding): Promise<string | null> {
  const known = pinnedOrigins.get(kv);
  if (known) return known;
  const stored = await kv.get(PINNED_ORIGIN_KEY);
  const origin = stored ? resolvePinnableOrigin(new URL(stored)) : null;
  if (origin) pinnedOrigins.set(kv, origin);
  return origin;
}

/** Keep the address of this request for background work, unless one is kept. */
export async function pinWorkerEndpointOrigin(
  env: OriginEnv,
  url: URL,
): Promise<void> {
  const kv = env.HOSTNAME_ROUTING;
  if (env.APP_ORIGIN_SOURCE !== "worker_endpoint" || !kv) return;
  const origin = resolvePinnableOrigin(url);
  if (!origin) return;
  try {
    if (await readPinnedOrigin(kv)) return;
    await kv.put(PINNED_ORIGIN_KEY, origin);
    pinnedOrigins.set(kv, origin);
  } catch (error) {
    // The next request tries again. The request itself does not need this.
    logWarn("Could not keep the public origin for background work", {
      module: "worker_endpoint_origin",
      error: String(error),
    });
  }
}

/**
 * Env for queue and cron work. Without a kept address the work still runs:
 * most of it needs none, and the parts that do report the missing origin.
 */
export async function withPinnedWorkerEndpointOriginEnv<T extends OriginEnv>(
  env: T,
): Promise<T> {
  const kv = env.HOSTNAME_ROUTING;
  if (env.APP_ORIGIN_SOURCE !== "worker_endpoint" || !kv) return env;
  try {
    const origin = await readPinnedOrigin(kv);
    return origin ? withWorkerEndpointOriginEnv(env, new URL(origin)) : env;
  } catch (error) {
    logWarn("Could not read the public origin for background work", {
      module: "worker_endpoint_origin",
      error: String(error),
    });
    return env;
  }
}
