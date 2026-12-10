# Troubleshooting

## Worker Returns `503` on All Routes Except `/health`

- **Missing runtime secrets**: Verify all five required runtime secrets (`ENCRYPTION_KEY`, `PLATFORM_PRIVATE_KEY`, `PLATFORM_PUBLIC_KEY`, `TAKOS_AGENT_START_TOKEN`, `TAKOS_INTERNAL_API_SECRET`) are set.
- **Schema convergence**: Check Worker logs for migration errors if the database schema gate remains locked.

## `GET /` Returns `404` Locally

Build the SolidJS SPA before booting `bun run dev`:

```bash
bun run web:build
bun run dev
```

Verify `dist/index.html` exists (or set `TAKOS_STATIC_ASSETS_DIR`).

## AI Model Not Selectable or Stuck on Default

- Verify at least one provider API key (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, or `GOOGLE_API_KEY`) is exported in the runtime environment.
- Inspect `GET /api/spaces/:spaceId/model` to confirm `configured_backends`, `allows_custom_model`, and `catalog_status`.
- If `TAKOS_ALLOWED_MODELS` is set, only listed model IDs are accepted and custom model entry is disabled. Unset `TAKOS_ALLOWED_MODELS` to allow custom model IDs.
- For custom gateways (OpenRouter, Ollama, LiteLLM), verify `OPENAI_BASE_URL` includes the `/v1` prefix (e.g. `http://localhost:11434/v1`) and contains no embedded username/password.

## OIDC Sign-In Fails

- Confirm `AUTH_PUBLIC_BASE_URL` and `OIDC_REDIRECT_URI` match the exact callback URL registered at your OIDC issuer (`<origin>/auth/oidc/callback`).
- For loopback local testing, ensure `ENVIRONMENT=development` so HTTPS-only cookie/issuer guards do not reject `http://127.0.0.1` or `http://localhost`.
