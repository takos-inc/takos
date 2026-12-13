# Deployment Guides

## 1. Local Development (Bun + SQLite)

```bash
bun install --frozen-lockfile
cp .env.example .env
# Add OPENAI_API_KEY, ANTHROPIC_API_KEY, or GOOGLE_API_KEY in .env
bun run web:build
bun run dev
```

Verify:

```bash
curl -fsS http://localhost:8787/health
```

## 2. Docker Compose (Single-Node Local Development with PostgreSQL)

`compose.yml` runs a single-node development instance of Takos backed by PostgreSQL 16 using `deploy/docker/takos-worker.Dockerfile` (which builds the SolidJS SPA into the image). Because the Node `SessionDO` adapter uses process-local memory (not multi-node durable storage and not Redis), `compose.yml` is intended for single-node local/development use rather than multi-node production.

`compose.yml` binds on loopback (`127.0.0.1:8787`) by default and fails closed unless required secrets (`POSTGRES_PASSWORD`, `ENCRYPTION_KEY`, `TAKOS_INTERNAL_API_SECRET`, `TAKOS_INTERNAL_SERVICE_SECRET`) are supplied via `.env` or environment variables:

```bash
cp .env.example .env
# Populate POSTGRES_PASSWORD, ENCRYPTION_KEY, TAKOS_INTERNAL_API_SECRET,
# TAKOS_INTERNAL_SERVICE_SECRET, and at least one AI provider key in .env
docker compose -f compose.yml config --quiet
docker compose -f compose.yml up --build -d
```

For the local developer stack alongside a sibling Takosumi checkout:

```bash
cp .env.local.example .env.local
docker compose --env-file .env.local -f compose.local.yml config --quiet
bun run local:up
```

## 3. Cloudflare Direct (OpenTofu + Wrangler)

Durable Cloudflare infrastructure is declared in `deploy/opentofu/cloudflare/`; the Worker script, assets, Durable Object migrations, and queue topology live in `deploy/cloudflare/wrangler.toml`.

1. Validate the OpenTofu module:

```bash
tofu -chdir=deploy/opentofu/cloudflare init -backend=false
tofu -chdir=deploy/opentofu/cloudflare validate
```

2. First-install secret sequencing (because Cloudflare `inherit` bindings require secrets to exist before inheriting them):
   - Apply once with `runtime_secrets_provisioned = false` and `first_install_acknowledgement = "FIRST_INSTALL_WITHOUT_RUNTIME_SECRETS"`.
   - Generate keys (`bun run generate:keys`) and upload all five runtime secrets plus your AI provider keys using `wrangler secret put`:
     - `ENCRYPTION_KEY`, `PLATFORM_PRIVATE_KEY`, `PLATFORM_PUBLIC_KEY`, `TAKOS_AGENT_START_TOKEN`, `TAKOS_INTERNAL_API_SECRET`
     - At least one of `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GOOGLE_API_KEY` (unless using Takosumi AI Gateway)
   - Re-apply with `runtime_secrets_provisioned = true` and `first_install_acknowledgement = ""`.

3. Build and deploy Worker assets:

```bash
bun run build
bun run deploy -- --contract
```

## 4. Takoform Edge v1 (`takos-inc/edge` `1.0.1`)

`deploy/takoform-edge-v1/` deploys Takos onto any Takoform v1 host implementing Edge Forms `1.0.0` (including managed Takoserver) using provider `registry.opentofu.org/takos-inc/edge` `1.0.1`, with pinned `v0.12.8` `WorkerBundle`, `SQLiteMigrationSet`, and `StaticAssetBundle` manifest defaults in `variables.tf`. For Takosumi v2.6 1-tap installs, use `https://app.takosumi.com/install?git=https%3A%2F%2Fgithub.com%2Ftakos-inc%2Ftakos.git&path=deploy%2Ftakoform-edge-v1`. When applying against managed Takoserver via the Takoform CLI, supply the host endpoint, credentials, and `TAKOFORM_ALLOWANCE_ID` required by your host.

Edge Forms `1.0.0` provisions portable SQLite, KV, Object Buckets, Queues, Static Assets, and Cron Triggers; Cloudflare Durable Objects (`SessionDO`, `RunNotifierDO`, `NotificationNotifierDO`, `RateLimiterDO`, `RoutingDO`) and Vectorize remain specific to the Cloudflare Direct target (`deploy/opentofu/cloudflare/`).

Validate formatting, schema, and the module test suite:

```bash
tofu fmt -check -recursive deploy/takoform-edge-v1
tofu -chdir=deploy/takoform-edge-v1 init -backend=false -lockfile=readonly
tofu -chdir=deploy/takoform-edge-v1 validate
tofu -chdir=deploy/takoform-edge-v1 test
```

All five required runtime secrets (`encryption_key`, `internal_api_secret`, `agent_start_token`, `platform_private_key`, `platform_public_key`) plus optional provider/integration secrets (`oidc_client_secret`, `takosumi_accounts_token`, `openai_api_key`, `anthropic_api_key`, `google_api_key`, `notification_push_gateway_token`) are passed exclusively through write-only `private_inputs_wo` + `private_inputs_wo_version` (never persisted on `edge_worker_version`). Supply the five core secrets explicitly via `TF_VAR_*` to keep zero secret bytes in OpenTofu state; omitting them generates defaults once via `random_bytes`/`tls_private_key` for 1-tap installs. Increment `private_inputs_version` whenever rotating secrets.
