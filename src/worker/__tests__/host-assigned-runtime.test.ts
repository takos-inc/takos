// The Takos Worker on a Host that chooses the queue names and the public
// address. This runs the real Worker entry, built the way the Edge v2 artifact
// is built, in workerd with the schema of an Edge v2 install.
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { Miniflare } from "miniflare";

import { buildEdgeBootstrap } from "../../../scripts/edge-bootstrap.ts";
import type { KvStoreBinding } from "../shared/types/bindings.ts";
import { splitSqlStatements } from "../platform/migrations/sql-statements.ts";

const QUEUE_NAMES = {
  runs: "host-q-a1",
  runs_dlq: "host-q-b2",
  index_jobs: "host-q-c3",
  index_jobs_dlq: "host-q-d4",
  notification_push: "host-q-e5",
  notification_push_dlq: "host-q-f6",
};
const PUBLIC_HOSTNAME = "w-4f2a.apps.example.com";
const PUBLIC_ORIGIN = `https://${PUBLIC_HOSTNAME}`;

const BASE_BINDINGS: Record<string, string> = {
  ENVIRONMENT: "production",
  TAKOS_SCHEMA_MANAGED_EXTERNALLY: "1",
  APP_ORIGIN_SOURCE: "worker_endpoint",
  TAKOS_DEFAULT_MODEL: "gpt-5.4",
  TAKOS_QUEUE_NAMES: JSON.stringify(QUEUE_NAMES),
  ENCRYPTION_KEY: "a".repeat(64),
};

type QueueResult = {
  outcome: string;
  explicitAcks: string[];
  retryMessages: { msgId: string }[];
};
type WorkerHandle = {
  queue(
    name: string,
    messages: {
      id: string;
      timestamp: Date;
      attempts: number;
      body: unknown;
    }[],
  ): Promise<QueueResult>;
  fetch(
    url: string,
    init?: { headers?: Record<string, string> },
  ): Promise<{ status: number; text(): Promise<string> }>;
  scheduled(options: { scheduledTime?: Date; cron?: string }): Promise<{
    outcome: string;
  }>;
};
type Row = Record<string, unknown>;

let script = "";
let migrations: string[][] = [];
let miniflare: Miniflare | undefined;
let outbound: (request: Request) => Response | Promise<Response>;

beforeAll(async () => {
  const build = await Bun.build({
    entrypoints: [new URL("../index.ts", import.meta.url).pathname],
    target: "browser",
    minify: true,
  });
  script = await build.outputs[0]!.text();
  const bootstrap = await buildEdgeBootstrap("https://artifacts.example.com/");
  migrations = [...bootstrap.files.values()].map(splitSqlStatements);
});

beforeEach(() => {
  outbound = () => new Response("unexpected request", { status: 502 });
});

afterAll(async () => {
  await miniflare?.dispose();
});

