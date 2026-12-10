# Contributing to Takos

- Run Bun package scripts from this repository root.
- Keep Takos implementation ownership inside this repository under `src/worker`, `src/contracts`, `web`, `db`, and `deploy/`.
- Treat `docs/` as the source of truth for Takos documentation, written in concise English.
- Treat tracked deployment files (`deploy/`, `compose.yml`, `compose.local.yml`, `.env.example`) as templates only; never commit real secrets, keys, or live infrastructure IDs.
- Keep public setup instructions self-contained without relying on private repositories.

Before opening a pull request, update user-facing docs when behavior, API contracts, or deployment configurations change, and run:

```bash
bun run check
bun run docs:build
bun run validate:api-docs
bun run validate:current-docs
bun run validate:legal-docs
```

Contributor architecture notes live in [`docs/contributing/`](docs/contributing/index.md).
