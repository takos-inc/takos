import { afterEach, expect, spyOn, test } from "bun:test";
import { Hono } from "hono";
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";

import type { Env } from "../../../../shared/types/index.ts";
import type { BaseVariables } from "../../../../server/routes/route-auth.ts";
import spaces from "../../../../server/routes/spaces/index.ts";
import me from "../../../../server/routes/me/routes.ts";
import { preinstallFeaturedAppsForSpace } from "../../source/featured-apps/featured-app-preinstall-jobs.ts";
import { featuredAppCatalogDeps } from "../../source/featured-apps/featured-app-catalog-internal.ts";
import { spaceCrudWriteDeps } from "../../identity/space-crud-write.ts";
import {
  operatorPreinstallAuthorizationDeps,
  requireOperatorPreinstallAuthority,
} from "../operator-preinstall-authorization.ts";

const originalAuth = { ...operatorPreinstallAuthorizationDeps };
const originalFetch = featuredAppCatalogDeps.fetch;
afterEach(() => {
  Object.assign(operatorPreinstallAuthorizationDeps, originalAuth);
  featuredAppCatalogDeps.fetch = originalFetch;
});

const env = {
  DB: {},
  APP_CAPSULE_ID: "cap-takos",
  OIDC_ISSUER_URL: "https://accounts.test",
  OIDC_CLIENT_ID: "takos",
  ENCRYPTION_KEY: "test-key",
  TAKOS_FEATURED_APPS_PREINSTALL: "true",
  TAKOS_FEATURED_APP_INSTALL_SUBJECT: "operator-subject",
  TAKOS_FEATURED_APP_INSTALL_ACCOUNT_ID: "operator-workspace",
} as unknown as Env;

function allowCurrentOperator(role: string = "owner") {
  const seen: string[] = [];
  operatorPreinstallAuthorizationDeps.accountsDelegatedAuthorization = async (input) => {
    seen.push(`${input.userId}:${input.access}`);
    return {
      accessToken: "actor-token",
      subjectId: "operator-subject",
      workspaceId: "operator-workspace",
    };
  };
  operatorPreinstallAuthorizationDeps.fetch = async (_input, init) => {
    expect(init.redirect).toBe("manual");
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer actor-token");
    return Response.json({
      sub: "operator-subject",
      takosumi: {
        capsule_id: "cap-takos",
        workspace_id: "operator-workspace",
        role,
      },
      workspace_memberships: ["operator-workspace"],
    });
  };
  return seen;
}

test("only current operator Workspace owner/admin with Capsule write can use preinstall", async () => {
  const seen = allowCurrentOperator();
  await requireOperatorPreinstallAuthority(env, "operator-user");
  expect(seen).toEqual(["operator-user:write"]);

  allowCurrentOperator("member");
  await expect(requireOperatorPreinstallAuthority(env, "operator-user"))
    .rejects.toMatchObject({ statusCode: 403 });
  allowCurrentOperator("admin");
  await requireOperatorPreinstallAuthority(env, "operator-user");

  operatorPreinstallAuthorizationDeps.fetch = async () =>
    new Response(null, { status: 403 });
  await expect(requireOperatorPreinstallAuthority(env, "operator-user"))
    .rejects.toMatchObject({ statusCode: 403 });
  operatorPreinstallAuthorizationDeps.fetch = async () =>
    new Response(null, { status: 503 });
  await expect(requireOperatorPreinstallAuthority(env, "operator-user"))
    .rejects.toMatchObject({ statusCode: 503 });
});

