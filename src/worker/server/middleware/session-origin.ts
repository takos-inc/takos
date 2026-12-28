import type { MiddlewareHandler } from "hono";
import { getSessionIdFromCookie } from "../../application/services/identity/session.ts";
import { getPlatformConfig } from "../../platform/accessors.ts";
import type { PlatformConfig } from "../../platform/platform-config.ts";
import type { Env } from "../../shared/types/index.ts";
import { isAllowedOrigin } from "./internal-access.ts";

type OriginConfig = Pick<PlatformConfig, "adminDomain" | "environment">;

// A sibling site may share the browser's SameSite boundary. CORS only governs
// access to the response. Check the source before the handler changes state.
export function trustedSessionOrigin(request: Request, config: OriginConfig): boolean {
  const { headers } = request;
  const site = headers.get("Sec-Fetch-Site");
  const origin = headers.get("Origin");
  const source = origin ?? headers.get("Referer");
  if (source === null) {
    // A browser that omits both URL headers must supply positive evidence.
    return site === "same-origin";
  }
  let parsed: URL;
  try {
    parsed = new URL(source);
  } catch {
    return false;
  }
  if (
    (parsed.protocol !== "https:" && parsed.protocol !== "http:") ||
    parsed.username || parsed.password ||
    (origin !== null && origin !== parsed.origin)
  ) return false;

  if (parsed.origin === new URL(request.url).origin) {
    return site === null || site === "same-origin";
  }
  // Operators may put the console in front of a separate API origin.
  // Only an explicit development environment allows loopback origins.
  return isAllowedOrigin(
    parsed.origin,
    config.adminDomain,
    config.environment === "development" ? "development" : "production",
  );
}

export const protectSessionWrites: MiddlewareHandler<{
  Bindings: Env;
  Variables: Record<string, unknown>;
}> = async (c, next) => {
  const request = c.req.raw;
  const read = request.method === "GET" || request.method === "HEAD";
  if (
    request.method !== "OPTIONS" &&
    (!read || request.headers.get("Upgrade")?.toLowerCase() === "websocket") &&
    getSessionIdFromCookie(request.headers.get("Cookie")) &&
    !trustedSessionOrigin(request, getPlatformConfig(c))
  ) {
    return c.json({ error: { code: "FORBIDDEN", message: "Untrusted session origin" } }, 403);
  }
  await next();
};
