import { test } from "bun:test";
import { Hono } from "hono";
import { assertEquals } from "@takos/test/assert";
import { assertSpyCalls, spy } from "@takos/test/mock";
import { isAppError } from "@takos/worker-platform-utils/errors";

import type { Env, User } from "../../../shared/types/index.ts";
import { SESSION_COOKIE_NAME } from "../../../application/services/identity/session.ts";
import { oauthAuthDeps } from "../../middleware/oauth-auth.ts";
import { type ApiVariables, createApiRouter } from "../api.ts";

type TestEnv = { Bindings: Env; Variables: ApiVariables };
type ApiRequireAuth = Parameters<typeof createApiRouter>[0]["requireAuth"];
type ExecutionContext = Parameters<Hono<TestEnv>["fetch"]>[2];

class MockD1PreparedStatement {
  bind(..._values: unknown[]): MockD1PreparedStatement {
    return this;
  }

  async first<T = unknown>(_column?: string): Promise<T | null> {
    return null;
  }

  async all<T = unknown>(): Promise<{
    results: T[];
    success: boolean;
    meta: Record<string, unknown>;
  }> {
    return { results: [], success: true, meta: {} };
  }

  async run(): Promise<{
    success: boolean;
    meta: { changes: number; last_row_id: number; duration: number };
  }> {
    return { success: true, meta: { changes: 0, last_row_id: 0, duration: 0 } };
  }

  async raw<T = unknown[]>(): Promise<T[]> {
    return [];
  }
}

class MockSqlDatabase {
  prepare(_query: string): MockD1PreparedStatement {
    return new MockD1PreparedStatement();
  }

  exec(_query: string): Promise<{ count: number; duration: number }> {
    return Promise.resolve({ count: 0, duration: 0 });
  }

  batch<T>(statements: MockD1PreparedStatement[]): Promise<T[]> {
    return Promise.all(
      statements.map((statement) => statement.run()),
    ) as Promise<T[]>;
  }

  withSession() {
    return {
      prepare: (_query: string) => new MockD1PreparedStatement(),
      batch: <T>(statements: MockD1PreparedStatement[]) =>
        this.batch<T>(statements),
      getBookmark: () => null,
    };
  }

  dump(): Promise<ArrayBuffer> {
    return Promise.resolve(new ArrayBuffer(0));
  }
}

