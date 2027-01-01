// What a service binding does for its caller and the in-process route must do
// itself. `src/worker/__tests__/edge-egress.test.ts` runs the whole Worker.
import { afterEach, beforeEach, expect, test } from "bun:test";

import type { FetchBinding } from "../../../shared/types/env.ts";
import { withInProcessEgress } from "../in-process-egress.ts";

const runtime = globalThis as { Cloudflare?: unknown };
const networkFetch = globalThis.fetch;
const TARGET = "https://api.example.com/items";

let upstream: (request: Request) => Promise<Response>;
let reached: string[] = [];

beforeEach(() => {
  runtime.Cloudflare = {
    compatibilityFlags: { global_fetch_strictly_public: true },
  };
  reached = [];
  upstream = async () => new Response("ok");
  globalThis.fetch = (async (input: string, init?: RequestInit) => {
    const request = new Request(input, init);
    if (new URL(request.url).hostname === "cloudflare-dns.com") {
      return Response.json({
        Status: 0,
        Answer: [{ type: 1, data: "93.184.216.34" }],
      });
    }
    reached.push(request.url);
    return await upstream(request);
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = networkFetch;
  delete runtime.Cloudflare;
});

const RATE_LIMITER_DO = {
  idFromName: (name: string) => name,
  get: () => ({ fetch: async () => Response.json({ allowed: true }) }),
};
const egressOf = (env: object) =>
  (withInProcessEgress(env) as { TAKOS_EGRESS?: FetchBinding }).TAKOS_EGRESS;

test("a service binding of the Host stays in place", () => {
  const bound: FetchBinding = { fetch: async () => new Response("bound") };
  expect(egressOf({ RATE_LIMITER_DO, TAKOS_EGRESS: bound })).toBe(bound);
});

test("nothing is added where fetch is not limited to public routes", () => {
  for (const flags of [undefined, {}, { compatibilityFlags: {} }]) {
    runtime.Cloudflare = flags;
    expect(egressOf({ RATE_LIMITER_DO })).toBeUndefined();
  }
});

test("without a rate limiter no request leaves", async () => {
  const response = await egressOf({})!.fetch(TARGET);
  expect(response.status).toBe(503);
  expect(reached).toEqual([]);
});

test("a request body over 10 MiB is refused", async () => {
  const egress = egressOf({ RATE_LIMITER_DO })!;
  const limit = 10 * 1024 * 1024;
  const post = async (bytes: number) =>
    (await egress.fetch(TARGET, { method: "POST", body: "x".repeat(bytes) }))
      .status;
  expect(await post(limit)).toBe(200);
  expect(await post(limit + 1)).toBe(413);
  expect(reached).toHaveLength(1);
});

test("the upstream request ends with the caller", async () => {
  const caller = new AbortController();
  const ended = Promise.withResolvers<void>();
  upstream = async (request) => {
    request.signal.addEventListener("abort", () => ended.resolve());
    caller.abort(new Error("run cancelled"));
    return await new Promise<Response>(() => {});
  };
  // Not `expect().rejects`: it blocks the event loop, so a call that never
  // ends would stop the test run instead of failing this test.
  const failure = await egressOf({ RATE_LIMITER_DO })!
    .fetch(TARGET, { signal: caller.signal })
    .then(() => null, (error: unknown) => error);
  expect(failure).toEqual(new Error("run cancelled"));
  await ended.promise;
}, 5_000);
