import { test } from "bun:test";
import { assertEquals, assertThrows } from "@takos/test/assert";
import { Hono } from "hono";
import { isAppError } from "@takos/worker-platform-utils/errors";

import {
  buildFileHandlerOpenUrl,
  storageManagementRouteDeps,
} from "../storage-management.ts";
import storageManagement from "../storage-management.ts";
import { routeAuthDeps } from "../../route-auth.ts";
import { runtimeInterfaceAuthorizationDeps } from "../../../../application/services/platform/runtime-interface-authorization.ts";
import type { AccountsBearerAuthContext } from "../../../middleware/accounts-bearer.ts";
import type { OAuthContext } from "../../../middleware/oauth-auth.ts";

test("buildFileHandlerOpenUrl replaces :id placeholders", () => {
  assertEquals(
    buildFileHandlerOpenUrl("files.example.com", "/files/:id", "file-123"),
    "https://files.example.com/files/file-123",
  );
});

test("buildFileHandlerOpenUrl URL-encodes file ids", () => {
  assertEquals(
    buildFileHandlerOpenUrl("files.example.com", "/files/:id", "file 123"),
    "https://files.example.com/files/file%20123",
  );
});

test("buildFileHandlerOpenUrl requires a :id path template", () => {
  assertThrows(
    () =>
      buildFileHandlerOpenUrl("files.example.com", "/files/open", "file-123"),
    Error,
    "FileHandler path must include :id",
  );
});

test("file-handler discovery is an authorized Takosumi Interface view", async () => {
  const originalRequireSpaceAccess = routeAuthDeps.requireSpaceAccess;
  const originalResolveAuthorization =
    storageManagementRouteDeps.resolveRuntimeInterfaceAuthorization;
  const originalFetchInterfaces =
    storageManagementRouteDeps.fetchAuthorizedRuntimeInterfaces;
  const selectors: unknown[] = [];
  const app = new Hono<{
    Bindings: { DB: unknown };
    Variables: {
      user: { id: string; principal_id: string };
    };
  }>();
  app.use("*", async (c, next) => {
    c.set("user", {
      id: "local-user",
      principal_id: "local-principal",
    });
    await next();
  });
  app.route("/", storageManagement as never);

  try {
    routeAuthDeps.requireSpaceAccess = async () =>
      ({ space: { id: "local-workspace" } }) as never;
    storageManagementRouteDeps.resolveRuntimeInterfaceAuthorization =
      async (_env, userId) => {
        assertEquals(userId, "local-user");
        return {
          baseUrl: "https://accounts.takosumi.test",
          token: "delegated-token",
          subjectId: "takosumi-principal",
          workspaceId: "takosumi-workspace",
        };
      };
    storageManagementRouteDeps.fetchAuthorizedRuntimeInterfaces = async (
      selector,
    ) => {
      selectors.push(selector);
      return [
        {
          interface: {
            apiVersion: "takosumi.dev/v1alpha1",
            kind: "Interface",
            metadata: {
              id: "if_markdown",
              workspaceId: "takosumi-workspace",
              name: "markdown",
              ownerRef: { kind: "Capsule", id: "capsule_office" },
              generation: 2,
              createdAt: "2026-07-01T00:00:00.000Z",
              updatedAt: "2026-07-02T00:00:00.000Z",
            },
            spec: {
              type: "interface.file.handler",
              version: "1",
              document: {
                display: { title: "Markdown" },
                mimeTypes: ["TEXT/MARKDOWN"],
                extensions: ["md"],
              },
              inputs: {
                openUrl: {
                  source: "literal",
                  value: "https://files.example.test/files/:id",
                },
              },
              access: { visibility: "workspace" },
            },
            status: {
              phase: "Resolved",
              observedGeneration: 2,
              resolvedRevision: 4,
              resolvedInputs: {
                openUrl: "https://files.example.test/files/:id",
              },
            },
          },
          binding: {
            apiVersion: "takosumi.dev/v1alpha1",
            kind: "InterfaceBinding",
            metadata: {
              id: "ifb_markdown",
              workspaceId: "takosumi-workspace",
              generation: 1,
              createdAt: "2026-07-01T00:00:00.000Z",
              updatedAt: "2026-07-01T00:00:00.000Z",
            },
            spec: {
              interfaceId: "if_markdown",
              subjectRef: {
                kind: "Principal",
                id: "takosumi-principal",
              },
              permissions: ["file.open"],
              delivery: { type: "none" },
            },
            status: {
              phase: "Ready",
              observedInterfaceRevision: 4,
            },
          },
        },
      ] as never;
    };

    const response = await app.request(
      "/local-workspace/storage/file-handlers?mime=text%2Fmarkdown",
      {},
      { DB: {} },
    );
    assertEquals(response.status, 200);
    assertEquals(selectors, [
      {
        workspaceId: "takosumi-workspace",
        type: "interface.file.handler",
        permission: "file.open",
        deliveryTypes: ["none"],
      },
    ]);
    assertEquals(await response.json(), {
      handlers: [
        {
          id: "if_markdown",
          name: "markdown",
          title: "Markdown",
          mime_types: ["text/markdown"],
          extensions: [".md"],
          open_url: "https://files.example.test/files/:id",
        },
      ],
    });
  } finally {
    routeAuthDeps.requireSpaceAccess = originalRequireSpaceAccess;
    storageManagementRouteDeps.resolveRuntimeInterfaceAuthorization =
      originalResolveAuthorization;
    storageManagementRouteDeps.fetchAuthorizedRuntimeInterfaces =
      originalFetchInterfaces;
  }
});

