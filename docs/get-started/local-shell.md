# Local Stack Commands

Reference for the local developer shell commands wired in `package.json`.

## Environment File Selection

`bun run local:*` reads `.env.local.example` by default. Override with `TAKOS_LOCAL_ENV_FILE`:

```bash
TAKOS_LOCAL_ENV_FILE=.env.local bun run local:up
```

## Command Reference

| Command | Description |
| --- | --- |
| `bun run doctor` | Checks Bun, Docker, compose files, and required workspace paths |
| `bun run dev` | Starts unified local server + queue loop (`src/worker/local-platform/unified-entrypoint.ts`) |
| `bun run dev:web` | Starts Vite dev server for `web/` |
| `bun run local:config` | Validates rendered `compose.local.yml` config |
| `bun run local:up` | Starts local Takos + Takosumi + PostgreSQL + Redis stack |
| `bun run local:logs` | Tails container logs |
| `bun run local:smoke` | Checks `/health` endpoints for local services |
| `bun run local:e2e` | Runs local end-to-end verification against `compose.local.yml` |
| `bun run local:down` | Stops and removes local compose containers |
| `bun run check` | Runs format, lint, typecheck, portable tests, OpenTofu tests, and builds |
