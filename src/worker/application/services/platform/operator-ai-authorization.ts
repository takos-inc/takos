import {
  AuthorizationError,
  ServiceUnavailableError,
} from "@takos/worker-platform-utils/errors";
import { isVectorSearchAvailable } from "../../../platform/runtime-capabilities.ts";
import type { Ai, VectorizeIndex } from "../../../shared/types/bindings.ts";
import type { Env } from "../../../shared/types/env.ts";
import { logWarn } from "../../../shared/utils/logger.ts";
import { accountsDelegatedAuthorization } from "../identity/accounts-delegation.ts";
import { takosumiAppClaims, takosumiWorkspaceId } from "../identity/takosumi-app-claims.ts";
import { TAKOSUMI_ACCOUNTS_USERINFO_PATH } from "@takosjp/takosumi-contract/identity-oidc";
import type { RuntimeInterfaceFetch } from "./runtime-interface-client.ts";

export type OperatorAiAuthorizationEnv = Pick<Env,
  | "DB" | "APP_CAPSULE_ID" | "OIDC_ISSUER_URL" | "OIDC_CLIENT_ID"
  | "OIDC_CLIENT_SECRET" | "ENCRYPTION_KEY" | "OIDC_DISCOVERY_URL"
  | "TAKOSUMI_ACCOUNTS_INTERNAL_URL"
>;

export type OperatorAiEnv = OperatorAiAuthorizationEnv &
  Pick<Env, "AI" | "VECTORIZE" | "OPENAI_API_KEY">;

/** The embedding model and vector index the operator pays for, opened for one account. */
export type OperatorAi = {
  readonly ai: Ai;
  readonly vectorize: VectorizeIndex;
};

type AuthorizationDeps = {
  accountsDelegatedAuthorization: typeof accountsDelegatedAuthorization;
  fetch: RuntimeInterfaceFetch;
};

export const operatorAiAuthorizationDeps: AuthorizationDeps = {
  accountsDelegatedAuthorization,
  fetch: (input, init) => fetch(input, init),
};

/** Revalidate the actual actor, never the local workspace owner or a cached role. */
export async function userHasCurrentAppMembership(
  env: OperatorAiAuthorizationEnv,
  userId: string | undefined,
  deps: AuthorizationDeps = operatorAiAuthorizationDeps,
): Promise<boolean> {
  if (!userId) return false;
  const issuer = env.OIDC_ISSUER_URL?.trim();
  const clientId = env.OIDC_CLIENT_ID?.trim();
  const encryptionKey = env.ENCRYPTION_KEY?.trim();
  if (!issuer || !clientId || !encryptionKey) return false;
  const authorization = await deps.accountsDelegatedAuthorization({
    db: env.DB,
    encryptionKey,
    userId,
    issuer: issuer.replace(/\/+$/u, ""),
    clientId,
    clientSecret: env.OIDC_CLIENT_SECRET?.trim() || undefined,
    access: "read",
  });
  const baseUrl = env.TAKOSUMI_ACCOUNTS_INTERNAL_URL?.trim() ||
    env.OIDC_DISCOVERY_URL?.trim() || issuer;
  const response = await deps.fetch(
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
  if (response.status >= 500) {
    throw new ServiceUnavailableError("App membership authorization is unavailable");
  }
  if (!response.ok) return false;
  const claims: unknown = await response.json();
  if (!claims || typeof claims !== "object" || Array.isArray(claims)) return false;
  const userInfo = claims as Record<string, unknown>;
  if (userInfo.sub !== authorization.subjectId) return false;
  const app = takosumiAppClaims(userInfo, env.APP_CAPSULE_ID);
  if (app) return app.appRole !== undefined;
  // Claim-absent legacy clients retain the verified singleton Workspace gate.
  takosumiWorkspaceId(userInfo);
  return true;
}

/** Configured apps reserve operator-funded inference for current app members. */
export async function requireOperatorAiMembership(
  env: OperatorAiAuthorizationEnv,
  userId: string | undefined,
): Promise<void> {
  if (!env.APP_CAPSULE_ID?.trim()) return;
  let allowed: boolean;
  try {
    allowed = await userHasCurrentAppMembership(env, userId);
  } catch {
    throw new ServiceUnavailableError("App membership authorization is unavailable");
  }
  if (!allowed) {
    throw new AuthorizationError("App membership is required for operator-funded AI");
  }
}

/** Whether the model and the index are bound at all, for status answers. */
export function hasOperatorAi(env: Pick<Env, "AI" | "VECTORIZE">): boolean {
  return Boolean(env.AI && env.VECTORIZE);
}

/**
 * The only way to `env.AI` and `env.VECTORIZE`.
 *
 * Checks the account that the work is for and returns null on a deployment
 * without them. Open once for each request, Run or job and pass the result on:
 * every call asks Accounts again. `operator-ai-boundary.test.ts` refuses code
 * that reads the bindings elsewhere.
 */
export async function openOperatorAi(
  env: OperatorAiEnv,
  accountId: string | null | undefined,
): Promise<OperatorAi | null> {
  if (!isVectorSearchAvailable(env)) return null;
  await requireOperatorAiMembership(env, accountId ?? undefined);
  return env.AI && env.VECTORIZE
    ? { ai: env.AI, vectorize: env.VECTORIZE }
    : null;
}

/**
 * Open for a search of files, threads or messages. `all` answers from the text
 * when the account may not use the index; only `semantic` has nothing else to
 * offer and is refused.
 */
export async function openSearchAi(
  env: OperatorAiEnv,
  accountId: string,
  type: string,
): Promise<{ operatorAi: OperatorAi | null; semanticAvailable: boolean }> {
  if (type !== "semantic" && type !== "all") {
    return { operatorAi: null, semanticAvailable: hasOperatorAi(env) };
  }
  let operatorAi: OperatorAi | null = null;
  try {
    operatorAi = await openOperatorAi(env, accountId);
  } catch (error) {
    if (type === "semantic") throw error;
    if (!(error instanceof AuthorizationError)) {
      logWarn("semantic search is unavailable", {
        module: "services/platform/operator-ai",
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return { operatorAi, semanticAvailable: operatorAi !== null };
}

/** Open on first use and keep the answer. An outage is no answer and is not kept. */
export function operatorAiOnce(
  env: OperatorAiEnv,
  accountId: string,
): () => Promise<OperatorAi | null> {
  let opened: Promise<OperatorAi | null> | undefined;
  return () =>
    opened ??= openOperatorAi(env, accountId).catch((error) => {
      if (!(error instanceof AuthorizationError)) opened = undefined;
      throw error;
    });
}
