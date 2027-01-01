import { expect, test } from "bun:test";
import { Database as BunSqlite } from "bun:sqlite";

import { getDb } from "../../../infra/db/index.ts";
import type { SqlDatabaseBinding } from "../../../shared/types/bindings.ts";
import type { Env } from "../../../shared/types/index.ts";
import { cleanupUserSessions } from "../identity/auth-utils.ts";
import { searchClaims } from "../memory-graph/claim-store.ts";
import { bumpMemoryAccess } from "../memory/memories.ts";
import {
  ensureAndGetNotificationPreferences,
  updateNotificationPreferences,
} from "../notifications/notification-preferences.ts";
import { runR2OrphanedObjectGcBatch } from "../r2/orphaned-object-gc.ts";
import {
  deleteStorageRowsByDescendantPath,
  listDescendantFileR2Keys,
} from "../space-storage/space-storage-cleanup.ts";
import { listStorageFilesForArchive } from "../space-storage/space-storage-metadata.ts";
import { renameStorageItem } from "../space-storage/space-storage-tree.ts";
import { runGC } from "../sync/snapshot-cleanup.ts";
import { getBranchesByNames } from "../takos-git/local/core/refs.ts";
import { searchSpaceThreads } from "../threads/thread-search.ts";

const D1_MAX_BOUND_PARAMS = 100;
const LONG_STORAGE_FOLDER = `Folder_Literal-${"a".repeat(56)}`;
const LONG_CLAIM_QUERY = `Claim%_\\Literal-${"a".repeat(56)}`;

/**
 * In-memory SQLite adapter matching the Cloudflare D1 binding surface while
 * enforcing production D1 limits that libsql local tests hide:
 *   1. Bound-parameter ceiling of 100 variables per statement
 *   2. Rejection of SQL LIKE operators (D1 Error 7500 complexity limit)
 */
function createStrictD1Binding(sqlite: BunSqlite): {
  binding: SqlDatabaseBinding;
  stats: { maxParamsSeen: number; statementCount: number };
} {
  const stats = { maxParamsSeen: 0, statementCount: 0 };

  function assertD1Safe(sqlText: string, params: unknown[]) {
    stats.statementCount += 1;
    if (params.length > stats.maxParamsSeen) {
      stats.maxParamsSeen = params.length;
    }
    if (params.length > D1_MAX_BOUND_PARAMS) {
      throw new Error(
        `D1_ERROR: too many SQL variables (${params.length} > ${D1_MAX_BOUND_PARAMS})`,
      );
    }
    if (/\bLIKE\b/i.test(sqlText)) {
      throw new Error(
        `D1_ERROR: LIKE or GLOB pattern too complex (code 7500): ${sqlText}`,
      );
    }
  }

  function makeStatement(sqlText: string, params: unknown[] = []) {
    return {
      bind(...nextParams: unknown[]) {
        return makeStatement(sqlText, nextParams);
      },
      async all<T = Record<string, unknown>>() {
        assertD1Safe(sqlText, params);
        const stmt = sqlite.query(sqlText);
        const results = stmt.all(...(params as never[])) as T[];
        return {
          results,
          success: true,
          meta: { changes: 0, last_row_id: 0 },
        };
      },
      async first<T = Record<string, unknown>>(colName?: string) {
        assertD1Safe(sqlText, params);
        const stmt = sqlite.query(sqlText);
        const row = stmt.get(...(params as never[])) as
          | Record<string, unknown>
          | null;
        if (!row) return null;
        if (colName) return (row[colName] ?? null) as T;
        return row as T;
      },
      async raw<T = unknown[]>(options?: { columnNames?: boolean }) {
        assertD1Safe(sqlText, params);
        const stmt = sqlite.query(sqlText);
        const rows = stmt.values(...(params as never[])) as T[];
        if (options?.columnNames) {
          return [stmt.columnNames as unknown as T, ...rows];
        }
        return rows;
      },
      async run() {
        assertD1Safe(sqlText, params);
        const stmt = sqlite.query(sqlText);
        const info = stmt.run(...(params as never[]));
        return {
          results: [],
          success: true,
          meta: {
            changes: info.changes,
            last_row_id: Number(info.lastInsertRowid ?? 0),
          },
        };
      },
    };
  }

  const binding = {
    prepare(sqlText: string) {
      return makeStatement(sqlText);
    },
    async batch(statements: Array<{ all(): Promise<unknown> }>) {
      const results = [];
      for (const stmt of statements) {
        results.push(await stmt.all());
      }
      return results;
    },
    async exec(sqlText: string) {
      sqlite.exec(sqlText);
      return { count: 1, duration: 0 };
    },
  } as unknown as SqlDatabaseBinding;

  return { binding, stats };
}

