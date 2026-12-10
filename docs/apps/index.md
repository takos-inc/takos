# Apps & Connections

Takos starts with a compact set of built-in tools (memory, reminders, artifacts, web fetch, skills, task planning) and extends workspace capabilities dynamically through two mechanisms:

1. **Connected MCP Servers**: Register remote Model Context Protocol servers per workspace (`POST /api/mcp/servers`), authenticate via OAuth 2.1 when required, and control tool permissions with confirmation prompts.
2. **Installed Takosumi Apps**: Add external apps to a workspace via Git URL (`POST /api/spaces/:spaceId/capsules/git-url/plan` and `apply`) so their declared UI surfaces, file handlers, and MCP tools appear in the workspace sidebar and agent `toolbox`.

```text
Built-in Takos tools
  + Installed app MCP tools
  + Connected external MCP server tools
  = Tools available to the agent in that workspace
```

## Guides

- [Install Paths](/apps/install-paths) — How workspaces add apps via Git URL and Takosumi Capsules
- [MCP Tools & Safety](/apps/mcp) — Connecting MCP servers, OAuth flows, and tool confirmations
