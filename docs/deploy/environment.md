# Environment & AI Model Configuration

## AI Model Providers

Takos supports three native backends plus any OpenAI-compatible gateway. Configure one or more providers:

| Variable | Provider / Scope | Description |
| --- | --- | --- |
| `OPENAI_API_KEY` | OpenAI / Compatible | API key for OpenAI or an OpenAI-compatible gateway (OpenRouter, Ollama, LiteLLM, vLLM) |
| `OPENAI_BASE_URL` | OpenAI / Compatible | Optional custom base URL (e.g. `https://openrouter.ai/api/v1` or `http://localhost:11434/v1`) |
| `ANTHROPIC_API_KEY` | Anthropic | Native Anthropic Messages API key |
| `ANTHROPIC_BASE_URL` | Anthropic | Optional custom Anthropic-compatible endpoint (defaults to `https://api.anthropic.com`) |
| `GOOGLE_API_KEY` | Google Gemini | Native Google Generative Language API key |
| `GOOGLE_BASE_URL` | Google Gemini | Optional custom Gemini-compatible endpoint (defaults to `https://generativelanguage.googleapis.com`) |
| `TAKOS_DEFAULT_MODEL` | All | Default model ID when no workspace model is chosen (defaults to `gpt-5.4`, or the first configured provider's default) |
| `TAKOS_ALLOWED_MODELS` | Policy | Optional comma-separated or JSON array allowlist of permitted model IDs. Leave unset to allow custom model IDs on any configured provider |
| `MODEL_CONTEXT_WINDOWS` | Budgeting | Optional JSON map overriding per-model token limits, e.g. `{"gpt-5.4":256000,"claude-sonnet-4-6":200000}` |

### Built-In Default Model Catalogs

When live model discovery (`/models`, `/v1/models`, `/v1beta/models`) is unavailable, Takos provides real defaults per backend:

- **OpenAI / Compatible**: `gpt-5.4`, `gpt-5.4-mini`, `gpt-4.1`, `gpt-4.1-mini`, `o4-mini`
- **Anthropic**: `claude-opus-4-6`, `claude-sonnet-4-6`, `claude-haiku-4-5`
- **Google Gemini**: `gemini-2.5-pro`, `gemini-2.5-flash`

`takoserver-text` is exposed only when no direct provider API key is configured and Takosumi Managed AI Gateway credentials are active. Explicit direct API keys are never overridden back to `takoserver-text`.

### Custom Models & Gateways

When `TAKOS_ALLOWED_MODELS` is unset, users can enter any valid model ID for a configured backend via **Agent Settings -> AI Model** or `PATCH /api/spaces/:spaceId/model` with `{ "model": "...", "model_backend": "openai" | "anthropic" | "google" }`. Examples:

- OpenRouter via `OPENAI_BASE_URL=https://openrouter.ai/api/v1`: `anthropic/claude-sonnet-4.6` on `openai`
- Ollama via `OPENAI_BASE_URL=http://localhost:11434/v1`: `qwen2.5-coder:32b` on `openai`

## Core Server & Domain Variables

| Variable | Default (Local) | Description |
| --- | --- | --- |
| `PORT` | `8787` | HTTP listen port for local / Docker runtime |
| `ENVIRONMENT` | `development` | `development`, `staging`, or `production` |
| `ADMIN_DOMAIN` | `localhost:8787` | Public hostname of the Takos web/API app |
| `TENANT_BASE_DOMAIN` | `localhost:8787` | Base hostname for workspace routes |
| `AUTH_PUBLIC_BASE_URL` | `http://localhost:8787` | Canonical public origin used for OIDC callbacks |
| `TAKOS_LOCAL_DATA_DIR` | `.takos-data` | Local SQLite, queue, KV, and object storage directory |
| `TAKOS_STATIC_ASSETS_DIR` | `dist` | Directory containing the built SolidJS SPA |
| `DATABASE_URL` | *(unset)* | PostgreSQL connection URL (overrides local SQLite) |
| `TAKOS_BIND_HOST` | `127.0.0.1` | Host interface bound by `compose.yml` (loopback by default) |
| `TAKOS_PORT` | `8787` | Published host port used by `compose.yml` |
| `TAKOS_QUEUE_NAMES` | *(unset)* | JSON object with the exact name of each queue, for a host that chooses the names: `runs`, `runs_dlq`, `index_jobs`, `index_jobs_dlq`, `notification_push`, `notification_push_dlq`. The Edge v2 module sets it. When set, a batch from any other queue is not processed. When unset, the Worker tells the queues apart by the end of the name (`-runs`, `-runs-dlq`, …) |
| `REDIS_URL` | *(unset)* | Not supported for Node `SessionDO` (leave unset for `takos`; used only by sibling `takosumi` in `compose.local.yml`) |

## OIDC & Agent Tuning

| Variable | Description |
| --- | --- |
| `OIDC_ISSUER_URL` | OIDC issuer origin (e.g. Takosumi Accounts) |
| `OIDC_CLIENT_ID` | Registered OIDC client ID |
| `OIDC_CLIENT_SECRET` | Optional confidential OIDC client secret (omit for PKCE public clients) |
| `OIDC_REDIRECT_URI` | Explicit callback URL (`<AUTH_PUBLIC_BASE_URL>/auth/oidc/callback`) |
| `TAKOSUMI_ACCOUNTS_URL` | Takosumi Accounts API origin |
| `TAKOS_MCP_OAUTH_PREREGISTRATIONS_JSON` | Optional secret: JSON object of OAuth clients registered by hand, for MCP servers that accept no automatic registration. Each key is an MCP server URL or its OAuth issuer; each value has `client_id`, and may have `client_secret` and `token_endpoint_auth_method`. The Edge v2 module sets it from `mcp_oauth_preregistrations_json` |
| `TAKOS_AGENT_TOOL_ALLOWLIST` | Optional comma-separated allowlist of tool names (`*` or unset allows all policy-permitted tools) |
| `TAKOS_AGENT_MAX_TOOL_ROUNDS` | Optional cap on multi-turn tool rounds per run |
| `AGENT_TEMPERATURE` | Optional default sampling temperature |
