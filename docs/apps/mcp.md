# MCP Tools & Safety

Takos acts as a Model Context Protocol (MCP) client per workspace, allowing agents to discover and invoke external tools safely.

## Connecting an MCP Server

1. Open **Connections** in your workspace or call `POST /api/mcp/servers` with the server URL and display name.
2. If the server requires OAuth, Takos discovers OAuth metadata and starts a PKCE authorization flow (`/api/mcp/oauth/start` -> `/api/mcp/oauth/callback`). Tokens are encrypted at rest with `ENCRYPTION_KEY`. A server that accepts no automatic client registration needs an OAuth client that the operator registers by hand in `TAKOS_MCP_OAUTH_PREREGISTRATIONS_JSON`.
3. Inspect discovered tools via `GET /api/mcp/servers/:id/tools` and toggle per-tool policies via `PATCH /api/mcp/servers/:id/tools/:toolName`.

## Tool Confirmation & Safety Guards

- **SSRF protection**: Outbound HTTP requests from MCP discovery and the `web_fetch` tool validate target IPs and fail closed against private, loopback, link-local, and cloud metadata addresses.
- **Tool confirmations**: Sensitive or side-effecting external MCP tools can require explicit human approval (`/api/mcp/tool-confirmations/:id/decision`) before execution.
- **Secret redaction**: Bearer tokens, API keys, passwords, and query-string credentials are redacted from agent logs, tool errors, and persisted failure messages.
- **Tool allowlist**: Operators can restrict agent-callable tool names deployment-wide with `TAKOS_AGENT_TOOL_ALLOWLIST`.
