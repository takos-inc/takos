/** Names shared by Worker dispatch and the queue topology generator. */
export const WORKER_QUEUE_SUFFIXES = Object.freeze({
  runs_dlq: "runs-dlq",
  runs: "runs",
  index_jobs_dlq: "index-jobs-dlq",
  index_jobs: "index-jobs",
  notification_push_dlq: "notification-push-dlq",
  notification_push: "notification-push",
} as const);

export type WorkerQueueKind = keyof typeof WORKER_QUEUE_SUFFIXES;

const delimitedQueueSuffixes = Object.entries(WORKER_QUEUE_SUFFIXES).map(
  ([kind, suffix]) => [kind as WorkerQueueKind, `-${suffix}`] as const,
);
const STAGING_SUFFIX = /-staging$/i;

export function normalizeWorkerQueueName(queueName: string): string {
  return queueName.replace(STAGING_SUFFIX, "");
}

export function classifyWorkerQueueName(
  queueName: string,
): WorkerQueueKind | null {
  const normalized = normalizeWorkerQueueName(queueName);
  for (const [kind, suffix] of delimitedQueueSuffixes) {
    if (normalized.endsWith(suffix)) return kind;
  }
  return null;
}

const workerQueueKinds = Object.keys(
  WORKER_QUEUE_SUFFIXES,
) as WorkerQueueKind[];

export type WorkerQueueNamesEnv = {
  /**
   * JSON object that maps each queue kind (`runs`, `runs_dlq`, `index_jobs`,
   * `index_jobs_dlq`, `notification_push`, `notification_push_dlq`) to the
   * exact name of that queue. Set it on a Host that chooses the queue names.
   */
  TAKOS_QUEUE_NAMES?: string;
};

function parseConfiguredQueueNames(value: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(value);
    if (typeof parsed === "object" && parsed !== null) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // An unreadable value names no queue. The caller reports the batch.
  }
  return {};
}

/**
 * Find out which queue a batch came from.
 *
 * A Host may give a queue any name, so the name itself proves nothing. When the
 * deployment passes the real names, only an exact match counts and everything
 * else is unknown: guessing could run a message in the wrong handler. The
 * suffix rule serves deployments that choose the names themselves and pass
 * none (Wrangler, the direct Cloudflare module, local development).
 */
export function resolveWorkerQueueKind(
  queueName: string,
  env: WorkerQueueNamesEnv,
): WorkerQueueKind | null {
  const configured = env.TAKOS_QUEUE_NAMES?.trim();
  if (!configured) return classifyWorkerQueueName(queueName);
  const names = parseConfiguredQueueNames(configured);
  return workerQueueKinds.find((kind) => names[kind] === queueName) ?? null;
}
