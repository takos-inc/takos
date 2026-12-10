# Local Development

Takos supports three local workflows depending on how much of the stack you want to run.

## Option A: Single-Process Bun + SQLite (Fastest)

No Docker required. Data is stored under `TAKOS_LOCAL_DATA_DIR` (default `.takos-data`).

```bash
cp .env.example .env
bun run web:build
bun run dev
```

To develop the SolidJS frontend with hot module reload alongside the API server:

```bash
# Terminal 1: API + queue worker
bun run dev

# Terminal 2: Vite dev server
bun run dev:web
```

## Option B: Single-Node Local Docker Compose (`compose.yml`)

Runs a single-node local/development instance of Takos with PostgreSQL 16 using `deploy/docker/takos-worker.Dockerfile` (which builds the web SPA into the image automatically). Node `SessionDO` remains process-local memory only, so use Cloudflare Workers for multi-node durable sessions.

Set required secrets (`POSTGRES_PASSWORD`, `ENCRYPTION_KEY`, `TAKOS_INTERNAL_API_SECRET`, `TAKOS_INTERNAL_SERVICE_SECRET`) and at least one AI provider key in `.env` before starting:

```bash
cp .env.example .env
# Populate required secrets and at least one AI provider key in .env
docker compose -f compose.yml config --quiet
docker compose -f compose.yml up --build
```

Stop and remove containers:

```bash
docker compose -f compose.yml down
```

## Option C: Local Stack with Takosumi (`compose.local.yml`)

Runs Takos alongside a sibling `../takosumi` checkout, PostgreSQL, and Redis:

```bash
cp .env.local.example .env.local
bun run doctor
bun run local:config
bun run local:up
```

Verify and tear down:

```bash
bun run local:smoke
bun run local:down
```

## Verification Gates

Run the full portable quality check before committing:

```bash
bun run check
```

Run focused checks while iterating:

```bash
bun run check:types
bun run check:lint
bun run web:build
bun test src/worker/application/services/agent/__tests__/
```
