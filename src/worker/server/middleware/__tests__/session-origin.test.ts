import { expect, test } from "bun:test";
import { Hono } from "hono";
import { protectSessionWrites, trustedSessionOrigin } from "../session-origin.ts";
import { SESSION_COOKIE_NAME } from "../../../application/services/identity/session.ts";
import type { Env } from "../../../shared/types/index.ts";
import { webApp } from "../../../web-core.ts";

const cookie = `${SESSION_COOKIE_NAME}=session_for_local_testing`;
const app = "https://workspace.example.test";
const config = { adminDomain: "workspace.example.test", environment: "production" };

test("the Web router checks browser writes before resolving or revoking a session", async () => {
  const env = { PLATFORM: { config, bindings: {}, services: {} } } as unknown as Env;
  for (const path of ["/api/spaces", "/api/auth/logout", "/auth/logout"]) {
    const result = await webApp.request(app + path, {
      method: "POST", headers: { Cookie: cookie, Origin: "https://other.example.test" },
    }, env);
    expect(result.status).toBe(403);
    expect(result.headers.has("set-cookie")).toBe(false);
    expect(await result.json()).toEqual({ error: { code: "FORBIDDEN", message: "Untrusted session origin" } });
  }
});

const source = (headers: Record<string, string>, options = config) =>
  trustedSessionOrigin(new Request(app + "/api/spaces", { method: "POST", headers }), options);

test("a cookie write requires the exact browser origin, including port", () => {
  expect(source({ Origin: app, "Sec-Fetch-Site": "same-origin" })).toBe(true);
  expect(source({ Origin: app + ":8443" })).toBe(false);
  expect(source({ Origin: app + "/" })).toBe(false);
  expect(source({ Origin: app + ".other.test" })).toBe(false);
  expect(source({ Origin: "null", Referer: app + "/home" })).toBe(false);
  expect(source({ Origin: app, "Sec-Fetch-Site": "cross-site" })).toBe(false);
  expect(source({ Origin: "https://other.example.test", "Sec-Fetch-Site": "same-site" })).toBe(false);
  expect(source({ Origin: "https://other.example.test", Referer: app })).toBe(false);
});

test("missing Origin requires a trusted Referer or same-origin Fetch Metadata", () => {
  expect(source({ Referer: app + "/spaces?view=recent" })).toBe(true);
  expect(source({ Referer: "https://other.example.test/" })).toBe(false);
  expect(source({ Referer: "malformed" })).toBe(false);
  expect(source({ "Sec-Fetch-Site": "same-origin" })).toBe(true);
  expect(source({ "Sec-Fetch-Site": "same-site" })).toBe(false);
  expect(source({ "Sec-Fetch-Site": "cross-site" })).toBe(false);
  expect(source({})).toBe(false);
});

test("the console origin is explicit and development loopback stays local", () => {
  const proxy = { ...config, adminDomain: "admin.example.test" };
  expect(source({ Origin: "https://admin.example.test" }, proxy)).toBe(true);
  expect(source({ Origin: "http://admin.example.test" }, proxy)).toBe(false);
  expect(source({ Origin: "http://localhost:5173" })).toBe(false);
  expect(source({ Origin: "http://localhost:5173" }, { ...config, environment: "development" })).toBe(true);
  expect(source({ Origin: "http://localhost:5173" }, { ...config, environment: "staging" })).toBe(false);
});

test("cookie writes and upgrades check the source while reads and bearer-only clients keep their routes", async () => {
  const router = new Hono<{ Bindings: Env }>();
  router.use("*", protectSessionWrites);
  router.all("*", c => c.text("handler"));
  const env = { PLATFORM: { config, bindings: {}, services: {} } } as unknown as Env;
  const call = (method: string, extra: Record<string, string> = {}) =>
    router.request(app + "/api/spaces", {
      method, headers: { Cookie: cookie, Origin: "https://other.example.test", ...extra },
    }, env);
  for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
    expect((await call(method)).status).toBe(403);
    expect((await call(method, { Origin: app })).status).toBe(200);
  }
  expect((await call("GET", { Upgrade: "websocket" })).status).toBe(403);
  expect((await call("GET", { Upgrade: "websocket", Origin: app })).status).toBe(200);
  for (const method of ["GET", "HEAD", "OPTIONS"]) {
    expect((await call(method)).status).toBe(200);
  }
  const noSource = await router.request(app + "/api/spaces", {
    method: "POST", headers: { Cookie: cookie },
  }, env);
  expect(noSource.status).toBe(403);
  const auth = { Authorization: "Bearer test" };
  expect((await call("POST", auth)).status).toBe(403);
  expect((await call("POST", { ...auth, Cookie: "unrelated=value" })).status).toBe(200);
});
