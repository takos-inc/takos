import { existsSync } from "node:fs";
import { readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { FetchBinding } from "../../shared/types/env.ts";
import { optionalEnv } from "./env-utils.ts";

const MIME_BY_EXT: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".wasm": "application/wasm",
};

function resolveMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return MIME_BY_EXT[ext] ?? "application/octet-stream";
}

function resolveAssetsDir(): string | null {
  const explicit = optionalEnv("TAKOS_STATIC_ASSETS_DIR")?.trim();
  if (explicit) {
    const resolved = path.resolve(explicit);
    return existsSync(resolved) ? resolved : null;
  }
  const moduleDir = path.dirname(fileURLToPath(import.meta.url));
  const defaultDistDir = path.resolve(moduleDir, "../../../../dist");
  return existsSync(path.join(defaultDistDir, "index.html"))
    ? defaultDistDir
    : null;
}

type SafePathResult =
  | { readonly ok: true; readonly filePath: string }
  | { readonly ok: false; readonly status: 400 | 404 };

function safeFilePath(rootDir: string, pathname: string): SafePathResult {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return { ok: false, status: 400 };
  }
  if (decoded.includes("\0")) return { ok: false, status: 400 };
  const relative = decoded === "/" ? "index.html" : decoded.replace(/^\/+/, "");
  const resolved = path.resolve(rootDir, relative);
  const normalizedRoot = rootDir.endsWith(path.sep)
    ? rootDir
    : `${rootDir}${path.sep}`;
  if (resolved !== rootDir && !resolved.startsWith(normalizedRoot)) {
    return { ok: false, status: 404 };
  }
  return { ok: true, filePath: resolved };
}

function resolveRequestMethod(
  input: RequestInfo | URL,
  init?: RequestInit,
): string {
  const raw =
    init?.method ??
    (typeof input === "object" &&
    input !== null &&
    !(input instanceof URL) &&
    "method" in input &&
    typeof input.method === "string"
      ? input.method
      : "GET");
  return raw.toUpperCase();
}

function errorResponse(
  status: 400 | 404 | 405,
  message: string,
  method: string,
  extraHeaders?: Record<string, string>,
): Response {
  return new Response(method === "HEAD" ? null : message, {
    status,
    headers: {
      "X-Content-Type-Options": "nosniff",
      ...extraHeaders,
    },
  });
}

/**
 * Create a local filesystem-backed ASSETS FetchBinding rooted at `rootDir`.
 */
export function createStaticAssetsBinding(rootDir: string): FetchBinding {
  const resolvedRootDir = path.resolve(rootDir);

  return {
    async fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
      const method = resolveRequestMethod(input, init);
      if (method !== "GET" && method !== "HEAD") {
        return errorResponse(405, "Method Not Allowed", method, {
          Allow: "GET, HEAD",
        });
      }

      let url: URL;
      try {
        const rawUrl =
          typeof input === "string"
            ? input
            : input instanceof URL
              ? input.href
              : input.url;
        url = new URL(rawUrl);
      } catch {
        return errorResponse(400, "Bad Request", method);
      }

      const target = safeFilePath(resolvedRootDir, url.pathname);
      if (!target.ok) {
        return errorResponse(
          target.status,
          target.status === 400 ? "Bad Request" : "Not Found",
          method,
        );
      }

      try {
        const [canonicalRoot, canonicalTarget] = await Promise.all([
          realpath(resolvedRootDir),
          realpath(target.filePath),
        ]);
        const normalizedRoot = canonicalRoot.endsWith(path.sep)
          ? canonicalRoot
          : `${canonicalRoot}${path.sep}`;
        if (
          canonicalTarget !== canonicalRoot &&
          !canonicalTarget.startsWith(normalizedRoot)
        ) {
          return errorResponse(404, "Not Found", method);
        }
        const info = await stat(canonicalTarget);
        if (!info.isFile()) {
          return errorResponse(404, "Not Found", method);
        }
        if (method === "HEAD") {
          return new Response(null, {
            status: 200,
            headers: {
              "Content-Type": resolveMimeType(canonicalTarget),
              "Content-Length": String(info.size),
              "X-Content-Type-Options": "nosniff",
            },
          });
        }
        const bytes = await readFile(canonicalTarget);
        return new Response(bytes, {
          status: 200,
          headers: {
            "Content-Type": resolveMimeType(canonicalTarget),
            "Content-Length": String(bytes.byteLength),
            "X-Content-Type-Options": "nosniff",
          },
        });
      } catch {
        return errorResponse(404, "Not Found", method);
      }
    },
  };
}

/**
 * Resolve a local filesystem-backed ASSETS FetchBinding when a built SPA
 * directory exists (default `<repo>/dist` or `TAKOS_STATIC_ASSETS_DIR`).
 */
export function resolveStaticAssetsBinding(): FetchBinding | undefined {
  const rootDir = resolveAssetsDir();
  if (!rootDir) return undefined;
  return createStaticAssetsBinding(rootDir);
}
