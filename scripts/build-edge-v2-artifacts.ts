#!/usr/bin/env bun
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import {
  cp,
  mkdir,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { extname, join, relative, resolve, sep } from "node:path";
import { buildEdgeBootstrap } from "./edge-bootstrap.ts";
import { splitSqlStatements } from "../src/worker/platform/migrations/sql-statements.ts";

const RAW_ARTIFACT_ROOT = "https://raw.githubusercontent.com/takos-inc/takos/";
const MAX_SQL_STATEMENT_BYTES = 100_000;
const MAX_MANIFEST_FILE_BYTES = 16 * 1024 * 1024;
const MAX_MIGRATION_FILE_BYTES = 1024 * 1024;

const MEDIA_TYPES: Readonly<Record<string, string>> = {
  ".css": "text/css",
  ".gif": "image/gif",
  ".html": "text/html",
  ".ico": "image/x-icon",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".js": "application/javascript",
  ".json": "application/json",
  ".mjs": "application/javascript",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ttf": "font/ttf",
  ".txt": "text/plain",
  ".wasm": "application/wasm",
  ".webmanifest": "application/manifest+json",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".xml": "application/xml",
};

function sha256(bytes: Uint8Array | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export function edgeV2ArtifactBaseUrl(sourceCommit: string): string {
  if (!/^[0-9a-f]{40}$/.test(sourceCommit)) {
    throw new Error("Edge v2 artifact source must be a full lowercase Git commit SHA");
  }
  return `${RAW_ARTIFACT_ROOT}${sourceCommit}/deploy/takoform-edge-v2/artifacts/`;
}

function mediaTypeFor(path: string): string {
  const ext = extname(path).toLowerCase();
  const known = MEDIA_TYPES[ext];
  if (!known) {
    throw new Error(`Unsupported static asset extension for ${path}`);
  }
  return known;
}

async function walkFiles(directory: string): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const full = join(directory, entry.name);
    if (entry.isDirectory()) {
      out.push(...(await walkFiles(full)));
    } else if (entry.isFile()) {
      out.push(full);
    } else {
      throw new Error(`Refusing non-regular file in assets: ${full}`);
    }
  }
  return out;
}

function compareUtf8(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, "utf8"), Buffer.from(b, "utf8"));
}

function runCommand(cmd: string, args: string[], cwd: string): void {
  const env = { ...process.env };
  delete env.NODE_ENV;
  const res = spawnSync(cmd, args, { cwd, env, stdio: "inherit" });
  if (res.error || res.status !== 0) {
    throw new Error(
      `${cmd} ${args.join(" ")} failed: ${res.error ?? res.status}`,
    );
  }
}