test("PATCH storage with move and rename does not fall back to a partial move when rename fails", async () => {
  const originalRequireSpaceAccess = routeAuthDeps.requireSpaceAccess;
  const originalMoveAndRenameStorageItem =
    storageManagementRouteDeps.moveAndRenameStorageItem;
  const originalMoveStorageItem = storageManagementRouteDeps.moveStorageItem;
  const originalRenameStorageItem =
    storageManagementRouteDeps.renameStorageItem;

  const calls = {
    combined: 0,
    move: 0,
    rename: 0,
  };

  const app = new Hono<{
    Bindings: { DB: unknown };
    Variables: {
      user: { id: string; principal_id: string };
    };
  }>();

  app.use("*", async (c, next) => {
    c.set("user", {
      id: "user-1",
      principal_id: "principal-1",
    });
    await next();
  });
  app.onError(() => new Response(null, { status: 500 }));
  app.route("/", storageManagement as never);

  try {
    routeAuthDeps.requireSpaceAccess = async () =>
      ({ space: { id: "space-1" } }) as never;
    storageManagementRouteDeps.moveAndRenameStorageItem = async () => {
      calls.combined += 1;
      throw new Error("rename failed");
    };
    storageManagementRouteDeps.moveStorageItem = async () => {
      calls.move += 1;
      throw new Error("move should not be called");
    };
    storageManagementRouteDeps.renameStorageItem = async () => {
      calls.rename += 1;
      throw new Error("rename should not be called");
    };

    const response = await app.request(
      "/space-1/storage/file-1",
      {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          parent_path: "/archive",
          name: "renamed-file",
        }),
      },
      { DB: {} },
    );

    assertEquals(response.status >= 400, true);
    assertEquals(calls.combined, 1);
    assertEquals(calls.move, 0);
    assertEquals(calls.rename, 0);
  } finally {
    routeAuthDeps.requireSpaceAccess = originalRequireSpaceAccess;
    storageManagementRouteDeps.moveAndRenameStorageItem =
      originalMoveAndRenameStorageItem;
    storageManagementRouteDeps.moveStorageItem = originalMoveStorageItem;
    storageManagementRouteDeps.renameStorageItem = originalRenameStorageItem;
  }
});

