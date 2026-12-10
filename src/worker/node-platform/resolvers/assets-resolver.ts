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

function safeFilePath(rootDir: string, pathname: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (decoded.includes("\0")) return null;
  const relative = decoded === "/" ? "index.html" : decoded.replace(/^\/+/, "");
  const resolved = path.resolve(rootDir, relative);
  const normalizedRoot = rootDir.endsWith(path.sep)
    ? rootDir
    : `${rootDir}${path.sep}`;
  if (resolved !== rootDir && !resolved.startsWith(normalizedRoot)) {
    return null;
  }
  return resolved;
}

/**
 * Resolve a local filesystem-backed ASSETS FetchBinding when a built SPA
 * directory exists (default `<repo>/dist` or `TAKOS_STATIC_ASSETS_DIR`).
 */
export function resolveStaticAssetsBinding(): FetchBinding | undefined {
  const rootDir = resolveAssetsDir();
  if (!rootDir) return undefined;

  return {
    async fetch(input: RequestInfo | URL): Promise<Response> {
      const url = new URL(
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url,
      );
      const targetPath = safeFilePath(rootDir, url.pathname);
      if (!targetPath) {
        return new Response("Not Found", { status: 404 });
      }
      try {
        const [canonicalRoot, canonicalTarget] = await Promise.all([
          realpath(rootDir),
          realpath(targetPath),
        ]);
        const normalizedRoot = canonicalRoot.endsWith(path.sep)
          ? canonicalRoot
          : `${canonicalRoot}${path.sep}`;
        if (
          canonicalTarget !== canonicalRoot &&
          !canonicalTarget.startsWith(normalizedRoot)
        ) {
          return new Response("Not Found", { status: 404 });
        }
        const info = await stat(canonicalTarget);
        if (!info.isFile()) {
          return new Response("Not Found", { status: 404 });
        }
        const bytes = await readFile(canonicalTarget);
        return new Response(bytes, {
          status: 200,
          headers: {
            "Content-Type": resolveMimeType(canonicalTarget),
            "Content-Length": String(bytes.byteLength),
          },
        });
      } catch {
        return new Response("Not Found", { status: 404 });
      }
    },
  };
}