/** Start a fresh install: empty storage, and no request so far. */
async function startWorker(bindings: Record<string, string> = {}) {
  await miniflare?.dispose();
  miniflare = new Miniflare({
    modules: [{ type: "ESModule", path: "worker.js", contents: script }],
    compatibilityDate: "2026-04-01",
    compatibilityFlags: [
      "global_fetch_strictly_public",
      "no_handle_cross_request_promise_resolution",
      "nodejs_compat",
    ],
    bindings: { ...BASE_BINDINGS, ...bindings },
    d1Databases: ["DB"],
    kvNamespaces: ["HOSTNAME_ROUTING"],
    r2Buckets: ["TAKOS_OFFLOAD", "GIT_OBJECTS", "TENANT_SOURCE"],
    queueProducers: {
      RUN_QUEUE: QUEUE_NAMES.runs,
      INDEX_QUEUE: QUEUE_NAMES.index_jobs,
      TAKOS_NOTIFICATION_PUSH_QUEUE: QUEUE_NAMES.notification_push,
    },
    durableObjects: {
      SESSION_DO: "SessionDO",
      RUN_NOTIFIER: "RunNotifierDO",
      NOTIFICATION_NOTIFIER: "NotificationNotifierDO",
      RATE_LIMITER_DO: "RateLimiterDO",
      ROUTING_DO: "RoutingDO",
    },
    outboundService: (request: Request) => outbound(request),
  } as unknown as ConstructorParameters<typeof Miniflare>[0]);
  const db = await miniflare.getD1Database("DB");
  for (const statements of migrations) {
    await db.batch(statements.map((sql) => db.prepare(sql)));
  }
  const execute = async (sql: string, ...values: unknown[]): Promise<Row[]> =>
    (await db.prepare(sql).bind(...values).all<Row>()).results;

  await execute(
    `INSERT INTO accounts (id, type, name, slug, created_at, updated_at)
     VALUES ('user-1', 'user', 'User', 'user', ?1, ?1)`,
    ago(60),
  );
  await execute(
    `INSERT INTO accounts
       (id, type, name, slug, owner_account_id, created_at, updated_at)
     VALUES ('space-1', 'team', 'Space', 'space', 'user-1', ?1, ?1)`,
    ago(60),
  );
  await execute(
    `INSERT INTO account_memberships
       (id, account_id, member_id, role, created_at, updated_at)
     VALUES ('owner-1', 'space-1', 'user-1', 'owner', ?1, ?1)`,
    ago(60),
  );
  await execute(
    `INSERT INTO threads
       (id, account_id, next_message_sequence, created_at, updated_at)
     VALUES ('thread-1', 'space-1', 1, ?1, ?1)`,
    ago(60),
  );
  await execute(
    `INSERT INTO messages (id, thread_id, role, content, sequence, created_at)
     VALUES ('message-1', 'thread-1', 'user', 'Hello', 0, ?1)`,
    ago(60),
  );

  const worker = (await miniflare.getWorker()) as unknown as WorkerHandle;
  const kv = (await miniflare.getKVNamespace(
    "HOSTNAME_ROUTING",
  )) as unknown as KvStoreBinding;
  return {
    execute,
    async addRun(id: string, fields: Row = {}) {
      const row: Row = {
        id,
        thread_id: "thread-1",
        account_id: "space-1",
        requester_account_id: "user-1",
        status: "queued",
        model: "gpt-5.4",
        created_at: ago(1),
        ...fields,
      };
      const names = Object.keys(row);
      await execute(
        `INSERT INTO runs (${names.join(", ")})
         VALUES (${names.map(() => "?").join(", ")})`,
        ...Object.values(row),
      );
    },
    run: async (id: string) =>
      (await execute("SELECT * FROM runs WHERE id = ?", id))[0]!,
    runEvents: async (id: string) =>
      await execute(
        "SELECT type, data FROM run_events WHERE run_id = ? ORDER BY id",
        id,
      ),
    deliver: async (queue: string, body: unknown, attempts = 1) =>
      await worker.queue(queue, [
        { id: "delivery-1", timestamp: new Date(), attempts, body },
      ]),
    cron: async () =>
      await worker.scheduled({ cron: "3,18,33,48 * * * *" }),
    request: async (url: string, headers: Record<string, string> = {}) => {
      const response = await worker.fetch(url, { headers });
      await response.text();
      return response.status;
    },
    keptKeys: async () => (await kv.list()).keys.map((key) => key.name),
  };
}

const ago = (minutes: number) =>
  new Date(Date.now() - minutes * 60_000).toISOString();
const runMessage = (runId: string) => ({
  version: 2,
  runId,
  model: "gpt-5.4",
  timestamp: Date.now(),
  retryCount: 0,
});
const indexMessage = (jobId: string) => ({
  version: 1,
  jobId,
  deliveryId: `${jobId}-delivery`,
  spaceId: "space-1",
  type: "memory_build_paths",
  timestamp: Date.now(),
});
const pushMessage = (notificationId: string) => ({
  version: 1,
  notificationId,
  userId: "user-1",
  timestamp: Date.now(),
});

const ACKED = { retryMessages: [], explicitAcks: ["delivery-1"] };
const RETRIED = {
  retryMessages: [{ msgId: "delivery-1" }],
  explicitAcks: [],
};

