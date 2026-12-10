# OIDC Setup

Takos acts as an OIDC relying party and OAuth resource server. It does not embed its own external identity issuer.

## Required Environment Variables

| Variable | Example | Notes |
| --- | --- | --- |
| `OIDC_ISSUER_URL` | `https://accounts.example.com` | Base issuer URL |
| `OIDC_CLIENT_ID` | `takos-worker-client` | Registered OIDC client ID |
| `OIDC_CLIENT_SECRET` | *(secret)* | Optional; omit for public PKCE clients |
| `OIDC_REDIRECT_URI` | `https://takos.example.com/auth/oidc/callback` | Must match the callback URL registered at the issuer |
| `TAKOSUMI_ACCOUNTS_URL` | `https://accounts.example.com` | Optional Takosumi Accounts API origin |

## Callback & Session Behavior

1. Browser sign-in begins at `GET /auth/oidc/login` with PKCE `S256` state stored in `SessionDO`.
2. The issuer redirects back to `GET /auth/oidc/callback`, where Takos exchanges the code, validates tokens, provisions or loads the local principal, and sets an `HttpOnly`, `SameSite=Lax` session cookie (`__Host-tp_session` over HTTPS).
3. Programmatic clients and mobile shells may present a Bearer access token validated against `${OIDC_ISSUER_URL}/oauth/userinfo` with explicit route scopes (`spaces:read`, `spaces:write`, `threads:read`, `threads:write`, `runs:read`, `runs:write`).
