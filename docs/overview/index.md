# What is Takos

Takos is an AI agent workspace that pairs a browser application (`web/`) with a portable Worker API and in-process agent runtime (`src/worker/`).

## Core Building Blocks

- **Workspaces (Spaces)**: Isolate conversation threads, memories, reminders, file storage, skills, MCP connections, and installed apps.
- **Pure JS/TS Agent Loop**: Executes multi-turn LLM runs and tool calls inside the Worker runtime with lease checks, cancellation, secret redaction, and token budgeting.
- **Multi-Provider AI Routing**: Connects directly to OpenAI (and OpenAI-compatible gateways like OpenRouter, Ollama, or LiteLLM), Anthropic Claude, and Google Gemini, with custom model ID support per workspace.
- **Dynamic Tool Discovery**: Ships essential built-in tools (memory, artifacts, web fetch, skills, task planning) and discovers additional tools at runtime from connected MCP servers and Takosumi-installed apps.

## Boundary with Takosumi

Takos owns the user-facing workspace, conversation state, agent execution loop, and tool policy. **Takosumi** is a separate control plane that manages user accounts (OIDC), app installation, OpenTofu runs, and infrastructure bindings. Takos consumes Takosumi via standard OIDC and Interface contracts; it does not embed its own cloud provisioning engine.

## Next Steps

- [Quickstart](/get-started/)
- [Environment & AI Models](/deploy/environment)
- [Self-Hosting & Deploy](/deploy/)
- [System Architecture](/architecture/system-architecture)
