# Runtime Schema & Capabilities

## Embedded Runtime Migrations

The Takos Worker bundles its canonical SQL migration set (`db/migrations-control/migrations/`) and converges the database schema at runtime under a leased lock.

- While migrations are in progress, non-`/health` endpoints return `503 Service Unavailable` so requests never observe a half-migrated schema.
- Local SQLite, PostgreSQL, Cloudflare D1, and Takoform Edge v1 SQLite targets all converge through the same migration ledger.
- Regenerate and check the embedded migration projection whenever adding a migration:

```bash
bun run generate:migration-set
bun run check:migration-set
```

## Reduced Capability Modes

Optional platform bindings degrade gracefully when absent:

- **Vectorize / AI Embeddings (`VECTORIZE`, `AI`)**: Semantic retrieval is skipped; keyword/history context continues to work. With `APP_CAPSULE_ID` set, the same holds for an account that is not a current member of the app, and an explicit semantic search gets HTTP 403.
- **Rate Limiter Durable Object (`RATE_LIMITER_DO`)**: Falls back to per-isolate in-memory rate limiting; operators should still enforce CDN/WAF rate limits in production.
- **External MCP / Installed Apps**: Only connected MCP servers and explicitly installed apps expose additional tools; built-in workspace tools remain available without them.
