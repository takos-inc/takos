import { expect, test } from "bun:test";
import { createClient, type Client, type ResultSet } from "@libsql/client";

import type {
  SqlDatabaseBinding,
  SqlPreparedStatementBinding,
  SqlResultBinding,
} from "../../../../shared/types/bindings.ts";
import type { User } from "../../../../shared/types/index.ts";
import { requestAccountDeletion } from "../../identity/privacy-rights.ts";
import {
  createThreadShare,
  readPublicThreadShare,
} from "../thread-shares.ts";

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

const TIMESTAMP = "2026-12-28T00:00:00.000Z";

async function createShareFixtureDb(): Promise<Client> {
  const client = createClient({ url: ":memory:" });
  await client.executeMultiple(`
    CREATE TABLE accounts (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      name TEXT NOT NULL,
      slug TEXT NOT NULL,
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
    CREATE TABLE account_metadata (
      account_id TEXT NOT NULL,
      key TEXT NOT NULL,
      value TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (account_id, key)
    );
    CREATE TABLE auth_sessions (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      token_hash TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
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
    CREATE TABLE messages (
      id TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      tool_calls TEXT,
      tool_call_id TEXT,
      run_id TEXT,
      sequence INTEGER NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE thread_shares (
      id TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL,
      account_id TEXT NOT NULL,
      created_by_account_id TEXT,
      token TEXT NOT NULL UNIQUE,
      mode TEXT NOT NULL DEFAULT 'public',
      password_hash TEXT,
      expires_at TEXT,
      revoked_at TEXT,
      last_accessed_at TEXT,
      created_at TEXT NOT NULL
    );

    INSERT INTO accounts (id, type, status, name, slug, owner_account_id, created_at, updated_at) VALUES
      ('user_a', 'user', 'active', 'User A', 'user-a', NULL, '${TIMESTAMP}', '${TIMESTAMP}'),
      ('team_a', 'team', 'active', 'Team A', 'team-a', 'user_a', '${TIMESTAMP}', '${TIMESTAMP}'),
      ('user_b', 'user', 'active', 'User B', 'user-b', NULL, '${TIMESTAMP}', '${TIMESTAMP}');
    INSERT INTO account_memberships VALUES
      ('mem_user_a', 'user_a', 'user_a', 'owner', 'active', '${TIMESTAMP}', '${TIMESTAMP}'),
      ('mem_team_a', 'team_a', 'user_a', 'owner', 'active', '${TIMESTAMP}', '${TIMESTAMP}'),
      ('mem_user_b', 'user_b', 'user_b', 'owner', 'active', '${TIMESTAMP}', '${TIMESTAMP}');
    INSERT INTO threads (id, account_id, title, status, created_at, updated_at) VALUES
      ('thread_personal', 'user_a', 'Personal Thread', 'active', '${TIMESTAMP}', '${TIMESTAMP}'),
      ('thread_team', 'team_a', 'Team Thread', 'active', '${TIMESTAMP}', '${TIMESTAMP}'),
      ('thread_other', 'user_b', 'Other User Thread', 'active', '${TIMESTAMP}', '${TIMESTAMP}');
    INSERT INTO messages (id, thread_id, role, content, sequence, created_at) VALUES
      ('msg_1', 'thread_personal', 'user', 'hello personal', 1, '${TIMESTAMP}'),
      ('msg_2', 'thread_team', 'user', 'hello team', 1, '${TIMESTAMP}'),
      ('msg_3', 'thread_other', 'user', 'hello other', 1, '${TIMESTAMP}');
  `);
  return client;
}

const USER_A: User = {
  id: "user_a",
  email: "a@example.test",
  name: "User A",
  username: "user-a",
  bio: null,
  picture: null,
  trust_tier: "normal",
  setup_completed: true,
  created_at: TIMESTAMP,
  updated_at: TIMESTAMP,
};