function createSessionStore() {
  return {
    idFromName: (name: string) => name,
    get: (_id: string) => ({
      fetch: async () =>
        new Response(JSON.stringify({ session: null }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    }),
  };
}

function createEnv(): Env {
  const db = new MockSqlDatabase();
  return {
    DB: db,
    OIDC_ISSUER_URL: "https://accounts.test",
    PLATFORM: {
      config: {
        adminDomain: "takos.jp",
        platformPublicKey: "test-key",
      },
      services: {
        sql: { binding: db },
        notifications: { sessionStore: createSessionStore() },
      },
    },
  } as unknown as Env;
}

const resolvedUser: User = {
  id: "user-1",
  email: "user1@example.com",
  name: "User1",
  username: "user1",
  bio: null,
  picture: null,
  trust_tier: "normal",
  setup_completed: true,
  created_at: "2026-02-13T00:00:00.000Z",
  updated_at: "2026-02-13T00:00:00.000Z",
};

const originalOauthAuthDeps = { ...oauthAuthDeps };
const SESSION_ID = "session_1234567890";

function installAppErrorHandler(app: Hono<TestEnv>) {
  app.onError((error, c) => {
    if (isAppError(error)) {
      return c.json(
        error.toResponse(),
        error.statusCode as
          | 400
          | 401
          | 403
          | 404
          | 409
          | 410
          | 422
          | 429
          | 500
          | 501
          | 502
          | 503
          | 504,
      );
    }
    throw error;
  });
}

const defaultRequireAuth: ApiRequireAuth = async (_c, _next) => {
  throw new Error("generic requireAuth should not handle scoped bearer routes");
};

function createApp(requireAuth: ApiRequireAuth = defaultRequireAuth) {
  const app = new Hono<TestEnv>();
  installAppErrorHandler(app);
  app.route(
    "/api",
    createApiRouter({
      requireAuth,
      optionalAuth: async (_c, next) => {
        await next();
      },
    }),
  );
  return app;
}

function restoreOauthAuthDeps() {
  Object.assign(oauthAuthDeps, originalOauthAuthDeps);
}

test("protected API denies Accounts bearer tokens missing the route family read scope", async () => {
  const resolveSelfIssuedBearerSpy = spy(async () => ({
    kind: "ok" as const,
    user: resolvedUser,
    userId: "user-1",
    subject: "acct_subject",
    scopes: ["profile"],
  }));
  oauthAuthDeps.resolveSelfIssuedBearer =
    resolveSelfIssuedBearerSpy as typeof oauthAuthDeps.resolveSelfIssuedBearer;

  try {
    const response = await createApp().fetch(
      new Request("https://takos.jp/api/%74hreads", {
        headers: { Authorization: "Bearer takpat_limited" },
      }),
      createEnv(),
      {} as ExecutionContext,
    );

    assertEquals(response.status, 403);
    assertEquals(await response.json(), {
      error: {
        code: "FORBIDDEN",
        message: "Required scopes: threads:read",
      },
    });
    assertSpyCalls(resolveSelfIssuedBearerSpy, 1);
  } finally {
    restoreOauthAuthDeps();
  }
});

test("MCP management mutations require mcp:manage rather than mcp:invoke", async () => {
  oauthAuthDeps.resolveSelfIssuedBearer = spy(async () => ({
    kind: "ok" as const,
    user: resolvedUser,
    userId: "user-1",
    subject: "acct_subject",
    scopes: ["mcp:invoke"],
  })) as typeof oauthAuthDeps.resolveSelfIssuedBearer;

  try {
    const response = await createApp().fetch(
      new Request(
        "https://takos.jp/api/mcp/registry-sources?workspaceId=workspace_1",
        {
          method: "POST",
          headers: {
            Authorization: "Bearer takpat_invoke_only",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            name: "Registry",
            base_url: "https://registry.example",
          }),
        },
      ),
      createEnv(),
      {} as ExecutionContext,
    );
    assertEquals(response.status, 403);
    assertEquals(await response.json(), {
      error: {
        code: "FORBIDDEN",
        message: "Required scopes: mcp:manage",
      },
    });
  } finally {
    restoreOauthAuthDeps();
  }
});

test("MCP discovery requires mcp:invoke rather than management authority", async () => {
  oauthAuthDeps.resolveSelfIssuedBearer = spy(async () => ({
    kind: "ok" as const,
    user: resolvedUser,
    userId: "user-1",
    subject: "acct_subject",
    scopes: ["mcp:manage"],
  })) as typeof oauthAuthDeps.resolveSelfIssuedBearer;

  try {
    const response = await createApp().fetch(
      new Request(
        "https://takos.jp/api/mcp/search?workspaceId=workspace_1&q=docs",
        { headers: { Authorization: "Bearer takpat_manage_only" } },
      ),
      createEnv(),
      {} as ExecutionContext,
    );
    assertEquals(response.status, 403);
    assertEquals(await response.json(), {
      error: {
        code: "FORBIDDEN",
        message: "Required scopes: mcp:invoke",
      },
    });
  } finally {
    restoreOauthAuthDeps();
  }
});

test("protected API does not treat tak_oat as scoped API auth", async () => {
  const requireAuthSpy = spy(
    async (
      c: Parameters<ApiRequireAuth>[0],
      _next: Parameters<ApiRequireAuth>[1],
    ) =>
      c.json(
        {
          error: { code: "UNAUTHORIZED", message: "Authentication required" },
        },
        401,
      ),
  );

  const response = await createApp(requireAuthSpy).fetch(
    new Request("https://takos.jp/api/threads", {
      headers: { Authorization: "Bearer tak_oat_header.payload.signature" },
    }),
    createEnv(),
    {} as ExecutionContext,
  );

  assertEquals(response.status, 401);
  assertEquals(await response.json(), {
    error: {
      code: "UNAUTHORIZED",
      message: "Authentication required",
    },
  });
  assertSpyCalls(requireAuthSpy, 1);
});

test("protected API does not treat legacy tak_pat as scoped API auth", async () => {
  const requireAuthSpy = spy(
    async (
      c: Parameters<ApiRequireAuth>[0],
      _next: Parameters<ApiRequireAuth>[1],
    ) =>
      c.json(
        {
          error: { code: "UNAUTHORIZED", message: "Authentication required" },
        },
        401,
      ),
  );

  const response = await createApp(requireAuthSpy).fetch(
    new Request("https://takos.jp/api/threads", {
      headers: { Authorization: "Bearer tak_pat_header.payload.signature" },
    }),
    createEnv(),
    {} as ExecutionContext,
  );

  assertEquals(response.status, 401);
  assertEquals(await response.json(), {
    error: {
      code: "UNAUTHORIZED",
      message: "Authentication required",
    },
  });
  assertSpyCalls(requireAuthSpy, 1);
});

test("protected API allows Accounts bearer tokens with the route family scope", async () => {
  oauthAuthDeps.resolveSelfIssuedBearer = spy(async () => ({
    kind: "ok" as const,
    user: resolvedUser,
    userId: "user-1",
    subject: "acct_subject",
    scopes: ["profile"],
  })) as typeof oauthAuthDeps.resolveSelfIssuedBearer;
  oauthAuthDeps.getCachedUser = spy(
    async () => resolvedUser,
  ) as typeof oauthAuthDeps.getCachedUser;

  try {
    const response = await createApp().fetch(
      new Request("https://takos.jp/api/me", {
        headers: { Authorization: "Bearer takpat_profile" },
      }),
      createEnv(),
      {} as ExecutionContext,
    );

    assertEquals(response.status, 200);
    const body = (await response.json()) as { username: string };
    assertEquals(body.username, "user1");
  } finally {
    restoreOauthAuthDeps();
  }
});

test("billing API is not mounted before PAT scope checks", async () => {
  const resolveSelfIssuedBearerSpy = spy(async () => ({
    kind: "ok" as const,
    user: resolvedUser,
    userId: "user-1",
    subject: "acct_subject",
    scopes: ["profile"],
  }));
  oauthAuthDeps.resolveSelfIssuedBearer =
    resolveSelfIssuedBearerSpy as typeof oauthAuthDeps.resolveSelfIssuedBearer;

  try {
    const response = await createApp().fetch(
      new Request("https://takos.jp/api/billing", {
        headers: { Authorization: "Bearer takpat_limited" },
      }),
      createEnv(),
      {} as ExecutionContext,
    );

    assertEquals(response.status, 404);
    assertEquals(response.headers.get("location"), null);
    assertSpyCalls(resolveSelfIssuedBearerSpy, 0);
  } finally {
    restoreOauthAuthDeps();
  }
});

test("publications API is not mounted before PAT scope checks", async () => {
  const resolveSelfIssuedBearerSpy = spy(async () => ({
    kind: "ok" as const,
    user: resolvedUser,
    userId: "user-1",
    subject: "acct_subject",
    scopes: ["profile"],
  }));
  oauthAuthDeps.resolveSelfIssuedBearer =
    resolveSelfIssuedBearerSpy as typeof oauthAuthDeps.resolveSelfIssuedBearer;

  try {
    const response = await createApp().fetch(
      new Request("https://takos.jp/api/publications", {
        headers: { Authorization: "Bearer takpat_limited" },
      }),
      createEnv(),
      {} as ExecutionContext,
    );

    assertEquals(response.status, 404);
    assertEquals(response.headers.get("location"), null);
    assertSpyCalls(resolveSelfIssuedBearerSpy, 0);
  } finally {
    restoreOauthAuthDeps();
  }
});

test("dead space lifecycle events API is not mounted", async () => {
  const resolveSelfIssuedBearerSpy = spy(async () => ({
    kind: "ok" as const,
    user: resolvedUser,
    userId: "user-1",
    subject: "acct_subject",
    scopes: ["profile"],
  }));
  oauthAuthDeps.resolveSelfIssuedBearer =
    resolveSelfIssuedBearerSpy as typeof oauthAuthDeps.resolveSelfIssuedBearer;

  try {
    const response = await createApp().fetch(
      new Request("https://takos.jp/api/events", {
        headers: { Authorization: "Bearer takpat_profile" },
      }),
      createEnv(),
      {} as ExecutionContext,
    );

    assertEquals(response.status, 404);
    assertEquals(response.headers.get("location"), null);
    assertSpyCalls(resolveSelfIssuedBearerSpy, 0);
  } finally {
    restoreOauthAuthDeps();
  }
});

test("billing API is not mounted before retired bearer auth fallback", async () => {
  const requireAuthSpy = spy(
    async (
      c: Parameters<ApiRequireAuth>[0],
      _next: Parameters<ApiRequireAuth>[1],
    ) => c.json({ ok: true }, 299 as never),
  );
  try {
    const response = await createApp(requireAuthSpy).fetch(
      new Request("https://takos.jp/api/billing/portal", {
        method: "POST",
        headers: { Authorization: "Bearer tak_oat_header.payload.signature" },
      }),
      createEnv(),
      {} as ExecutionContext,
    );

    assertEquals(response.status, 404);
    assertEquals(response.headers.get("location"), null);
    assertSpyCalls(requireAuthSpy, 0);
  } finally {
    restoreOauthAuthDeps();
  }
});

test("billing API is not mounted before browser auth fallback", async () => {
  const resolveSelfIssuedBearerSpy = spy(oauthAuthDeps.resolveSelfIssuedBearer);
  oauthAuthDeps.resolveSelfIssuedBearer =
    resolveSelfIssuedBearerSpy as typeof oauthAuthDeps.resolveSelfIssuedBearer;
  const requireAuthSpy = spy(
    async (
      c: Parameters<ApiRequireAuth>[0],
      _next: Parameters<ApiRequireAuth>[1],
    ) => c.json({ ok: true }, 299 as never),
  );

  try {
    const response = await createApp(requireAuthSpy).fetch(
      new Request("https://takos.jp/api/billing", {
        headers: { Cookie: `${SESSION_COOKIE_NAME}=${SESSION_ID}` },
      }),
      createEnv(),
      {} as ExecutionContext,
    );

    assertEquals(response.status, 404);
    assertEquals(response.headers.get("location"), null);
    assertSpyCalls(requireAuthSpy, 0);
    assertSpyCalls(resolveSelfIssuedBearerSpy, 0);
  } finally {
    restoreOauthAuthDeps();
  }
});

test("protected API keeps browser sessions at full access without token scopes", async () => {
  const resolveSelfIssuedBearerSpy = spy(oauthAuthDeps.resolveSelfIssuedBearer);
  oauthAuthDeps.resolveSelfIssuedBearer =
    resolveSelfIssuedBearerSpy as typeof oauthAuthDeps.resolveSelfIssuedBearer;
  try {
    const response = await createApp(async (c, next) => {
      assertEquals(
        c.req.header("Cookie"),
        `${SESSION_COOKIE_NAME}=${SESSION_ID}`,
      );
      c.set("user", resolvedUser);
      await next();
    }).fetch(
      new Request("https://takos.jp/api/me", {
        headers: { Cookie: `${SESSION_COOKIE_NAME}=${SESSION_ID}` },
      }),
      createEnv(),
      {} as ExecutionContext,
    );

    assertEquals(response.status, 200);
    const body = (await response.json()) as { username: string };
    assertEquals(body.username, "user1");
    assertSpyCalls(resolveSelfIssuedBearerSpy, 0);
  } finally {
    restoreOauthAuthDeps();
  }
});

test("percent-encoded API paths cannot bypass OAuth bearer scope enforcement", async () => {
  oauthAuthDeps.resolveSelfIssuedBearer = spy(async () => ({
    kind: "ok" as const,
    user: resolvedUser,
    userId: "user-1",
    subject: "acct_subject",
    scopes: ["memories:read"],
  })) as typeof oauthAuthDeps.resolveSelfIssuedBearer;
  oauthAuthDeps.getCachedUser = spy(
    async () => resolvedUser,
  ) as typeof oauthAuthDeps.getCachedUser;

  try {
    const cases: Array<{
      method: string;
      url: string;
      expectedScope: string;
    }> = [
      {
        method: "GET",
        url: "https://takos.jp/api/%6de/settings",
        expectedScope: "profile",
      },
      {
        method: "GET",
        url: "https://takos.jp/api/%74hreads",
        expectedScope: "threads:read",
      },
      {
        method: "POST",
        url: "https://takos.jp/api/%73paces/me/capsules/git-url/plan",
        expectedScope: "capsules:write",
      },
      {
        method: "POST",
        url: "https://takos.jp/api/%6dcp/servers",
        expectedScope: "mcp:manage",
      },
    ];

    for (const tc of cases) {
      const response = await createApp().fetch(
        new Request(tc.url, {
          method: tc.method,
          headers: { Authorization: "Bearer takpat_memories_only" },
        }),
        createEnv(),
        {} as ExecutionContext,
      );
      assertEquals(response.status, 403);
      assertEquals(await response.json(), {
        error: {
          code: "FORBIDDEN",
          message: `Required scopes: ${tc.expectedScope}`,
        },
      });
    }
  } finally {
    restoreOauthAuthDeps();
  }
});

test("thread-scoped run endpoints enforce runs:read and runs:write rather than threads:* scopes", async () => {
  oauthAuthDeps.resolveSelfIssuedBearer = spy(async () => ({
    kind: "ok" as const,
    user: resolvedUser,
    userId: "user-1",
    subject: "acct_subject",
    scopes: ["threads:read", "threads:write"],
  })) as typeof oauthAuthDeps.resolveSelfIssuedBearer;
  oauthAuthDeps.getCachedUser = spy(
    async () => resolvedUser,
  ) as typeof oauthAuthDeps.getCachedUser;

  try {
    const postRuns = await createApp().fetch(
      new Request("https://takos.jp/api/threads/thread_1/runs", {
        method: "POST",
        headers: {
          Authorization: "Bearer takpat_threads_only",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({}),
      }),
      createEnv(),
      {} as ExecutionContext,
    );
    assertEquals(postRuns.status, 403);
    assertEquals(await postRuns.json(), {
      error: {
        code: "FORBIDDEN",
        message: "Required scopes: runs:write",
      },
    });

    const getRuns = await createApp().fetch(
      new Request("https://takos.jp/api/threads/thread_1/runs", {
        method: "GET",
        headers: { Authorization: "Bearer takpat_threads_only" },
      }),
      createEnv(),
      {} as ExecutionContext,
    );
    assertEquals(getRuns.status, 403);
    assertEquals(await getRuns.json(), {
      error: {
        code: "FORBIDDEN",
        message: "Required scopes: runs:read",
      },
    });

    // Encoded variant must also require runs:write.
    const encodedPostRuns = await createApp().fetch(
      new Request("https://takos.jp/api/threads/thread_1/%72uns", {
        method: "POST",
        headers: {
          Authorization: "Bearer takpat_threads_only",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({}),
      }),
      createEnv(),
      {} as ExecutionContext,
    );
    assertEquals(encodedPostRuns.status, 403);
    assertEquals(await encodedPostRuns.json(), {
      error: {
        code: "FORBIDDEN",
        message: "Required scopes: runs:write",
      },
    });
  } finally {
    restoreOauthAuthDeps();
  }
});

test("capsule endpoints require capsules:read / capsules:write rather than spaces:* and /runtime/capabilities requires spaces:read", async () => {
  oauthAuthDeps.resolveSelfIssuedBearer = spy(async () => ({
    kind: "ok" as const,
    user: resolvedUser,
    userId: "user-1",
    subject: "acct_subject",
    scopes: ["spaces:read", "spaces:write"],
  })) as typeof oauthAuthDeps.resolveSelfIssuedBearer;
  oauthAuthDeps.getCachedUser = spy(
    async () => resolvedUser,
  ) as typeof oauthAuthDeps.getCachedUser;

  try {
    const getCapsules = await createApp().fetch(
      new Request("https://takos.jp/api/spaces/me/capsules", {
        method: "GET",
        headers: { Authorization: "Bearer takpat_spaces_only" },
      }),
      createEnv(),
      {} as ExecutionContext,
    );
    assertEquals(getCapsules.status, 403);
    assertEquals(await getCapsules.json(), {
      error: {
        code: "FORBIDDEN",
        message: "Required scopes: capsules:read",
      },
    });

    const postCapsulePlan = await createApp().fetch(
      new Request("https://takos.jp/api/spaces/me/capsules/git-url/plan", {
        method: "POST",
        headers: {
          Authorization: "Bearer takpat_spaces_only",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          git_url: "https://github.com/acme/app.git",
          ref: "v1",
        }),
      }),
      createEnv(),
      {} as ExecutionContext,
    );
    assertEquals(postCapsulePlan.status, 403);
    assertEquals(await postCapsulePlan.json(), {
      error: {
        code: "FORBIDDEN",
        message: "Required scopes: capsules:write",
      },
    });

    // Positive control: spaces:read accesses /api/runtime/capabilities.
    const runtimeCapsOk = await createApp().fetch(
      new Request("https://takos.jp/api/runtime/capabilities", {
        method: "GET",
        headers: { Authorization: "Bearer takpat_spaces_only" },
      }),
      createEnv(),
      {} as ExecutionContext,
    );
    assertEquals(runtimeCapsOk.status, 200);

    // Negative control: memories:read is rejected on /api/runtime/capabilities.
    oauthAuthDeps.resolveSelfIssuedBearer = spy(async () => ({
      kind: "ok" as const,
      user: resolvedUser,
      userId: "user-1",
      subject: "acct_subject",
      scopes: ["memories:read"],
    })) as typeof oauthAuthDeps.resolveSelfIssuedBearer;
    const runtimeCapsDenied = await createApp().fetch(
      new Request("https://takos.jp/api/runtime/capabilities", {
        method: "GET",
        headers: { Authorization: "Bearer takpat_memories_only" },
      }),
      createEnv(),
      {} as ExecutionContext,
    );
    assertEquals(runtimeCapsDenied.status, 403);
    assertEquals(await runtimeCapsDenied.json(), {
      error: {
        code: "FORBIDDEN",
        message: "Required scopes: spaces:read",
      },
    });
  } finally {
    restoreOauthAuthDeps();
  }
});

// Every handler mounted under /me, /auth and /notifications, with the scope a
// bearer token needs. `null` means browser session only. A new route in these
// families must be added here and to the router policy; until then it is denied.
const ACCOUNT_ROUTE_POLICY: Record<string, string | null> = {
  "GET /me": "profile",
  "GET /me/settings": "profile",
  "PATCH /me/settings": null,
  "GET /me/personal-space": "spaces:read",
  "GET /me/privacy": null,
  "GET /me/privacy/access": null,
  "GET /me/privacy/export": null,
  "POST /me/privacy/deletion-requests": null,
  "GET /auth/me": "profile",
  "PATCH /auth/profile": null,
  "POST /auth/logout": null,
  "GET /notifications": "spaces:read",
  "GET /notifications/unread-count": "spaces:read",
  "GET /notifications/preferences": "spaces:read",
  "GET /notifications/settings": "spaces:read",
  "GET /notifications/ws": "spaces:read",
  "GET /notifications/sse": "spaces:read",
  "POST /notifications/pushers": "spaces:write",
  "DELETE /notifications/pushers": "spaces:write",
  "PATCH /notifications/read-all": "spaces:write",
  "PATCH /notifications/:id/read": "spaces:write",
  "PATCH /notifications/preferences": "spaces:write",
  "PATCH /notifications/settings": "spaces:write",
};

const SESSION_ONLY_MESSAGE = "Route is not authorized for bearer token access";

/** Returns the 403 message, or null when the request got past authorization. */
async function bearerDenial(
  scopes: string[],
  method: string,
  path: string,
): Promise<string | null> {
  oauthAuthDeps.resolveSelfIssuedBearer = (async () => ({
    kind: "ok" as const,
    user: resolvedUser,
    userId: "user-1",
    subject: "acct_subject",
    scopes,
  })) as typeof oauthAuthDeps.resolveSelfIssuedBearer;
  oauthAuthDeps.getCachedUser = (
    async () => resolvedUser
  ) as typeof oauthAuthDeps.getCachedUser;
  try {
    const hasBody = method !== "GET" && method !== "HEAD";
    let response: Response;
    try {
      response = await createApp().fetch(
        new Request(`https://takos.jp/api${path}`, {
          method,
          headers: {
            Authorization: "Bearer takpat_account_routes",
            ...(hasBody ? { "Content-Type": "application/json" } : {}),
          },
          ...(hasBody ? { body: "{}" } : {}),
        }),
        createEnv(),
        {} as ExecutionContext,
      );
    } catch {
      // The handler ran and hit the empty mock database.
      return null;
    }
    if (response.status !== 403) return null;
    // A HEAD response has no body to read.
    if (method === "HEAD") return SESSION_ONLY_MESSAGE;
    return ((await response.json()) as { error: { message: string } }).error
      .message;
  } finally {
    restoreOauthAuthDeps();
  }
}

test("account and notification routes all have an explicit bearer policy", () => {
  const router = createApiRouter({
    requireAuth: defaultRequireAuth,
    optionalAuth: defaultRequireAuth,
  });
  const mounted = new Set(
    router.routes
      .filter((route) =>
        route.method !== "ALL" &&
        /^\/(?:me|auth|notifications)(?:\/|$)/.test(route.path)
      )
      .map((route) => `${route.method} ${route.path.replace(/\/$/, "")}`),
  );
  assertEquals(
    [...mounted].sort(),
    Object.keys(ACCOUNT_ROUTE_POLICY).sort(),
  );
});

test("identity-only and read-only bearers cannot write or export account data", async () => {
  const tokens: Array<{ scopes: string[]; grants: string[] }> = [
    { scopes: ["profile"], grants: ["profile"] },
    { scopes: ["read"], grants: ["profile", "spaces:read"] },
    { scopes: ["write"], grants: ["profile", "spaces:read", "spaces:write"] },
    { scopes: ["admin"], grants: ["profile", "spaces:read", "spaces:write"] },
    // Scopes requested by the Takos mobile app.
    {
      scopes: [
        "openid", "profile", "email", "offline_access", "capsules:read",
        "capsules:write", "spaces:read", "spaces:write", "threads:read",
        "threads:write", "runs:read", "runs:write", "agents:execute",
        "memories:read", "memories:write",
      ],
      grants: ["profile", "spaces:read", "spaces:write"],
    },
    { scopes: ["threads:read", "threads:write"], grants: [] },
  ];
  const wrong: string[] = [];
  for (const token of tokens) {
    for (const [route, scope] of Object.entries(ACCOUNT_ROUTE_POLICY)) {
      const [method, path] = route.split(" ") as [string, string];
      const actual = await bearerDenial(
        token.scopes,
        method,
        path.replace(":id", "notification_1"),
      );
      const expected = scope === null
        ? SESSION_ONLY_MESSAGE
        : token.grants.includes(scope)
        ? null
        : `Required scopes: ${scope}`;
      if (actual !== expected) {
        wrong.push(`[${token.scopes.join(" ")}] ${route}: ${actual}`);
      }
    }
  }
  assertEquals(wrong, []);
});

test("unlisted account methods, paths and encodings are denied to bearers", async () => {
  for (
    const [method, path] of [
      ["GET", "/%6de/privacy/export"],
      ["GET", "/me/privacy/%65xport"],
      ["POST", "/%6de/privacy/deletion-requests"],
      ["GET", "/me/privacy/"],
      ["HEAD", "/me/privacy/export"],
      ["DELETE", "/me"],
      ["PUT", "/me/settings"],
      ["GET", "/me/future-route"],
      ["POST", "/auth/setup-password"],
      ["POST", "/notifications"],
      ["DELETE", "/notifications/notification_1"],
      ["GET", "/notifications/notification_1/read/extra"],
    ] as const
  ) {
    assertEquals(
      await bearerDenial(["admin"], method, path) ??
        `${method} ${path} was authorized`,
      SESSION_ONLY_MESSAGE,
    );
  }
});

test("browser sessions keep the session-only account routes", async () => {
  for (const [route, scope] of Object.entries(ACCOUNT_ROUTE_POLICY)) {
    if (scope !== null) continue;
    const [method, path] = route.split(" ") as [string, string];
    let authenticated = false;
    const hasBody = method !== "GET";
    const app = createApp(async (c, next) => {
      authenticated = true;
      c.set("user", resolvedUser);
      await next();
    });
    const status = await Promise.resolve(app.fetch(
      new Request(`https://takos.jp/api${path}`, {
        method,
        headers: {
          Cookie: `${SESSION_COOKIE_NAME}=${SESSION_ID}`,
          ...(hasBody ? { "Content-Type": "application/json" } : {}),
        },
        ...(hasBody ? { body: "{}" } : {}),
      }),
      createEnv(),
      {} as ExecutionContext,
    )).then((response) => response.status, () => 500);
    assertEquals(authenticated, true);
    assertEquals([401, 403].includes(status), false, `${route}: ${status}`);
  }
});
