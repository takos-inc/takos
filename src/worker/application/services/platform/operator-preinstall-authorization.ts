import {
  AuthenticationError,
  AuthorizationError,
  ServiceUnavailableError,
} from "@takos/worker-platform-utils/errors";
import { TAKOSUMI_ACCOUNTS_USERINFO_PATH } from "@takosjp/takosumi-contract/identity-oidc";
import type { FeaturedAppCatalogEnv } from "../source/featured-apps/featured-app-catalog-types.ts";
import {
  accountsDelegatedAuthorization,
  type AccountsDelegatedAuthorization,
} from "../identity/accounts-delegation.ts";
import {
  takosumiAppClaims,
  takosumiWorkspaceId,
} from "../identity/takosumi-app-claims.ts";

type PreinstallBearer = {
  accessToken: string;
  subjectId: string;
  workspaceId?: string;
  scopes: string[];
};

export type PreinstallCaller = {
  accountsBearer?: PreinstallBearer;
  bearerPresented?: boolean;
};

export const operatorPreinstallAuthorizationDeps = {
  accountsDelegatedAuthorization,
  fetch: (input: string, init: RequestInit) => fetch(input, init),
};

/** Static-token preinstall is reserved for the configured operator's own Workspace. */
export async function requireOperatorPreinstallAuthority(
  env: FeaturedAppCatalogEnv,
  userId: string | undefined,
  caller: PreinstallCaller = {},
): Promise<void> {
  if (!userId) {
    throw new AuthorizationError("Operator preinstall requires an actor");
  }
  const subjectId = env.TAKOS_FEATURED_APP_INSTALL_SUBJECT?.trim() ||
    env.TAKOS_APP_INSTALL_SUBJECT?.trim();
  const workspaceId = env.TAKOS_FEATURED_APP_INSTALL_ACCOUNT_ID?.trim() ||
    env.TAKOS_APP_INSTALL_ACCOUNT_ID?.trim();
  const issuer = env.OIDC_ISSUER_URL?.trim();
  const clientId = env.OIDC_CLIENT_ID?.trim();
  const encryptionKey = env.ENCRYPTION_KEY?.trim();
  const baseUrl = env.TAKOSUMI_ACCOUNTS_INTERNAL_URL?.trim() ||
    env.OIDC_DISCOVERY_URL?.trim() || issuer;
  if (!subjectId || !workspaceId || !baseUrl) {
    throw new ServiceUnavailableError(
      "Operator preinstall authority is not configured",
    );
  }
  if (caller.bearerPresented && !caller.accountsBearer) {
    throw new AuthenticationError(
      "Capsule-scoped Accounts bearer authorization is required",
    );
  }
  if (
    caller.accountsBearer &&
    (!caller.accountsBearer.scopes.includes("capsules:write") ||
      caller.accountsBearer.workspaceId !== workspaceId)
  ) {
    throw new AuthorizationError(
      "Operator preinstall requires Capsule write authority",
    );
  }
  let authorization: AccountsDelegatedAuthorization;
  if (caller.accountsBearer) {
    authorization = caller.accountsBearer;
  } else {
    if (!issuer || !clientId || !encryptionKey) {
      throw new ServiceUnavailableError(
        "Operator preinstall delegation is not configured",
      );
    }
    authorization = await operatorPreinstallAuthorizationDeps.accountsDelegatedAuthorization({
      db: env.DB,
      encryptionKey,
      userId,
      issuer: issuer.replace(/\/+$/u, ""),
      clientId,
      clientSecret: env.OIDC_CLIENT_SECRET?.trim() || undefined,
      access: "write",
    });
  }
  if (
    authorization.subjectId !== subjectId ||
    (authorization.workspaceId && authorization.workspaceId !== workspaceId)
  ) {
    throw new AuthorizationError(
      "Operator preinstall is limited to the configured Workspace",
    );
  }

  let response: Response;
  try {
    response = await operatorPreinstallAuthorizationDeps.fetch(
      `${baseUrl.replace(/\/+$/u, "")}${TAKOSUMI_ACCOUNTS_USERINFO_PATH}`,
      {
        headers: {
          accept: "application/json",
          authorization: `Bearer ${authorization.accessToken}`,
        },
        redirect: "manual",
        signal: AbortSignal.timeout(10_000),
      },
    );
  } catch {
    throw new ServiceUnavailableError(
      "Operator preinstall authorization is unavailable",
    );
  }
  if (response.status >= 500) {
    throw new ServiceUnavailableError(
      "Operator preinstall authorization is unavailable",
    );
  }
  if (!response.ok) {
    throw new AuthorizationError("Operator preinstall authority is required");
  }
  let claims: unknown;
  try {
    claims = await response.json();
  } catch {
    throw new AuthorizationError("Operator preinstall authority is invalid");
  }
  if (!claims || typeof claims !== "object" || Array.isArray(claims)) {
    throw new AuthorizationError("Operator preinstall authority is invalid");
  }
  const userInfo = claims as Record<string, unknown>;
  try {
    if (
      userInfo.sub !== subjectId ||
      takosumiWorkspaceId(userInfo) !== workspaceId
    ) {
      throw new Error("Operator identity or Workspace mismatch");
    }
    if (env.APP_CAPSULE_ID?.trim() &&
      !takosumiAppClaims(userInfo, env.APP_CAPSULE_ID)) {
      throw new Error("Operator app binding is missing");
    }
    const app = userInfo.takosumi as Record<string, unknown>;
    if (app.role !== "owner" && app.role !== "admin") {
      throw new Error("Operator Workspace role is insufficient");
    }
  } catch {
    throw new AuthorizationError("Operator preinstall authority is required");
  }
}
