# Rollback

## Rolling Back Code & Configuration

- **Cloudflare Workers**: Use Cloudflare's built-in Worker version history (`wrangler rollback` or the Cloudflare dashboard) to restore the previously known-good Worker version.
- **Cloudflare Pages (Docs)**: Restore the prior Pages deployment ID through Cloudflare's Pages deployment history.
- **Takoform Edge v1**: Point `worker_manifest_url` and `worker_manifest_sha256` to the previous immutable release manifest and apply; `edge_worker_deployment` shifts traffic cleanly to the restored `WorkerVersion`.
- **Docker Compose**: Check out the previous tag/commit and run `docker compose -f compose.yml up --build -d`.

## Data & Schema Boundary

Code rollback restores the Worker/application artifact only. It does **not** perform automatic rolling back provider data copies or schema migrations.

- Keep database migrations forward-compatible (additive columns/tables before destructive cleanup) so an older Worker version can safely run against a newer schema during rollback windows.
- Maintain provider-level backups (D1 Time Travel, PostgreSQL snapshots, or object bucket versioning) before destructive data changes.
- Never deploy with `runtime_secrets_provisioned = false` on an existing Cloudflare Worker; dropping `ENCRYPTION_KEY` makes previously encrypted tokens unreadable until restored.