export async function buildEdgeV2Artifacts(options: {
  readonly root: string;
  readonly sourceCommit: string;
  readonly outDir: string;
  readonly skipWebBuild?: boolean;
}) {
  const baseUrl = edgeV2ArtifactBaseUrl(options.sourceCommit);
  const base = new URL(baseUrl);
  if (
    base.protocol !== "https:" ||
    base.username ||
    base.password ||
    base.search ||
    base.hash ||
    !base.pathname.endsWith("/") ||
    base.href !== baseUrl
  ) {
    throw new Error(
      "Expected a canonical HTTPS artifact base URL ending with /",
    );
  }

  if (!options.skipWebBuild) {
    runCommand(process.execPath, ["run", "web:build"], options.root);
  }

  await rm(options.outDir, { recursive: true, force: true });
  await mkdir(options.outDir, { recursive: true });

  // 1. Worker bundle (Worker/2.0.0 ESM)
  const workerPath = join(options.outDir, "worker.js");
  runCommand(
    process.execPath,
    [
      "build",
      join(options.root, "src/worker/index.ts"),
      "--target",
      "browser",
      "--minify",
      "--outfile",
      workerPath,
    ],
    options.root,
  );
  const workerBytes = await readFile(workerPath);
  if (workerBytes.byteLength > MAX_MANIFEST_FILE_BYTES) {
    throw new Error(
      `worker.js (${workerBytes.byteLength} bytes) exceeds 16 MiB Edge v2 limit`,
    );
  }
  const workerSha = sha256(workerBytes);
  const workerManifestText = `${
    JSON.stringify(
      {
        entrypoint: "worker.js",
        files: [
          {
            path: "worker.js",
            url: new URL("worker.js", base).href,
            sha256: workerSha,
            moduleType: "esm",
          },
        ],
      },
      null,
      2,
    )
  }\n`;
  await writeFile(join(options.outDir, "worker-manifest.json"), workerManifestText);
  const workerManifestSha = sha256(workerManifestText);

  // 2. Static assets (Worker/2.0.0 assets.manifest)
  const distDir = join(options.root, "dist");
  const assetsOutDir = join(options.outDir, "assets");
  await cp(distDir, assetsOutDir, { recursive: true });
  const rawAssetFiles = await walkFiles(assetsOutDir);
  const assetEntries = rawAssetFiles
    .map((absPath) => ({
      absPath,
      relPath: relative(assetsOutDir, absPath).split(sep).join("/"),
    }))
    .sort((a, b) => compareUtf8(a.relPath, b.relPath));

  const assetManifestFiles = [];
  for (const entry of assetEntries) {
    const bytes = await readFile(entry.absPath);
    if (bytes.byteLength > MAX_MANIFEST_FILE_BYTES) {
      throw new Error(
        `asset ${entry.relPath} (${bytes.byteLength} bytes) exceeds 16 MiB Edge v2 limit`,
      );
    }
    assetManifestFiles.push({
      path: entry.relPath,
      url: new URL(`assets/${entry.relPath}`, base).href,
      sha256: sha256(bytes),
      mediaType: mediaTypeFor(entry.relPath),
    });
  }
  const assetsManifestText = `${
    JSON.stringify({ files: assetManifestFiles }, null, 2)
  }\n`;
  await writeFile(join(options.outDir, "assets-manifest.json"), assetsManifestText);
  const assetsManifestSha = sha256(assetsManifestText);

  // 3. SQLiteMigration/2.0.0 schema manifest (checked FK bootstrap migrations)
  const bootstrap = await buildEdgeBootstrap(base.href);
  const migrationsOutDir = join(options.outDir, "migrations");
  await mkdir(migrationsOutDir, { recursive: true });
  let maxStmtBytes = 0;
  let maxFileBytes = 0;
  for (const [name, sql] of bootstrap.files) {
    const fileBytes = Buffer.byteLength(sql, "utf8");
    if (fileBytes > maxFileBytes) maxFileBytes = fileBytes;
    if (fileBytes > MAX_MIGRATION_FILE_BYTES) {
      throw new Error(
        `migration ${name} (${fileBytes} bytes) exceeds 1 MiB Edge v2 limit`,
      );
    }
    for (const stmt of splitSqlStatements(sql)) {
      const stmtBytes = Buffer.byteLength(stmt, "utf8");
      if (stmtBytes > maxStmtBytes) maxStmtBytes = stmtBytes;
      if (stmtBytes > MAX_SQL_STATEMENT_BYTES) {
        throw new Error(
          `migration ${name} statement (${stmtBytes} bytes) exceeds 100,000-byte SQLiteDatabase/2.0.0 limit`,
        );
      }
    }
    await writeFile(join(migrationsOutDir, name), sql);
  }
  await writeFile(join(options.outDir, "schema-manifest.json"), bootstrap.manifest);

  return {
    workerSha,
    workerBytes: workerBytes.byteLength,
    workerManifestSha,
    assetsCount: assetManifestFiles.length,
    assetsManifestSha,
    migrationsCount: bootstrap.files.size,
    maxMigrationFileBytes: maxFileBytes,
    maxSqlStatementBytes: maxStmtBytes,
    schemaManifestSha: bootstrap.sha256,
  };
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  let sourceCommit: string | undefined;
  let skipWebBuild = false;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === "--source-commit") {
      const next = args[++i];
      if (!next) throw new Error("Missing value for --source-commit");
      sourceCommit = next;
    } else if (arg === "--skip-web-build") {
      skipWebBuild = true;
    } else {
      throw new Error(
        "Usage: bun scripts/build-edge-v2-artifacts.ts --source-commit <full-git-sha> [--skip-web-build]",
      );
    }
  }
  if (!sourceCommit) {
    throw new Error("Missing required --source-commit <full-git-sha>");
  }
  const root = resolve(import.meta.dir, "..");
  const outDir = join(root, "deploy/takoform-edge-v2/artifacts");
  const summary = await buildEdgeV2Artifacts({
    root,
    sourceCommit,
    outDir,
    skipWebBuild,
  });
  console.log(JSON.stringify(summary, null, 2));
}
