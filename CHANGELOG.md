# Changelog

All notable user-visible changes to the Takos distribution worker live here.
Takos is the OpenTofu-native AI Workspace distribution; it composes the embedded
Takosumi accounts plane, deploy-control seam, dashboard, and OpenTofu runner at
the self-hoster's own origin. Versions follow per-product semver; pre-1.0
breaking changes bump the minor.

## 0.12.15 — A client that leaves no longer affects others

- Finish a request after its client has disconnected. Requests share work, such
  as one refresh of a user's credential. Workers dropped that work together with
  the client, so the requests that waited for it failed, and a refreshed
  credential could be lost before it was stored.
- Pin the Edge v2 module to a Worker that contains this change.

## 0.12.14 — Membership for AI search, and stricter outbound addresses

- Use the AI model and the vector index that the operator pays for only for a
  current member of the app, in every place: chat history, run indexing, the
  `info_unit_search` tool, and thread and message search. Without membership,
  search in all modes still answers from keywords; semantic search alone is
  refused. An index job that waited during the update may have to be started
  again.
- Refuse every IPv6 address outside global unicast, and the remaining reserved
  ranges, as a target of outbound requests.
- Self-hosted on Node with local files: a queue no longer hands out a message
  again, and changes made at the same time are no longer lost in the queue, KV,
  object, routing and session registry files.
- Pin the Edge v2 module to a Worker that contains these changes.

## 0.12.13 — Outbound features on Edge v2 installs

- Make `web_fetch`, MCP discovery and OAuth, external MCP tools and push
  delivery work on an Edge v2 install, such as Takoserver. Before, they failed
  there because the outbound guard was not connected. The same guard still
  refuses private addresses. Update the install; no setting is needed.
- Accept OAuth clients that were registered by hand, for MCP servers without
  automatic registration: `mcp_oauth_preregistrations_json` in the Edge v2
  module.
- Pin the Edge v2 module to a Worker that contains these changes.

## 0.12.12 — Background work on Hosts that choose queue names

- Run background work on a Host that chooses the queue names, such as
  Takoserver. In 0.12.11 no chat message got a reply there, and index jobs and
  push notifications did not run. Update the install; no setting is needed.
- End a run as failed, with advice, when it was lost or when its Worker stops
  every time. Before, the chat could show "Thinking" for ever. Runs that are
  already stuck end at the first 15-minute cron after the update.
- Say in the chat, before a message is sent, that no AI model is available when
  neither a provider API key nor a Takosumi AI Gateway is set.
- Keep the public address of an Edge v2 install without `public_url`, so queue
  and cron work can use it. Set `public_url` if the address changes later.
- Return repository links that work from the `store_search` tool.
- Pin the Edge v2 module to a Worker that contains these fixes.

## 0.12.11 — Bearer scope and restricted egress fixes

- Require a browser session for account deletion, data export, account settings
  and profile edits, and API logout. Bearer tokens, including read-only and
  profile-only tokens, now get HTTP 403 there.
- Require `spaces:read` to read notifications or open the personal workspace,
  and `spaces:write` to change notifications or register a push device, for
  bearer tokens. Previously `profile` was enough.
- Enforce the `restricted_egress` workspace posture: agents in such a workspace
  can no longer use `web_fetch`, `mcp_add_server`, or external MCP servers.
- Pin the Edge v2 module to a Worker that contains these fixes.

## 0.12.10 — Edge v2 install and authorization fixes

- Install on Edge Forms 2.0.0 through `deploy/takoform-edge-v2`, with the
  Worker, schema, and asset manifests pinned by commit and SHA-256.
- Require a trusted origin for browser session writes.
- Reserve operator-funded AI and featured-app preinstalls for the configured
  operator.
- Keep module paths in Store search results and reject invalid Store modules.
- Update the website build dependencies with published security fixes.

## 0.12.7 — Stable materializer diagnostics

