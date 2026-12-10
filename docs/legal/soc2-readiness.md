# SOC 2 Readiness Checklist

Operational readiness checklist covering security, availability, processing integrity, and confidentiality controls for hosted Takos deployments.

## Access Control & Identity

- External OIDC authentication with PKCE (`S256`) and explicit session revocation (`sessions_revoked`).
- Workspace-scoped principal authority revalidated before and during every agent run.
- Zero plaintext secrets in OpenTofu state or repository templates.

## Change Management & CI

- Portable quality gates (`bun run check`) run formatting, lint, type checking, unit/integration tests, OpenTofu validation, and builds on every change.
- Dependency security and container patch policies validated continuously (`validate:dependency-security:offline`, `validate:patch-management`).

## Vendor Management

- Sub-processor list is published before GA (`/legal/subprocessors`) and reviewed before onboarding new vendors.
- Regional data residency profiles and DPA templates are maintained under `/legal/`.

## Incident Response & Monitoring

- Structured JSON logging with linear-time secret redaction (`agent-redaction.ts`).
- Documented rollback procedures (`/deploy/rollback`) and private vulnerability intake (`security@takos.jp`).
