# Takos on Takoform Edge v1 (`takos-inc/edge` `1.0.1`)

This OpenTofu module deploys Takos onto any Takoform v1 (`takoform.com/v1`) Host implementing Edge Forms `1.0.0` using provider `registry.opentofu.org/takos-inc/edge` `~> 1.0` (locked at `1.0.1`), including managed Takoserver.

Because the Takos agent loop runs in pure JavaScript/TypeScript inside the Worker runtime, no separate agent container is required.

## Provisioned Resources

- `edge_module_worker` — portable Takos Worker identity
- `edge_sqlite_database`, `edge_sqlite_migration_set`, `edge_sqlite_migration_application` — control SQLite DB (`DB`) and Host-managed migrations
- `edge_kv_namespace` — `HOSTNAME_ROUTING`
- `edge_object_bucket` — `TAKOS_OFFLOAD`, `GIT_OBJECTS`, `TENANT_SOURCE`, `WORKER_BUNDLES`, `TENANT_BUILDS`
- `edge_at_least_once_queue` — `RUN_QUEUE` / `RUN_DLQ`, `INDEX_QUEUE` / `INDEX_DLQ`, `TAKOS_NOTIFICATION_PUSH_QUEUE` / `TAKOS_NOTIFICATION_PUSH_DLQ`
- `edge_worker_bundle`, `edge_worker_version` (using write-only `private_inputs_wo` + `private_inputs_wo_version`), `edge_worker_deployment`, `edge_worker_endpoint`
- `edge_queue_consumer` (all 6 queues) and `edge_worker_cron_trigger` (`3,18,33,48 * * * *` and `5 * * * *`)

## Host Authentication & Edge v1 Boundary

- **Takoserver / Takoform CLI**: Configure the `edge` provider environment for your Host (including `TAKOFORM_ALLOWANCE_ID` and host credentials when applying via managed Takoserver / Takoform CLI).
- **Edge Forms `1.0.0` vs Cloudflare Direct**: Edge Forms `1.0.0` provisions portable SQLite, KV, Object Buckets, Queues, and Cron Triggers. Cloudflare Durable Objects (`SessionDO`, `RunNotifierDO`, `NotificationNotifierDO`, `RateLimiterDO`, `RoutingDO`) and Vectorize are not part of Edge Forms `1.0.0` and remain specific to `deploy/opentofu/cloudflare/`.

## Secrets & AI Providers

All five required runtime secrets (`ENCRYPTION_KEY`, `TAKOS_INTERNAL_API_SECRET`, `TAKOS_AGENT_START_TOKEN`, `PLATFORM_PRIVATE_KEY`, `PLATFORM_PUBLIC_KEY`) plus optional secrets (`OIDC_CLIENT_SECRET`, `TAKOSUMI_ACCOUNTS_TOKEN`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GOOGLE_API_KEY`, and `TAKOS_NOTIFICATION_PUSH_GATEWAY_TOKEN`) are delivered exclusively through OpenTofu write-only `private_inputs_wo` and never stored in OpenTofu state.

To rotate any secret, pass the new value via `TF_VAR_*` and increment `private_inputs_version`.

## Validation

```bash
tofu fmt -check -recursive deploy/takoform-edge-v1
tofu -chdir=deploy/takoform-edge-v1 init -backend=false
tofu -chdir=deploy/takoform-edge-v1 validate
tofu -chdir=deploy/takoform-edge-v1 test
```

## Local Edge SQLite bootstrap candidate

The currently pinned schema remains unsuitable for a new Takoform SQLite
installation. Five historical control migrations use D1-specific PRAGMAs.
The first failure is `0015_deployments_service_id.sql`. The separate
[bootstrap generator](../../scripts/edge-bootstrap.ts) reads the canonical
migration set and projects the five reviewed digests for a **new, empty**
Edge database. It refuses changed sources and populated rewrite targets.
Foreign-key checks remain enabled. Replacing the settings parent in place
also preserves its three child references.

Run from the repository root. Use a new output directory and a reserved
fixture origin for offline checks.

```sh
bun test scripts/edge-bootstrap.test.ts
bun scripts/edge-bootstrap.ts "$NEW_ABSOLUTE_DIRECTORY" https://test.invalid/takos-next/
```

The command creates `schema-manifest.json` and `migrations/`, and prints
the new manifest digest. It performs no upload or install. The first 14
entries retain the original paths and digests, so a disposable bootstrap
interrupted before entry 15 can resume through a new Migration Set and
Application against that database. Existing D1 installations, arbitrary
populated databases and divergent histories are outside this recovery path.
Keep the released artifacts and Terraform defaults unchanged. A separately
reviewed release needs immutable URLs and a fresh digest for the exact bytes
published there.
