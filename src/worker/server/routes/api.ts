import { Hono, type MiddlewareHandler } from "hono";
import type { Env } from "../../shared/types/index.ts";
import type { ApiBearerScopeName } from "../../shared/types/api-scopes.ts";
import type { ApiVariables } from "../middleware/api-context.ts";
import { validateContentType } from "../middleware/content-type.ts";
import {
  generalApiBodyLimit,
  searchBodyLimit,
} from "../middleware/body-size.ts";
import { validateApiOpaqueRouteParams } from "../middleware/param-validation.ts";
import spaces from "./spaces/index.ts";
import threads from "./threads/routes.ts";
import runs from "./runs/routes.ts";
import search from "./search/index.ts";
import indexRoutes from "./index/routes.ts";
import memories from "./memories/index.ts";
import skills from "./skills/routes.ts";
import notifications from "./notifications/index.ts";
import { registerAppApiRoutes } from "./apps/index.ts";
import shortcuts, { shortcutGroupRoutes } from "./shortcuts/index.ts";
import me from "./me/index.ts";
import runtime from "./runtime.ts";
import setup from "./setup.ts";
import agentTasks from "./agent-tasks/index.ts";
import authApi from "./auth-api.ts";
import publicShare from "./public-share/index.ts";
import mcpRoutes from "./mcp/index.ts";
import capsulesRouter from "./capsules.ts";
import { createRunSseRouter } from "./runs/sse.ts";
import { createNotificationSseRouter } from "./notifications/index.ts";
import {
  extractBearerToken,
  isTakosumiAccountsBearerCandidate,
} from "../middleware/bearer-token-classification.ts";
import { requireAnyAuth } from "../middleware/oauth-auth.ts";
import { AuthorizationError } from "@takos/worker-platform-utils/errors";

export type { ApiVariables } from "../middleware/api-context.ts";

type ApiAuthMiddleware = MiddlewareHandler<{
  Bindings: Env;
  Variables: ApiVariables;
}>;

// ---------------------------------------------------------------------------
// Middleware ordering helpers
// ---------------------------------------------------------------------------

/**
 * Scope resolution treats unsafe methods as write operations.
 */
const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

function normalizeApiPath(pathname: string): string {
  if (pathname === "/api") return "/";
  if (pathname.startsWith("/api/")) return pathname.slice("/api".length);
  return pathname;
}