test("Bearer preinstall never borrows stored delegation or broad PAT scopes", async () => {
  const seen = allowCurrentOperator();
  await expect(requireOperatorPreinstallAuthority(env, "operator-user", {
    bearerPresented: true,
  })).rejects.toMatchObject({ statusCode: 401 });
  const bearer = {
    accessToken: "actor-token",
    subjectId: "operator-subject",
    workspaceId: "operator-workspace",
    scopes: ["spaces:write"],
  };
  await expect(requireOperatorPreinstallAuthority(env, "operator-user", {
    bearerPresented: true,
    accountsBearer: bearer,
  })).rejects.toMatchObject({ statusCode: 403 });
  expect(seen).toEqual([]);

  await requireOperatorPreinstallAuthority(env, "operator-user", {
    bearerPresented: true,
    accountsBearer: { ...bearer, scopes: ["capsules:write"] },
  });
  await requireOperatorPreinstallAuthority({
    ...env,
    OIDC_ISSUER_URL: undefined,
    OIDC_CLIENT_ID: undefined,
    ENCRYPTION_KEY: undefined,
    TAKOSUMI_ACCOUNTS_INTERNAL_URL: "https://accounts.test",
  }, "operator-user", {
    bearerPresented: true,
    accountsBearer: { ...bearer, scopes: ["capsules:write"] },
  });
  expect(seen).toEqual([]);
  await expect(requireOperatorPreinstallAuthority(env, "operator-user", {
    bearerPresented: true,
    accountsBearer: { ...bearer, subjectId: "foreign", scopes: ["capsules:write"] },
  })).rejects.toMatchObject({ statusCode: 403 });
  await expect(requireOperatorPreinstallAuthority({
    ...env,
    TAKOS_FEATURED_APP_INSTALL_SUBJECT: undefined,
  }, "operator-user")).rejects.toMatchObject({ statusCode: 503 });
});

test("space creation with featured apps rejects broad PAT before creating a Workspace", async () => {
  const seen = allowCurrentOperator();
  const app = new Hono<{ Bindings: Env; Variables: BaseVariables }>();
  app.use("*", async (c, next) => {
    c.set("user", { id: "operator-user" } as never);
    c.set("accounts_bearer", {
      accessToken: "actor-token",
      subjectId: "operator-subject",
      workspaceId: "operator-workspace",
      scopes: ["spaces:write"],
    });
    await next();
  });
  app.onError((error, c) => c.json({}, "statusCode" in error ? error.statusCode as 403 : 500));
  app.route("/api/spaces", spaces);
  const response = await app.request("/api/spaces", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer broad-pat",
    },
    body: JSON.stringify({ name: "New space", installFeaturedApps: true }),
  }, env);
  expect(response.status).toBe(403);
  expect(seen).toEqual([]);
});

