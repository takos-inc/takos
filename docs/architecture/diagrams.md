# Architecture Diagrams

## Pure JS/TS Agent Run Lifecycle

```mermaid
sequenceDiagram
  participant User as Browser SPA (web/)
  participant API as Takos Worker API (src/worker/)
  participant Q as RUN_QUEUE
  participant Loop as Pure JS/TS Agent Loop
  participant LLM as OpenAI / Anthropic / Google
  participant Tools as Built-in & MCP Tools

  User->>API: POST /api/threads/:id/runs
  API->>Q: Enqueue RunQueueMessage (runId, model)
  API-->>User: 201 Created (status: queued)
  Q->>Loop: Claim run lease + validate principal
  Loop->>LLM: Chat request (history + tools)
  LLM-->>Loop: Tool call(s)
  Loop->>Tools: Execute with idempotency key & SSRF guard
  Tools-->>Loop: Bounded tool result
  Loop->>LLM: Follow-up request with tool result(s)
  LLM-->>Loop: Final assistant reply + usage
  Loop->>API: Atomic complete-run commit + INDEX_QUEUE
  User->>API: GET /api/threads/:id/messages
  API-->>User: Persisted reply & artifacts
```

## Multi-Provider Model Routing

```mermaid
flowchart LR
  Space["Workspace Settings (ai_model + model_backend)"] --> Catalog["Model Catalog Resolver"]
  Catalog --> OpenAI["OpenAI / Compatible (OPENAI_API_KEY + OPENAI_BASE_URL)"]
  Catalog --> Anthropic["Anthropic (ANTHROPIC_API_KEY + ANTHROPIC_BASE_URL)"]
  Catalog --> Google["Google Gemini (GOOGLE_API_KEY + GOOGLE_BASE_URL)"]
  Catalog --> Gateway["Takosumi Managed AI Gateway (fallback when no direct keys)"]
```
