# Runtime Secrets

The Takos Worker requires **five** runtime secrets. Until they are present in production, the Worker responds with `503` on every path except `/health`.

## Required Runtime Secrets

| Name | Format | Purpose |
| --- | --- | --- |
| `ENCRYPTION_KEY` | 64 lowercase hex characters (32 bytes) | AES-256-GCM master key for encrypting stored OAuth tokens and workspace secrets |
| `PLATFORM_PRIVATE_KEY` | RSA-2048 PKCS#8 PEM | Signs short-lived RS256 internal runtime-service JWTs |
| `PLATFORM_PUBLIC_KEY` | RSA-2048 SPKI PEM | Verifies RS256 internal runtime-service JWTs |
| `TAKOS_AGENT_START_TOKEN` | Opaque random secret (32 bytes hex) | Reserved bearer token for internal executor dispatch boundaries |
| `TAKOS_INTERNAL_API_SECRET` | Opaque random secret (32 bytes hex) | Constant-time shared secret checked via `X-Takos-Internal-Secret` on `/internal/*` |

> Note: `ENCRYPTION_KEY` hex-decodes a 64-character hex value into 32 bytes before PBKDF2-SHA256; any other length is treated as a UTF-8 passphrase. Do not change encoding after writing encrypted records.

## Generating Secrets

Generate a fresh key pair and symmetric secrets locally:

```bash
bun run generate:keys
```

## Delivery Rules by Launch Target

- **Local / Docker**: Place values in `.env` (gitignored; never commit real keys).
- **Cloudflare Direct (`deploy/opentofu/cloudflare/`)**: Upload via `wrangler secret put <NAME>`. The OpenTofu module declares only value-free `inherit` bindings so plaintext secrets never enter OpenTofu state or outputs.
- **Takoform Edge v1 (`deploy/takoform-edge-v1/`)**: Pass values via `TF_VAR_*` into write-only `private_inputs_wo` + `private_inputs_wo_version`. Bump `private_inputs_version` when rotating any secret.

## Optional Provider & Integration Secrets

- `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GOOGLE_API_KEY`
- `OIDC_CLIENT_SECRET` (only for confidential OIDC clients)
- `TAKOSUMI_ACCOUNTS_TOKEN` (only for server-to-server Capsule API calls)
- `TAKOS_NOTIFICATION_PUSH_GATEWAY_TOKEN` (only when a native push gateway URL is configured)
