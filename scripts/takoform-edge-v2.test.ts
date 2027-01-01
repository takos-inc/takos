import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { splitSqlStatements } from "../src/worker/platform/migrations/sql-statements.ts";
import { edgeV2ArtifactBaseUrl, requireArtifactCommit } from "./build-edge-v2-artifacts.ts";
import { createWebWorker } from "../src/worker/web-core.ts";
import { buildWorkersWebPlatform } from "../src/worker/platform/adapters/workers.ts";
import type { Env } from "../src/worker/shared/types/index.ts";
import type { PlatformExecutionContext } from "../src/worker/shared/types/bindings.ts";

const root = new URL("../", import.meta.url);
const rootPath = fileURLToPath(root);
const moduleDir = new URL("deploy/takoform-edge-v2/", root);
const ARTIFACT_MANIFEST_COMMIT =
  "3a781e19ba22415934ec7f12a466ca31201a7e7f";

const [
  mainTf,
  variablesTf,
  outputsTf,
  workerManifestBytes,
  schemaManifestBytes,
  assetsManifestBytes,
  tcsJson,
] = await Promise.all([
  readFile(new URL("main.tf", moduleDir), "utf8"),
  readFile(new URL("variables.tf", moduleDir), "utf8"),
  readFile(new URL("outputs.tf", moduleDir), "utf8"),
  readFile(new URL("artifacts/worker-manifest.json", moduleDir)),
  readFile(new URL("artifacts/schema-manifest.json", moduleDir)),
  readFile(new URL("artifacts/assets-manifest.json", moduleDir)),
  readFile(new URL(".well-known/tcs.json", root), "utf8"),
]);