test("strict D1 harness enforces both the 100-param cap and LIKE ban", async () => {
  const sqlite = new BunSqlite(":memory:");
  const { binding } = createStrictD1Binding(sqlite);
  try {
    const placeholders = Array.from({ length: 101 }, () => "?").join(",");
    const values = Array.from({ length: 101 }, (_, i) => i);
    await expect(
      binding.prepare(`SELECT ${placeholders}`).bind(...values).all(),
    ).rejects.toThrow("too many SQL variables");
    await expect(
      binding.prepare("SELECT 1 WHERE 'a' LIKE ?").bind("%a%").all(),
    ).rejects.toThrow("code 7500");
  } finally {
    sqlite.close();
  }
});

test("space-storage prefix queries and claim search avoid SQL LIKE on >50-char metacharacter inputs", async () => {
  expect(new TextEncoder().encode(LONG_STORAGE_FOLDER).byteLength).toBeGreaterThan(
    50,
  );
  expect(new TextEncoder().encode(LONG_CLAIM_QUERY).byteLength).toBeGreaterThan(
    50,
  );

  const sqlite = new BunSqlite(":memory:");
  sqlite.exec(`
    CREATE TABLE account_storage_files (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      parent_id TEXT,
      name TEXT NOT NULL,
      path TEXT NOT NULL,
      type TEXT NOT NULL,
      size INTEGER NOT NULL DEFAULT 0,
      mime_type TEXT,
      r2_key TEXT,
      sha256 TEXT,
      upload_status TEXT NOT NULL DEFAULT 'completed',
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE memory_claims (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      claim_type TEXT NOT NULL,
      subject TEXT NOT NULL,
      predicate TEXT NOT NULL,
      object TEXT NOT NULL,
      confidence REAL NOT NULL,
      status TEXT NOT NULL,
      superseded_by TEXT,
      source_run_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);

  const now = "2026-12-10T00:00:00.000Z";
  const folderPath = `/${LONG_STORAGE_FOLDER}`;
  const decoyFolderPath = `/${LONG_STORAGE_FOLDER.replace("_", "X")}`;

  sqlite.query(
    `INSERT INTO account_storage_files
      (id, account_id, parent_id, name, path, type, size, r2_key, upload_status, created_by, created_at, updated_at)
     VALUES (?, 'space_1', ?, ?, ?, ?, ?, ?, 'completed', 'user_1', ?, ?)`,
  ).run("dir_1", null, LONG_STORAGE_FOLDER, folderPath, "folder", 0, null, now, now);
  sqlite.query(
    `INSERT INTO account_storage_files
      (id, account_id, parent_id, name, path, type, size, r2_key, upload_status, created_by, created_at, updated_at)
     VALUES (?, 'space_1', ?, ?, ?, ?, ?, ?, 'completed', 'user_1', ?, ?)`,
  ).run(
    "file_child",
    "dir_1",
    "notes.txt",
    `${folderPath}/notes.txt`,
    "file",
    12,
    "r2/child",
    now,
    now,
  );
  sqlite.query(
    `INSERT INTO account_storage_files
      (id, account_id, parent_id, name, path, type, size, r2_key, upload_status, created_by, created_at, updated_at)
     VALUES (?, 'space_1', ?, ?, ?, ?, ?, ?, 'completed', 'user_1', ?, ?)`,
  ).run(
    "file_decoy",
    null,
    "decoy.txt",
    `${decoyFolderPath}/decoy.txt`,
    "file",
    12,
    "r2/decoy",
    now,
    now,
  );

  sqlite.query(
    `INSERT INTO memory_claims
      (id, account_id, claim_type, subject, predicate, object, confidence, status, created_at, updated_at)
     VALUES (?, 'space_1', 'fact', ?, 'uses', 'value', 0.9, 'active', ?, ?)`,
  ).run("claim_exact", `Subject ${LONG_CLAIM_QUERY.toUpperCase()}`, now, now);
  sqlite.query(
    `INSERT INTO memory_claims
      (id, account_id, claim_type, subject, predicate, object, confidence, status, created_at, updated_at)
     VALUES (?, 'space_1', 'fact', ?, 'uses', 'value', 0.8, 'active', ?, ?)`,
  ).run(
    "claim_decoy",
    `Subject ${LONG_CLAIM_QUERY.replace("%_", "XX").toUpperCase()}`,
    now,
    now,
  );

  const { binding } = createStrictD1Binding(sqlite);
  try {
    const archived = await listStorageFilesForArchive(
      binding,
      "space_1",
      `${folderPath}/`,
    );
    expect(archived.files.map((f) => f.id)).toEqual(["file_child"]);

    const db = getDb(binding);
    const r2Keys = await listDescendantFileR2Keys(db, "space_1", folderPath);
    expect(r2Keys).toEqual(["r2/child"]);

    const renamedName = `${LONG_STORAGE_FOLDER}-renamed`;
    await renameStorageItem(binding, "space_1", "dir_1", { name: renamedName });
    const updatedRow = sqlite.query(
      "SELECT path FROM account_storage_files WHERE id = 'file_child'",
    ).get() as { path: string };
    expect(updatedRow.path).toBe(`/${renamedName}/notes.txt`);

    await deleteStorageRowsByDescendantPath(db, "space_1", `/${renamedName}`);
    const remaining = sqlite.query(
      "SELECT id FROM account_storage_files ORDER BY id",
    ).all() as Array<{ id: string }>;
    expect(remaining.map((r) => r.id)).toEqual(["dir_1", "file_decoy"]);

    const claims = await searchClaims(binding, "space_1", LONG_CLAIM_QUERY);
    expect(claims.map((c) => c.id)).toEqual(["claim_exact"]);
  } finally {
    sqlite.close();
  }
});

test("D1 100-param cap holds across >120 items in thread search, session cleanup, GC, memories, refs, and notifications", async () => {
  const sqlite = new BunSqlite(":memory:");
  sqlite.exec(`
    CREATE TABLE accounts (
      id TEXT PRIMARY KEY,
      head_snapshot_id TEXT
    );
    CREATE TABLE threads (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      title TEXT,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE messages (
      id TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      sequence INTEGER NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE auth_sessions (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE blobs (
      account_id TEXT NOT NULL,
      hash TEXT NOT NULL,
      size INTEGER NOT NULL DEFAULT 1,
      refcount INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      PRIMARY KEY (account_id, hash)
    );
    CREATE TABLE sessions (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      status TEXT NOT NULL,
      head_snapshot_id TEXT,
      base_snapshot_id TEXT
    );
    CREATE TABLE session_files (
      session_id TEXT NOT NULL,
      path TEXT NOT NULL,
      hash TEXT NOT NULL,
      PRIMARY KEY (session_id, path)
    );
    CREATE TABLE snapshots (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      tree_key TEXT NOT NULL,
      parent_ids TEXT,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE memories (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      access_count INTEGER DEFAULT 0,
      last_accessed_at TEXT,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE branches (
      id TEXT PRIMARY KEY,
      repo_id TEXT NOT NULL,
      name TEXT NOT NULL,
      commit_sha TEXT NOT NULL,
      is_default INTEGER NOT NULL DEFAULT 0,
      is_protected INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE notification_preferences (
      account_id TEXT NOT NULL,
      type TEXT NOT NULL,
      channel TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (account_id, type, channel)
    );
  `);

  const now = "2026-12-10T00:00:00.000Z";
  sqlite.query("INSERT INTO accounts (id, head_snapshot_id) VALUES ('space_big', NULL)").run();

  const itemCount = 125;
  const blobObjects: Array<{ key: string; uploaded: Date }> = [];
  const treeObjects: Array<{ key: string; uploaded: Date }> = [];
  const memoryIds: string[] = [];
  const branchNames: string[] = [];
  const oldDate = new Date("2026-01-01T00:00:00.000Z");

  for (let i = 0; i < itemCount; i++) {
    const pad = String(i).padStart(3, "0");
    sqlite.query(
      "INSERT INTO threads (id, account_id, title, status, created_at, updated_at) VALUES (?, 'space_big', ?, 'active', ?, ?)",
    ).run(`thread_${pad}`, `Title ${pad}`, now, now);
    sqlite.query(
      "INSERT INTO messages (id, thread_id, role, content, sequence, created_at) VALUES (?, ?, 'user', ?, 1, ?)",
    ).run(`msg_${pad}`, `thread_${pad}`, i === 120 ? "needle-match-120" : `body-${pad}`, now);

    sqlite.query(
      "INSERT INTO auth_sessions (id, account_id, created_at) VALUES (?, 'user_big', ?)",
    ).run(`sess_${pad}`, `2026-12-10T00:${String(Math.floor(i / 60)).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}.000Z`);

    const hash = `${pad}${"a".repeat(61)}`;
    blobObjects.push({ key: `blobs/space_big/${hash}`, uploaded: oldDate });
    treeObjects.push({
      key: `trees/space_big/snap_${pad}.json.gz`,
      uploaded: oldDate,
    });
    sqlite.query(
      "INSERT INTO blobs (account_id, hash, size, refcount, created_at) VALUES ('space_big', ?, 1, 0, ?)",
    ).run(hash, now);

    sqlite.query(
      "INSERT INTO sessions (id, account_id, status) VALUES (?, 'space_big', 'dead')",
    ).run(`dead_s_${pad}`);
    sqlite.query(
      "INSERT INTO session_files (session_id, path, hash) VALUES (?, 'f.txt', ?)",
    ).run(`dead_s_${pad}`, hash);
    sqlite.query(
      "INSERT INTO sessions (id, account_id, status) VALUES (?, 'space_big', 'running')",
    ).run(`run_s_${pad}`);

    const memId = `mem_${pad}`;
    memoryIds.push(memId);
    sqlite.query(
      "INSERT INTO memories (id, account_id, access_count, updated_at) VALUES (?, 'space_big', 0, ?)",
    ).run(memId, now);

    const branchName = `feature/br-${pad}`;
    branchNames.push(branchName);
    sqlite.query(
      "INSERT INTO branches (id, repo_id, name, commit_sha, is_default, is_protected, created_at, updated_at) VALUES (?, 'repo_big', ?, ?, 0, 0, ?, ?)",
    ).run(`b_${pad}`, branchName, "a".repeat(40), now, now);
  }

  const { binding, stats } = createStrictD1Binding(sqlite);
  try {
    // 1. Thread keyword search across 125 threads (JOIN, O(1) params)
    const searchRes = await searchSpaceThreads({
      env: { DB: binding } as unknown as Env,
      accountId: "user_big",
      spaceId: "space_big",
      query: "needle-match-120",
      type: "keyword",
      limit: 10,
      offset: 0,
    });
    expect(searchRes.results.map((r) => r.message.id)).toEqual(["msg_120"]);

    // 2. Session cleanup keeping >100 sessions via subquery
    await cleanupUserSessions(binding, "user_big", 110);
    const remainingSessions = sqlite.query(
      "SELECT COUNT(*) as cnt FROM auth_sessions WHERE account_id = 'user_big'",
    ).get() as { cnt: number };
    expect(remainingSessions.cnt).toBe(110);

    // 3. Background R2 orphaned-object GC across 125 blobs + 125 trees
    const deletedR2Keys: string[] = [];
    const sourceBucket = {
      async list(opts: { prefix?: string }) {
        if (opts.prefix === "blobs/") return { objects: blobObjects, truncated: false };
        if (opts.prefix === "trees/") return { objects: treeObjects, truncated: false };
        return { objects: [], truncated: false };
      },
      async delete(keys: string[]) {
        deletedR2Keys.push(...keys);
      },
    };
    const offloadBucket = {
      async get() {
        return null;
      },
      async put() {},
    };
    const r2Summary = await runR2OrphanedObjectGcBatch(
      {
        DB: binding,
        TENANT_SOURCE: sourceBucket as never,
        TAKOS_OFFLOAD: offloadBucket as never,
      },
      { listLimit: 200, maxDeletes: 200, minAgeMinutes: 60 },
    );
    expect(r2Summary.deleted.trees).toBe(itemCount);
    expect(deletedR2Keys.length).toBe(itemCount);

    // 4. Snapshot GC across 125 dead sessions + 125 running sessions + 125 blobs
    const gcDeletedBlobs: string[] = [];
    const gcResult = await runGC(
      {
        async deleteBlobs(hashes: string[]) {
          gcDeletedBlobs.push(...hashes);
        },
        async getTree() {
          return {};
        },
        async decreaseBlobRefcount() {},
        async deleteTree() {},
        async failSnapshot() {},
      },
      { DB: binding } as unknown as Env,
      "space_big",
    );
    expect(gcResult.deletedSessionFiles).toBe(itemCount);
    expect(gcResult.deletedBlobs).toBe(itemCount);
    expect(gcDeletedBlobs.length).toBe(itemCount);

    // 5. Memory access bump across 125 ids
    await bumpMemoryAccess(binding, memoryIds, now);
    const bumped = sqlite.query(
      "SELECT COUNT(*) as cnt FROM memories WHERE access_count = 1",
    ).get() as { cnt: number };
    expect(bumped.cnt).toBe(itemCount);

    // 6. Git branch lookup across 125 names
    const branchesMap = await getBranchesByNames(binding, "repo_big", branchNames);
    expect(branchesMap.size).toBe(itemCount);

    // 7. Notification preferences multi-row chunked inserts
    await ensureAndGetNotificationPreferences(binding, "user_notif");
    await updateNotificationPreferences(binding, "user_notif_2", [
      { type: "run.completed", channel: "in_app", enabled: false },
    ]);

    expect(stats.statementCount).toBeGreaterThan(20);
    expect(stats.maxParamsSeen).toBeLessThanOrEqual(D1_MAX_BOUND_PARAMS);
  } finally {
    sqlite.close();
  }
});
