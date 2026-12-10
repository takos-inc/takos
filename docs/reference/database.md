# Database Ownership

Takos owns a single relational control database (`DB`) whose canonical migrations live in `db/migrations-control/migrations/` and Drizzle schema definitions live in `src/worker/infra/db/`.

## Core Table Groups

| Group | Tables | Purpose |
| --- | --- | --- |
| Identity & Spaces | `accounts`, `account_memberships`, `auth_identities`, `sessions_revoked` | Local principals, workspaces (`ai_model`, `model_backend`, `security_posture`), and session revocation |
| Conversations & Runs | `threads`, `messages`, `runs`, `run_events`, `run_artifacts`, `thread_shares` | Thread history, durable runs, lease metadata, events, and artifacts |
| Memory & Agent Config | `memories`, `reminders`, `skills`, `agent_tasks` | Explicit memories, reminders, custom workspace skills, and task plans |
| Storage & Integrations | `storage_files`, `mcp_servers`, `mcp_tool_confirmations`, `notifications`, `notification_pushers` | Workspace files, encrypted MCP OAuth state, tool approvals, and notifications |

## Compatibility & D1 Runtime Guardrails

- **Additive migrations**: Never edit historical migration files; add new forward-compatible SQL migrations and run `bun run generate:migration-set && bun run validate:migration-safety`.
- **Bounded parameters**: Keep SQLite/D1 bound parameter lists under 100 per query (`inArray` / multi-row inserts chunked cleanly).
- **LIKE pattern safety**: Prefer `instr(lower(col), lower(?)) > 0` over `LIKE '%...%'` to avoid Cloudflare D1 `Error 7500` pattern complexity limits.
- **Tenant isolation**: Scope every workspace query by `account_id` (space ID) and re-check principal authority on sensitive mutations.
