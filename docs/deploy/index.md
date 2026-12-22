# Self-Hosting & Deployment

Takos runs its full API, browser UI, and pure JavaScript/TypeScript agent loop inside a single Worker runtime with no separate Rust or Docker agent container. Choose one of four supported launch configurations:

| Target | Entry Point | State Backing | Best For |
| --- | --- | --- | --- |
| **Local Dev** | `bun run dev` + `.env.example` | Local SQLite & filesystem | Fast local development and testing |
| **Docker Compose** | `compose.yml` / `compose.local.yml` | PostgreSQL 16 + local data volume (process-local `SessionDO`) | Single-node local/development Docker stack |
| **Cloudflare Direct** | `deploy/opentofu/cloudflare/` + `deploy/cloudflare/wrangler.toml` | D1, R2, KV, Queues, Durable Objects, Vectorize | Production Cloudflare Workers BYOC |
| **Takoform Edge v2** | `deploy/takoform-edge-v2/` (`takos-inc/edge` `~> 2.0`) | Portable Edge SQLite, KV, Object Buckets, Queues, Actor Namespaces | Managed Takoserver or any Takoform v1 host |

## Runtime Secrets Overview

Production deployments require **five** runtime secrets:

- `ENCRYPTION_KEY`
- `PLATFORM_PRIVATE_KEY`
- `PLATFORM_PUBLIC_KEY`
- `TAKOS_AGENT_START_TOKEN`
- `TAKOS_INTERNAL_API_SECRET`

See [Runtime Secrets](/deploy/runtime-secrets) for generation (`bun run generate:keys`) and delivery rules. Never store secret values in OpenTofu state or outputs.

## Guides

- [Deployment Guides](/deploy/deploy) — Step-by-step commands for all four launch targets
- [Environment & AI Models](/deploy/environment) — Complete provider and configuration variable reference
- [Runtime Secrets](/deploy/runtime-secrets) — Secret generation, rotation, and zero-state-secret rules
- [Runtime Schema & Capabilities](/deploy/runtime-schema-and-capabilities) — Runtime SQL migration convergence and degraded modes
- [Rollback](/deploy/rollback) — Rolling back Worker releases and data boundaries
- [Troubleshooting](/deploy/troubleshooting) — Diagnosing boot, OIDC, model, and queue issues
