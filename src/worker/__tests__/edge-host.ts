// An Edge v2 install in workerd: the real Worker entry, built the way the
// Edge v2 artifact is built, with the schema, bindings and flags of the module
// in `deploy/takoform-edge-v2`.
import { kCurrentWorker, Miniflare } from "miniflare";

import { buildEdgeBootstrap } from "../../../scripts/edge-bootstrap.ts";
import {
  createSession,
  SESSION_COOKIE_NAME,
} from "../application/services/identity/session.ts";
import type {
  DurableNamespaceBinding,
  KvStoreBinding,
} from "../shared/types/bindings.ts";
import { splitSqlStatements } from "../platform/migrations/sql-statements.ts";

export const QUEUE_NAMES = {
  runs: "host-q-a1",
  runs_dlq: "host-q-b2",
  index_jobs: "host-q-c3",
  index_jobs_dlq: "host-q-d4",
  notification_push: "host-q-e5",
  notification_push_dlq: "host-q-f6",
};
export const PUBLIC_HOSTNAME = "w-4f2a.apps.example.com";
export const PUBLIC_ORIGIN = `https://${PUBLIC_HOSTNAME}`;

export const ENCRYPTION_KEY = "a".repeat(64);

const BASE_BINDINGS: Record<string, string> = {
  ENVIRONMENT: "production",
  TAKOS_SCHEMA_MANAGED_EXTERNALLY: "1",
  APP_ORIGIN_SOURCE: "worker_endpoint",
  TAKOS_DEFAULT_MODEL: "gpt-5.4",
  TAKOS_QUEUE_NAMES: JSON.stringify(QUEUE_NAMES),
  ENCRYPTION_KEY,
};
const COMPATIBILITY_FLAGS = [
  "global_fetch_strictly_public",
  "no_handle_cross_request_promise_resolution",
  "nodejs_compat",
];

export type QueueResult = {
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
    init?: {
      method?: string;
      headers?: Record<string, string>;
      body?: string;
      redirect?: "manual";
    },
  ): Promise<{
    status: number;
    headers: { get(name: string): string | null };
    text(): Promise<string>;
  }>;
  scheduled(options: { scheduledTime?: Date; cron?: string }): Promise<{
    outcome: string;
  }>;
};
type Row = Record<string, unknown>;

/** Everything outside the Worker. Each `fetch` that leaves it arrives here. */
export const internet: {
  respond: (request: Request) => Response | Promise<Response>;
} = {
  respond: () => new Response("unexpected request", { status: 502 }),
};

/** The Edge v2 entry, or the entry of the direct Cloudflare module. */
export type WorkerEntry = "index.ts" | "cloudflare-entrypoint.ts";

const scripts = new Map<WorkerEntry, Promise<string>>();
function buildScript(entry: WorkerEntry): Promise<string> {
  let script = scripts.get(entry);
  if (!script) {
    script = Bun.build({
      entrypoints: [new URL(`../${entry}`, import.meta.url).pathname],
      target: "browser",
      minify: true,
      external: ["cloudflare:workers"],
    }).then((build) => build.outputs[0]!.text());
    scripts.set(entry, script);
  }
  return script;
}

let migrations: Promise<string[][]> | undefined;
let miniflare: Miniflare | undefined;

export async function stopWorker(): Promise<void> {
  await miniflare?.dispose();
  miniflare = undefined;
}

/** Start a fresh install: empty storage, and no request so far. */
export async function startWorker(
  bindings: Record<string, string> = {},
  options: { entry?: WorkerEntry; compatibilityFlags?: string[] } = {},
) {
  await stopWorker();
  const entry = options.entry ?? "index.ts";
  migrations ??= buildEdgeBootstrap("https://artifacts.example.com/").then(
    ({ files }) => [...files.values()].map(splitSqlStatements),
  );
  miniflare = new Miniflare({
    modules: [
      {
        type: "ESModule",
        path: "worker.js",
        contents: await buildScript(entry),
      },
    ],
    compatibilityDate: "2026-04-01",
    compatibilityFlags: options.compatibilityFlags ?? COMPATIBILITY_FLAGS,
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
    // Only the direct Cloudflare module can bind a Worker to itself.
    ...(entry === "cloudflare-entrypoint.ts"
      ? {
          serviceBindings: {
            TAKOS_EGRESS: {
              name: kCurrentWorker,
              entrypoint: "TakosEgressEntrypoint",
            },
          },
        }
      : {}),
    outboundService: (request: Request) => internet.respond(request),
  } as unknown as ConstructorParameters<typeof Miniflare>[0]);
  const db = await miniflare.getD1Database("DB");
  for (const statements of await migrations) {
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
  const sessions = (await miniflare.getDurableObjectNamespace(
    "SESSION_DO",
  )) as unknown as DurableNamespaceBinding;
  return {
    worker,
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
    /** Sign the owner in and return the cookie of that browser. */
    signIn: async () =>
      `${SESSION_COOKIE_NAME}=${(await createSession(sessions, "user-1")).id}`,
    keptKeys: async () => (await kv.list()).keys.map((key) => key.name),
  };
}

export const ago = (minutes: number) =>
  new Date(Date.now() - minutes * 60_000).toISOString();
export const runMessage = (runId: string) => ({
  version: 2,
  runId,
  model: "gpt-5.4",
  timestamp: Date.now(),
  retryCount: 0,
});
