import { expect, test } from "bun:test";
import { createClient, type Client, type ResultSet } from "@libsql/client";
import { AuthorizationError } from "@takos/worker-platform-utils/errors";

import type {
  SqlDatabaseBinding,
  SqlPreparedStatementBinding,
  SqlResultBinding,
} from "../../../../shared/types/bindings.ts";
import {
  createSqlWorkspacePersistence,
  createWorkerWorkspaceCore,
} from "../../../../adapters/workspaces/index.ts";
import {
  checkSpaceAccess,
  checkSpaceAccessById,
} from "../../identity/space-access.ts";
import {
  resolveAllowedCapabilities,
  resolveWorkspaceAuthority,
} from "../capabilities.ts";
import { checkRunAccess } from "../../../../server/routes/runs/access.ts";
import { checkThreadAccess } from "../../threads/thread-read.ts";
import { checkRepoAccess } from "../../source/repository-read.ts";

type RecordedStatement = SqlPreparedStatementBinding & {
  sql: string;
  args: unknown[];
};

function toSqlResult(result: ResultSet): SqlResultBinding {
  return {
    results: result.rows as unknown as Record<string, unknown>[],
    success: true,
    meta: {
      duration: 0,
      size_after: 0,
      rows_read: 0,
      rows_written: result.rowsAffected,
      last_row_id: Number(result.lastInsertRowid ?? 0),
      changed_db: result.rowsAffected > 0,
      changes: result.rowsAffected,
    },
  };
}

function d1Binding(client: Client): SqlDatabaseBinding {
  const prepare = (sql: string): RecordedStatement => {
    const statement = {
      sql,
      args: [] as unknown[],
      bind(...args: unknown[]) {
        statement.args = args;
        return statement;
      },
      async first<T = Record<string, unknown>>(): Promise<T | null> {
        const result = await client.execute({ sql, args: statement.args as [] });
        return (result.rows[0] as T | undefined) ?? null;
      },
      async run<T = Record<string, unknown>>() {
        return toSqlResult(
          await client.execute({ sql, args: statement.args as [] }),
        ) as SqlResultBinding<T>;
      },
      async all<T = Record<string, unknown>>() {
        return toSqlResult(
          await client.execute({ sql, args: statement.args as [] }),
        ) as SqlResultBinding<T>;
      },
      async raw<T = unknown[]>() {
        const result = await client.execute({ sql, args: statement.args as [] });
        return result.rows.map((row) => Object.values(row)) as T[];
      },
    } as unknown as RecordedStatement;
    return statement;
  };

  return {
    prepare,
    async batch<T = Record<string, unknown>>(
      statements: SqlPreparedStatementBinding[],
    ) {
      const recorded = statements as RecordedStatement[];
      const results = await client.batch(
        recorded.map((statement) => ({
          sql: statement.sql,
          args: statement.args as [],
        })),
      );
      return results.map(toSqlResult) as SqlResultBinding<T>[];
    },
    async exec(query: string) {
      await client.executeMultiple(query);
      return { count: 0, duration: 0 };
    },
    withSession() {
      return {
        prepare,
        batch: this.batch.bind(this),
        getBookmark: () => null,
      };
    },
    async dump() {
      return new ArrayBuffer(0);
    },
  };
}

const VICTIM_ID = "0123456789abcdef0123456789abcdef";
const ATTACKER_ID = "fedcba9876543210fedcba9876543210";
const SUSPENDED_WS_ID = "aaaa1111bbbb2222cccc3333dddd4444";
const TIMESTAMP = "2026-12-28T00:00:00.000Z";