- Emit stable, value-free failure evidence with bounded failure-point and
  mutation-state markers.
- Classify malformed resource readbacks as readback failures instead of input
  failures while preserving fail-closed behavior before mutation.

## 0.12.6 — Workspace-bound Accounts login

- Bind Takosumi Accounts authorization, UserInfo, and delegated credentials to
  the exact Workspace selected by the Takosumi install context.
- Publish the canonical Takos product discovery document at
  `/.well-known/takos` instead of failing at runtime on a stale response shape.
- Keep public PKCE clients secretless while rejecting ambiguous or drifted
  Workspace claims before local identity or session writes.

## 0.12.5 — Public OIDC client materialization

- Allow public PKCE OIDC clients to omit `OIDC_CLIENT_SECRET` from the runtime
  secret bundle while preserving the confidential-client exchange path.
- Make generated runtime secrets public-client safe by requiring an explicit
  `--confidential-oidc` opt-in before generating a client secret.

## 0.12.4 — Live Takosumi tools and short-lived AI authority

- Let the agent discover Takosumi-deployed MCP capabilities and invoke them
  through the Workspace-scoped toolbox during an active run.
- Refresh the short-lived Takosumi AI credential for every logical model
  attempt while keeping its idempotency key stable across transport retries.
- Use the canonical `/api/v1` Takosumi Interface and AI endpoints throughout
  the Worker, agent runtime, tests, and product UI.
- Make Takosumi Accounts integration an explicit operator-registered public
  OIDC client while keeping self-host installs without Accounts valid.
- Stop requiring a host-provided AI gateway Interface in the repository
  install manifest; the product materializer owns the native runtime binding.

## 0.12.3 — On-demand executor capacity

- Stop scheduled tier-1 executor prewarming unless the operator explicitly
  enables it, while preserving ordinary on-demand startup and stale-run
  recovery.

## 0.12.2 — Closed release identity

- Bind the selectable source tag and portable Takoform Worker/schema defaults
  to the same immutable Takos release instead of launching older Worker bytes.
- Qualify the exact downloaded Worker archive in a Workers runtime before a
  create-only GitHub Release can satisfy publication readback.
- Canonicalize archive directory and file modes so the immutable Worker digest
  does not depend on the release operator's process umask or source modes.
- Pin the exact Takosumi contract checkout compiled into Takos, reject missing,
  dirty, substituted, or drifting sibling sources, and bind that composition
  identity into release evidence and the Worker descriptor.

## 0.12.1 — Portable release defaults

- Pin the portable Takoform adapter to the immutable Takos `v0.12.0` Worker
  archive and public agent image, so a normal install does not ask users for
  release URLs, hashes, or OCI image coordinates.
- Keep those defaults digest-pinned and replaceable by ordinary OpenTofu input
  overrides; direct Cloudflare remains a peer adapter for users connecting
  their own account.

## 0.12.0 — Provider-neutral deployment adapters

- Make the provider-neutral resource contract authoritative and expose
  Takoform and direct Cloudflare as peer OpenTofu adapters, with the portable
  Takoform path as the default install choice.
- Replace the generic tool runtime plus executor split with one bounded Takos
  agent image deployed at three capacity tiers. Shell, browser, desktop, and
  writable Git hosting remain separately installed capabilities.
- Retire the incomplete Takos-owned Git Actions UI, API, triggers, and workflow
  queues. Existing persisted workflow history is preserved; writable Git and
  optional Actions execution belong to `takos-git`.
- Publish the same digest-pinned agent image to the Cloudflare registry and
  public GHCR, and fail closed unless their config and ordered layer digests
  match before the immutable Worker release is published.

## 0.11.20 — Portable AI Interface requirement

- Declare the exact `takosumi.ai.gateway@1` contract and `ai.chat` permission
  in the repository manifest instead of relying on a host-specific binding.
- Keep provider names, Interface IDs, endpoints, and credentials out of the
  repository; Takosumi resolves the Workspace Interface and short-lived grant
  for the Capsule OIDC pairwise principal.