function sha256(bytes: Uint8Array | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function expectImmutableArtifactUrl(url: string): void {
  expect(url).toMatch(
    /^https:\/\/raw\.githubusercontent\.com\/takos-inc\/takos\/[0-9a-f]{40}\/deploy\/takoform-edge-v2\/artifacts\//,
  );
}

describe("Takos Takoform Edge v2 module", () => {
  test("artifact generation requires an immutable source commit", () => {
    expect(edgeV2ArtifactBaseUrl("e0c791ec16d271d4ccef9cd350a0d483babc97d1")).toBe(
      "https://raw.githubusercontent.com/takos-inc/takos/e0c791ec16d271d4ccef9cd350a0d483babc97d1/deploy/takoform-edge-v2/artifacts/",
    );
    expect(() => edgeV2ArtifactBaseUrl("main")).toThrow();
    expect(() => edgeV2ArtifactBaseUrl("e0c791ec16d271d4ccef9cd350a0d483babc97d")).toThrow();
  });

  test("a valid-looking but absent Git commit cannot be used to generate artifacts", () => {
    const absent = "0".repeat(40);
    expect(() => requireArtifactCommit(rootPath, absent)).toThrow(/existing commit/);
  });

  test("module defaults pin each top-level manifest to the candidate commit", () => {
    for (const name of [
      "worker-manifest.json",
      "schema-manifest.json",
      "assets-manifest.json",
    ]) {
      expect(variablesTf).toContain(
        `https://raw.githubusercontent.com/takos-inc/takos/${ARTIFACT_MANIFEST_COMMIT}/deploy/takoform-edge-v2/artifacts/${name}`,
      );
    }
  });

  test("targets takos-inc/edge ~> 2.0 with native actors and removes v1 resources", () => {
    expect(mainTf).toContain(
      'source  = "registry.opentofu.org/takos-inc/edge"',
    );
    expect(mainTf).toContain('version = "~> 2.0"');
    for (const requiredResource of [
      'resource "edge_sqlite_database" "database"',
      'resource "edge_sqlite_migration" "schema"',
      'resource "edge_kv_namespace" "hostname_routing"',
      'resource "edge_object_bucket" "takos_offload"',
      'resource "edge_queue" "runs"',
      'resource "edge_actor_namespace" "session_do"',
      'resource "edge_actor_namespace" "run_notifier"',
      'resource "edge_actor_namespace" "notification_notifier"',
      'resource "edge_actor_namespace" "rate_limiter_do"',
      'resource "edge_actor_namespace" "routing_do"',
      'resource "edge_worker" "worker"',
      'resource "edge_queue_consumer" "runs"',
      'resource "edge_cron_trigger" "maintenance"',
      'resource "edge_cron_trigger" "hourly"',
    ]) {
      expect(mainTf).toContain(requiredResource);
    }

    expect(mainTf).toContain('binding            = "ASSETS"');
    expect(mainTf).toContain('not_found_handling = "single-page-application"');
    expect(mainTf).toContain('TAKOS_SCHEMA_MANAGED_EXTERNALLY = "1"');
    expect(mainTf).toContain('APP_ORIGIN_SOURCE = "worker_endpoint"');

    expect(mainTf).toContain("jsonencode(local.queue_names)");
    for (const queue of [
      "runs",
      "runs_dlq",
      "index_jobs",
      "index_jobs_dlq",
      "notification_push",
      "notification_push_dlq",
    ]) {
      expect(mainTf).toMatch(
        new RegExp(
          `\\b${queue} += jsondecode\\(edge_queue\\.${queue}\\.output_json\\)\\.queueName`,
        ),
      );
    }

    for (const retiredV1 of [
      "edge_module_worker",
      "edge_worker_bundle",
      "edge_static_asset_bundle",
      "edge_worker_version",
      "edge_worker_deployment",
      "edge_worker_endpoint",
      "edge_sqlite_migration_set",
      "edge_sqlite_migration_application",
      "edge_at_least_once_queue",
      "edge_worker_cron_trigger",
      "vars_json",
      "required_sensitive_vars",
      "TAKOS_RUNTIME_LANE",
      "create_before_destroy",
    ]) {
      expect(mainTf).not.toContain(retiredV1);
    }

    expect(outputsTf).toContain("value       = edge_worker.worker.url");
    expect(outputsTf).toContain("worker                     = edge_worker.worker.id");
    expect(outputsTf).toContain("session_do                 = edge_actor_namespace.session_do.id");

    const tcs = JSON.parse(tcsJson) as { modulePath: string };
    expect(tcs.modulePath).toBe("deploy/takoform-edge-v2");
  });

  test("removes legacy Edge v1 module and compatibility shim files", () => {
    for (const removed of [
      "src/worker/platform/adapters/edge-sql.ts",
      "src/worker/platform/adapters/__tests__/edge-sql.test.ts",
      "src/worker/platform/__tests__/edge-sql-existing-seam.test.ts",
      "src/worker/infra/db/edge-sql-driver.ts",
      "src/worker/infra/db/edge-sql-driver.test.ts",
      "src/worker/platform/adapters/edge-kv-session.ts",
      "src/worker/platform/__tests__/edge-kv-session.test.ts",
      "src/worker/runtime/worker/edge-queue.ts",
      "src/worker/runtime/worker/__tests__/edge-queue.test.ts",
      "scripts/edge-worker-candidate.ts",
      "deploy/takoform-edge-v1",
    ]) {
      expect(existsSync(join(rootPath, removed))).toBe(false);
    }
  });

  test("pins matching Worker, Assets, and SQLiteMigration manifest and file SHA-256 digests", async () => {
    const workerManifest = JSON.parse(
      workerManifestBytes.toString("utf8"),
    ) as {
      entrypoint: string;
      files: Array<{
        path: string;
        url: string;
        sha256: string;
        moduleType?: string;
      }>;
    };
    expect(workerManifest.entrypoint).toBe("worker.js");
    expect(workerManifest.files).toHaveLength(1);
    expect(workerManifest.files[0]?.moduleType).toBe("esm");
    expectImmutableArtifactUrl(workerManifest.files[0]!.url);
    const workerBytes = await readFile(
      new URL("artifacts/worker.js", moduleDir),
    );
    expect(workerBytes.byteLength).toBeLessThanOrEqual(16 * 1024 * 1024);
    expect(workerManifest.files[0]?.sha256).toBe(sha256(workerBytes));
    expect(variablesTf).toContain(
      `default     = "${sha256(workerManifestBytes)}"`,
    );

    const assetsManifest = JSON.parse(
      assetsManifestBytes.toString("utf8"),
    ) as {
      files: Array<{
        path: string;
        url: string;
        sha256: string;
        mediaType: string;
      }>;
    };
    expect(assetsManifest.files.length).toBeGreaterThan(0);
    expect(assetsManifest.files.length).toBeLessThanOrEqual(2048);
    for (const file of assetsManifest.files) {
      expectImmutableArtifactUrl(file.url);
      const bytes = await readFile(
        new URL(`artifacts/assets/${file.path}`, moduleDir),
      );
      expect(bytes.byteLength).toBeLessThanOrEqual(16 * 1024 * 1024);
      expect(file.sha256).toBe(sha256(bytes));
      expect(file.mediaType.length).toBeGreaterThan(0);
    }
    expect(variablesTf).toContain(
      `default     = "${sha256(assetsManifestBytes)}"`,
    );

    const schemaManifest = JSON.parse(
      schemaManifestBytes.toString("utf8"),
    ) as {
      files: Array<{
        path: string;
        url: string;
        sha256: string;
        transactional?: boolean;
      }>;
    };
    expect(schemaManifest.files.length).toBe(105);
    expect(variablesTf).toContain(
      `default     = "${sha256(schemaManifestBytes)}"`,
    );

    const db = new Database(":memory:");
    try {
      db.run("PRAGMA foreign_keys = ON");
      let prevPath = "";
      for (const file of schemaManifest.files) {
        expectImmutableArtifactUrl(file.url);
        expect(file.path.endsWith(".sql")).toBe(true);
        expect(file.transactional).toBeUndefined();
        if (prevPath) {
          expect(
            Buffer.compare(
              Buffer.from(prevPath, "utf8"),
              Buffer.from(file.path, "utf8"),
            ),
          ).toBeLessThan(0);
        }
        prevPath = file.path;

        const sql = await readFile(
          new URL(`artifacts/migrations/${file.path}`, moduleDir),
          "utf8",
        );
        expect(sha256(sql)).toBe(file.sha256);
        expect(Buffer.byteLength(sql, "utf8")).toBeLessThanOrEqual(
          1024 * 1024,
        );
        const statements = splitSqlStatements(sql);
        for (const statement of statements) {
          expect(Buffer.byteLength(statement, "utf8")).toBeLessThanOrEqual(
            100_000,
          );
        }
        const apply = db.transaction(() => {
          for (const statement of statements) {
            db.run(statement);
          }
        });
        apply.immediate();
        expect(db.query("PRAGMA foreign_keys").get()).toEqual({
          foreign_keys: 1,
        });
      }
      expect(db.query("PRAGMA foreign_key_check").all()).toEqual([]);
    } finally {
      db.close();
    }
  });

  test("APP_ORIGIN_SOURCE=worker_endpoint derives canonical HTTPS domains and skips external schema gate", async () => {
    const noopCtx: PlatformExecutionContext = {
      waitUntil() {},
      passThroughOnException() {},
      props: {},
    };
    let dbTouched = false;
    const baseEnv = {
      DB: {
        prepare() {
          dbTouched = true;
          throw new Error("DB should not be self-migrated when externally managed");
        },
        batch() {
          dbTouched = true;
          throw new Error("DB should not be self-migrated when externally managed");
        },
      },
      HOSTNAME_ROUTING: {},
      SESSION_DO: {},
      RUN_NOTIFIER: {},
      RUN_QUEUE: {},
      OIDC_ISSUER_URL: "https://accounts.takos.jp",
      OIDC_CLIENT_ID: "takos-client",
      PLATFORM_PRIVATE_KEY: "private-key",
      PLATFORM_PUBLIC_KEY: "public-key",
      TAKOS_AGENT_START_TOKEN: "agent-start-token",
      ENCRYPTION_KEY: "encryption-key",
      APP_ORIGIN_SOURCE: "worker_endpoint",
      TAKOS_SCHEMA_MANAGED_EXTERNALLY: "1",
    } as unknown as Env;

    // (a) Same isolate: invalid http:// first must return 503 WITHOUT permanently
    // poisoning subsequent valid https:// requests (no cross-request cache DoS).
    const poisonOrderWorker = createWebWorker(buildWorkersWebPlatform);
    const firstHttpRes = await poisonOrderWorker.fetch(
      new Request("http://takos-demo.apps.takoserver.com/.well-known/takos"),
      baseEnv,
      noopCtx,
    );
    expect(firstHttpRes.status).toBe(503);
    const recoveredHttpsRes = await poisonOrderWorker.fetch(
      new Request("https://takos-demo.apps.takoserver.com/.well-known/takos", {
        headers: { "X-Forwarded-Host": "evil.attacker.invalid" },
      }),
      baseEnv,
      noopCtx,
    );
    expect(recoveredHttpsRes.status).toBe(200);
    expect(dbTouched).toBe(false);
    const wellKnown = (await recoveredHttpsRes.json()) as Record<string, unknown>;
    expect(JSON.stringify(wellKnown)).toContain(
      "https://takos-demo.apps.takoserver.com",
    );
    expect(JSON.stringify(wellKnown)).not.toContain("evil.attacker.invalid");

    // (b) Same isolate: valid https:// first must NOT cache away validation for
    // subsequent http://, explicit-port https://...:8443, or *.workers.dev requests.
    const bypassOrderWorker = createWebWorker(buildWorkersWebPlatform);
    const warmOkRes = await bypassOrderWorker.fetch(
      new Request("https://takos-demo.apps.takoserver.com/.well-known/takos"),
      baseEnv,
      noopCtx,
    );
    expect(warmOkRes.status).toBe(200);

    for (const badUrl of [
      "http://takos-demo.apps.takoserver.com/.well-known/takos",
      "https://takos-demo.apps.takoserver.com:8443/.well-known/takos",
      "http://takos-demo.workers.dev/.well-known/takos",
      "https://takos-demo.workers.dev/.well-known/takos",
      "https://takos-demo.workers.dev:8443/.well-known/takos",
    ]) {
      const badRes = await bypassOrderWorker.fetch(
        new Request(badUrl),
        baseEnv,
        noopCtx,
      );
      expect(badRes.status).toBe(503);
    }
    expect(dbTouched).toBe(false);
  });
});
