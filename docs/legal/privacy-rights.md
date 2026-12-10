# Privacy Rights and Lawful Bases

| Field | Value |
| --- | --- |
| Last reviewed | 2026-05-12 |
| Legal references | [GDPR](https://eur-lex.europa.eu/eli/reg/2016/679/oj), [CCPA / CPRA](https://cppa.ca.gov/regulations/pdf/cppa_regs.pdf) |

## Data Subject Rights Handler

Authenticated users can exercise privacy rights directly through Takos APIs:

| Right | Endpoint | Behavior |
| --- | --- | --- |
| Access | `GET /api/me/privacy/access` | Returns account profile, workspace inventory, and record counts |
| Export / Portability | `GET /api/me/privacy/export` | Returns structured JSON archive of user-owned workspace data |
| Deletion | `POST /api/me/privacy/deletion-requests` | Records deletion request, revokes the active session, and clears session cookies |

## Export Redaction Rules

- OAuth access tokens, refresh tokens, API keys, and encrypted credential columns are never included in privacy exports.
- Internal cryptographic salts, secret headers, and other principals' private records are excluded.

## Lawful Bases

- **Contract performance**: Processing workspace messages, files, runs, and authentication state necessary to deliver the requested service.
- **Legitimate interest**: Security logging, abuse prevention, and rate limiting.
- **Consent**: Optional analytics or non-essential cookies where explicitly enabled by an operator.

## Cookie Consent

Takos sets only the strictly necessary authentication session cookie (`__Host-tp_session` over HTTPS, `HttpOnly`, `SameSite=Lax`, `Secure`) required to maintain signed-in state. No third-party advertising cookies are used by default.
