import type {
  MessageQueueBatch,
  MessageQueueBinding,
  MessageQueueMessage,
  MessageQueueSendOptions,
} from "../../shared/types/bindings.ts";

/** The version-fixed ModuleWorker 1.0.0 Queue ABI uses bytes and batch settlement. */
export type EdgeQueueProducer = {
  send(body: Uint8Array, options?: { delaySeconds?: number }): Promise<string>;
  sendBatch(
    messages: Array<{ body: Uint8Array; delaySeconds?: number }>,
  ): Promise<string[]>;
};

export type EdgeQueueBatch = {
  readonly batchId: string;
  readonly queue: string;
  readonly messages: readonly {
    readonly id: string;
    readonly timestampMillis: number;
    readonly attempts: number;
    readonly body: Uint8Array;
  }[];
  acknowledge(messageId: string): Promise<void>;
  retry(messageId: string, delaySeconds?: number): Promise<void>;
};

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

function encodeMessage(message: unknown): Uint8Array {
  const json = JSON.stringify(message);
  if (typeof json !== "string") {
    throw new TypeError("Queue message must be JSON serializable");
  }
  return encoder.encode(json);
}

/** Keep application JSON messages while honoring Edge's byte-only producer. */
export function adaptEdgeQueueProducer<T>(
  producer: EdgeQueueProducer,
): MessageQueueBinding<T> {
  return {
    async send(message: T, options?: MessageQueueSendOptions): Promise<void> {
      if (options?.contentType !== undefined) {
        throw new TypeError("Edge queue does not accept contentType");
      }
      await producer.send(
        encodeMessage(message),
        options?.delaySeconds === undefined
          ? undefined
          : { delaySeconds: options.delaySeconds },
      );
    },
    async sendBatch(messages): Promise<void> {
      await producer.sendBatch(messages.map((message) => {
        if (message.contentType !== undefined) {
          throw new TypeError("Edge queue does not accept contentType");
        }
        return {
          body: encodeMessage(message.body),
          ...(message.delaySeconds === undefined
            ? {}
            : { delaySeconds: message.delaySeconds }),
        };
      }));
    },
  };
}

const PRODUCER_NAMES = [
  "RUN_QUEUE",
  "INDEX_QUEUE",
  "TAKOS_NOTIFICATION_PUSH_QUEUE",
] as const;

/** Convert only declared Edge producers; Cloudflare bindings pass through. */
export function adaptEdgeQueueEnv<T extends object>(env: T): T {
  if (Reflect.get(env, "TAKOS_RUNTIME_LANE") !== "edge-v1") return env;
  const adapted = { ...env } as Record<string, unknown>;
  for (const name of PRODUCER_NAMES) {
    const producer: unknown = Reflect.get(env, name);
    if (producer === undefined) continue;
    if (
      !producer || typeof producer !== "object" ||
      typeof Reflect.get(producer, "send") !== "function" ||
      typeof Reflect.get(producer, "sendBatch") !== "function"
    ) {
      throw new TypeError(`Invalid Edge queue producer binding: ${name}`);
    }
    adapted[name] = adaptEdgeQueueProducer(producer as EdgeQueueProducer);
  }
  return adapted as T;
}

/**
 * Application queue handlers settle messages synchronously. Start each Edge
 * settlement immediately, then await all of them before the handler returns so
 * the host cannot mistake an unconfirmed acknowledgement for durable delivery.
 */
export function adaptEdgeQueueBatch(edge: EdgeQueueBatch): {
  batch: MessageQueueBatch<unknown>;
  flush(): Promise<void>;
} {
  const settlements: Promise<void>[] = [];
  const failures: unknown[] = [];
  const settle = (promise: Promise<void>) => {
    // Attach the rejection handler at the call site: a long-running queue
    // handler may not reach flush until well after the host rejected settlement.
    settlements.push(promise.catch((error) => { failures.push(error); }));
  };
  const messages: MessageQueueMessage<unknown>[] = edge.messages.map(
    (message) => {
      if (!(message.body instanceof Uint8Array)) {
        throw new TypeError("Edge queue body must be Uint8Array");
      }
      const body = JSON.parse(decoder.decode(message.body)) as unknown;
      return {
        id: message.id,
        timestamp: new Date(message.timestampMillis),
        attempts: message.attempts,
        body,
        ack() {
          settle(edge.acknowledge(message.id));
        },
        retry(options) {
          settle(edge.retry(message.id, options?.delaySeconds));
        },
      };
    },
  );

  return {
    batch: { queue: edge.queue, messages },
    async flush() {
      await Promise.all(settlements);
      if (failures.length) throw failures[0];
    },
  };
}
