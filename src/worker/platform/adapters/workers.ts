import type { Env } from "../../shared/types/index.ts";
import type { WorkerEnv } from "../../runtime/worker/env.ts";
import type { DispatchEnv } from "../../dispatch-core.ts";
import { buildPlatformFromEnv } from "./shared.ts";
import type { PlatformEnvIndex } from "./shared.ts";
import type {
  ControlPlatform,
  PlatformServiceBinding,
} from "../platform-config.ts";

function serviceBindingFromEnv(
  env: PlatformEnvIndex,
  key: string,
): PlatformServiceBinding | undefined {
  const binding = env[key];
  if (
    binding &&
    typeof binding === "object" &&
    "fetch" in binding &&
    typeof (binding as { fetch?: unknown }).fetch === "function"
  ) {
    return binding as PlatformServiceBinding;
  }
  return undefined;
}

function buildWorkersPlatform<TBindings extends object>(
  env: TBindings & PlatformEnvIndex,
): ControlPlatform<TBindings> {
  const runtimeHost =
    serviceBindingFromEnv(env, "RUNTIME_HOST");
  const executorHost = serviceBindingFromEnv(env, "EXECUTOR_HOST");
  const bindings = {
    ...env,
    ...(runtimeHost ? { RUNTIME_HOST: runtimeHost } : {}),
    ...(executorHost ? { EXECUTOR_HOST: executorHost } : {}),
  } as TBindings & PlatformEnvIndex;

  // Agent runs execute natively in-process in pure JS/TS when no external
  // EXECUTOR_HOST service binding is supplied. An optional general-purpose
  // RUNTIME_HOST must be supplied explicitly by an installed capability or
  // operator adapter.
  return buildPlatformFromEnv(bindings, {
    source: "workers",
    runtimeHost,
    executorHost,
  });
}

export function buildWorkersWebPlatform(env: Env): ControlPlatform<Env> {
  return buildWorkersPlatform(env as Env & PlatformEnvIndex);
}

export function buildWorkersDispatchPlatform(
  env: DispatchEnv,
): ControlPlatform<DispatchEnv> {
  return buildWorkersPlatform(env as DispatchEnv & PlatformEnvIndex);
}

export function buildWorkersWorkerPlatform(
  env: WorkerEnv,
): ControlPlatform<WorkerEnv> {
  return buildWorkersPlatform(env as WorkerEnv & PlatformEnvIndex);
}
