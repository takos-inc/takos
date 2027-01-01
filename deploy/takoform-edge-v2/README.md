# Takos on Takoform Edge v2 (`takos-inc/edge` `~> 2.0`)

This OpenTofu module deploys Takos onto any Takoform v1 (`takoform.com/v1`) Host implementing Edge Forms `2.0.0` using provider `registry.opentofu.org/takos-inc/edge` `~> 2.0`.

Because the Takos agent loop executes in pure JavaScript/TypeScript inside the Worker runtime and Edge Forms `2.0.0` provides native `workerd` bindings (`D1Database`, `KVNamespace`, `R2Bucket`, `Queue`, `MessageBatch`, `ScheduledController`, and `DurableObjectNamespace` via `ActorNamespace`), Takos runs directly without any Edge v1 compatibility shims or external agent container.

## Provisioned Resources

- `edge_sqlite_database` and `edge_sqlite_migration` — control SQLite database (`DB`) and ordered forward-only migrations (applied transactionally with `PRAGMA foreign_keys = ON` and empty-table guards on the five historical FK-repair files)
- `edge_kv_namespace` — `HOSTNAME_ROUTING`
- `edge_object_bucket` — `TAKOS_OFFLOAD`, `GIT_OBJECTS`, `TENANT_SOURCE`, `WORKER_BUNDLES`, `TENANT_BUILDS`
- `edge_queue` and `edge_queue_consumer` — `RUN_QUEUE` / `RUN_DLQ`, `INDEX_QUEUE` / `INDEX_DLQ`, `TAKOS_NOTIFICATION_PUSH_QUEUE` / `TAKOS_NOTIFICATION_PUSH_DLQ`
- `edge_actor_namespace` — `SESSION_DO` (`SessionDO`), `RUN_NOTIFIER` (`RunNotifierDO`), `NOTIFICATION_NOTIFIER` (`NotificationNotifierDO`), `RATE_LIMITER_DO` (`RateLimiterDO`), `ROUTING_DO` (`RoutingDO`)
- `edge_worker` — single in-place blue/green Worker with `code.manifest`, `assets.manifest` (`ASSETS`, `run_worker_first = true`, `not_found_handling = "single-page-application"`), `compatibility_date`, `compatibility_flags`, write-only secrets (`private_inputs_wo` + `private_inputs_wo_version`), and Host-assigned HTTPS endpoint (`url`)
- `edge_cron_trigger` — `3,18,33,48 * * * *` and `5 * * * *`

## Names and Addresses the Host Chooses

- **Queue names**: each Host names the queues itself, and a batch carries that name. The module reads the names from `edge_queue.*.output_json` and passes them to the Worker as `TAKOS_QUEUE_NAMES`.
- **Public address**: without `public_url`, the Worker uses the HTTPS address on which the Host sends it a request. Queue and cron work has no request, so the Worker keeps the first such address in `HOSTNAME_ROUTING`. Set `public_url` when the address changes later or when the Worker has more than one.

## Outbound Requests

`web_fetch`, MCP discovery and OAuth, external MCP tools, and mobile push delivery leave the Worker through its egress guard. The module needs no service binding for it: the Edge v2 Worker runs the guard in its own process. Keep `global_fetch_strictly_public` in `compatibility_flags`; without it the Worker sends none of these requests.

## Pinned Artifacts & Takosumi v2.6 1-Tap Install

`variables.tf` pins the `Worker/2.0.0` code, `Worker/2.0.0` static assets, and `SQLiteMigration/2.0.0` manifests by SHA-256 digest (direct HTTP 200, zero redirects, `identity` encoding). The top-level manifest URLs and every nested artifact URL use immutable Git commit SHAs; a mutable branch such as `main` is not a valid artifact source. Install directly via Takosumi:

```text
https://app.takosumi.com/install?git=https%3A%2F%2Fgithub.com%2Ftakos-inc%2Ftakos.git&path=deploy%2Ftakoform-edge-v2
```

To rebuild all three Edge v2 artifact bundles and manifests locally, pass the full SHA of a commit that already contains the exact artifact bytes. This keeps every nested URL tied to byte-verified files:

```bash
payload=$(git rev-parse --verify 'HEAD^{commit}')
bun scripts/build-edge-v2-artifacts.ts --source-commit "$payload"
bun scripts/build-edge-v2-artifacts.ts --source-commit "$payload" --verify-only
```

The command resolves the full Git commit before writing. After generation it checks each nested URL, Git blob, and SHA-256 value. If a rebuild changed a payload, review and commit its bytes first, then refresh the manifests against that new commit. `--verify-only` checks existing manifests without rebuilding. Fetch the payload commit first when working from a shallow checkout.

For a release candidate, commit the worker, static assets, and migrations first. Generate and commit the three manifests against that artifact commit, then make a separate commit that pins the module's manifest URLs to the manifest commit and updates their SHA-256 defaults. Consumers can then pin the module source to that second commit without relying on branch movement.

Override `worker_manifest_url`/`worker_manifest_sha256`, `schema_manifest_url`/`schema_manifest_sha256`, or `assets_manifest_url`/`assets_manifest_sha256` only when deploying a custom build.

## Secrets & Write-Only Rotation

All five required runtime secrets (`ENCRYPTION_KEY`, `TAKOS_INTERNAL_API_SECRET`, `TAKOS_AGENT_START_TOKEN`, `PLATFORM_PRIVATE_KEY`, `PLATFORM_PUBLIC_KEY`) plus optional secrets (`OIDC_CLIENT_SECRET`, `TAKOSUMI_ACCOUNTS_TOKEN`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GOOGLE_API_KEY`, `TAKOS_MCP_OAUTH_PREREGISTRATIONS_JSON`, and `TAKOS_NOTIFICATION_PUSH_GATEWAY_TOKEN`) are delivered exclusively through OpenTofu write-only `private_inputs_wo` + `private_inputs_wo_version` and never stored on `edge_worker` state.

- **1-tap install default**: Leaving the five core secret variables empty generates keys once via `random_bytes` and `tls_private_key`.
- **Zero-secret OpenTofu state**: Supply `encryption_key`, `internal_api_secret`, `agent_start_token`, `platform_private_key`, and `platform_public_key` explicitly via `TF_VAR_*` so `random_bytes` and `tls_private_key` counts stay `0`.
- **Rotation**: Supply updated secret values via `TF_VAR_*` and increment `private_inputs_version`.

## Validation

```bash
tofu fmt -check -recursive deploy/takoform-edge-v2
tofu -chdir=deploy/takoform-edge-v2 validate
tofu -chdir=deploy/takoform-edge-v2 test
```