## 0.11.3 — Provider-safe Cloudflare queue names

- Bound every Capsule-derived Cloudflare Queue name below the live provider's
  63-character limit while preserving the existing readable names when they
  already fit.
- Keep long names deterministic and collision-resistant with a stable digest,
  and exercise the boundary in the portable OpenTofu test gate.

## 0.11.2 — Required Cloudflare deployment contract

- Make the required `cloudflare` repository input match the OpenTofu module by
  removing its synthetic default and requiring an explicit account id.
- Keep the account coordinate separate from Provider Connection credentials.

## 0.11.1 — Installable Cloudflare deployment input

- Declare the non-secret Cloudflare deployment object as a reviewed repository
  input so Takosumi can create a direct Cloudflare Capsule without bypassing
  repository-owned install UX validation.
- Keep provider credentials in a separate Provider Connection and require the
  compatibility-derived ProviderBinding before Plan.

## 0.11.0 — Canonical managed Worker lifecycle

- Materialize managed Takos Workers through the canonical Takosumi EdgeWorker
  lifecycle and retire the former managed Cloudflare compatibility release.
- Fail closed before mutation when the reviewed managed binding set is missing
  or drifts from the release request.
- Keep the independently released Takos mobile client outside the distribution
  artifact and its release workflow.
- Repin the agent engine to the reviewed main commit and resolve the wrapper's
  `quinn-proto` dependency to the patched 0.11.15 release.
- Resolve the Takos website's vulnerable archive and glob transitive
  dependencies without changing its rendered product surface.

## 0.10.38 — Stable release publication repair

- Publish the sealed GitHub Release from the checked-out Takos repository so
  `--notes-from-tag` can verify and read the annotated release tag.
- Retain the failed v0.10.37 promotion's exact versioned OCI tags without
  overwrite; v0.10.38 is a newly built and qualified immutable candidate.

## 0.10.37 — Immutable release qualification

- Build one three-image candidate and bind its exact source, policy, toolchain,
  and OCI digests before any promotion.
- Qualify both a fresh install and an exact v0.10.36-to-v0.10.37 upgrade in an
  isolated production-equivalent replica without rebuilding the candidate.
- Use single-operator technical authorization while retaining fail-closed
  digest, health, failure-rehearsal, and registry-readback gates.

## 0.10.36 — Declared MCP Interface discovery

- Discover agent tools from ordinary resolved `mcp.server` Interfaces and
  Ready principal `InterfaceBinding` authority instead of a Takos-specific
  control-tool registry.
- Revalidate the exact Workspace, Capsule, binding, endpoint, and resolved
  revision on catalog reads and tool calls; revoked or drifting declarations
  fail closed and invocation credentials remain short-lived.
- Align the built-in operator-control Capsule with the same generic `endpoint`
  Output mapping used by every other declared runtime Interface.

## 0.10.35 — Capsule Source Options

- Publish the optional provider-neutral deployment chooser for the existing
  Cloudflare OpenTofu Capsule without changing the normal install authority.

## 0.10.0 — Takosumi 17-noun alignment

- Align the Takos-managed deploy path with Takosumi's final 17-noun model. The
  `scripts/takosumi-deploy.sh` wrapper now takes `TAKOSUMI_CAPSULE_ID`
  (env) / `--capsule` (flag) and calls `/api/v1/capsules/:id/plan` plus
  `/api/v1/runs/:id/apply`. The deploy workflow passes
  `TAKOSUMI_CAPSULE_ID` and `TAKOSUMI_WORKSPACE_ID`. Operators driving the
  wrapper from CI update those secret names.
- Takos is managed by the embedded Takosumi deploy control as a `Capsule`: a
  plan Run plus apply Run records a new `StateVersion` and `Output`. Provider
  Connection, Provider Binding, and runner policy own provider credentials,
  state backend, and Cloudflare Container execution.