async function createShadowFixtureDb(): Promise<Client> {
  const client = createClient({ url: ":memory:" });
  await client.executeMultiple(`
    CREATE TABLE accounts (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      name TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      description TEXT,
      picture TEXT,
      bio TEXT,
      email TEXT,
      trust_tier TEXT NOT NULL DEFAULT 'new',
      setup_completed INTEGER NOT NULL DEFAULT 1,
      default_repository_id TEXT,
      head_snapshot_id TEXT,
      ai_model TEXT,
      model_backend TEXT,
      security_posture TEXT NOT NULL DEFAULT 'standard',
      owner_account_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE account_memberships (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      member_id TEXT NOT NULL,
      role TEXT NOT NULL,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE threads (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      title TEXT,
      locale TEXT,
      status TEXT NOT NULL DEFAULT 'active',
      summary TEXT,
      key_points TEXT NOT NULL DEFAULT '[]',
      retrieval_index INTEGER NOT NULL DEFAULT -1,
      context_window INTEGER NOT NULL DEFAULT 50,
      next_message_sequence INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE runs (
      id TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL,
      account_id TEXT NOT NULL,
      requester_account_id TEXT,
      session_id TEXT,
      parent_run_id TEXT,
      child_thread_id TEXT,
      root_thread_id TEXT,
      root_run_id TEXT,
      agent_type TEXT NOT NULL DEFAULT 'default',
      model TEXT,
      status TEXT NOT NULL,
      last_event_id INTEGER NOT NULL DEFAULT 0,
      input TEXT NOT NULL DEFAULT '{}',
      output TEXT,
      error TEXT,
      usage TEXT NOT NULL DEFAULT '{}',
      service_id TEXT,
      service_heartbeat TEXT,
      lease_version INTEGER NOT NULL DEFAULT 0,
      completion_key TEXT,
      transcript_sequence_start INTEGER,
      engine_checkpoint TEXT,
      engine_checkpoint_updated_at TEXT,
      started_at TEXT,
      completed_at TEXT,
      created_at TEXT NOT NULL
    );
    CREATE TABLE repositories (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      name TEXT NOT NULL,
      description TEXT,
      visibility TEXT NOT NULL DEFAULT 'private',
      default_branch TEXT NOT NULL DEFAULT 'main',
      forked_from_id TEXT,
      remote_clone_url TEXT,
      remote_store_actor_url TEXT,
      stars INTEGER NOT NULL DEFAULT 0,
      forks INTEGER NOT NULL DEFAULT 0,
      git_enabled INTEGER NOT NULL DEFAULT 0,
      primary_language TEXT,
      license TEXT,
      featured INTEGER NOT NULL DEFAULT 0,
      install_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    INSERT INTO accounts (id, type, status, name, slug, security_posture, owner_account_id, created_at, updated_at) VALUES
      ('${VICTIM_ID}', 'user', 'active', 'Victim', 'owner', 'restricted_egress', NULL, '${TIMESTAMP}', '${TIMESTAMP}'),
      ('${ATTACKER_ID}', 'user', 'active', 'Attacker', 'owner-1', 'standard', NULL, '${TIMESTAMP}', '${TIMESTAMP}'),
      ('${SUSPENDED_WS_ID}', 'team', 'suspended', 'Suspended WS', 'suspended-ws', 'restricted_egress', '${ATTACKER_ID}', '${TIMESTAMP}', '${TIMESTAMP}');
    INSERT INTO account_memberships VALUES
      ('mem_victim', '${VICTIM_ID}', '${VICTIM_ID}', 'owner', 'active', '${TIMESTAMP}', '${TIMESTAMP}'),
      ('mem_attacker', '${ATTACKER_ID}', '${ATTACKER_ID}', 'owner', 'active', '${TIMESTAMP}', '${TIMESTAMP}'),
      ('mem_suspended', '${SUSPENDED_WS_ID}', '${ATTACKER_ID}', 'owner', 'active', '${TIMESTAMP}', '${TIMESTAMP}');
    INSERT INTO threads (id, account_id, title, status, created_at, updated_at) VALUES
      ('thread_victim', '${VICTIM_ID}', 'Victim Secret Thread', 'active', '${TIMESTAMP}', '${TIMESTAMP}');
    INSERT INTO runs (id, thread_id, account_id, requester_account_id, status, created_at) VALUES
      ('run_victim', 'thread_victim', '${VICTIM_ID}', '${VICTIM_ID}', 'running', '${TIMESTAMP}');
    INSERT INTO repositories (id, account_id, name, visibility, created_at, updated_at) VALUES
      ('repo_victim', '${VICTIM_ID}', 'victim-private-repo', 'private', '${TIMESTAMP}', '${TIMESTAMP}');
  `);
  return client;
}

test("workspace creation enforces cross-column id/slug uniqueness and refuses reserved selector 'me'", async () => {
  const client = await createShadowFixtureDb();
  try {
    const db = d1Binding(client);
    const core = createWorkerWorkspaceCore(db);
    const persistence = createSqlWorkspacePersistence(db);

    // Slug availability must treat existing accounts.id values and 'me' as unavailable.
    expect(await persistence.isWorkspaceSlugAvailable(VICTIM_ID)).toBe(false);
    expect(await persistence.isWorkspaceSlugAvailable("me")).toBe(false);
    expect(await persistence.isWorkspaceIdAvailable("owner")).toBe(false);
    expect(await persistence.isWorkspaceIdAvailable("me")).toBe(false);

    // Creating a workspace named after the victim's 32-char hex ID must NOT allocate slug === VICTIM_ID.
    const created = await core.create(ATTACKER_ID, { name: VICTIM_ID });
    expect(created.slug).not.toBe(VICTIM_ID);

    // Creating a workspace named 'me' must NOT allocate slug === 'me'.
    const meNamed = await core.create(ATTACKER_ID, { name: "me" });
    expect(meNamed.slug).not.toBe("me");
  } finally {
    client.close();
  }
});

