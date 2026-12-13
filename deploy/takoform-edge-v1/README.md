# Takos on Takoform Edge v1 (`takos-inc/edge` `1.0.1`)

This OpenTofu module deploys Takos onto any Takoform v1 (`takoform.com/v1`) Host implementing Edge Forms `1.0.0` using provider `registry.opentofu.org/takos-inc/edge` `~> 1.0` (locked at `1.0.1`), including managed Takoserver.

Because the Takos agent loop runs in pure JavaScript/TypeScript inside the Worker runtime, no separate agent container is required.

## Provisioned Resources

- `edge_module_worker` — portable Takos Worker identity
- `edge_sqlite_database`, `edge_sqlite_migration_set`, `edge_sqlite_migration_application` — control SQLite DB (`DB`) and Host-managed migrations
- `edge_kv_namespace` — `HOSTNAME_ROUTING`
- `edge_object_bucket` — `TAKOS_OFFLOAD`, `GIT_OBJECTS`, `TENANT_SOURCE`, `WORKER_BUNDLES`, `TENANT_BUILDS`
- `edge_at_least_once_queue` — `RUN_QUEUE` / `RUN_DLQ`, `INDEX_QUEUE` / `INDEX_DLQ`, `TAKOS_NOTIFICATION_PUSH_QUEUE` / `TAKOS_NOTIFICATION_PUSH_DLQ`
- `edge_worker_bundle`, `edge_static_asset_bundle` (`ASSETS`), `edge_worker_version` (using write-only `private_inputs_wo` + `private_inputs_wo_version`), `edge_worker_deployment`, `edge_worker_endpoint`
- `edge_queue_consumer` (all 6 queues) and `edge_worker_cron_trigger` (`3,18,33,48 * * * *` and `5 * * * *`)

## Pinned Artifacts & Takosumi v2.6 1-Tap Install

`variables.tf` pins the immutable `v0.12.8` `WorkerBundle/1.0.0`, `SQLiteMigrationSet/1.0.0`, and `StaticAssetBundle/1.0.0` manifests by commit SHA and SHA-256 digest (direct HTTP 200, zero redirects, `identity` encoding). Install directly via Takosumi:

```text
https://app.takosumi.com/install?git=https%3A%2F%2Fgithub.com%2Ftakos-inc%2Ftakos.git&path=deploy%2Ftakoform-edge-v1
```

Override `worker_manifest_url`/`worker_manifest_sha256`, `schema_manifest_url`/`schema_manifest_sha256`, or `assets_manifest_url`/`assets_manifest_sha256` only when deploying a custom build.

## Host Authentication & Edge v1 Boundary

- **Takoserver / Takoform CLI**: Configure `TAKOFORM_ENDPOINT`, `TAKOFORM_TOKEN`, and `TAKOFORM_ALLOWANCE_ID` when applying via managed Takoserver / Takoform CLI.
- **Edge Forms `1.0.0` vs Cloudflare Direct**: Edge Forms `1.0.0` provisions portable SQLite, KV, Object Buckets, Queues, Static Assets, and Cron Triggers. Cloudflare Durable Objects (`SessionDO`, `RunNotifierDO`, `NotificationNotifierDO`, `RateLimiterDO`, `RoutingDO`) and Vectorize are not part of Edge Forms `1.0.0` and remain specific to `deploy/opentofu/cloudflare/`.

## Secrets & AI Providers

All five required runtime secrets (`ENCRYPTION_KEY`, `TAKOS_INTERNAL_API_SECRET`, `TAKOS_AGENT_START_TOKEN`, `PLATFORM_PRIVATE_KEY`, `PLATFORM_PUBLIC_KEY`) plus optional secrets (`OIDC_CLIENT_SECRET`, `TAKOSUMI_ACCOUNTS_TOKEN`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GOOGLE_API_KEY`, and `TAKOS_NOTIFICATION_PUSH_GATEWAY_TOKEN`) are delivered exclusively through OpenTofu write-only `private_inputs_wo` (never in `spec.vars_json` or `edge_worker_version` state).

- **1-tap install default**: Leaving the five core secret variables empty generates keys automatically via `random_bytes` and `tls_private_key` (which store generated values in OpenTofu state).
- **Zero-secret OpenTofu state**: Supply `encryption_key`, `internal_api_secret`, `agent_start_token`, `platform_private_key`, and `platform_public_key` explicitly via `TF_VAR_*` so no `random_bytes` or `tls_private_key` resources are created (`count = 0`).
- **Rotation**: Pass updated secret values via `TF_VAR_*` and increment `private_inputs_version`.

## Validation

```bash
tofu fmt -check -recursive deploy/takoform-edge-v1
tofu -chdir=deploy/takoform-edge-v1 init -backend=false -lockfile=readonly
tofu -chdir=deploy/takoform-edge-v1 validate
tofu -chdir=deploy/takoform-edge-v1 test
```
