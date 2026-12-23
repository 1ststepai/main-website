# Hosted front-door proposal — decision required, not deployed

## Existing verified code architecture

- social-mcp owns one local JSON store per SOCIAL_MCP_HOME: profiles, posts/approvals/schedules, source provenance, local asset IDs, audit and MCP OAuth grants. Vault encryption/key are local. Source exports reside under media/source-exports/brand/source; remote tools accept IDs/checksums, not arbitrary file paths.
- Existing HTTP server serves owner UI, /mcp Streamable HTTP, OAuth protected-resource/authorization-server metadata and signed owner review. Scope grants currently authorize workspace operations. There is no authenticated external-customer tenant/brand ACL model. Owner PIN/session and same-origin gates govern human writes. Import Review guards/revision hashing are canonical.
- Brand Command Center is a separate Next app with a single-owner passcode cookie and server-side MCP bearer configuration, not external multi-user identity. Its queue endpoint is read-only/no-store and allowlisted; this does not copy the worker scheduler or social tokens. Its shared-queue client/API acceptance is loopback only.
- The worker's existing due loop alone dispatches. --no-open does not stop it. Worker response ages to stale; offline means unknown. The previous read-only hosted diagnosis found Cloudflare pointing at127.0.0.1:47830 refusing connections; current startup/version/overdue queue are unverified, and that runtime was not restarted/upgraded. The reviewed new features exist on draft#111, not proof that the old hosted checkout supports them.

## Recommended bounded next pilot

Keep the desktop worker authoritative for queue/approvals/dispatch. For Evan-only remote viewing, first decide whether an already approved private network/endpoint can carry existing authenticated MCP requests. Use a dedicated read-only web-server grant; owner review remains on the worker. Confirm exact workspace endpoint/version and queue/restart safety before separately authorizing recovery/release. No new tunnel is part of this proposal. Do not make browser localhost calls: a different user's localhost is not Evan's worker.

Before an external-person/invite beta, require real user identity and membership with workspace+brand+operation authorization at every tool/asset/source boundary. Existing passcode cookie and workspace-wide token scopes are insufficient for unrelated customers. Owner must choose the identity/hosting system and tenant boundary (dedicated worker/store per owner is the simplest reuse of current storage; sharing one local store requires a reviewed ACL/data migration). Consent UI must name exact brands/operations and support revocation/audit/expiry. Never grant owner/accounts:write or Auto-post to a drafting assistant by default.

## Proposed trust/data contracts

1. Browser authenticates to web front door using chosen owner identity; server validates membership. Its MCP grant is separate, audience-bound and restricted to allowed workspace/brands and read/draft operations. No owner cookies, social refresh tokens, vault files or machine sessions are copied to web/AI clients.
2. Current owner-approved content hash, exact account revision, asset checksum and idempotency key travel with a request. Worker alone validates and dispatches. An offline worker produces pending-unconfirmed/unavailable, not a queued/published claim. Do not build a second cloud scheduling clock.
3. Media remains worker-local for the first private pilot. A separate hosted preview needs an explicit owner-authorized encrypted transfer/storage or private authenticated relay, size/expiry limits, tenant-scoped IDs, checksum verification, deletion policy and no public URLs by default. Approving text does not approve media transfer. Metadata alone cannot play a local file remotely.
4. Delivery receipt separates accepted, handoff, uncertain and provider-verified outcome. Reconcile exact remote ID/account/visibility before verified permalink; no automatic re-upload after unknown outcomes. Existing readback and owner playback limits remain.

## Concrete owner decisions and release prerequisites

Choose (A) one-owner private endpoint over existing approved connectivity, keeping worker UI/bytes local; or (B) separately designed hosted identity/tenant/media relay. Identify approved host/domain, owner/tenant identity provider, allowed operators/brands, budget and media retention/transfer policy. Neither choice authorizes implementation/deployment, new spend or a public tunnel under this task.

For A: confirm existing PostPath host ownership, exact checked-out version and overdue/uncertain queue; approve safe recovery/release only after that read-only evidence. Issue a new least-privilege application grant through official owner consent, never copying current credentials. Test revocation, expired grants, offline/stale behavior, wrong tenant/brand, duplicate dispatch and media tamper before invite access.

For B: complete an auth/data threat review and concrete migration/recovery design first. No provider, database or infrastructure has been chosen, created or configured here. A connector being available does not establish authorization to provision it. Public release still follows personal-brand proof and invite-only beta.
