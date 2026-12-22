# No-dispatch recovery and Facebook Page Feed - release candidate only

Owning repo: 1ststepai/main-website, existing draft #111 / codex/postpath-schedule-calendar, sole integration-owner worktree. Root AGENTS governs; no UI/design skill applies to this non-UI request. Baseline tracked files were clean before this patch; existing untracked QA logs preserved. No active overlapping file edit was found. Original f502004 runtime/launcher, research runner/brief/cadence, UR and private supervisor post drafts untouched. No live recovery/queue/vault/credentials were opened or changed.

## Read-only recovery entry

After explicit source release review, runtime owner can run the reviewed CLI with `app --read-only-recovery` and the existing explicitly selected SOCIAL_MCP_HOME. Do not run it against production until that owner approves the inspected artifact. The mode exits BEFORE bootEngine/paths/store/OAuth initialization: no service, port, scheduler/timer, key/env file load, API, queue write or provider dispatch. It reads db.json, rejects linked paths and unknown schema, and outputs only totals (posts, scheduled, uncertain) and mode flags. It is an inspection-only startup mode, not a claim to restore the origin listener. No new daemon or competing scheduler. app --no-open alone is NOT this mode. Live startup still requires a separate approved no-dispatch service-control plan; the old launcher must not be invoked with an unknown queue.

## Explicit Feed operation

New MCP create_facebook_feed_draft requires profile, exact expected_page_id, stable 8-100-character idempotency key, caption and optional HTTPS link. It creates review_only public Page Feed content; no dispatch. Same request key/content in the same brand returns the existing post; changed content under the same key conflicts. It does not reuse or recreate the supervisor's three posts. Operation, exact Page and link are approval-hash bound; link edits revoke approval. Existing non-Feed hashes and video/Reels behavior remain unchanged. Review/legacy approval pages show the exact Page/link, never an invisible link substitution.

Feed validates text/link and rejects media/private mode. Publish preflight requires the same brand connection/Page, Page token, explicit non-revoked provider_readback grant evidence, matching Page, all three required scopes and future expiry. No blanket grants or vidIQ token reuse. Missing/expired/revoked/mismatched evidence fails before marking dispatch. Feed adapter uses only POST /PAGE_ID/feed with message and optional link; legacy media dispatch remains separate. Exact Page-prefixed response ID required; accepted response has no constructed verified permalink. Ambiguous/failed response enters existing delivery_uncertain guard, preventing force/restart replay. Existing post-status and exact owner approval gates remain.

New get_facebook_feed_preflight is exact-brand read-only local eligibility, never actual provider authorization or delivery. It exposes no secret; live_verified and dispatch_ready stay false. jobs-only preparation grants cannot use it or publishing tools. Full external per-brand OAuth tenant ACLs are not claimed beyond the existing single-owner workspace model.

## Evidence / limits

recoveryFeed.test.js invokes the ACTUAL CLI against an isolated fixture containing an overdue scheduled entry, checks successful exit, no service/timer, exact database bytes and directory entries unchanged, zero publisher calls. Mock Feed checks missing/expired/revoked/scopeless/mismatched grants, wrong-brand/Page failure, exact /feed body, successful receipt non-replay, ambiguous receipt no force retry, stable request dedupe and link edit approval invalidation. Existing media tests retained. These are mocked engineering checks, NOT live Meta authorization/delivery or $0 entitlement.

Full package81/81 passed. Windows root312 total311pass; only unchanged DPAPI OS script-policy blocker. Build/syntax checks passed; current-head CI will be linked in PR/result. No assertion/audit suppression. No owner-PC/shared-DM6 UI used.

## Remaining release/runtime/provider gates

1. Review/approve the concrete draft release through its existing owner process; do not merge/deploy on this document. Sonar remains separate, not declared clean.
2. Runtime owner must approve inspection of sanitized queue totals and establish safe no-dispatch service restoration. This CLI does not start the service, so it cannot accidentally restore dispatch. Original startup control/version and pending/uncertain work still require reconciliation.
3. Worker-specific official Meta authorization and an authenticated provider grant/readback receipt must establish exact Page1556756950851473, scopes pages_show_list/pages_read_engagement/pages_manage_posts, expiry/revocation and $0 eligibility. The adapter's feed_grant gate intentionally has NO public/manual grant-minting API; current live data is UNKNOWN and no provider-readback persistence integration is claimed by this patch. A metadata object fabricated by a worker is not authorization. Supervisor vidIQ authorization does not supply that receipt or transferable credential. No owner login step is requested against the unavailable service. Complete/review the supported provider-evidence persistence path before permitting real dispatch.
4. Only then return the exact secure official consent step if necessary, with no tokens/passwords in chat. No public test post needed/authorized. Exact supervisor post revisions still require Evan's approval and final delivery gates. Groups, comments and Nextdoor excluded.
