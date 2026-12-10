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

## 2. Docker Compose (PostgreSQL + Redis)

Standalone self-hosted stack using `deploy/docker/takos-worker.Dockerfile` (builds the SolidJS SPA into the image):

```bash
cp .env.example .env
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

`deploy/takoform-edge-v1/` deploys Takos onto any Takoform v1 host implementing Edge Forms `1.0.0` (including managed Takoserver) using provider `registry.opentofu.org/takos-inc/edge` `1.0.1`.

Validate and run the module test suite:

```bash
tofu -chdir=deploy/takoform-edge-v1 init -backend=false
tofu -chdir=deploy/takoform-edge-v1 validate
tofu -chdir=deploy/takoform-edge-v1 test
```

All sensitive inputs (`encryption_key`, `internal_api_secret`, `platform_private_key`, `platform_public_key`, optional `oidc_client_secret`, `openai_api_key`, `anthropic_api_key`, `google_api_key`) are passed exclusively through write-only `private_inputs_wo` + `private_inputs_wo_version` and never stored in OpenTofu state. Increment `private_inputs_version` whenever rotating secrets.