test("operator can create a Workspace with featured apps while ordinary creation stays free", async () => {
  const client = createClient({ url: ":memory:" });
  const enqueue = spyOn(spaceCrudWriteDeps, "enqueueFeaturedAppPreinstallJob")
    .mockImplementation(async () => null);
  try {
    await client.executeMultiple(`
      CREATE TABLE accounts (
        id TEXT PRIMARY KEY, type TEXT NOT NULL, status TEXT NOT NULL,
        name TEXT NOT NULL, slug TEXT NOT NULL UNIQUE, description TEXT,
        picture TEXT, bio TEXT, email TEXT, trust_tier TEXT NOT NULL DEFAULT 'new',
        setup_completed INTEGER NOT NULL DEFAULT 0, default_repository_id TEXT,
        head_snapshot_id TEXT, ai_model TEXT, model_backend TEXT,
        owner_account_id TEXT, security_posture TEXT NOT NULL,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE TABLE account_memberships (
        id TEXT PRIMARY KEY, account_id TEXT NOT NULL, member_id TEXT NOT NULL,
        role TEXT NOT NULL, status TEXT NOT NULL,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
        UNIQUE (account_id, member_id)
      );
      CREATE TABLE featured_app_preinstall_jobs (
        id TEXT PRIMARY KEY, space_id TEXT NOT NULL,
        created_by_account_id TEXT, catalog_json TEXT,
        expected_group_ids_json TEXT, apply_queued_at TEXT,
        status TEXT NOT NULL, attempts INTEGER NOT NULL,
        next_attempt_at TEXT, locked_at TEXT, last_error TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      INSERT INTO accounts
        (id, type, status, name, slug, owner_account_id, security_posture, created_at, updated_at)
      VALUES
        ('operator-user', 'user', 'active', 'Operator', 'operator-user', NULL, 'standard', 't0', 't0'),
        ('ordinary-user', 'user', 'active', 'Ordinary', 'ordinary-user', NULL, 'standard', 't0', 't0');
      INSERT INTO account_memberships VALUES
        ('m-operator', 'operator-user', 'operator-user', 'owner', 'active', 't0', 't0'),
        ('m-ordinary', 'ordinary-user', 'ordinary-user', 'owner', 'active', 't0', 't0');
    `);
    allowCurrentOperator();
    operatorPreinstallAuthorizationDeps.accountsDelegatedAuthorization = async ({ userId }) => ({
      accessToken: "actor-token",
      subjectId: userId === "operator-user" ? "operator-subject" : "ordinary-subject",
      workspaceId: "operator-workspace",
    });
    const app = new Hono<{ Bindings: Env; Variables: BaseVariables }>();
    app.use("*", async (c, next) => {
      c.set("user", { id: c.req.header("X-Actor") ?? "operator-user" } as never);
      await next();
    });
    app.onError((error, c) => c.json({}, "statusCode" in error ? error.statusCode as 403 : 500));
    app.route("/api/spaces", spaces);
    const bindings = { ...env, DB: drizzle(client) } as unknown as Env;
    const create = (actor: string, name: string, installFeaturedApps: boolean) =>
      app.request("/api/spaces", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Actor": actor },
        body: JSON.stringify({ name, installFeaturedApps }),
      }, bindings);

    expect((await create("ordinary-user", "Ordinary space", false)).status).toBe(201);
    expect((await create("ordinary-user", "Denied space", true)).status).toBe(403);
    expect((await create("operator-user", "Operator space", true)).status).toBe(201);
    expect(enqueue).toHaveBeenCalledTimes(1);
    const broadApp = new Hono<{ Bindings: Env; Variables: BaseVariables }>();
    broadApp.use("*", async (c, next) => {
      c.set("user", { id: "operator-user" } as never);
      c.set("accounts_bearer", {
        accessToken: "broad-pat",
        subjectId: "operator-subject",
        workspaceId: "operator-workspace",
        scopes: ["spaces:read"],
      });
      await next();
    });
    broadApp.route("/api/spaces", spaces);
    broadApp.route("/api/me", me);
    for (const path of ["/api/spaces", "/api/me/personal-space"]) {
      const response = await broadApp.request(path, {
        headers: { Authorization: "Bearer broad-pat" },
      }, bindings, { waitUntil() {} } as never);
      expect(response.status).toBe(200);
    }
    expect(enqueue).toHaveBeenCalledTimes(1);
    const count = await client.execute("SELECT count(*) AS count FROM accounts");
    expect(count.rows[0]?.count).toBe(4);
  } finally {
    enqueue.mockRestore();
    client.close();
  }
});

test("a revoked queued actor cannot drive the static install token", async () => {
  allowCurrentOperator();
  operatorPreinstallAuthorizationDeps.fetch = async () =>
    new Response(null, { status: 403 });
  let installs = 0;
  featuredAppCatalogDeps.fetch = async () => {
    installs++;
    return Response.json({});
  };
  await expect(preinstallFeaturedAppsForSpace({
    ...env,
    TAKOS_FEATURED_APP_INSTALL_URL: "https://installer.internal/control",
    TAKOS_FEATURED_APP_INSTALL_TOKEN: "static-operator-token",
    TAKOS_FEATURED_APP_CATALOG_JSON: JSON.stringify([{
      name: "featured",
      title: "Featured",
      repositoryUrl: "https://example.com/featured.git",
      preinstall: true,
    }]),
  }, {
    spaceId: "new-space",
    createdByAccountId: "revoked-user",
  })).rejects.toMatchObject({ statusCode: 403 });
  expect(installs).toBe(0);
});
