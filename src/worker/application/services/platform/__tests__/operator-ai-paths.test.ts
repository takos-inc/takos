// Every place that embeds text or reads the vector index, on the real routes,
// Run services and queue consumer. Only the Accounts answer, the model and the
// index are synthetic.
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { type Client, createClient } from "@libsql/client";
import { resolve } from "node:path";
import { Hono } from "hono";

import { ensureServerMigrations } from "../../../../node-platform/bindings/sql/d1-migrations.ts";
import {
  createPreparedStatement,
  createSequentialBatch,
} from "../../../../node-platform/bindings/sql/d1-prepared-statement.ts";
import { handleConversationHistory } from "../../../../runtime/container-hosts/executor-control-rpc.ts";
import {
  handleInfoUnit,
  handleRepoCodeIndex,
  handleThreadContext,
} from "../../../../runtime/indexer/handlers.ts";
import indexer from "../../../../runtime/indexer/index.ts";
import {
  type BaseVariables,
  isAppError,
} from "../../../../server/routes/route-auth.ts";
import indexRoutes from "../../../../server/routes/index/routes.ts";
import searchRoutes from "../../../../server/routes/search/routes.ts";
import threadRoutes from "../../../../server/routes/threads/routes.ts";
import type {
  MessageQueueMessage,
  SqlDatabaseBinding,
} from "../../../../shared/types/bindings.ts";
import {
  type Env,
  INDEX_QUEUE_MESSAGE_VERSION,
  type Thread,
} from "../../../../shared/types/index.ts";
import { createToolExecutor } from "../../../tools/executor-setup.ts";
import { executeAgentRun } from "../../agent/agent-loop.ts";
import {
  createMessage,
  createThread,
} from "../../threads/thread-service.ts";
import { operatorAiAuthorizationDeps } from "../operator-ai-authorization.ts";

const REQUESTER = "requester";
const NOW = "2026-12-31T00:00:00.000Z";
const original = { ...operatorAiAuthorizationDeps };

let client: Client;
let memoryAnchor: Client;
let database: SqlDatabaseBinding;
let thread: Thread;
let runNumber = 0;

/** What Accounts says now, and which accounts it was asked about. */
let accounts: "member" | "no-role" | "down";
let asked: string[];
let embedded: string[][];
let queried: number;
let upserted: Array<{ id: string }>;

beforeAll(async () => {
  const url = "file::memory:?cache=shared";
  memoryAnchor = createClient({ url });
  client = createClient({ url });
  await ensureServerMigrations(
    client,
    resolve(import.meta.dir, "../../../../../../db/migrations-control/migrations"),
  );
  database = {
    prepare: (query: string) => createPreparedStatement(client, query),
    batch: createSequentialBatch((statement) => statement.run()),
  } as SqlDatabaseBinding;
  await database.prepare(
    `INSERT INTO accounts (id, type, status, name, slug, created_at, updated_at)
     VALUES (?, 'user', 'active', ?, ?, ?, ?)`,
  ).bind(REQUESTER, REQUESTER, REQUESTER, NOW, NOW).run();
  await database.prepare(
    `INSERT INTO account_memberships
     (id, account_id, member_id, role, status, created_at, updated_at)
     VALUES ('membership', ?, ?, 'owner', 'active', ?, ?)`,
  ).bind(REQUESTER, REQUESTER, NOW, NOW).run();
  thread = (await createThread(database, REQUESTER, { title: "Plans" }))!;
  await createMessage({ DB: database } as Env, database, thread, {
    role: "user",
    content: "The launch plan",
  });
});

afterAll(() => {
  client?.close();
  memoryAnchor?.close();
});

beforeEach(() => {
  accounts = "no-role";
  asked = [];
  embedded = [];
  queried = 0;
  upserted = [];
  operatorAiAuthorizationDeps.accountsDelegatedAuthorization = async (input) => {
    asked.push(input.userId);
    return { accessToken: "grant", subjectId: "subject" };
  };
  operatorAiAuthorizationDeps.fetch = async () =>
    accounts === "down"
      ? new Response(null, { status: 503 })
      : Response.json({
        sub: "subject",
        takosumi: {
          capsule_id: "cap-takos",
          ...(accounts === "member" ? { app_role: "member" } : {}),
        },
      });
});