test("file-handler discovery forwards accounts_bearer and refuses fallback to stored OIDC delegation for unbound or app-scoped Bearer callers", async () => {
  const originalRequireSpaceAccess = routeAuthDeps.requireSpaceAccess;
  const originalDelegation =
    runtimeInterfaceAuthorizationDeps.accountsDelegatedAuthorization;
  const originalFetchInterfaces =
    storageManagementRouteDeps.fetchAuthorizedRuntimeInterfaces;

  let storedDelegationReads = 0;
  let fetchedWithToken: string | undefined;

  const makeApp = (options: {
    accountsBearer?: AccountsBearerAuthContext;
    oauth?: OAuthContext;
  }) => {
    const app = new Hono<{
      Bindings: {
        DB: unknown;
        OIDC_ISSUER_URL: string;
        OIDC_CLIENT_ID: string;
        ENCRYPTION_KEY: string;
      };
      Variables: {
        user: { id: string; principal_id: string };
        accounts_bearer?: AccountsBearerAuthContext;
        oauth?: OAuthContext;
      };
    }>();
    app.onError((error, c) => {
      if (isAppError(error)) {
        return c.json(error.toResponse(), error.statusCode as never);
      }
      throw error;
    });
    app.use("*", async (c, next) => {
      c.set("user", { id: "local-user", principal_id: "local-principal" });
      if (options.accountsBearer) {
        c.set("accounts_bearer", options.accountsBearer);
      }
      if (options.oauth) {
        c.set("oauth", options.oauth);
      }
      await next();
    });
    app.route("/", storageManagement as never);
    return app;
  };

  const env = {
    DB: {},
    OIDC_ISSUER_URL: "https://accounts.takosumi.test",
    OIDC_CLIENT_ID: "takos",
    ENCRYPTION_KEY: "test-encryption-key",
  };

  try {
    routeAuthDeps.requireSpaceAccess = async () =>
      ({ space: { id: "local-workspace" } }) as never;
    runtimeInterfaceAuthorizationDeps.accountsDelegatedAuthorization = async () => {
      storedDelegationReads += 1;
      return {
        accessToken: "stored-browser-oidc-token",
        subjectId: "takosumi-principal",
        workspaceId: "stored-browser-workspace",
      };
    };
    storageManagementRouteDeps.fetchAuthorizedRuntimeInterfaces = async (
      _selector,
      auth,
    ) => {
      fetchedWithToken = auth.token;
      return [];
    };

    // 1. App-scoped / unbound Bearer (accounts_bearer without workspaceId) fails closed without touching stored OIDC delegation.
    const unboundRes = await makeApp({
      accountsBearer: {
        accessToken: "app-scoped-token",
        subjectId: "takosumi-principal",
        scopes: ["files:read"],
      },
      oauth: {
        clientId: "takosumi_accounts",
        scope: "files:read",
        scopes: ["files:read"],
        userId: "local-user",
      },
    }).request("/local-workspace/storage/file-handlers", {}, env);
    assertEquals(unboundRes.status, 401);
    assertEquals(storedDelegationReads, 0);

    // 2. OAuth/Bearer request missing accounts_bearer also fails closed without reading stored delegation.
    const missingBearerCtxRes = await makeApp({
      oauth: {
        clientId: "takosumi_accounts",
        scope: "files:read",
        scopes: ["files:read"],
        userId: "local-user",
      },
    }).request("/local-workspace/storage/file-handlers", {}, env);
    assertEquals(missingBearerCtxRes.status, 401);
    assertEquals(storedDelegationReads, 0);

    // 3. Positive control: workspace-bound Bearer forwards its own live access token without reading stored delegation.
    const boundRes = await makeApp({
      accountsBearer: {
        accessToken: "workspace-bound-token",
        subjectId: "takosumi-principal",
        workspaceId: "ws_bound_1",
        scopes: ["files:read"],
      },
      oauth: {
        clientId: "takosumi_accounts",
        scope: "files:read",
        scopes: ["files:read"],
        userId: "local-user",
      },
    }).request("/local-workspace/storage/file-handlers", {}, env);
    assertEquals(boundRes.status, 200);
    assertEquals(fetchedWithToken, "workspace-bound-token");
    assertEquals(storedDelegationReads, 0);
  } finally {
    routeAuthDeps.requireSpaceAccess = originalRequireSpaceAccess;
    runtimeInterfaceAuthorizationDeps.accountsDelegatedAuthorization =
      originalDelegation;
    storageManagementRouteDeps.fetchAuthorizedRuntimeInterfaces =
      originalFetchInterfaces;
  }
});