test("each of the six queues reaches its handler under a name the Host chose", async () => {
  const host = await startWorker();
  const jobStatus = async (id: string) =>
    (await host.execute("SELECT status FROM index_jobs WHERE id = ?", id))[0]
      ?.status;
  const pushStatus = async (id: string) =>
    (await host.execute(
      `SELECT delivery_status FROM notification_push_outbox
       WHERE notification_id = ?`,
      id,
    ))[0]?.delivery_status;
  const deadLetters = async (queue: string) =>
    (await host.execute("SELECT id FROM dlq_entries WHERE queue = ?", queue))
      .length;

  await host.addRun("run-main");
  await host.addRun("run-dead");
  for (const id of ["push-main", "push-dead"]) {
    await host.execute(
      `INSERT INTO notifications
         (id, recipient_account_id, type, title, created_at)
       VALUES (?, 'user-1', 'run.completed', 'Done', ?)`,
      id,
      ago(1),
    );
    await host.execute(
      `INSERT INTO notification_push_outbox
         (notification_id, delivery_status, created_at, updated_at)
       VALUES (?1, 'enqueued', ?2, ?2)`,
      id,
      ago(1),
    );
  }

  // Nothing has called the Worker over HTTP yet, so it knows no address.
  expect(await host.keptKeys()).toEqual([]);
  expect(
    await host.deliver(QUEUE_NAMES.runs, runMessage("run-main")),
  ).toMatchObject(ACKED);
  expect((await host.run("run-main")).started_at).toBeString();

  expect(
    await host.deliver(QUEUE_NAMES.runs_dlq, runMessage("run-dead"), 6),
  ).toMatchObject(ACKED);
  expect((await host.run("run-dead")).status).toBe("failed");
  expect(await deadLetters(QUEUE_NAMES.runs_dlq)).toBe(1);

  expect(
    await host.deliver(QUEUE_NAMES.index_jobs, indexMessage("job-main")),
  ).toMatchObject(ACKED);
  expect(await jobStatus("job-main")).toBe("completed");

  await host.execute(
    `INSERT INTO index_jobs (id, account_id, type, status, created_at)
     VALUES ('job-dead', 'space-1', 'memory_build_paths', 'enqueued', ?)`,
    ago(1),
  );
  expect(
    await host.deliver(QUEUE_NAMES.index_jobs_dlq, indexMessage("job-dead"), 6),
  ).toMatchObject(ACKED);
  expect(await jobStatus("job-dead")).toBe("failed");
  expect(await deadLetters(QUEUE_NAMES.index_jobs_dlq)).toBe(1);

  expect(
    await host.deliver(QUEUE_NAMES.notification_push, pushMessage("push-main")),
  ).toMatchObject(ACKED);
  expect(await pushStatus("push-main")).toBe("done");

  expect(
    await host.deliver(
      QUEUE_NAMES.notification_push_dlq,
      pushMessage("push-dead"),
      6,
    ),
  ).toMatchObject(ACKED);
  expect(await pushStatus("push-dead")).toBe("queued");
}, 60_000);

test("with configured names, no other name is guessed from its suffix", async () => {
  const host = await startWorker();
  await host.addRun("run-1");
  expect(
    await host.deliver("someone-else-runs", runMessage("run-1")),
  ).toMatchObject(RETRIED);
  expect((await host.run("run-1")).status).toBe("queued");
}, 60_000);

test("without configured names, the suffix still tells the queue", async () => {
  const host = await startWorker({ TAKOS_QUEUE_NAMES: "" });
  await host.addRun("run-1");
  expect(
    await host.deliver("takos-selfhost-runs", runMessage("run-1")),
  ).toMatchObject(ACKED);
  expect((await host.run("run-1")).started_at).toBeString();
}, 60_000);

test("a run without any model credential fails and says what to do", async () => {
  const host = await startWorker();
  await host.addRun("run-1");
  await host.deliver(QUEUE_NAMES.runs, runMessage("run-1"));

  expect((await host.run("run-1")).status).toBe("failed");
  const advice = "no model API key or AI Gateway credential is configured";
  const answer = await host.execute(
    "SELECT content FROM messages WHERE role = 'assistant'",
  );
  expect(answer).toHaveLength(1);
  expect(answer[0]!.content).toContain(advice);
  expect(
    (await host.runEvents("run-1")).some((event) =>
      String(event.data).includes("not configured")
    ),
  ).toBe(true);
}, 60_000);

test("cron sends a lost run again, and fails it when that is lost too", async () => {
  const host = await startWorker();
  await host.addRun("run-lost", { created_at: ago(40) });
  await host.addRun("run-given-up", {
    created_at: ago(120),
    service_heartbeat: ago(15),
  });
  // A run that waits after an earlier claim is not lost.
  await host.addRun("run-waiting", {
    created_at: ago(120),
    started_at: ago(100),
    service_heartbeat: ago(15),
    lease_version: 1,
  });

  await host.cron();
  expect(await host.run("run-lost")).toMatchObject({
    status: "queued",
    service_heartbeat: expect.any(String),
  });
  expect((await host.run("run-waiting")).status).toBe("queued");
  const failed = await host.run("run-given-up");
  expect(failed.status).toBe("failed");
  expect(failed.error).toContain("Send your message again");
  expect((await host.runEvents("run-given-up")).at(-1)).toMatchObject({
    type: "run.failed",
    data: expect.stringContaining("Send your message again"),
  });
}, 60_000);