function pathMatches(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

function isSpaceScopedFamily(pathname: string, family: string): boolean {
  return new RegExp(`^/spaces/[^/]+/${family}(?:/|$)`).test(pathname);
}

function readWriteScope(
  c: Parameters<ApiAuthMiddleware>[0],
  readScope: ApiBearerScopeName,
  writeScope: ApiBearerScopeName,
): ApiBearerScopeName[] {
  return [
    WRITE_METHODS.has(c.req.method.toUpperCase()) ? writeScope : readScope,
  ];
}

/**
 * Bearer policy for account and notification routes. `profile` is an identity
 * scope that read-only tokens also carry, so it only opens the caller's own
 * profile. Workspace-derived data and its writes use the `spaces:*` scopes.
 * A method or path missing here (privacy, account settings, profile edits,
 * logout) is available to a browser session only.
 */
const ACCOUNT_ROUTE_SCOPES: ReadonlyMap<string, ApiBearerScopeName> = new Map([
  ["GET /me", "profile"],
  ["GET /me/settings", "profile"],
  // Creates the personal Workspace on first use, like GET /spaces/me.
  ["GET /me/personal-space", "spaces:read"],
  ["GET /auth/me", "profile"],
  ["GET /notifications", "spaces:read"],
  ["GET /notifications/unread-count", "spaces:read"],
  ["GET /notifications/preferences", "spaces:read"],
  ["GET /notifications/settings", "spaces:read"],
  ["GET /notifications/ws", "spaces:read"],
  ["GET /notifications/sse", "spaces:read"],
  ["POST /notifications/pushers", "spaces:write"],
  ["DELETE /notifications/pushers", "spaces:write"],
  ["PATCH /notifications/read-all", "spaces:write"],
  ["PATCH /notifications/:id/read", "spaces:write"],
  ["PATCH /notifications/preferences", "spaces:write"],
  ["PATCH /notifications/settings", "spaces:write"],
]);

type ApiRouteScopePolicy =
  | { kind: "scopes"; scopes: ApiBearerScopeName[] }
  | { kind: "route-scoped" }
  | { kind: "unmapped" };

function requiredApiScopesForRequest(
  c: Parameters<ApiAuthMiddleware>[0],
): ApiRouteScopePolicy {
  // Use Hono's decoded route path (`c.req.path`) so percent-encoded segments
  // like `/api/%6de/privacy/export` match the same route policy Hono dispatches.
  const pathname = normalizeApiPath(c.req.path);

  if (
    pathMatches(pathname, "/runs") ||
    pathMatches(pathname, "/artifacts") ||
    new RegExp("^/threads/[^/]+/runs(?:/|$)").test(pathname)
  ) {
    return {
      kind: "scopes",
      scopes: readWriteScope(c, "runs:read", "runs:write"),
    };
  }
  if (
    pathMatches(pathname, "/threads") ||
    isSpaceScopedFamily(pathname, "threads")
  ) {
    return {
      kind: "scopes",
      scopes: readWriteScope(c, "threads:read", "threads:write"),
    };
  }
  if (
    pathMatches(pathname, "/agent-tasks") ||
    isSpaceScopedFamily(pathname, "agent-tasks")
  ) {
    return { kind: "scopes", scopes: ["agents:execute"] };
  }
  if (
    pathMatches(pathname, "/memories") ||
    pathMatches(pathname, "/reminders") ||
    isSpaceScopedFamily(pathname, "memories") ||
    isSpaceScopedFamily(pathname, "reminders")
  ) {
    return {
      kind: "scopes",
      scopes: readWriteScope(c, "memories:read", "memories:write"),
    };
  }
  if (
    pathMatches(pathname, "/mcp/search") ||
    pathMatches(pathname, "/mcp/discover") ||
    pathMatches(pathname, "/mcp/tool-confirmations")
  ) {
    return { kind: "scopes", scopes: ["mcp:invoke"] };
  }
  if (pathMatches(pathname, "/mcp/servers")) {
    return {
      kind: "scopes",
      scopes: c.req.method.toUpperCase() === "GET"
        ? ["mcp:invoke"]
        : ["mcp:manage"],
    };
  }
  if (
    pathMatches(pathname, "/mcp/registry-sources") ||
    pathMatches(pathname, "/mcp/connections")
  ) {
    return { kind: "scopes", scopes: ["mcp:manage"] };
  }
  if (
    pathMatches(pathname, "/me") ||
    pathMatches(pathname, "/auth") ||
    pathMatches(pathname, "/notifications")
  ) {
    const route = pathname.replace(
      /^\/notifications\/[^/]+\/read$/,
      "/notifications/:id/read",
    );
    const scope = ACCOUNT_ROUTE_SCOPES.get(
      `${c.req.method.toUpperCase()} ${route}`,
    );
    return scope ? { kind: "scopes", scopes: [scope] } : { kind: "unmapped" };
  }

  // Storage has per-route files:read/files:write checks in the storage router.
  if (isSpaceScopedFamily(pathname, "storage")) {
    return { kind: "route-scoped" };
  }

  // Capsule lifecycle operations require dedicated capsules:* scopes.
  if (isSpaceScopedFamily(pathname, "capsules")) {
    return {
      kind: "scopes",
      scopes: readWriteScope(c, "capsules:read", "capsules:write"),
    };
  }

  if (
    pathMatches(pathname, "/spaces") ||
    pathMatches(pathname, "/apps") ||
    pathMatches(pathname, "/setup") ||
    pathMatches(pathname, "/runtime") ||
    pathMatches(pathname, "/shortcuts") ||
    pathMatches(pathname, "/skills") ||
    isSpaceScopedFamily(pathname, "search") ||
    isSpaceScopedFamily(pathname, "index") ||
    isSpaceScopedFamily(pathname, "graph") ||
    isSpaceScopedFamily(pathname, "tools") ||
    isSpaceScopedFamily(pathname, "skills") ||
    isSpaceScopedFamily(pathname, "shortcuts")
  ) {
    return {
      kind: "scopes",
      scopes: readWriteScope(c, "spaces:read", "spaces:write"),
    };
  }

  return { kind: "unmapped" };
}

function getBearerToken(c: Parameters<ApiAuthMiddleware>[0]): string | null {
  return extractBearerToken(c.req.header("Authorization"));
}

function createScopedApiAuth(
  fallbackAuth: ApiAuthMiddleware,
): ApiAuthMiddleware {
  return async (c, next) => {
    const bearerToken = getBearerToken(c);
    if (!bearerToken || !isTakosumiAccountsBearerCandidate(bearerToken)) {
      return await fallbackAuth(c, next);
    }

    const scopePolicy = requiredApiScopesForRequest(c);
    if (scopePolicy.kind === "route-scoped") {
      return await (requireAnyAuth() as ApiAuthMiddleware)(c, next);
    }
    if (scopePolicy.kind === "unmapped" || scopePolicy.scopes.length === 0) {
      throw new AuthorizationError(
        "Route is not authorized for bearer token access",
      );
    }
    return await (requireAnyAuth(scopePolicy.scopes) as ApiAuthMiddleware)(
      c,
      next,
    );
  };
}

export function createApiRouter({
  requireAuth,
  optionalAuth,
}: {
  requireAuth: ApiAuthMiddleware;
  optionalAuth: ApiAuthMiddleware;
}) {
  const apiRouter = new Hono<{ Bindings: Env; Variables: ApiVariables }>();
  const scopedApiAuth = createScopedApiAuth(requireAuth);

  // ================================================================
  // 1. Global middleware (runs on every request)
  // ================================================================

  // Content-Type validation: accepts JSON, form data, and multipart
  apiRouter.use(
    "*",
    validateContentType({
      allowedTypes: [
        "application/json",
        "application/x-www-form-urlencoded",
        "multipart/form-data",
      ],
      allowEmptyBody: true,
    }),
  );

  // Global body size limit for API endpoints (1MB)
  // Note: File upload endpoints may need higher limits
  apiRouter.use("*", generalApiBodyLimit);

  // ================================================================
  // 2. Parameter validation (runs before auth)
  // ================================================================

  // Reject malformed opaque IDs before they can reach lookup queries.
  for (const pattern of [
    "/spaces/:spaceId",
    "/spaces/:spaceId/*",
    "/threads/:id",
    "/threads/:id/*",
    "/runs/:id",
    "/runs/:id/*",
    "/artifacts/:id",
    "/artifacts/:id/*",
    "/agent-tasks/:id",
    "/agent-tasks/:id/*",
    "/apps/:id",
    "/apps/:id/*",
    "/notifications/:id",
    "/notifications/:id/*",
    "/mcp/registry-sources/:id",
    "/mcp/tool-confirmations/:id",
  ]) {
    apiRouter.use(pattern, validateApiOpaqueRouteParams);
  }

  // Apply stricter body size limit for search endpoints (256KB)
  apiRouter.use("/spaces/:spaceId/search", searchBodyLimit);
  apiRouter.use("/spaces/:spaceId/search/*", searchBodyLimit);

  // ================================================================
  // 3. Public / optional-auth routes
  // ================================================================

  // Public share routes (no auth required)
  // Note: share views are read-only and sanitized by default.
  apiRouter.route("/public", publicShare);

  // MCP management routes (authenticated)
  apiRouter.use(
    "/mcp/oauth/start",
    requireAnyAuth(["mcp:manage"]) as ApiAuthMiddleware,
  );
  apiRouter.use("/mcp/servers", scopedApiAuth);
  apiRouter.use("/mcp/servers/*", scopedApiAuth);
  apiRouter.use("/mcp/registry-sources", scopedApiAuth);
  apiRouter.use("/mcp/registry-sources/*", scopedApiAuth);
  apiRouter.use("/mcp/search", scopedApiAuth);
  apiRouter.use("/mcp/discover", scopedApiAuth);
  apiRouter.use("/mcp/tool-confirmations", scopedApiAuth);
  apiRouter.use("/mcp/tool-confirmations/*", scopedApiAuth);
  apiRouter.use("/mcp/connections", scopedApiAuth);
  apiRouter.use("/mcp/connections/*", scopedApiAuth);

  // MCP OAuth callback/public routes + authenticated management routes
  apiRouter.route("/mcp", mcpRoutes);

  // Scoped bearer auth for storage routes (must run before generic requireAuth).
  // Sets user from scoped Takosumi Accounts bearer credentials so requireAuth
  // passes through.
  // Scope checking is done per-route in the storage route handler.
  apiRouter.use(
    "/spaces/:spaceId/storage",
    requireAnyAuth() as ApiAuthMiddleware,
  );
  apiRouter.use(
    "/spaces/:spaceId/storage/*",
    requireAnyAuth() as ApiAuthMiddleware,
  );

  // ================================================================
  // 4. Protected routes — browser/container auth or scoped bearer auth.
  // ================================================================
  apiRouter.use("/me", scopedApiAuth);
  apiRouter.use("/me/*", scopedApiAuth);
  apiRouter.use("/spaces", scopedApiAuth);
  apiRouter.use("/spaces/*", scopedApiAuth);
  apiRouter.use("/threads", scopedApiAuth);
  apiRouter.use("/threads/*", scopedApiAuth);
  apiRouter.use("/runs", scopedApiAuth);
  apiRouter.use("/runs/*", scopedApiAuth);
  apiRouter.use("/artifacts", scopedApiAuth);
  apiRouter.use("/artifacts/*", scopedApiAuth);
  apiRouter.use("/memories", scopedApiAuth);
  apiRouter.use("/memories/*", scopedApiAuth);
  apiRouter.use("/reminders", scopedApiAuth);
  apiRouter.use("/reminders/*", scopedApiAuth);
  apiRouter.use("/skills", scopedApiAuth);
  apiRouter.use("/skills/*", scopedApiAuth);
  apiRouter.use("/apps", scopedApiAuth);
  apiRouter.use("/apps/*", scopedApiAuth);
  apiRouter.use("/agent-tasks", scopedApiAuth);
  apiRouter.use("/agent-tasks/*", scopedApiAuth);
  apiRouter.use("/setup", scopedApiAuth);
  apiRouter.use("/setup/*", scopedApiAuth);
  apiRouter.use("/runtime", scopedApiAuth);
  apiRouter.use("/runtime/*", scopedApiAuth);
  apiRouter.use("/shortcuts", scopedApiAuth);
  apiRouter.use("/shortcuts/*", scopedApiAuth);
  apiRouter.use("/notifications", scopedApiAuth);
  apiRouter.use("/notifications/*", scopedApiAuth);

  // Commercial billing policy is enforced by Takosumi Accounts/Cloud. The
  // Takos app router intentionally does not mount local billing or plan gates.

  // ================================================================
  // 5. Route mounting
  // ================================================================
  apiRouter.route("/setup", setup);
  apiRouter.route("/runtime", runtime);
  apiRouter.route("/me", me);
  apiRouter.route("/spaces", spaces);
  apiRouter.route("/shortcuts", shortcuts);
  apiRouter.route("/", shortcutGroupRoutes); // Shortcut groups at /api/spaces/:id/shortcuts/groups
  registerAppApiRoutes(apiRouter);
  apiRouter.route("/", threads); // Threads routes at /api/spaces/:id/threads and /api/threads/:id
  apiRouter.route("/", runs); // Runs routes at /api/threads/:id/runs, /api/runs/:id, and /api/artifacts/:id
  apiRouter.route("/runs", createRunSseRouter()); // SSE route at /api/runs/:id/sse (Node.js WebSocket alternative)
  apiRouter.route("/", search); // Search routes at /api/spaces/:id/search
  apiRouter.route("/", indexRoutes); // Index routes at /api/spaces/:id/index and /api/spaces/:id/graph
  apiRouter.route("/", memories); // Memory routes for memories and reminders
  apiRouter.route("/", skills); // Skills routes
  apiRouter.route("/", agentTasks); // Agent task routes
  apiRouter.route("/", notifications); // Notifications routes at /api/notifications
  apiRouter.route("/notifications", createNotificationSseRouter()); // SSE route at /api/notifications/sse (Node.js WebSocket alternative)
  apiRouter.route("/", capsulesRouter); // Canonical Takosumi Capsule facade
  // ================================================================
  // 7. Auth routes (login is public, others require auth)
  // ================================================================
  apiRouter.use("/auth/me", scopedApiAuth);
  apiRouter.use("/auth/setup-password", scopedApiAuth);
  apiRouter.use("/auth/profile", scopedApiAuth);
  apiRouter.use("/auth/logout", scopedApiAuth);
  apiRouter.route("/auth", authApi);

  return apiRouter;
}
