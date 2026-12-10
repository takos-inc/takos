# Current Repository State

## Canonical Layout

- `src/worker` — Worker HTTP API, auth/OIDC middleware, pure JS/TS in-process agent loop, queue/cron handlers, and platform adapters (Cloudflare & Node/Bun)
- `src/contracts` — Public TypeScript API and RPC contracts
- `web` — SolidJS + Vite frontend application
- `db` — Canonical SQL migrations (`db/migrations-control/migrations/`)
- `deploy` — Launch templates: `deploy/cloudflare/`, `deploy/opentofu/cloudflare/`, `deploy/takoform-edge-v1/`, and `deploy/docker/`
- `docs` — VitePress documentation source

## Runtime Architecture Highlights

- The agent loop executes 100% in pure JavaScript/TypeScript inside `src/worker/application/services/agent/agent-loop.ts`. The legacy Rust agent container has been permanently retired.
- Multi-provider model selection supports OpenAI / OpenAI-compatible gateways, Anthropic Claude, and Google Gemini, plus arbitrary custom model IDs unless constrained by `TAKOS_ALLOWED_MODELS`.
- Local single-process development (`bun run dev`) serves both the built SolidJS SPA (`dist/`) and the API + queue worker loop over local SQLite.

## Portable Quality Gate

```bash
bun run check
```

Also verify docs changes with:

```bash
bun run docs:build
bun run validate:api-docs
bun run validate:current-docs
bun run validate:agent-docs
bun run validate:legal-docs
```
