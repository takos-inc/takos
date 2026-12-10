# Upgrade & Export Boundaries

## Space & Thread Export

Users can export workspace metadata and conversation threads directly from Takos:

- `GET /api/spaces/:spaceId/export` lists exportable threads and counts for a space.
- `GET /api/threads/:id/export` exports a thread in `markdown`, `json`, or `pdf` format.
- `GET /api/me/privacy/export` exports account-scoped personal data with credential redaction.

## Infrastructure & App Revisions

Takos does not own infrastructure provisioning or app upgrade orchestration. Changes to installed Takosumi Capsules or hosting targets are executed through Takosumi as an Accounts record operation:

- Every module revision produces an explicit `StateVersion / Output revision` recorded by Takosumi.
- Changing runtime bindings or provider targets requires explicit `binding-level review` before apply.
- Cross-provider automated live migration of stateful provider data is not treated as a current guarantee; operators must back up and migrate provider-owned databases or buckets explicitly when moving hosts.
