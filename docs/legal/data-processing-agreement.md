# Data Processing Agreement Template

| Field | Value |
| --- | --- |
| Last reviewed | 2026-05-07 |
| Scope | Hosted Takos deployments acting as a processor |

This Data Processing Agreement (DPA) template aligns with [GDPR Article 28](https://eur-lex.europa.eu/eli/reg/2016/679/oj) and [CCPA / CPRA](https://cppa.ca.gov/regulations/pdf/cppa_regs.pdf) service-provider terms. Self-hosted operators control their own data infrastructure directly.

## Customer Instructions

The processor processes personal data solely on documented instructions from the customer, including transfers required to fulfill workspace requests and explicitly configured AI provider calls.

## Sub-processors

Authorized sub-processors are published in the [Sub-processor list](/legal/subprocessors). Material additions require advance notice and an objection window before onboarding.

## Data Subject Requests

The processor assists the controller in responding to access, portability, rectification, and deletion requests through authenticated workspace privacy APIs (`/api/me/privacy/*`) and operator support procedures.

## Annex I — Details of Processing

- **Data subjects**: Workspace owners, authorized members, and authenticated end users.
- **Categories of data**: Account identifiers, OIDC profile metadata, workspace threads, uploaded files, audit logs, and configured integration metadata.
- **Retention**: Retained for the lifetime of the workspace until deleted by the controller or upon account deletion.

## Annex II — Technical and Organizational Measures

- Encryption in transit (TLS 1.2+) and AES-256-GCM encryption at rest for stored integration tokens (`ENCRYPTION_KEY`).
- Least-privilege tenant isolation scoped by `account_id` (workspace ID).
- SSRF-guarded egress, automated secret redaction, and session revocation (`sessions_revoked`).

## Annex III — Authorized Sub-processors

See `/legal/subprocessors` for the current list of authorized infrastructure, payment, and AI sub-processors.
