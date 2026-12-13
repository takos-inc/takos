import { expect, test } from "bun:test";
import {
  adaptEdgeQueueBatch,
  adaptEdgeQueueEnv,
  adaptEdgeQueueProducer,
} from "../edge-queue.ts";
import { createTakosWorker } from "../../../worker-composition.ts";

const encoder = new TextEncoder();

test("Edge producer sends JSON bytes and preserves delayed acceptance", async () => {
  const sent: Array<{ body: Uint8Array; delay?: number }> = [];
  const producer = adaptEdgeQueueProducer<{ runId: string }>({
    async send(body, options) {
      sent.push({ body, delay: options?.delaySeconds });
      return "host-message-id";
    },
    async sendBatch(messages) {
      for (const message of messages) {
        sent.push({ body: message.body, delay: message.delaySeconds });
      }
      return messages.map((_, index) => `host-${index}`);
    },
  });

  await producer.send({ runId: "run-1" }, { delaySeconds: 12 });
  await producer.sendBatch([{ body: { runId: "run-2" } }]);

  expect(sent.map((item) => JSON.parse(new TextDecoder().decode(item.body))))
    .toEqual([{ runId: "run-1" }, { runId: "run-2" }]);
  expect(sent.map((item) => item.delay)).toEqual([12, undefined]);
  await expect(producer.send({ runId: "run-3" }, { contentType: "json" }))
    .rejects.toThrow("contentType");
});

test("Edge queue batch decodes bytes and waits for durable settlement", async () => {
  let confirmAck: (() => void) | undefined;
  const calls: string[] = [];
  const edge = adaptEdgeQueueBatch({
    batchId: "batch-1",
    queue: "takos-runs",
    messages: [{
      id: "message-1",
      timestampMillis: 1_000,
      attempts: 2,
      body: encoder.encode('{"runId":"run-1"}'),
    }],
    acknowledge(id) {
      calls.push(`ack:${id}`);
      return new Promise<void>((resolve) => { confirmAck = resolve; });
    },
    async retry(id, delay) { calls.push(`retry:${id}:${delay}`); },
  });

  expect(edge.batch.messages[0]?.body).toEqual({ runId: "run-1" });
  expect(edge.batch.messages[0]?.timestamp).toEqual(new Date(1_000));
  expect(edge.batch.messages[0]?.attempts).toBe(2);
  edge.batch.messages[0]!.ack();
  let flushed = false;
  const flush = edge.flush().then(() => { flushed = true; });
  await Promise.resolve();
  expect(flushed).toBe(false);
  confirmAck?.();
  await flush;
  expect(calls).toEqual(["ack:message-1"]);
});

test("Edge settlement rejection fails the invocation and invalid bytes are rejected", async () => {
  const input = {
    batchId: "batch-1",
    queue: "takos-runs",
    messages: [{
      id: "message-1",
      timestampMillis: 0,
      attempts: 1,
      body: encoder.encode("{}"),
    }],
    async acknowledge() { throw new Error("settlement unavailable"); },
    async retry() {},
  };
  const edge = adaptEdgeQueueBatch(input);
  edge.batch.messages[0]!.ack();
  await expect(edge.flush()).rejects.toThrow("settlement unavailable");
  expect(() => adaptEdgeQueueBatch({
    ...input,
    messages: [{ ...input.messages[0]!, body: encoder.encode("not JSON") }],
  })).toThrow();
});

test("producer projection is Edge-only", async () => {
  const native = {
    TAKOS_RUNTIME_LANE: "cloudflare",
    RUN_QUEUE: { async send() {}, async sendBatch() {} },
  };
  expect(adaptEdgeQueueEnv(native)).toBe(native);

  const edge = adaptEdgeQueueEnv({
    ...native,
    TAKOS_RUNTIME_LANE: "edge-v1",
    RUN_QUEUE: {
      async send(body: unknown) {
        expect(body).toBeInstanceOf(Uint8Array);
        return "message-id";
      },
      async sendBatch() { return []; },
    },
  });
  await edge.RUN_QUEUE.send({ runId: "run-1" } as never);
});

test("unified Edge queue entry waits for batch retry settlement", async () => {
  const calls: string[] = [];
  const queue = createTakosWorker();
  await queue.queue({
    batchId: "batch-1",
    queue: "takos-unrecognized",
    messages: [{
      id: "message-1",
      timestampMillis: 0,
      attempts: 1,
      body: encoder.encode("{}"),
    }],
    async acknowledge() { throw new Error("unexpected ack"); },
    async retry(id: string) { calls.push(`retry:${id}`); },
  } as never, {
    TAKOS_RUNTIME_LANE: "edge-v1",
    DB: {
      async execute() { throw new Error("unexpected SQL"); },
      async query() { throw new Error("unexpected SQL"); },
      async transaction() { throw new Error("unexpected SQL"); },
    },
    RUN_QUEUE: {
      async send() { return "id"; },
      async sendBatch() { return []; },
    },
  } as never, { waitUntil() {} } as never);
  expect(calls).toEqual(["retry:message-1"]);
});
