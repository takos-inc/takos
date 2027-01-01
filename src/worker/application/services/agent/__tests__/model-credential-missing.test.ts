import { expect, test } from "bun:test";

import type { Env } from "../../../../shared/types/index.ts";
import { userHasAiGateway } from "../../../../runtime/executor-proxy-api.ts";
import { isModelCredentialMissing } from "../agent-runtime-credentials.ts";

const signInOnly = {
  OIDC_ISSUER_URL: "https://accounts.example.test",
  OIDC_CLIENT_ID: "takos",
  ENCRYPTION_KEY: "encryption-key",
} as Env;

test("an install with sign-in but no AI Gateway has no model credential", async () => {
  const check = (gateway: boolean) =>
    isModelCredentialMissing(signInOnly, "user-1", {
      userHasAiGateway: async ({ userId }) => {
        expect(userId).toBe("user-1");
        return gateway;
      },
    });
  expect(await check(false)).toBe(true);
  expect(await check(true)).toBe(false);
});

test("a provider key needs no AI Gateway", async () => {
  const userHasAiGateway = async () => {
    throw new Error("must not ask");
  };
  expect(
    await isModelCredentialMissing(
      { ...signInOnly, OPENAI_API_KEY: "key" } as Env,
      "user-1",
      { userHasAiGateway },
    ),
  ).toBe(false);
  expect(
    await isModelCredentialMissing({} as Env, "user-1", { userHasAiGateway }),
  ).toBe(true);
});

test("a check that fails proves nothing", async () => {
  expect(
    await isModelCredentialMissing(signInOnly, "user-1", {
      userHasAiGateway: async () => {
        throw new Error("Accounts is down");
      },
    }),
  ).toBe(false);
});

test("the check asks Accounts for a gateway and issues no token", async () => {
  const requests: string[] = [];
  const found = await userHasAiGateway(
    { env: signInOnly, userId: "user-1" },
    {
      accountsDelegatedAuthorization: async () => ({
        accessToken: "delegated",
        workspaceId: "workspace-1",
        subjectId: "subject-1",
      }),
      fetch: async (input) => {
        requests.push(new URL(String(input)).pathname);
        return Response.json({ interfaces: [] });
      },
    },
  );
  expect(found).toBe(false);
  expect(requests).toEqual(["/api/v1/interfaces"]);
});