afterEach(() => {
  Object.assign(operatorAiAuthorizationDeps, original);
});

function environment(overrides: Record<string, unknown> = {}): Env {
  return {
    DB: database,
    APP_CAPSULE_ID: "cap-takos",
    OIDC_ISSUER_URL: "https://accounts.test",
    OIDC_CLIENT_ID: "takos",
    ENCRYPTION_KEY: "test-key",
    AI: {
      run: async (_model: string, input: { text: string[] }) => {
        embedded.push(input.text);
        return { data: input.text.map(() => [0.1, 0.2]) };
      },
    },
    VECTORIZE: {
      query: async () => {
        queried++;
        return {
          matches: [{
            id: "vector",
            score: 0.9,
            metadata: {
              threadId: thread.id,
              messageId: "old-message",
              runId: "old-run",
              sequence: -1,
              role: "user",
              content: "Found by meaning",
            },
          }],
        };
      },
      upsert: async (vectors: Array<{ id: string }>) => {
        upserted.push(...vectors);
      },
    },
    ...overrides,
  } as unknown as Env;
}

async function createRun(
  status: "running" | "failed" = "running",
  requester: string | null = REQUESTER,
): Promise<string> {
  const id = `run-${++runNumber}`;
  await database.prepare(
    `INSERT INTO runs (id, thread_id, account_id, requester_account_id, status, error, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).bind(id, thread.id, REQUESTER, requester, status, status === "failed" ? "stopped early" : null, NOW).run();
  return id;
}

function app(): Hono<{ Bindings: Env; Variables: BaseVariables }> {
  const hono = new Hono<{ Bindings: Env; Variables: BaseVariables }>();
  hono.use("*", async (c, next) => {
    c.set("user", { id: REQUESTER } as never);
    await next();
  });
  hono.onError((error, c) => {
    if (isAppError(error)) return c.json(error.toResponse(), error.statusCode as 403 | 503);
    throw error;
  });
  hono.route("/", threadRoutes);
  hono.route("/", indexRoutes);
  hono.route("/", searchRoutes);
  return hono;
}

function expectNoOperatorAi(): void {
  expect({ embedded, queried, upserted }).toEqual({ embedded: [], queried: 0, upserted: [] });
}

test("Run history recalls older messages by meaning for current members only", async () => {
  const runId = await createRun();
  const history = async (env = environment()) => {
    const response = await handleConversationHistory({ runId, aiModel: "gpt-4o" }, env);
    expect(response.status).toBe(200);
    return JSON.stringify((await response.json() as { history: unknown }).history);
  };

  for (const state of ["no-role", "down"] as const) {
    accounts = state;
    const text = await history();
    expect(text).toContain("The launch plan");
    expect(text).not.toContain("Found by meaning");
    expectNoOperatorAi();
  }
  expect(asked).toEqual([REQUESTER, REQUESTER]);

  accounts = "member";
  expect(await history()).toContain("Found by meaning");
  expect(embedded).toEqual([["The launch plan"]]);

  asked = [];
  expect(await history(environment({ APP_CAPSULE_ID: undefined }))).toContain("Found by meaning");
  expect(asked).toEqual([]);
});

test("a Run refused for missing membership keeps its message and uses no operator AI", async () => {
  const runId = await createRun();
  const completions: Array<Record<string, unknown>> = [];
  const result = await executeAgentRun({
    env: environment({ OPENAI_API_KEY: "operator-key" }),
    runId,
    serviceId: "service",
    leaseVersion: 1,
    model: "gpt-5.5",
  }, {
    ensureRunLease: async () => null,
    handleHeartbeat: async () => Response.json({ success: true }),
    handleRunEvent: async () => Response.json({ success: true }),
    loadSkillContext: async () => ({ manualCount: 0, renderedContext: "" }),
    createToolExecutor: async () => ({
      getAvailableTools: () => [],
      mcpFailedServers: [],
      execute: async (call) => ({ tool_call_id: call.id, output: "" }),
      cleanup: () => {},
    }),
    handleCompleteRun: async (body) => {
      completions.push(body);
      return Response.json({ success: true, committed: true });
    },
    recordRunUsageBatch: async () => {},
    heartbeatIntervalMs: 60_000,
  });
  expect(result).toMatchObject({
    outcome: "failed",
    error: "App membership is required for shared provider funding",
  });
  expect(completions).toHaveLength(1);
  expectNoOperatorAi();
});

test("finished Runs stay searchable as text and get vectors for current members only", async () => {
  const rows = async (runId: string) =>
    (await client.execute({
      sql: "SELECT content, vector_id FROM info_units WHERE run_id = ?",
      args: [runId],
    })).rows;

  const refused = await createRun("failed");
  expect(await handleInfoUnit(environment(), "job-1", REQUESTER, refused)).toEqual({ processed: true });
  expect(await rows(refused)).toMatchObject([{ content: "[error] stopped early", vector_id: null }]);
  expectNoOperatorAi();
  expect(asked).toEqual([REQUESTER]);

  // An outage is not an answer: the text is kept and the queue tries again.
  accounts = "down";
  const delayed = await createRun("failed");
  await expect(handleInfoUnit(environment(), "job-2", REQUESTER, delayed)).rejects.toMatchObject({ statusCode: 503 });
  expect(await rows(delayed)).toMatchObject([{ content: "[error] stopped early", vector_id: null }]);
  expectNoOperatorAi();

  // One answer covers all parts of a long Run.
  accounts = "member";
  asked = [];
  for (let part = 0; part < 6; part++) {
    await database.prepare(
      "INSERT INTO run_events (run_id, type, data, created_at) VALUES (?, 'message', ?, ?)",
    ).bind(delayed, JSON.stringify({ content: `${part}`.repeat(4000) }), NOW).run();
  }
  expect(await handleInfoUnit(environment(), "job-2", REQUESTER, delayed)).toEqual({ processed: true });
  expect(embedded.length).toBeGreaterThan(1);
  expect(upserted).toHaveLength(embedded.length);
  expect(asked).toEqual([REQUESTER]);

  // Without a named requester a configured app has nobody to ask about, and an
  // app without a configured id indexes as before.
  embedded = [];
  upserted = [];
  const unnamed = await createRun("failed", null);
  expect(await handleInfoUnit(environment(), "job-3", REQUESTER, unnamed)).toEqual({ processed: true });
  expectNoOperatorAi();
  expect(await handleInfoUnit(environment({ APP_CAPSULE_ID: undefined }), "job-3", REQUESTER, unnamed)).toEqual({ processed: true });
  expect(upserted).toHaveLength(1);
});

test("thread indexing asks about membership once", async () => {
  const completionKey = `agent-complete:${"c".repeat(64)}`;
  const runId = await createRun("failed");
  await database.prepare("UPDATE runs SET completion_key = ? WHERE id = ?").bind(completionKey, runId).run();
  const index = () =>
    handleThreadContext(environment(), `index-outbox:${completionKey}:thread_context`, REQUESTER, thread.id);

  expect(await index()).toEqual({ processed: false, reason: "app_membership_required", retryable: false });
  expectNoOperatorAi();

  accounts = "member";
  asked = [];
  expect(await index()).toEqual({ processed: true });
  expect(embedded).toEqual([["[user] The launch plan"]]);
  expect(upserted).toHaveLength(1);
  expect(asked).toEqual([REQUESTER]);
});

test("the info_unit_search tool asks once per Run and otherwise searches the text", async () => {
  const runId = await createRun("failed");
  await handleInfoUnit(environment({ AI: undefined, VECTORIZE: undefined }), "job-4", REQUESTER, runId);
  const search = async (env: Env) => {
    const executor = await createToolExecutor({
      env,
      db: database,
      storage: undefined,
      spaceId: REQUESTER,
      threadId: thread.id,
      runId,
      userId: REQUESTER,
      loadExtraDescriptors: async () => [],
    });
    const call = async (id: string) => {
      const result = await executor.execute({
        id,
        name: "info_unit_search",
        arguments: { query: "stopped early" },
      });
      expect(result.error).toBeUndefined();
      return result.output;
    };
    return [await call("call-1"), await call("call-2")];
  };

  for (const output of await search(environment())) {
    expect(output).toContain(`run:${runId}`);
    expect(output).not.toContain("Found by meaning");
  }
  expectNoOperatorAi();
  expect(asked).toEqual([REQUESTER]);

  accounts = "member";
  asked = [];
  for (const output of await search(environment())) {
    expect(output).toContain("Found by meaning");
  }
  expect(embedded).toEqual([["stopped early"], ["stopped early"]]);
  expect(asked).toEqual([REQUESTER]);
});

test("thread search refuses a search by meaning and still finds words without membership", async () => {
  const env = environment();
  for (const path of [
    `/spaces/${REQUESTER}/threads/search`,
    `/threads/${thread.id}/messages/search`,
  ]) {
    const search = async (type?: string) => {
      const response = await app().request(`${path}?q=launch${type ? `&type=${type}` : ""}`, {}, env);
      return {
        status: response.status,
        body: await response.json() as {
          results: Array<{ kind: string }>;
          semantic_available: boolean;
          error?: { code: string; message: string };
        },
      };
    };

    accounts = "no-role";
    const refused = await search("semantic");
    expect(refused.status).toBe(403);
    expect(refused.body.error).toMatchObject({
      code: "FORBIDDEN",
      message: "App membership is required for operator-funded AI",
    });
    for (const type of ["all", undefined]) {
      const mixed = await search(type);
      expect(mixed.status).toBe(200);
      expect(mixed.body.results.map((result) => result.kind)).toEqual(["keyword"]);
      expect(mixed.body.semantic_available).toBe(false);
    }
    accounts = "down";
    expect((await search("semantic")).status).toBe(503);
    expect((await search("all")).body.results.map((result) => result.kind)).toEqual(["keyword"]);

    asked = [];
    expect((await search("keyword")).body.results.map((result) => result.kind)).toEqual(["keyword"]);
    expect(asked).toEqual([]);
    expectNoOperatorAi();

    accounts = "member";
    const found = await search("all");
    expect(found.body.results.map((result) => result.kind)).toEqual(["semantic", "keyword"]);
    expect(found.body.semantic_available).toBe(true);
    expect(asked).toEqual([REQUESTER]);

    accounts = "no-role";
    asked = [];
    const open = await app().request(`${path}?q=launch&type=semantic`, {}, environment({ APP_CAPSULE_ID: undefined }));
    expect((await open.json() as typeof found.body).results.map((result) => result.kind)).toEqual(["semantic"]);
    expect(asked).toEqual([]);
    embedded = [];
    queried = 0;
  }
});

test("file search finds names without membership and keeps answers from the index apart", async () => {
  for (const [id, path] of [["named", "docs/launch.md"], ["meant", "docs/start.md"]]) {
    await database.prepare(
      "INSERT INTO files (id, account_id, path, size, created_at, updated_at) VALUES (?, ?, ?, 4, ?, ?)",
    ).bind(id, REQUESTER, path, NOW, NOW).run();
  }
  const env = environment({
    VECTORIZE: {
      query: async () => {
        queried++;
        return {
          matches: [{
            id: "chunk",
            score: 0.9,
            metadata: { fileId: "meant", filePath: "docs/start.md", chunkIndex: 0, content: "Start day" },
          }],
        };
      },
    },
  });
  const search = async (type?: string | null) => {
    const response = await app().request(`/spaces/${REQUESTER}/search`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query: "launch", type }),
    }, env, { waitUntil: () => {}, passThroughOnException: () => {} } as never);
    const body = await response.json() as {
      results?: Array<{ type: string }>;
      semantic_available?: boolean;
    };
    return [response.status, body.results?.map((result) => result.type), body.semantic_available];
  };
  const stored = new Map<string, Response>();
  const cache = {
    match: async ({ url }: Request) => stored.get(url)?.clone(),
    put: async ({ url }: Request, response: Response) => void stored.set(url, response),
  };
  const before = Object.getOwnPropertyDescriptor(globalThis, "caches");
  Object.defineProperty(globalThis, "caches", { configurable: true, value: { default: cache } });
  try {
    accounts = "member";
    expect(await search()).toEqual([200, ["file", "semantic"], true]);
    expect(await search("semantic")).toEqual([200, ["semantic"], true]);
    expect(queried).toBe(2);
    expect(await search()).toEqual([200, ["file", "semantic"], true]);
    expect(queried).toBe(2);

    for (const [state, status] of [["no-role", 403], ["down", 503]] as const) {
      accounts = state;
      for (const type of ["all", "", null, undefined])
        expect(await search(type)).toEqual([200, ["file"], false]);
      expect((await search("semantic"))[0]).toBe(status);
    }
    expect(queried).toBe(2);
    asked = [];
    expect(await search("filename")).toEqual([200, ["file"], true]);
    expect(asked).toEqual([]);
  } finally {
    if (before) Object.defineProperty(globalThis, "caches", before);
    else Reflect.deleteProperty(globalThis, "caches");
    await database.prepare("DELETE FROM files WHERE id IN ('named', 'meant')").run();
  }
});

test("a queued file index belongs to the account that asked for it", async () => {
  await database.prepare(
    "INSERT INTO files (id, account_id, path, size, created_at, updated_at) VALUES ('file', ?, 'plan.ts', 4, ?, ?)",
  ).bind(REQUESTER, NOW, NOW).run();
  const queue: unknown[] = [];
  const env = environment({
    INDEX_QUEUE: { send: async (body: unknown) => { queue.push(body); } },
    TENANT_SOURCE: { get: async () => ({ text: async () => "plan" }) },
  });
  const start = async () => {
    const response = await app().request(`/spaces/${REQUESTER}/index/vectorize`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    }, env);
    expect(response.status).toBe(202);
    return await response.json() as { job_id: string };
  };
  const deliver = async (body: unknown) => {
    await indexer.queue({
      queue: "takos-index-jobs",
      messages: [{ id: "message", timestamp: new Date(), attempts: 1, body, ack() {}, retry() {} }] as MessageQueueMessage<unknown>[],
    }, env as never);
  };
  const job = async (id: string) =>
    (await client.execute({ sql: "SELECT status, error FROM index_jobs WHERE id = ?", args: [id] })).rows[0];

  // The role can end between the request and the work.
  accounts = "member";
  const stopped = await start();
  accounts = "no-role";
  await deliver(queue[0]);
  expect(await job(stopped.job_id)).toMatchObject({ status: "failed", error: "app_membership_required" });
  expectNoOperatorAi();

  // A job that names nobody cannot use operator AI either.
  const { requesterAccountId: _requester, ...unnamed } = queue[0] as Record<string, unknown>;
  accounts = "member";
  await deliver({ ...unnamed, jobId: "unnamed-job" });
  expect(await job("unnamed-job")).toMatchObject({ status: "failed", error: "app_membership_required" });
  expectNoOperatorAi();

  const indexed = await start();
  await deliver(queue[1]);
  expect(await job(indexed.job_id)).toMatchObject({ status: "completed", error: null });
  expect(embedded).toEqual([["plan"]]);
  expect(upserted).toHaveLength(1);
  expect(asked).toEqual([REQUESTER, REQUESTER, REQUESTER, REQUESTER]);

  // An app without a configured id has no membership to check.
  env.APP_CAPSULE_ID = undefined;
  await client.execute("UPDATE files SET indexed_at = NULL WHERE id = 'file'");
  await deliver({ ...unnamed, jobId: "open-job" });
  expect(await job("open-job")).toMatchObject({ status: "completed", error: null });
  expect(embedded).toHaveLength(2);
  expect(asked).toHaveLength(4);
});

test("a repository index that names nobody is refused on a configured app", async () => {
  const body = {
    version: INDEX_QUEUE_MESSAGE_VERSION as typeof INDEX_QUEUE_MESSAGE_VERSION,
    jobId: "repo-job",
    spaceId: REQUESTER,
    type: "repo_code_index" as const,
    repoId: "repo",
    targetId: "tree",
    timestamp: 0,
  };
  const env = environment({ GIT_OBJECTS: { get: async () => null } });
  expect(await handleRepoCodeIndex(env, body.jobId, body, body.targetId)).toEqual({
    processed: false,
    reason: "app_membership_required",
    retryable: false,
  });
  expectNoOperatorAi();
});
