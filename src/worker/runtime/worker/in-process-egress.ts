// `TAKOS_EGRESS` for a Host that cannot bind a Worker to an entrypoint of
// itself, such as Edge Forms 2.0.0.
//
// The direct Cloudflare module binds `TAKOS_EGRESS` to `TakosEgressEntrypoint`
// of this same Worker: the same code with the same environment and secrets.
// That binding is a route to the guarded handler and not a credential
// boundary, so a call inside the process gives the same protection. A second
// Worker would be weaker: every Edge Worker has a public address, and there
// the handler would be a proxy open to everyone.
//
// The object lives only in `env`. No HTTP route and no exported entrypoint
// leads to it, so only code that already holds `env` can use it.
import type { FetchBinding } from "../../shared/types/env.ts";
import type { WorkerEnv } from "./env.ts";

type EgressEnv = Omit<WorkerEnv, "TAKOS_EGRESS"> & {
  TAKOS_EGRESS?: FetchBinding | WorkerEnv["TAKOS_EGRESS"];
};

/**
 * Without this flag `fetch` may go straight to the origin server of our own
 * zone, past the public front door, which the handler cannot see or refuse.
 */
function fetchIsStrictlyPublic(): boolean {
  const { Cloudflare } = globalThis as {
    Cloudflare?: { compatibilityFlags?: Record<string, boolean> };
  };
  return Cloudflare?.compatibilityFlags?.global_fetch_strictly_public === true;
}

/**
 * Add `TAKOS_EGRESS` unless the Host bound one. When `fetch` is not limited to
 * public routes nothing is added, and every caller fails closed.
 */
export function withInProcessEgress<T extends object>(env: T): T {
  const bindings = env as T & EgressEnv;
  if (bindings.TAKOS_EGRESS || !fetchIsStrictlyPublic()) return env;
  const egress: FetchBinding = {
    fetch: (input, init) => callEgress(bindings, new Request(input, init)),
  };
  return { ...env, TAKOS_EGRESS: egress };
}

/** Do what the platform does between the two ends of a service binding. */
async function callEgress(env: EgressEnv, call: Request): Promise<Response> {
  // The handler limits a request body by its Content-Length. The platform sets
  // that header on a service-binding call, but not on a local Request.
  const headers = new Headers(call.headers);
  const body = call.body === null ? null : await call.arrayBuffer();
  if (body !== null) headers.set("Content-Length", String(body.byteLength));
  const request = new Request(call.url, { method: call.method, headers, body });

  const { default: egress } = await import("./egress.ts");

  // An abort must end the call at once, in whatever step the handler is.
  const { signal } = call;
  signal.throwIfAborted();
  const aborted = new Promise<never>((_resolve, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason), {
      once: true,
    });
  });
  return await Promise.race([egress.fetch(request, env, signal), aborted]);
}