test("cron recovers runs even when a maintenance job fails", async () => {
  const host = await startWorker();
  await host.addRun("run-lost", { created_at: ago(10) });
  await host.execute("DROP TABLE featured_app_preinstall_jobs");

  expect((await host.cron()).outcome).toBe("exception");
  expect((await host.run("run-lost")).service_heartbeat).toBeString();
}, 60_000);

test("cron stops restarting a run whose Worker dies every time", async () => {
  const host = await startWorker();
  for (const claims of [1, 3]) {
    await host.addRun(`run-${claims}`, {
      status: "running",
      started_at: ago(30),
      service_id: "dead-worker",
      service_heartbeat: ago(20),
      lease_version: claims,
    });
  }

  await host.cron();
  expect((await host.run("run-1")).status).toBe("queued");
  const failed = await host.run("run-3");
  expect(failed.status).toBe("failed");
  expect(failed.error).toContain("stopped unexpectedly");
}, 60_000);

/** A model that asks for one new MCP server, and that server's OAuth flow. */
function modelThatAddsAnMcpServer() {
  const requests: { url: string; body: string }[] = [];
  const answers = [
    {
      finish_reason: "tool_calls",
      message: {
        role: "assistant",
        content: null,
        tool_calls: [
          {
            id: "call-1",
            type: "function",
            function: {
              name: "mcp_add_server",
              arguments: JSON.stringify({
                name: "notes",
                url: "https://mcp.example.com/mcp",
              }),
            },
          },
        ],
      },
    },
    { finish_reason: "stop", message: { role: "assistant", content: "Done" } },
  ];
  const resourceMetadata =
    "https://mcp.example.com/.well-known/oauth-protected-resource/mcp";
  const respond = (url: string): Response => {
    switch (url) {
      case "https://model.example.com/v1/chat/completions":
        return Response.json({
          id: "answer",
          object: "chat.completion",
          created: 1,
          model: "gpt-5.4",
          choices: [{ index: 0, ...answers.shift() }],
          usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
        });
      case "https://mcp.example.com/mcp":
        return new Response(null, {
          status: 401,
          headers: {
            "WWW-Authenticate": `Bearer resource_metadata="${resourceMetadata}"`,
          },
        });
      case resourceMetadata:
        return Response.json({
          resource: "https://mcp.example.com/mcp",
          authorization_servers: ["https://login.example.com/"],
        });
      case "https://login.example.com/.well-known/oauth-authorization-server":
        return Response.json({
          issuer: "https://login.example.com/",
          authorization_response_iss_parameter_supported: true,
          authorization_endpoint: "https://login.example.com/authorize",
          token_endpoint: "https://login.example.com/token",
          registration_endpoint: "https://login.example.com/register",
          response_types_supported: ["code"],
          code_challenge_methods_supported: ["S256"],
          token_endpoint_auth_methods_supported: ["none"],
        });
      case "https://login.example.com/register":
        return Response.json(
          {
            client_id: "client-1",
            redirect_uris: JSON.parse(requests.at(-1)!.body).redirect_uris,
            token_endpoint_auth_method: "none",
          },
          { status: 201 },
        );
      default:
        return new Response("not found", { status: 404 });
    }
  };
  outbound = async (request) => {
    requests.push({ url: request.url, body: await request.text() });
    return respond(request.url);
  };
  return {
    registrations: () =>
      requests
        .filter(({ url }) => url === "https://login.example.com/register")
        .map(({ body }) => JSON.parse(body).redirect_uris),
  };
}

test("queue work uses the address that the Host gave the Worker", async () => {
  const internet = modelThatAddsAnMcpServer();
  const host = await startWorker({
    ENVIRONMENT: "development",
    OPENAI_API_KEY: "test-key",
    OPENAI_BASE_URL: "https://model.example.com/v1",
  });
  await host.addRun("run-1");

  // Internal callers and plain HTTP come first and must leave no trace.
  await host.request("https://internal/health");
  await host.request(`http://${PUBLIC_HOSTNAME}/health`);
  expect(await host.keptKeys()).toEqual([]);
  expect(
    await host.request(`${PUBLIC_ORIGIN}/health`, {
      "X-Forwarded-Host": "visitor.example.net",
      "X-Forwarded-Proto": "https",
    }),
  ).toBe(200);
  await host.request("https://later.example.net/health");

  await host.deliver(QUEUE_NAMES.runs, runMessage("run-1"));
  expect((await host.run("run-1")).status).toBe("completed");
  expect(internet.registrations()).toEqual([
    [`${PUBLIC_ORIGIN}/api/mcp/oauth/callback`],
  ]);
}, 60_000);
