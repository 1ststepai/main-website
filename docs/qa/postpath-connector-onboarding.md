# Scoped connector onboarding slice

Existing draft #111. Running d003089 pilot and owner edits untouched; no restart or migration.

Ask AI now includes AI connector access. A supported MCP client first registers through this instance's OAuth flow. On the same owner screen select its exact registered identity, brand checkboxes and 1/24/168-hour expiry, explicitly confirm jobs:work only, and approve. Finish/restart client OAuth consent; no token is displayed here and approval does not start a worker. Revocation uses the same owner screen and explicit checkbox. No client name alone certifies compatibility; current automated proof is official SDK, not an actual model-host worker.

Policy is bound to the OAuth authorization code and resulting grant. Changing/revoking policy invalidates previous grants and outstanding codes. Worker access checks live grant policy and exact brand on every list/claim/update, including an existing session. Missing legacy policy fails closed. Bearer authentication and refresh reject expired policy. General account/approval/publish tools remain unavailable to jobs-only connectors. UI owner actions require session, strict Origin, intent CSRF and explicit confirmation.

Acceptance: connectorOnboarding.test.js uses separate fresh profiles and actual owner HTTP; preparations.test.js uses official SDK with two fixture brands, wrong-brand assignment/claim/list, exact revision, redirect/cancel/deduplication and review-only output. Package84/84; Windows root314 total/313passed/unchanged DPAPI script-policy block. Focused tests3/3 passed after final code changes. CI/Sonar exact head must be independently checked. No secrets/tokens printed, provider/model calls, real grants or user pilot mutations.

Remaining boundary: this slice selects registered clients; it does not install/configure a desktop client's settings automatically. Safe built-in review sample and source import remain available, but a new clip-based Ask AI request still requires registered verified clips. A one-click clip sample and rendered desktop/mobile acceptance are not claimed complete. This is owner consent/brand restriction/revoke first, not complete external-user adoption proof.

## Text-only preparation follow-up

Ask AI has an explicitly checked Text-only X draft option. With that option, no clip/media is selected or invented: one instruction creates a brand-scoped job and the assigned jobs-only worker may return exactly one bounded title/caption into the same Needs Review queue. Choosing clip mode retains verified YouTube asset integrity checks. Destination, cancellation, stale/revoked grant and approval rules remain; no scheduled time is inferred. No local path or provider access is added. Text instructions are data, not permission to execute tools.

textPreparation.test.js verifies official SDK claim/return, exact X destination, no media, unscheduled/unapproved result, cross-brand denial, cancel and revoke. Full package86/86 passed. Rendered desktop/mobile consent-to-worker acceptance and owned clip registration UI are still outstanding; do not claim the complete onboarding flow passed. Existing owner pilot untouched.
