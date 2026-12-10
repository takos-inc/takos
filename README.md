# Takos

Takos is an open-source AI agent workspace that runs a pure JavaScript/TypeScript agent loop inside a portable Worker runtime, paired with a SolidJS web UI, persistent threads, memory, file storage, MCP tool integrations, and multi-provider AI model routing.

Documentation: <https://docs.takos.jp/>

## Capabilities

- **Pure JS/TS Agent Loop**: Executes multi-turn tool-calling runs directly inside the Worker isolate with zero Rust or Docker agent container dependency.
- **Multi-Provider & Custom AI Models**: Native support for **OpenAI / OpenAI-compatible gateways** (OpenRouter, Ollama, LiteLLM, Takosumi AI Gateway), **Anthropic Claude**, and **Google Gemini**, with per-workspace provider switching and custom model IDs.
- **Workspaces, Memory & Files**: Organize conversations, durable notes/reminders, artifacts, and uploaded files per workspace.
- **Apps & MCP Connections**: Connect external MCP servers (with OAuth and tool confirmation policies) or install Takosumi apps via Git URL.
- **Multiple Launch Targets**: Run locally with Bun + SQLite, run single-node local PostgreSQL Docker Compose (`compose.yml`), deploy directly to Cloudflare Workers (`deploy/cloudflare/wrangler.toml` + `deploy/opentofu/cloudflare/`), or deploy to any Takoform Edge v1 host (`deploy/takoform-edge-v1/`).

## Quickstart

### 1. Local Development (Bun + SQLite)

```bash
bun install --frozen-lockfile
cp .env.example .env
# Edit .env and add at least one AI key (OPENAI_API_KEY, ANTHROPIC_API_KEY, or GOOGLE_API_KEY)
bun run web:build
bun run dev
```

Open <http://localhost:8787> (health check: <http://localhost:8787/health>).

### 2. Docker Compose (Single-Node Local Development with PostgreSQL)

`compose.yml` runs a single-node development instance of Takos backed by PostgreSQL 16 (Node `SessionDO` uses process-local memory and is development-only; use Cloudflare Workers for production-durable Durable Objects). Set `POSTGRES_PASSWORD`, `ENCRYPTION_KEY`, `TAKOS_INTERNAL_API_SECRET`, and `TAKOS_INTERNAL_SERVICE_SECRET` in `.env` before starting:

```bash
cp .env.example .env
# Populate required secrets and at least one AI API key in .env
docker compose -f compose.yml up --build
```

For the local multi-service developer stack with Takosumi:

```bash
bun run doctor
bun run local:config
bun run local:up
bun run local:smoke
bun run local:down
```

### 3. Cloudflare Direct & Takoform Edge v1

- **Cloudflare Workers + OpenTofu**: `deploy/opentofu/cloudflare/` and `deploy/cloudflare/wrangler.toml`
- **Takoform Edge v1 (`takos-inc/edge` `1.0.1`)**: `deploy/takoform-edge-v1/`

See [Self-Hosting & Deployment](https://docs.takos.jp/deploy/) for exact commands and runtime secret setup.

## AI Model Configuration

Configure one or more providers via environment variables:

| Provider | API Key | Optional Base URL | Default Models |
| --- | --- | --- | --- |
| OpenAI / Compatible | `OPENAI_API_KEY` | `OPENAI_BASE_URL` (OpenRouter, Ollama, LiteLLM) | `gpt-5.4`, `gpt-5.4-mini`, `gpt-4.1`, `gpt-4.1-mini`, `o4-mini` |
| Anthropic | `ANTHROPIC_API_KEY` | `ANTHROPIC_BASE_URL` | `claude-opus-4-6`, `claude-sonnet-4-6`, `claude-haiku-4-5` |
| Google Gemini | `GOOGLE_API_KEY` | `GOOGLE_BASE_URL` | `gemini-2.5-pro`, `gemini-2.5-flash` |

Optional controls:
- `TAKOS_DEFAULT_MODEL`: Default model ID when a workspace has not selected one yet (default: `gpt-5.4`, or the first configured provider's default).
- `TAKOS_ALLOWED_MODELS`: Comma-separated or JSON array allowlist. Leave unset to allow entering any custom model ID (e.g., `anthropic/claude-sonnet-4.6` or `qwen2.5-coder:32b`) in the UI or via `PATCH /api/spaces/:spaceId/model`.

## Repository Layout

```text
src/worker/                Worker API, pure JS/TS agent loop, local/Node & Cloudflare adapters
src/contracts/             Shared public API and RPC TypeScript contracts
web/                       SolidJS + Vite browser UI
db/                        SQLite / D1 schema migrations
deploy/cloudflare/         Cloudflare Wrangler Worker configuration
deploy/opentofu/cloudflare Cloudflare OpenTofu module
deploy/takoform-edge-v1/   Takoform Edge v1 OpenTofu module (takos-inc/edge 1.0.1)
deploy/docker/             Dockerfile for unified Worker + built SPA
docs/                      VitePress documentation source
```

## Common Commands

| Command | Purpose |
| --- | --- |
| `bun run dev` | Start unified local web server + queue worker loop |
| `bun run web:build` | Build SolidJS SPA into `dist/` |
| `bun run build` | Build web SPA and Worker bundle |
| `bun run check` | Full portable quality gate (format, lint, types, tests, OpenTofu, build) |
| `bun run doctor` | Check local prerequisites and compose configuration |
| `bun run docs:dev` / `docs:build` | Preview or build VitePress docs |

## License

AGPL-3.0-only. See [`LICENSE`](LICENSE).
