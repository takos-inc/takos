import { test } from "bun:test";
import { assertEquals } from "@takos/test/assert";
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import * as schema from "../../../../infra/db/schema.ts";
import type { Env } from "../../../../shared/types/index.ts";
import {
  cleanupPendingSnapshots,
  getReachableSnapshots,
} from "../snapshot-cleanup.ts";

test("pending snapshot cleanup asks only for failure capability and selects expired rows", async () => {
  const client = createClient({ url: ":memory:" });
  try {
    await client.executeMultiple(`
      CREATE TABLE snapshots (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      INSERT INTO snapshots (id, account_id, status, created_at) VALUES
        ('old-pending', 'space-a', 'pending', '2026-11-29T11:00:00.000Z'),
        ('old-failed', 'space-a', 'failed', '2026-11-29T11:10:00.000Z'),
        ('at-cutoff', 'space-a', 'pending', '2026-11-29T11:30:00.000Z'),
        ('old-complete', 'space-a', 'complete', '2026-11-29T11:00:00.000Z'),
        ('other-space', 'space-b', 'pending', '2026-11-29T11:00:00.000Z');
    `);
    const env = { DB: drizzle(client, { schema }) } as unknown as Env;
    const failed: string[] = [];
    const count = await cleanupPendingSnapshots(
      { async failSnapshot(id: string) { failed.push(id); } },
      env,
      "space-a",
      30,
      { now: () => Date.parse("2026-11-29T12:00:00.000Z") },
    );

    assertEquals(count, 2);
    assertEquals(failed.sort(), ["old-failed", "old-pending"]);
  } finally {
    client.close();
  }
});

test("getReachableSnapshots chunks frontier lookups below D1's 100-parameter cap", async () => {
  const client = createClient({ url: ":memory:" });
  let maxBoundParams = 0;
  try {
    await client.executeMultiple(`
      CREATE TABLE snapshots (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        parent_ids TEXT
      );
    `);
    const childIds = Array.from({ length: 120 }, (_, i) => `child-${i}`);
    await client.execute({
      sql: "INSERT INTO snapshots (id, account_id, parent_ids) VALUES (?, ?, ?)",
      args: ["root", "space-a", JSON.stringify(childIds)],
    });
    for (const id of childIds) {
      await client.execute({
        sql: "INSERT INTO snapshots (id, account_id, parent_ids) VALUES (?, ?, '[]')",
        args: [id, "space-a"],
      });
    }
    const guardedClient = new Proxy(client, {
      get(target, prop, receiver) {
        if (prop === "execute") {
          return (stmt: unknown) => {
            const args =
              typeof stmt === "object" &&
              stmt !== null &&
              "args" in stmt &&
              Array.isArray((stmt as { args: unknown[] }).args)
                ? (stmt as { args: unknown[] }).args
                : [];
            maxBoundParams = Math.max(maxBoundParams, args.length);
            if (args.length > 100) {
              throw new Error(`D1_ERROR: too many SQL variables (${args.length})`);
            }
            return target.execute(stmt as Parameters<typeof target.execute>[0]);
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    });
    const env = { DB: drizzle(guardedClient, { schema }) } as unknown as Env;
    const reachable = await getReachableSnapshots(env, "space-a", "root");
    assertEquals(reachable.size, 121);
    assertEquals(maxBoundParams <= 100, true);
  } finally {
    client.close();
  }
});
