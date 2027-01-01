# Service Topology

## Local / Docker Compose Topology

In local development (`bun run dev`), a single Bun process runs both the HTTP web/API server and the queue/cron worker loop backed by local SQLite and filesystem storage (`.takos-data`).

In single-node Docker Compose (`compose.yml`), Takos runs with PostgreSQL 16 and local volume storage (process-local `SessionDO`, no Redis). In the multi-service local developer stack (`compose.local.yml`), a sibling Takosumi service also uses Redis 7:

| Service | Default Host Port | Compose File | Role |
| --- | --- | --- | --- |
| `takos` / `takos-worker` | `127.0.0.1:8787` | `compose.yml`, `compose.local.yml` | Unified HTTP API, built SPA (`dist/`), and in-process JS/TS agent loop |
| `postgres` | `15432` (`compose.local.yml`) | `compose.yml`, `compose.local.yml` | Persistent relational database |
| `redis` | `16379` (`compose.local.yml`) | `compose.local.yml` | Backing store for sibling `takosumi` (not passed to `takos`) |
| `takosumi` | `8788` | `compose.local.yml` | Optional sibling Takosumi OIDC & Capsule control plane |

## Cloudflare Workers & Takoform Edge v1 Topology

Production edge deployments run a single portable Worker script handling `fetch`, `queue`, and `scheduled` events:

- **SQL Database (`DB`)**: Control database (Cloudflare D1 or Edge SQLite) storing accounts, spaces, threads, messages, runs, memories, skills, and MCP servers.
- **KV (`HOSTNAME_ROUTING`)**: Hostname routing metadata.
- **Object Buckets**: `TAKOS_OFFLOAD` (bulk run events and attachments), `GIT_OBJECTS`, `TENANT_SOURCE`, `WORKER_BUNDLES`, `TENANT_BUILDS`.
- **Queues + DLQs**: `RUN_QUEUE`, `INDEX_QUEUE`, and `TAKOS_NOTIFICATION_PUSH_QUEUE`, each paired with a dead-letter queue. The Worker recognizes a queue by the exact name in `TAKOS_QUEUE_NAMES`, or by the end of its name when that variable is unset.
- **Durable Objects (Cloudflare)**: `SessionDO`, `RunNotifierDO`, `NotificationNotifierDO`, `RateLimiterDO`, `RoutingDO`.
- **Cron Triggers**: Periodic maintenance (`3,18,33,48 * * * *`) and hourly retention/GC (`5 * * * *`).
