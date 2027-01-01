# HTTP API Reference

## Current Boundary

Takos is an authenticated workspace API and OAuth resource server. External identity, OAuth authorization, billing, and cloud provisioning belong to **Takosumi Accounts** and the Takosumi control plane — not to Takos.

All `/api/*` endpoints accept either a browser session cookie (`__Host-tp_session` over HTTPS) or an OAuth Bearer access token validated against `${OIDC_ISSUER_URL}/oauth/userinfo` with route-level scopes (`spaces:read`, `spaces:write`, `threads:read`, `threads:write`, `runs:read`, `runs:write`, `mcp:manage`, `mcp:invoke`).

Account and notification routes accept a Bearer token only as follows. Any other method or path under `/api/me`, `/api/auth`, and `/api/notifications` returns HTTP 403 to a Bearer token.

| Routes | Bearer scope |
| --- | --- |
| `GET` `/api/me`, `/api/me/settings`, `/api/auth/me` | `profile` |
| `GET` `/api/me/personal-space` and `GET` `/api/notifications` (list, `unread-count`, `preferences`, `settings`, `ws`, `sse`) | `spaces:read` |
| Notification writes (`pushers`, `read-all`, `:id/read`, `preferences`, `settings`) | `spaces:write` |
| `/api/me/privacy/*`, `PATCH` `/api/me/settings`, `PATCH` `/api/auth/profile`, `POST` `/api/auth/logout` | Browser session only |

Browser session writes and WebSocket upgrades require a trusted request
origin. The Worker checks the app origin and the configured HTTPS admin
console. Loopback console access is restricted to development. If Origin is
absent, the Worker checks the referring origin. If neither URL header is
present, the Worker requires `Sec-Fetch-Site: same-origin`. Clients that send
the browser session cookie must include this evidence, even if they also
send an access token. Bearer-only requests retain their existing scope
checks. Rejected writes return HTTP 403 before the handler runs.

Common error envelope:

```json
{
  "error": {
    "code": "BAD_REQUEST",
    "message": "Human-readable error description"
  }
}
```

## Health & Discovery

- `GET` `/health` — Unauthenticated liveness probe (`{ "status": "ok" }`)
- `GET` `/.well-known/takosumi.json` — Takosumi distribution discovery metadata

## Workspaces & AI Models

- `GET` / `POST` `/api/spaces` — List or create workspaces
- `GET` `/api/spaces/me` — Fetch or auto-create the caller's personal workspace
- `GET` / `PATCH` / `DELETE` `/api/spaces/:spaceId`
- `GET` `/api/spaces/:spaceId/export` — List exportable threads and metadata
- `GET` `/api/spaces/:spaceId/model` — Return current `model`, `model_backend`, `configured_backends`, `allows_custom_model`, `available_models` (per `openai`, `anthropic`, `google`), `catalog_status`, `model_credential_missing` (`true` when a run of the caller would find no model credential), and `token_limit`
- `PATCH` `/api/spaces/:spaceId/model` — Persist `{ model, model_backend? }` (supports preset models and custom model IDs on configured providers unless restricted by `TAKOS_ALLOWED_MODELS`)

## Threads, Messages & Runs

- `GET` / `POST` `/api/spaces/:spaceId/threads`
- `GET` `/api/spaces/:spaceId/threads/search` — Full-text thread search within a workspace
- `GET` / `PATCH` / `DELETE` `/api/threads/:id`
- `POST` `/api/threads/:id/archive` / `POST` `/api/threads/:id/unarchive`
- `GET` / `POST` `/api/threads/:id/messages`
- `GET` `/api/threads/:id/messages/search` — Search messages within a thread
- `POST` `/api/threads/:id/share` / `GET` `/api/threads/:id/shares` / `DELETE` `/api/threads/:id/shares/:shareId/revoke`
- `GET` `/api/threads/:id/export` — Export thread (`markdown`, `json`, `pdf`)
- `POST` `/api/threads/:threadId/runs` — Create and enqueue a pure JS/TS agent run
- `GET` `/api/runs/:id` / `POST` `/api/runs/:id/cancel`
- `GET` `/api/runs/:id/events` — Fetch committed run events
- `GET` `/api/runs/:id/replay` — Replay stored run event stream
- `GET` `/api/runs/:id/sse` — Stream run events over Server-Sent Events
- `GET` `/api/runs/:id/ws` — Stream run events over WebSocket
- `GET` `/api/runs/:id/artifacts` — List artifacts produced by a run
- `GET` `/api/artifacts/:id` — Download a run artifact

## Memories, Skills, Storage & MCP

- `GET` / `POST` `/api/spaces/:spaceId/memories` / `GET` `/api/spaces/:spaceId/memories/search`
- `GET` / `POST` `/api/spaces/:spaceId/reminders`
- `GET` / `POST` `/api/spaces/:spaceId/skills` / `GET` `/api/spaces/:spaceId/managed-skills`
- `GET` `/api/spaces/:spaceId/storage` / `POST` `/api/spaces/:spaceId/storage/upload-url` / `GET` `/api/spaces/:spaceId/storage/download/:fileId`
- `GET` / `POST` `/api/mcp/servers` / `GET` `/api/mcp/servers/:id/tools` / `POST` `/api/mcp/tool-confirmations/:id/decision`

## Capsule API

Takos exposes workspace-scoped proxies for reviewing and applying Takosumi Capsules:

- `GET` `/api/spaces/:spaceId/capsules` / `GET` `/api/spaces/:spaceId/capsules/:capsuleId`
- `GET` `/api/spaces/:spaceId/capsules/:capsuleId/services`
- `POST` `/api/spaces/:spaceId/capsules/git-url/plan`
- `POST` `/api/spaces/:spaceId/capsules/git-url/apply`
- `POST` `/api/spaces/:spaceId/capsules/git-url/revision/plan`
- `POST` `/api/spaces/:spaceId/capsules/git-url/revision/apply`

## Retired Git Smart HTTP Quarantine

- `/git/:owner/:repo.git/info/refs` and `/git/*` paths are permanently quarantined by the Takos router (`410 Gone`); Git hosting is provided by dedicated Git apps (`takos-git`) rather than embedded in Takos.