test("readPublicThreadShare blocks shares on suspended/pending_deletion accounts, suspended owners, and mismatched space_id", async () => {
  const client = await createShareFixtureDb();
  try {
    const db = d1Binding(client);

    const personal = await createThreadShare({
      db,
      threadId: "thread_personal",
      spaceId: "user_a",
      createdBy: "user_a",
      mode: "public",
    });
    const team = await createThreadShare({
      db,
      threadId: "thread_team",
      spaceId: "team_a",
      createdBy: "user_a",
      mode: "password",
      password: "super-secret-password",
    });

    // Positive controls: active personal and active team shares succeed.
    const personalRead = await readPublicThreadShare({
      db,
      token: personal.share.token,
    });
    expect("error" in personalRead).toBe(false);
    if (!("error" in personalRead)) {
      expect(personalRead.thread.id).toBe("thread_personal");
      expect(personalRead.messages[0]?.content).toBe("hello personal");
    }
    const teamRead = await readPublicThreadShare({
      db,
      token: team.share.token,
      password: "super-secret-password",
    });
    expect("error" in teamRead).toBe(false);

    // Suspending the team workspace immediately blocks public reads (including password prompt).
    await client.execute("UPDATE accounts SET status = 'suspended' WHERE id = 'team_a'");
    expect(
      await readPublicThreadShare({ db, token: team.share.token }),
    ).toEqual({ error: "not_found" });
    await client.execute("UPDATE accounts SET status = 'active' WHERE id = 'team_a'");

    // Suspending the owner principal blocks BOTH personal and owned team shares even if unrevoked.
    await client.execute("UPDATE accounts SET status = 'pending_deletion' WHERE id = 'user_a'");
    expect(
      await readPublicThreadShare({ db, token: personal.share.token }),
    ).toEqual({ error: "not_found" });
    expect(
      await readPublicThreadShare({
        db,
        token: team.share.token,
        password: "super-secret-password",
      }),
    ).toEqual({ error: "not_found" });
    await client.execute("UPDATE accounts SET status = 'active' WHERE id = 'user_a'");

    // Suspending the owner membership witness also blocks reads.
    await client.execute(
      "UPDATE account_memberships SET status = 'suspended' WHERE id = 'mem_team_a'",
    );
    expect(
      await readPublicThreadShare({
        db,
        token: team.share.token,
        password: "super-secret-password",
      }),
    ).toEqual({ error: "not_found" });
    await client.execute(
      "UPDATE account_memberships SET status = 'active' WHERE id = 'mem_team_a'",
    );

    // Suspending the personal workspace owner membership witness blocks personal shares,
    // while an active personal account with no pre-created membership row stays readable.
    await client.execute(
      "UPDATE account_memberships SET status = 'suspended' WHERE id = 'mem_user_a'",
    );
    expect(
      await readPublicThreadShare({ db, token: personal.share.token }),
    ).toEqual({ error: "not_found" });
    await client.execute(
      "DELETE FROM account_memberships WHERE id = 'mem_user_a'",
    );
    const personalWithoutWitness = await readPublicThreadShare({
      db,
      token: personal.share.token,
    });
    expect("error" in personalWithoutWitness).toBe(false);
    await client.execute(
      `INSERT INTO account_memberships VALUES ('mem_user_a', 'user_a', 'user_a', 'owner', 'active', '${TIMESTAMP}', '${TIMESTAMP}')`,
    );

    // Mismatched share.space_id vs threads.account_id is rejected.
    await client.execute(`
      INSERT INTO thread_shares (id, thread_id, account_id, created_by_account_id, token, mode, created_at)
      VALUES ('share_mismatch', 'thread_other', 'user_a', 'user_a', 'tok_mismatch', 'public', '${TIMESTAMP}')
    `);
    expect(
      await readPublicThreadShare({ db, token: "tok_mismatch" }),
    ).toEqual({ error: "not_found" });
  } finally {
    client.close();
  }
});

test("requestAccountDeletion revokes active personal and owned team thread shares without affecting other users", async () => {
  const client = await createShareFixtureDb();
  try {
    const db = d1Binding(client);

    const personal = await createThreadShare({
      db,
      threadId: "thread_personal",
      spaceId: "user_a",
      createdBy: "user_a",
      mode: "public",
    });
    const team = await createThreadShare({
      db,
      threadId: "thread_team",
      spaceId: "team_a",
      createdBy: "user_a",
      mode: "public",
    });
    const other = await createThreadShare({
      db,
      threadId: "thread_other",
      spaceId: "user_b",
      createdBy: "user_b",
      mode: "public",
    });

    const deletion = await requestAccountDeletion(db, USER_A, {
      reason: "close account",
    });
    expect(deletion.account_status).toBe("pending_deletion");
    expect(deletion.revoked.thread_shares).toBe(2);

    // Both of user_a's shares are revoked in DB and unreadable.
    const revokedRows = await client.execute(
      "SELECT id, revoked_at FROM thread_shares WHERE id IN (?, ?) ORDER BY id",
      [personal.share.id, team.share.id],
    );
    for (const row of revokedRows.rows) {
      expect(typeof row.revoked_at).toBe("string");
    }
    expect(
      await readPublicThreadShare({ db, token: personal.share.token }),
    ).toEqual({ error: "not_found" });
    expect(
      await readPublicThreadShare({ db, token: team.share.token }),
    ).toEqual({ error: "not_found" });

    // Unrelated user's share remains intact and readable.
    const otherRead = await readPublicThreadShare({
      db,
      token: other.share.token,
    });
    expect("error" in otherRead).toBe(false);
  } finally {
    client.close();
  }
});
