# Account Model

## Principals & Workspaces

- **Principal**: A local user record linked to an external OIDC identity (`${issuer}#${sub}` in `auth_identities`).
- **Personal Space**: Created automatically for each active principal (`GET /api/spaces/me`).
- **Team / Project Space**: Explicitly created by an active principal (`POST /api/spaces`) with owner authority verified on every API call and revalidated mid-run during agent execution.

## Authority & Revocation

- Every queued or running agent run records its explicit `requester_account_id` and revalidates workspace access against active principal ownership before execution and on every lease heartbeat.
- If a principal is suspended or workspace access is revoked mid-run, the in-process agent loop aborts immediately and transitions the run to `failed`.
- Signing out (`POST /auth/logout` or `POST /api/auth/logout`) revokes the session ID in both `SessionDO` and the database revocation table (`sessions_revoked`).
