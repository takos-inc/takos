import { expect, test } from "bun:test";
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";

import type { SqlDatabaseBinding } from "../../../../shared/types/bindings.ts";
import {
  createShortcut,
  listShortcuts,
  updateShortcut,
} from "../shortcuts.ts";
import {
  createShortcutGroup,
  deleteShortcutGroup,
  getShortcutGroup,
  updateShortcutGroup,
} from "../shortcut-groups.ts";

test("shortcuts keep user and space scope when enriching referenced services", async () => {
  const client = createClient({ url: ":memory:" });
  try {
    await client.executeMultiple(`
      CREATE TABLE shortcuts (
        id TEXT PRIMARY KEY, user_account_id TEXT NOT NULL,
        account_id TEXT NOT NULL, resource_type TEXT NOT NULL,
        resource_id TEXT NOT NULL, name TEXT NOT NULL, icon TEXT,
        position INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE TABLE services (
        id TEXT PRIMARY KEY, account_id TEXT NOT NULL,
        hostname TEXT NOT NULL, status TEXT NOT NULL
      );
      CREATE TABLE resources (
        id TEXT PRIMARY KEY, owner_account_id TEXT,
        account_id TEXT, name TEXT NOT NULL, type TEXT NOT NULL
      );
      INSERT INTO services VALUES
        ('owned-service', 'space-1', 'owned.example', 'active'),
        ('foreign-service', 'space-2', 'secret.example', 'active');
    `);
    const db = drizzle(client) as unknown as SqlDatabaseBinding;
    const owned = await createShortcut(db, "user-1", "space-1", {
      name: "Owned",
      resourceType: "service",
      resourceId: "owned-service",
    });
    await createShortcut(db, "user-1", "space-1", {
      name: "Foreign target",
      resourceType: "service",
      resourceId: "foreign-service",
    });
    await createShortcut(db, "user-2", "space-1", {
      name: "Other user",
      resourceType: "service",
      resourceId: "owned-service",
    });
    await createShortcut(db, "user-1", "space-2", {
      name: "Other space",
      resourceType: "service",
      resourceId: "foreign-service",
    });

    const listed = new Map(
      (await listShortcuts(db, "user-1", "space-1")).map((shortcut) => [
        shortcut.name,
        shortcut,
      ]),
    );
    expect([...listed.keys()].sort()).toEqual(["Foreign target", "Owned"]);
    expect(listed.get("Owned")?.service_hostname).toBe("owned.example");
    expect(listed.get("Foreign target")?.service_hostname).toBeUndefined();
    expect(await updateShortcut(db, "user-2", "space-1", owned.id, {
      name: "Wrong owner",
    })).toBe(true);
    const after = await listShortcuts(db, "user-1", "space-1");
    expect(after.find((shortcut) => shortcut.id === owned.id)?.name).toBe(
      "Owned",
    );
  } finally {
    client.close();
  }
});

test("shortcut groups retain item order and reject managed group mutation", async () => {
  const client = createClient({ url: ":memory:" });
  try {
    await client.executeMultiple(`
      CREATE TABLE shortcut_groups (
        id TEXT PRIMARY KEY, account_id TEXT NOT NULL,
        name TEXT NOT NULL, icon TEXT, bundle_deployment_id TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE TABLE shortcut_group_items (
        id TEXT PRIMARY KEY, group_id TEXT NOT NULL,
        type TEXT NOT NULL, label TEXT NOT NULL, icon TEXT,
        position INTEGER NOT NULL DEFAULT 0, service_id TEXT,
        ui_path TEXT, resource_id TEXT, url TEXT
      );
    `);
    const db = drizzle(client) as unknown as SqlDatabaseBinding;
    const created = await createShortcutGroup(db, "space-1", {
      name: "Tools",
      items: [
        { id: "item-a", type: "link", label: "A", url: "https://a.test" },
        { id: "item-b", type: "link", label: "B", url: "https://b.test" },
      ],
    });
    expect(created.items.map((item) => item.label)).toEqual(["A", "B"]);
    expect(await getShortcutGroup(db, "space-2", created.id)).toBeNull();
    expect((await updateShortcutGroup(db, "space-1", created.id, {
      name: "Renamed",
    }))?.name).toBe("Renamed");

    await client.execute({
      sql: "UPDATE shortcut_groups SET bundle_deployment_id = ? WHERE id = ?",
      args: ["deployment-1", created.id],
    });
    expect(await updateShortcutGroup(db, "space-1", created.id, {
      name: "Blocked",
    })).toBeNull();
    expect(await deleteShortcutGroup(db, "space-1", created.id)).toBe(false);
    expect((await getShortcutGroup(db, "space-1", created.id))?.name).toBe(
      "Renamed",
    );
  } finally {
    client.close();
  }
});

test("shortcut group create and update chunk item inserts below D1's 100-parameter cap", async () => {
  const client = createClient({ url: ":memory:" });
  let maxBoundParams = 0;
  try {
    await client.executeMultiple(`
      CREATE TABLE shortcut_groups (
        id TEXT PRIMARY KEY, account_id TEXT NOT NULL,
        name TEXT NOT NULL, icon TEXT, bundle_deployment_id TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE TABLE shortcut_group_items (
        id TEXT PRIMARY KEY, group_id TEXT NOT NULL,
        type TEXT NOT NULL, label TEXT NOT NULL, icon TEXT,
        position INTEGER NOT NULL DEFAULT 0, service_id TEXT,
        ui_path TEXT, resource_id TEXT, url TEXT
      );
    `);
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
    const db = drizzle(guardedClient) as unknown as SqlDatabaseBinding;
    const makeItems = (count: number, prefix: string) =>
      Array.from({ length: count }, (_, i) => ({
        id: `${prefix}-${i}`,
        type: "link" as const,
        label: `Item ${i}`,
        url: `https://example.test/${i}`,
      }));

    const created = await createShortcutGroup(db, "space-1", {
      name: "Large",
      items: makeItems(12, "create"),
    });
    expect(created.items.map((item) => item.id)).toEqual(
      makeItems(12, "create").map((item) => item.id),
    );

    const updated = await updateShortcutGroup(db, "space-1", created.id, {
      items: makeItems(15, "update"),
    });
    expect(updated?.items.map((item) => item.id)).toEqual(
      makeItems(15, "update").map((item) => item.id),
    );
    expect(maxBoundParams).toBeLessThanOrEqual(100);
  } finally {
    client.close();
  }
});
