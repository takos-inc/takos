#!/usr/bin/env bun
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, resolve, sep } from "node:path";

/** Build an opt-in, off-tree Worker candidate without changing release inputs. */
async function main() {
  const [outputArg, workerUrlArg, ...extra] = Bun.argv.slice(2);
  if (!outputArg || !workerUrlArg || extra.length || !isAbsolute(outputArg)) {
    throw new Error(
      "Usage: bun scripts/edge-worker-candidate.ts <new-absolute-output-directory> <immutable-https-worker-js-url>",
    );
  }

  const workerUrl = new URL(workerUrlArg);
  if (
    workerUrl.protocol !== "https:" || workerUrl.username || workerUrl.password ||
    workerUrl.search || workerUrl.hash || workerUrl.href !== workerUrlArg ||
    !workerUrl.pathname.endsWith("/worker.js")
  ) {
    throw new Error("Expected a canonical immutable HTTPS URL ending in /worker.js");
  }

  const root = resolve(import.meta.dir, "..");
  const output = resolve(outputArg);
  if (output === root || output.startsWith(`${root}${sep}`)) {
    throw new Error("Candidate output must be outside the repository");
  }
  const parent = dirname(output);
  if (await realpath(parent) !== parent) {
    throw new Error("Candidate output must not traverse a symlink");
  }
  await mkdir(output);
  const workerPath = join(output, "worker.js");
  const environment = { ...process.env };
  delete environment.NODE_ENV;
  const build = spawnSync(process.execPath, [
    "build",
    join(root, "src/worker/index.ts"),
    "--target",
    "browser",
    "--minify",
    "--outfile",
    workerPath,
  ], { cwd: root, env: environment, stdio: "inherit" });
  if (build.error || build.status !== 0) {
    throw new Error(`Worker candidate build failed: ${build.error ?? build.status}`);
  }

  const bytes = await readFile(workerPath);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const manifest = {
    entrypoint: "worker.js",
    files: [{
      path: "worker.js",
      url: workerUrl.href,
      sha256,
      mediaType: "application/javascript+module",
    }],
  };
  const manifestBytes = Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`);
  await writeFile(join(output, "worker-manifest.json"), manifestBytes, {
    flag: "wx",
  });
  console.log(JSON.stringify({
    workerPath,
    workerSha256: sha256,
    manifestPath: join(output, "worker-manifest.json"),
    manifestSha256: createHash("sha256").update(manifestBytes).digest("hex"),
  }));
}

if (import.meta.main) await main();
