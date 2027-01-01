// Shared constants and utilities used by both queue and cron handlers.
import {
  createEnvGuard,
  validateRunnerEnv,
} from "../../shared/utils/validate-env.ts";
import { type TtlMs, ttlMs } from "@takos/worker-platform-utils/ttl";

// 5 min stale threshold. The takos-agent emits a heartbeat every 15 s
// (agent/src/main.rs), so this allows ~20 missed beats before a run
// is reclaimed. Don't drop below the actual heartbeat interval × 5.
export const STALE_WORKER_THRESHOLD_MS: TtlMs = ttlMs(5 * 60 * 1000);

// A run that nobody has started this long after it was created fails, once a
// second queue message for it was also lost. Cron sends that second message
// after STALE_WORKER_THRESHOLD_MS, so a healthy queue has had two chances.
export const UNCLAIMED_RUN_DEADLINE_MS: TtlMs = ttlMs(30 * 60 * 1000);

// In-process runs only: how often a run may be claimed before cron stops
// restarting it. A run whose Worker dies every time would never end otherwise.
// An external executor host also claims a run for every capacity deferral, so
// the number says nothing there.
export const MAX_IN_PROCESS_RUN_CLAIMS = 3;

// Cached environment validation guard.
export const envGuard = createEnvGuard(validateRunnerEnv);
