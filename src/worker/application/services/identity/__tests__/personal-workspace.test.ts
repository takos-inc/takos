import { expect, spyOn, test } from "bun:test";
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";

import type { Env } from "../../../../shared/types/index.ts";
import { operatorPreinstallAuthorizationDeps } from "../../platform/operator-preinstall-authorization.ts";
import { spaceCrudWriteDeps } from "../space-crud-write.ts";
import { getOrCreatePersonalWorkspace } from "../spaces.ts";

test("personal workspace repairs its ownership before preinstall and skips unresolved users", async () => {
  const client = createClient({ url: ":memory:" });
  const env = {
    DB: drizzle(client),
    TAKOS_FEATURED_APPS_PREINSTALL: "true",
    TAKOS_FEATURED_APP_INSTALL_SUBJECT: "operator-subject",
    TAKOS_FEATURED_APP_INSTALL_ACCOUNT_ID: "operator-workspace",
    OIDC_ISSUER_URL: "https://accounts.test",
    OIDC_CLIENT_ID: "takos",
    ENCRYPTION_KEY: "test-key",
  } as unknown as Env;
  const originalAuth = { ...operatorPreinstallAuthorizationDeps };
  operatorPreinstallAuthorizationDeps.accountsDelegatedAuthorization = async ({ userId }) => ({
    accessToken: "actor-grant",
    subjectId: userId === "active" ? "operator-subject" : "ordinary-subject",
    workspaceId: "operator-workspace",
  });
  operatorPreinstallAuthorizationDeps.fetch = async () => Response.json({
    sub: "operator-subject",
    takosumi: { workspace_id: "operator-workspace", role: "owner" },
    workspace_memberships: ["operator-workspace"],
  });
  const activeOwners = () => client.execute(`
    SELECT account_id FROM account_memberships
    WHERE account_id = member_id AND role = 'owner' AND status = 'active'
  `);
  const ownersAtEnqueue: unknown[][] = [];
  const enqueue = spyOn(spaceCrudWriteDeps, "enqueueFeaturedAppPreinstallJob")
    .mockImplementation(async () => {
      ownersAtEnqueue.push((await activeOwners()).rows.map((row) => row.account_id));
      return null;
    });

  try {
    await client.executeMultiple(`
      CREATE TABLE accounts (
        id TEXT PRIMARY KEY, type TEXT NOT NULL, status TEXT NOT NULL,
        name TEXT NOT NULL, slug TEXT NOT NULL, description TEXT,
        owner_account_id TEXT, security_posture TEXT NOT NULL,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE TABLE account_memberships (
        id TEXT PRIMARY KEY, account_id TEXT NOT NULL, member_id TEXT NOT NULL,
        role TEXT NOT NULL, status TEXT NOT NULL,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
        UNIQUE (account_id, member_id)
      );
      INSERT INTO accounts VALUES
        ('active', 'user', 'active', 'Active', 'active', NULL, NULL, 'standard', 't0', 't0'),
        ('ordinary', 'user', 'active', 'Ordinary', 'ordinary', NULL, NULL, 'standard', 't0', 't0'),
        ('blocked', 'user', 'active', 'Blocked', 'blocked', NULL, NULL, 'standard', 't0', 't0'),
        ('suspended', 'user', 'suspended', 'Suspended', 'suspended', NULL, NULL, 'standard', 't0', 't0');
      INSERT INTO account_memberships VALUES
        ('blocked-owner', 'blocked', 'blocked', 'owner', 'suspended', 't0', 't0');
    `);

    expect(await getOrCreatePersonalWorkspace(env, "active")).toEqual({
      id: "active",
      name: "Active",
      slug: "active",
      description: null,
      is_default: true,
      security_posture: "standard",
      created_at: "t0",
      updated_at: "t0",
    });
    expect((await getOrCreatePersonalWorkspace(env, "active"))?.id).toBe("active");
    expect((await getOrCreatePersonalWorkspace(
      env,
      "active",
      { bearerPresented: true },
    ))?.id).toBe("active");
    expect((await getOrCreatePersonalWorkspace(env, "ordinary"))?.id).toBe("ordinary");
    expect(await getOrCreatePersonalWorkspace(env, "blocked")).toBeNull();
    expect(await getOrCreatePersonalWorkspace(env, "suspended")).toBeNull();
    expect(await getOrCreatePersonalWorkspace(env, "unknown")).toBeNull();
    expect(ownersAtEnqueue).toEqual([["active"], ["active"]]);
    expect(enqueue).toHaveBeenCalledTimes(2);
    expect(enqueue).toHaveBeenLastCalledWith(env, {
      spaceId: "active",
      createdByAccountId: "active",
      timestamp: expect.any(String),
    });
    const memberships = await client.execute(
      "SELECT count(*) AS count FROM account_memberships",
    );
    expect(memberships.rows[0]?.count).toBe(3);
  } finally {
    enqueue.mockRestore();
    Object.assign(operatorPreinstallAuthorizationDeps, originalAuth);
    client.close();
  }
});
