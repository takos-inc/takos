# Security Disclosure Policy

| Field | Value |
| --- | --- |
| Last reviewed | 2026-05-07 |
| Security contact | `security@takos.jp` |
| Machine-readable file | `/.well-known/security.txt` |

## Reporting a Vulnerability

Report suspected vulnerabilities in `takos` or related first-party components privately to **security@takos.jp**. Do not file public GitHub issues for undisclosed security vulnerabilities.

Include affected component/version, reproduction steps, impact assessment, and any suggested mitigation.

## Responsible Disclosure Window

- Initial acknowledgment target: within 3 business days.
- Coordinated disclosure target: 90 days from receipt (or earlier once a patch is released and verified).

## PGP Key Publication

For highly sensitive disclosures requiring end-to-end encryption, a dedicated PGP public key will be published at `/.well-known/security.txt` and linked from this page prior to general availability.

## Safe Harbor

Good-faith security research conducted in accordance with this policy — without accessing other users' data, disrupting availability, or exfiltrating secrets — is authorized and will not be met with legal action.

## Out of scope

- Denial-of-service / volume flooding tests against live infrastructure
- Social engineering, phishing, or physical attacks
- Vulnerabilities in third-party self-hosted dependencies without a demonstrable exploit path in Takos
- Reports lacking reproducible technical evidence
