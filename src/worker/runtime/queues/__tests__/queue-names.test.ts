import { test } from "bun:test";
import { assertEquals } from "@takos/test/assert";

import {
  classifyWorkerQueueName,
  normalizeWorkerQueueName,
  resolveWorkerQueueKind,
} from "../queue-names.ts";

test("classifyWorkerQueueName accepts OSS and private queue prefixes", () => {
  assertEquals(classifyWorkerQueueName("takos-runs"), "runs");
  assertEquals(classifyWorkerQueueName("takos-runs-dlq"), "runs_dlq");
  assertEquals(classifyWorkerQueueName("takos-index-jobs"), "index_jobs");
  assertEquals(
    classifyWorkerQueueName("takos-index-jobs-dlq"),
    "index_jobs_dlq",
  );
  assertEquals(
    classifyWorkerQueueName("takos-notification-push"),
    "notification_push",
  );
  assertEquals(
    classifyWorkerQueueName("takos-notification-push-dlq"),
    "notification_push_dlq",
  );

  assertEquals(classifyWorkerQueueName("takos-selfhost-runs"), "runs");
  assertEquals(classifyWorkerQueueName("takos-selfhost-runs-dlq"), "runs_dlq");
  assertEquals(
    classifyWorkerQueueName("takos-selfhost-index-jobs"),
    "index_jobs",
  );
  assertEquals(
    classifyWorkerQueueName("takos-selfhost-index-jobs-dlq"),
    "index_jobs_dlq",
  );
  assertEquals(
    classifyWorkerQueueName("takos-selfhost-notification-push"),
    "notification_push",
  );
  assertEquals(
    classifyWorkerQueueName("takos-selfhost-notification-push-dlq"),
    "notification_push_dlq",
  );
});

test("classifyWorkerQueueName strips staging suffix after dlq suffix", () => {
  assertEquals(
    classifyWorkerQueueName("takos-selfhost-runs-dlq-staging"),
    "runs_dlq",
  );
  assertEquals(
    classifyWorkerQueueName("takos-selfhost-notification-push-staging"),
    "notification_push",
  );
  assertEquals(
    classifyWorkerQueueName("takos-selfhost-notification-push-dlq-staging"),
    "notification_push_dlq",
  );
});

test("classifyWorkerQueueName rejects unrelated queues", () => {
  assertEquals(classifyWorkerQueueName("mail-jobs"), null);
  assertEquals(classifyWorkerQueueName("takos-deployment-jobs"), null);
  assertEquals(classifyWorkerQueueName("takos-deployment-jobs-preview"), null);
});

test("resolveWorkerQueueKind matches configured names exactly and never guesses", () => {
  const env = {
    TAKOS_QUEUE_NAMES: JSON.stringify({
      runs: "host-q-1",
      runs_dlq: "host-q-2",
    }),
  };
  assertEquals(resolveWorkerQueueKind("host-q-1", env), "runs");
  assertEquals(resolveWorkerQueueKind("host-q-2", env), "runs_dlq");
  assertEquals(resolveWorkerQueueKind("HOST-Q-1", env), null);
  assertEquals(resolveWorkerQueueKind("host-q-1-staging", env), null);
  assertEquals(resolveWorkerQueueKind("takos-index-jobs", env), null);
});

test("resolveWorkerQueueKind treats unreadable names as unknown, not as absent", () => {
  for (const TAKOS_QUEUE_NAMES of ["{", "null", '"takos-runs"', "[]", "{}"]) {
    assertEquals(
      resolveWorkerQueueKind("takos-runs", { TAKOS_QUEUE_NAMES }),
      null,
    );
  }
});

test("resolveWorkerQueueKind reads the suffix when no names are configured", () => {
  for (const env of [{}, { TAKOS_QUEUE_NAMES: " " }]) {
    assertEquals(resolveWorkerQueueKind("takos-runs-dlq", env), "runs_dlq");
    assertEquals(resolveWorkerQueueKind("host-q-1", env), null);
  }
});
