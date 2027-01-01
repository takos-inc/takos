import { withInProcessEgress } from "./runtime/worker/in-process-egress.ts";
import { createTakosWorker } from "./worker-composition.ts";

export { createTakosWorker };

export { SessionDO } from "./runtime/durable-objects/session.ts";
export { RunNotifierDO } from "./runtime/durable-objects/run-notifier.ts";
export { NotificationNotifierDO } from "./runtime/durable-objects/notification-notifier.ts";
export { RateLimiterDO } from "./runtime/durable-objects/rate-limiter.ts";
export { RoutingDO } from "./runtime/durable-objects/routing.ts";

const worker = createTakosWorker();
type Handler = typeof worker;

// This is the entry of the Edge v2 artifact. Edge Forms 2.0.0 cannot bind a
// Worker to an entrypoint of itself, so this entry adds `TAKOS_EGRESS`.
const edgeWorker: Handler = {
  fetch: (request, env, ctx) =>
    worker.fetch(request, withInProcessEgress(env), ctx),
  queue: (batch, env, ctx) => worker.queue(batch, withInProcessEgress(env), ctx),
  scheduled: (controller, env, ctx) =>
    worker.scheduled(controller, withInProcessEgress(env), ctx),
};

export default edgeWorker;
