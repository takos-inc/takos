import type { MiddlewareHandler } from "hono";
import type { Context } from "hono";
import type { AuthenticatedRouteEnv } from "../route-auth.ts";
import type { OAuthContext } from "../../middleware/oauth-auth.ts";
import type { ApiBearerScopeName } from "../../../shared/types/api-scopes.ts";
import { StorageError } from "../../../application/services/space-storage/space-storage-shared.ts";
import {
  BadGatewayError,
  BadRequestError,
  ConflictError,
  InternalError,
  NotFoundError,
  PayloadTooLargeError,
} from "@takos/worker-platform-utils/errors";
import { RateLimiters } from "../../../shared/utils/rate-limiter.ts";
import { MAX_BULK_OPERATION_ITEMS } from "../../../shared/config/limits.ts";
export { MAX_BULK_OPERATION_ITEMS };

export const storageBulkLimiter = RateLimiters.sensitive();

// Non-scriptable MIME types safe to render inline. `image/svg+xml` is
// intentionally excluded because SVG documents can execute scripts in the
// origin when navigated to directly.
export const INLINE_SAFE_MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/avif",
  "application/pdf",
  "text/plain",
]);

export const INLINE_SAFE_MIME_PREFIXES = [
  "audio/",
  "video/",
];

export function isInlineSafeMimeType(contentType: string): boolean {
  const baseMime = contentType.split(";")[0].trim().toLowerCase();
  if (!baseMime) return false;
  return (
    INLINE_SAFE_MIME_TYPES.has(baseMime) ||
    INLINE_SAFE_MIME_PREFIXES.some((prefix) => baseMime.startsWith(prefix))
  );
}

export function requireOAuthScope(
  scope: ApiBearerScopeName,
): MiddlewareHandler<AuthenticatedRouteEnv> {
  return async (c, next): Promise<Response | void> => {
    // OAuth middleware may set 'oauth' on the context variables.
    // Access via generic get() since the type is not declared in AuthenticatedRouteEnv.
    const oauth = (c.get as (key: string) => unknown)("oauth") as
      | OAuthContext
      | undefined;
    if (oauth && !oauth.scopes.includes(scope)) {
      return c.json({
        error: "insufficient_scope",
        error_description: `Required scope: ${scope}`,
      }, 403);
    }
    await next();
  };
}

export function handleStorageError(_c: Context, err: unknown): never {
  if (err instanceof StorageError) {
    switch (err.code) {
      case "NOT_FOUND":
        throw new NotFoundError(
          err.message.replace(/ not found$/, "") || "Resource",
        );
      case "CONFLICT":
        throw new ConflictError(err.message);
      case "TOO_LARGE":
        throw new PayloadTooLargeError(err.message);
      case "STORAGE_ERROR":
        throw new BadGatewayError(err.message);
      case "VALIDATION":
        throw new BadRequestError(err.message);
    }
  }
  const message = err instanceof Error ? err.message : "Internal error";
  throw new InternalError(message);
}