test("exact-ID ownership checks reject pre-existing shadowing workspace slugs across authority, capabilities, runs, threads, and repos", async () => {
  const client = await createShadowFixtureDb();
  try {
    const db = d1Binding(client);
    // Simulate legacy/pre-existing rows where attacker workspaces carry slugs
    // equal to victim's canonical ID and to attacker's own suspended workspace ID.
    await client.executeMultiple(`
      INSERT INTO accounts (id, type, status, name, slug, security_posture, owner_account_id, created_at, updated_at) VALUES
        ('ws_shadow_victim', 'team', 'active', 'Shadow Victim', '${VICTIM_ID}', 'standard', '${ATTACKER_ID}', '${TIMESTAMP}', '${TIMESTAMP}'),
        ('ws_shadow_suspended', 'team', 'active', 'Shadow Suspended', '${SUSPENDED_WS_ID}', 'standard', '${ATTACKER_ID}', '${TIMESTAMP}', '${TIMESTAMP}');
      INSERT INTO account_memberships VALUES
        ('mem_shadow_victim', 'ws_shadow_victim', '${ATTACKER_ID}', 'owner', 'active', '${TIMESTAMP}', '${TIMESTAMP}'),
        ('mem_shadow_suspended', 'ws_shadow_suspended', '${ATTACKER_ID}', 'owner', 'active', '${TIMESTAMP}', '${TIMESTAMP}');
    `);

    const persistence = createSqlWorkspacePersistence(db);

    // Cross-tenant slug shadowing is rejected by exact-ID resolution and all ownership checks.
    expect(
      await persistence.resolveByIdForPrincipal(ATTACKER_ID, VICTIM_ID),
    ).toBeNull();
    expect(
      await resolveWorkspaceAuthority(db, VICTIM_ID, ATTACKER_ID),
    ).toBeNull();
    await expect(
      resolveAllowedCapabilities({
        db,
        spaceId: VICTIM_ID,
        userId: ATTACKER_ID,
      }),
    ).rejects.toThrow(AuthorizationError);
    expect(await checkSpaceAccessById(db, VICTIM_ID, ATTACKER_ID)).toBeNull();
    expect(await checkRunAccess(db, "run_victim", ATTACKER_ID)).toBeNull();
    expect(await checkThreadAccess(db, "thread_victim", ATTACKER_ID)).toBeNull();
    expect(
      await checkRepoAccess({ DB: db }, "repo_victim", ATTACKER_ID),
    ).toBeNull();

    // Single-principal suspension bypass via shadowing slug is also rejected.
    expect(
      await resolveWorkspaceAuthority(db, SUSPENDED_WS_ID, ATTACKER_ID),
    ).toBeNull();
    expect(
      await checkSpaceAccessById(db, SUSPENDED_WS_ID, ATTACKER_ID),
    ).toBeNull();

    // Positive controls: legitimate owner retains full access and URL slug lookup still works.
    expect(
      await resolveWorkspaceAuthority(db, VICTIM_ID, VICTIM_ID),
    ).toBe("owner");
    const victimCaps = await resolveAllowedCapabilities({
      db,
      spaceId: VICTIM_ID,
      userId: VICTIM_ID,
    });
    expect(victimCaps.ctx.securityPosture).toBe("restricted_egress");
    expect(victimCaps.allowed.has("egress.http")).toBe(false);
    expect(victimCaps.allowed.has("oauth.exchange")).toBe(false);
    expect((await checkRunAccess(db, "run_victim", VICTIM_ID))?.run.id).toBe(
      "run_victim",
    );
    expect(
      (await checkThreadAccess(db, "thread_victim", VICTIM_ID))?.thread.id,
    ).toBe("thread_victim");
    expect(
      (await checkRepoAccess({ DB: db }, "repo_victim", VICTIM_ID))?.access,
    ).toBe("owner");
    expect(
      (await checkSpaceAccess(db, "owner", VICTIM_ID))?.space.id,
    ).toBe(VICTIM_ID);
  } finally {
    client.close();
  }
});
