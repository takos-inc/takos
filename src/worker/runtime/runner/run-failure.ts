// Ends of a run that no agent reports: what the user reads, and how the
// committed failure reaches the UI and the notification outbox.
import type { RunnerEnv as Env } from "../../shared/types/index.ts";
import {
  notifyRunFailedEvent,
  type RunTerminalPayload,
} from "../../application/services/run-notifier/index.ts";
import type { ControlTerminalTransitionResult } from "../../application/services/runs/terminal-transition.ts";
import { dispatchRunNotificationOutbox } from "../../application/services/notifications/run-outbox.ts";
import { logError } from "../../shared/utils/logger.ts";

const NEXT_STEP =
  "Send your message again. If this happens again, tell the person who manages this Takos.";

export const RUN_ATTEMPTS_EXHAUSTED_MESSAGE =
  `Takos tried several times and could not finish this run. ${NEXT_STEP}`;
export const RUN_NEVER_STARTED_MESSAGE =
  `Takos could not start this run. ${NEXT_STEP}`;
export const RUN_KEEPS_STOPPING_MESSAGE =
  `This run stopped unexpectedly every time Takos started it. ${NEXT_STEP}`;

/** Tell the open UI and the notification outbox about a committed failure. */
export async function deliverCommittedRunFailure(
  env: Env,
  runId: string,
  payload: RunTerminalPayload,
  transition: ControlTerminalTransitionResult,
  cause: "dlq" | "membership-revoked" | "dispatch-rejected" | "recovery",
): Promise<void> {
  const dlq = cause === "dlq";
  const membershipRevoked = cause === "membership-revoked";
  const recovery = cause === "recovery";
  const module = dlq ? "run_dlq" : recovery ? "runner_cron" : "run_queue";
  const notify = () =>
    notifyRunFailedEvent(env, runId, { payload, eventId: transition.eventId });
  const logNotifyError = (error: unknown) => {
    const message = membershipRevoked
      ? `Failed to notify membership-revoked Run ${runId}`
      : dlq
      ? "Failed to notify WebSocket about DLQ entry"
      : recovery
      ? "Failed to notify WebSocket about an abandoned run"
      : "Failed to notify WebSocket about dispatch rejection";
    logError(message, error, { module });
  };

  // Membership revocation catches notifier rejections at the call site.
  // DLQ and dispatch rejection also catch synchronous setup errors here.
  if (membershipRevoked) {
    await notify().catch(logNotifyError);
  } else {
    try {
      await notify();
    } catch (error) {
      logNotifyError(error);
    }
  }

  await dispatchRunNotificationOutbox(env, {
    completionKey: transition.completionKey,
  }).catch((error) => {
    const message = membershipRevoked
      ? `Failed to create membership-revoked Run ${runId} notification`
      : dlq
      ? "Failed to create DLQ run notification"
      : recovery
      ? "Failed to create abandoned-run notification"
      : "Failed to create dispatch-rejection notification";
    logError(message, error, membershipRevoked ? { module } : { module, runId });
  });
}
