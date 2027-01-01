# System Architecture

Takos is a unified Worker application composed of two top-level codebases in this repository:

- **`src/worker/`**: Hono HTTP API router, auth/session middleware, queue consumers, scheduled maintenance handlers, and the pure JavaScript/TypeScript in-process agent loop.
- **`web/`**: SolidJS + Vite single-page application served through the Worker's `ASSETS` binding (Cloudflare Workers static assets or local filesystem assets resolver).

## Pure JS/TS In-Process Agent Loop

Agent runs execute natively inside the Worker runtime (`src/worker/application/services/agent/agent-loop.ts`) with zero Rust or Docker container dependency:

1. **Run Creation**: `POST /api/threads/:threadId/runs` validates thread/workspace access, resolves the workspace's model and backend, inserts a durable run row, and sends a message to `RUN_QUEUE`.
2. **Queue Claim & Lease**: The queue handler claims the run with a versioned lease (`serviceId`, `leaseVersion`) and revalidates active workspace principal access.
3. **Context Assembly**: Loads conversation history within `resolveHistoryTokenBudget()`, activates workspace skills, and filters permitted built-in + MCP tools.
4. **Multi-Provider LLM Execution**: Resolves credentials in-process (`agent-runtime-credentials.ts`) and calls the selected backend (`OpenAIBackend`, `AnthropicBackend`, or `GoogleBackend` in `llm-backends.ts`) over standard `fetch` with retry, timeout, and secret redaction.
5. **Tool Execution**: Executes read-only tool batches and sequential side-effecting tool calls with durable idempotency fencing (`idempotency.ts`), preserving completed results if a later side effect fails uncertainly.
6. **Atomic Completion**: Commits terminal status, usage totals, and transcript messages atomically via `handleCompleteRun` and schedules background thread indexing/summarization on `INDEX_QUEUE`.
7. **Recovery**: The 15-minute cron sends a lost run to `RUN_QUEUE` again. It ends a run as `failed` when a second message is lost too, or when the Worker stopped during three claims of the run.

## Portable Platform Adapters

All infrastructure dependencies are abstracted behind binding interfaces (`SqlDatabaseBinding`, `KvStoreBinding`, `ObjectStoreBinding`, `MessageQueueBinding`, `DurableNamespaceBinding`):

- **Cloudflare Workers**: Native D1, KV, R2, Queues, Durable Objects, Vectorize, and Assets bindings (`src/worker/cloudflare-entrypoint.ts`).
- **Node / Bun Local & Docker**: Composable adapters (`src/worker/node-platform/env-builder.ts`) auto-selecting PostgreSQL/SQLite, Redis/local queues, S3/GCS/local buckets, and filesystem static assets (`src/worker/local-platform/unified-entrypoint.ts`).
- **Takoform Edge v2**: Portable Edge Worker module (`deploy/takoform-edge-v2/`) targeting `takos-inc/edge` `~> 2.0`.
