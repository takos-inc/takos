# Internal Trust Boundaries

## 1. Takos vs. Takosumi Boundary

- **Takos** owns workspace data, chat threads, memory, pure JS/TS agent runs, and tool execution policy.
- **Takosumi** owns identity/OIDC issuing (`Takosumi Accounts`), provider credentials (`ProviderConnection`, `CredentialRecipe`), OpenTofu runs (`Run`, `StateVersion`, `Output`), and app `InterfaceBinding` records.
- Deployment templates under `deploy/` describe infrastructure shape only and never embed live credentials, account IDs, or secrets in OpenTofu state.

## 2. In-Process Credential & Secret Hygiene

- LLM provider keys (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GOOGLE_API_KEY`) stay strictly inside the Worker isolate and are never serialized into run inputs, database rows, or tool arguments.
- All logs, retry diagnostics, tool errors, and persisted failure messages pass through linear-time secret redaction (`agent-redaction.ts`), stripping Bearer/Basic tokens, API keys, JWTs, JSON secret fields, and query-string secrets.
- Workspace OAuth tokens for external MCP servers are encrypted at rest with AES-256-GCM derived from `ENCRYPTION_KEY`.

## 3. Outbound Egress & SSRF Defense

- Agent outbound HTTP calls (`web_fetch` and MCP discovery) traverse the internal `TAKOS_EGRESS` binding (no public route) or SSRF-guarded fetch.
- A workspace with `security_posture: "restricted_egress"` runs its agents without the `egress.http` capability: `web_fetch`, `mcp_add_server`, and external MCP servers are not offered or executed. Model provider calls, Capsule-published MCP Interfaces, and the read of the operator-configured Capsule stores by `store_search` are not covered by this setting.
- Target hostnames are resolved before connecting; private, loopback, link-local, CGNAT, and cloud-metadata IP ranges are rejected fail-closed.
- Redirects use `redirect: "manual"` and response bodies enforce strict byte caps.

## 4. Internal Endpoints & Auth

- `/internal/*` endpoints require a constant-time match on `X-Takos-Internal-Secret` (`TAKOS_INTERNAL_API_SECRET`) outside genuine loopback local development.
- Every queued and executing agent run revalidates active principal ownership on start and during periodic lease heartbeats; revoked principals abort immediately and mark the run `failed`.
