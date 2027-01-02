import type {
  MessageQueueBatch,
  PlatformExecutionContext,
  PlatformScheduledEvent,
  PlatformScheduledController,
} from "./shared/types/bindings.ts";
import { createWebWorker } from "./web.ts";
import { createWorkerRuntime } from "./runtime/worker/index.ts";
import { withPinnedWorkerEndpointOriginEnv } from "./worker-endpoint-origin.ts";

export function createTakosWorker() {
  const web = createWebWorker();
  const background = createWorkerRuntime();

  return {
    async fetch(
      request: Request,
      env: Parameters<typeof web.fetch>[1] & Parameters<typeof background.fetch>[1],
      ctx: PlatformExecutionContext,
    ): Promise<Response> {
      // Requests share work, such as one refresh of a user's credential. The
      // runtime drops the work of a client that disconnects; for the others it
      // would never settle. So a request goes on until it has its answer.
      const answer = web.fetch(request, env, ctx);
      ctx.waitUntil(answer.then(() => {}, () => {}));
      return await answer;
    },

    async queue(
      batch: MessageQueueBatch<unknown>,
      env: Parameters<typeof background.queue>[1],
      _ctx: PlatformExecutionContext,
    ): Promise<void> {
      await background.queue(
        batch,
        await withPinnedWorkerEndpointOriginEnv(env),
      );
    },

    // Both delegates take (event, env): the Workers `ctx` is deliberately not
    // forwarded, because neither handler extends the invocation past its own
    // await and a third argument does not type-check against either signature.
    async scheduled(
      controller: PlatformScheduledEvent & PlatformScheduledController,
      env: Parameters<typeof web.scheduled>[1] & Parameters<typeof background.scheduled>[1],
      _ctx: PlatformExecutionContext,
    ): Promise<void> {
      const effectiveEnv = await withPinnedWorkerEndpointOriginEnv(env);
      // Maintenance goes first because it may converge the schema. Its failure
      // must not skip run recovery, or a lost run would wait for ever.
      const errors: unknown[] = [];
      for (const handler of [web, background]) {
        try {
          await handler.scheduled(controller, effectiveEnv);
        } catch (error) {
          errors.push(error);
        }
      }
      if (errors.length === 1) throw errors[0];
      if (errors.length > 1) {
        throw new AggregateError(errors, errors.map(String).join("; "));
      }
    },
  };
}
