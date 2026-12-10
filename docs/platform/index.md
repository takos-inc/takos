# Spaces, Threads & AI Models

## Workspaces (Spaces)

Every conversation, memory, file, skill, MCP connection, and installed app belongs to a **Space** (workspace). Users receive a personal space on sign-in (`GET /api/spaces/me`) and can create additional team/project spaces (`POST /api/spaces`). New spaces start clean with no auto-installed third-party apps.

## Threads & Pure JS/TS Runs

A **Thread** holds an ordered sequence of user, assistant, and tool messages. Sending a prompt creates a durable **Run** (`POST /api/threads/:threadId/runs`) executed by the pure JavaScript/TypeScript agent loop inside the Worker runtime:

1. Enqueues the run on `RUN_QUEUE` with the workspace's selected model and backend.
2. Assembles budgeted conversation history, workspace skills, and permitted tools.
3. Calls the configured LLM provider (OpenAI / Compatible, Anthropic, or Google Gemini).
4. Executes tool calls with idempotency fencing, secret redaction, and mid-run lease/access revalidation.
5. Commits the final assistant reply, usage totals, and artifacts atomically.

## Multi-Provider AI Model Selection

Each space stores both its selected `model` and `model_backend` (`openai`, `anthropic`, or `google`):

- **Settings UI**: Open **Agent Settings -> AI Model** to switch providers, inspect configured provider status, choose preset or live-discovered models, or save any custom model ID.
- **Chat Header Switcher**: Switch across configured providers' models directly from the chat view.
- **HTTP API**: Read via `GET /api/spaces/:spaceId/model` and update via `PATCH /api/spaces/:spaceId/model`.
