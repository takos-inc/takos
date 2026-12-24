import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildEdgeBootstrap,
  edgeBootstrapSql,
  writeEdgeBootstrap,
} from "./edge-bootstrap.ts";
import { splitSqlStatements } from "../src/worker/platform/migrations/sql-statements.ts";
import { buildMigrationSet } from "./generate-runtime-migration-set.ts";

// Bun SQLite may return only the last statement's outcome on an exec batch.
// Keep the source's statement boundaries and check every individual result.
function executeSql(db: Database, sql: string) {
  for (const statement of splitSqlStatements(sql)) db.run(statement);
}

const base = "https://test.invalid/takos-next/";
const digest = (s: string) => createHash("sha256").update(s).digest("hex");

test("Edge bootstrap retains the first 14 hashes and changes only reviewed D1-only migrations", async () => {
  const source = await buildMigrationSet();
  const result = await buildEdgeBootstrap(base);
  const files = JSON.parse(result.manifest).files as Array<{
    path: string;
    url: string;
    sha256: string;
    mediaType: string;
  }>;
  expect(files.map((file) => file.path)).toEqual(
    source.entries.map((entry) => entry.name),
  );
  const changed: string[] = [];
  for (const [index, file] of files.entries()) {
    const sql = result.files.get(file.path)!;
    const input = source.entries[index]!;
    expect(file.url).toBe(base + "migrations/" + file.path);
    expect(file.mediaType).toBe("application/sql");
    expect(file.sha256).toBe(digest(sql));
    if (sql !== input.sql) {
      expect(index).toBeGreaterThanOrEqual(14);
      expect(() =>
        edgeBootstrapSql({ ...input, sql: input.sql + "\n" }),
      ).toThrow("Unreviewed");
      changed.push(file.path.slice(0, 4));
    }
  }
  expect(changed).toEqual(["0015", "0016", "0017", "0019", "0055"]);
  expect(result.sha256).toBe(digest(result.manifest));
  expect((await buildEdgeBootstrap(base)).manifest).toBe(result.manifest);
});

test("bootstrap converges with FK enforcement and preserves runtime settings as the parent", async () => {
  const result = await buildEdgeBootstrap(base);
  const db = new Database(":memory:");
  try {
    db.run("PRAGMA foreign_keys=ON");
    for (const sql of result.files.values()) {
      const apply = db.transaction(() => executeSql(db, sql));
      apply.immediate();
      expect(db.query("PRAGMA foreign_keys").get()).toEqual({
        foreign_keys: 1,
      });
    }
    expect(db.query("PRAGMA foreign_key_check").all()).toEqual([]);
    // An empty child table hides stale references from foreign_key_check.
    expect(
      db
        .query(
          "SELECT m.name, fk.[table] FROM sqlite_schema m JOIN pragma_foreign_key_list(m.name) fk " +
            "WHERE m.type='table' AND NOT EXISTS (SELECT 1 FROM sqlite_schema p WHERE p.type='table' AND p.name=fk.[table])",
        )
        .all(),
    ).toEqual([]);
    executeSql(
      db,
      [
        "INSERT INTO accounts(id,type,name,slug) VALUES('a','personal','test','example');",
        "INSERT INTO services(id,account_id,created_at,updated_at) VALUES('s','a','2026-12-12','2026-12-12');",
        "INSERT INTO service_runtime_settings(service_id,account_id) VALUES('s','a');",
        "INSERT INTO service_mcp_endpoints(service_id,name,path) VALUES('s','test','/ping');",
        "INSERT INTO service_runtime_limits(service_id) VALUES('s');",
        "INSERT INTO service_runtime_flags(service_id,flag) VALUES('s','test');",
      ].join("\n"),
    );
    const childCounts = db.query(
      "SELECT (SELECT count(*) FROM service_mcp_endpoints) AS endpoints, " +
        "(SELECT count(*) FROM service_runtime_limits) AS limits, " +
        "(SELECT count(*) FROM service_runtime_flags) AS flags",
    );
    expect(childCounts.get()).toEqual({ endpoints: 1, limits: 1, flags: 1 });
    expect(() =>
      db.run("INSERT INTO service_runtime_flags VALUES('missing','test')"),
    ).toThrow();
    db.run("DELETE FROM service_runtime_settings WHERE service_id='s'");
    expect(childCounts.get()).toEqual({ endpoints: 0, limits: 0, flags: 0 });
  } finally {
    db.close();
  }
});

test("a populated historical table blocks bootstrap before a destructive rewrite", async () => {
  const result = await buildEdgeBootstrap(base);
  const db = new Database(":memory:");
  try {
    db.run("PRAGMA foreign_keys=ON");
    executeSql(
      db,
      "CREATE TABLE deployments(id TEXT); INSERT INTO deployments VALUES ('kept');",
    );
    const apply = db.transaction(() =>
      executeSql(db, result.files.get("0015_deployments_service_id.sql")!),
    );
    expect(() => apply.immediate()).toThrow(/CHECK constraint/);
    expect(db.query("SELECT id FROM deployments").all()).toEqual([
      { id: "kept" },
    ]);
    expect(
      db
        .query(
          "SELECT name FROM sqlite_schema WHERE name='__edge_bootstrap_guard'",
        )
        .all(),
    ).toEqual([]);
  } finally {
    db.close();
  }
});

test("candidate output requires a new directory and never overwrites existing bytes", async () => {
  const root = await mkdtemp(join(tmpdir(), "takos-edge-test-"));
  try {
    const directory = join(root, "candidate");
    for (const bad of [
      "http://example.test/",
      "https://example.test/new",
      "https://example.test/path/?query",
      "https://user@example.test/",
    ]) {
      await expect(buildEdgeBootstrap(bad)).rejects.toThrow("HTTPS");
    }
    const result = await writeEdgeBootstrap(directory, base);
    const manifest = await readFile(
      join(directory, "schema-manifest.json"),
      "utf8",
    );
    expect(digest(manifest)).toBe(result.sha256);
    await expect(writeEdgeBootstrap(directory, base)).rejects.toThrow();
    expect(
      await readFile(join(directory, "schema-manifest.json"), "utf8"),
    ).toBe(manifest);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
