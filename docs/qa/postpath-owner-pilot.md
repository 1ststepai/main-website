# PostPath personal-brand owner pilot

Owner: Codex. Continues draft #111 from e6ca8c876735fa0e4048a30a9f78be92d1bdc37c. No production release or real-platform acceptance is claimed.

## Identity, evidence and integration boundary

- Confirmed existing dashboard: `1ststepai/brand-command-center`. Its README explicitly calls it Evan Pancis's private PostPath add-on for six brands; `lib/catalog.ts` includes 1ststep.ai (`1ststep`) and Swing Trade Pros (`stp`). This matches GrokBot's visible One Stop To Manage All My Brands handoff and the Marketing Desk migration history.
- PostPath profile IDs in the handoff are `1ststep-ai` and `swing-trade-pros`. The dashboard formerly sent `1ststep` and `stp` directly, which did not match. The linked dashboard draft now has explicit mappings, an official MCP SDK client with initialize/session negotiation, correct `post.id` extraction, and duplicate-dispatch protection for known remote IDs.
- PostPath remains the one schedule/approval owner home. The existing dashboard's real business snapshots, rules, action queue, health checks and optional connectors stay in that repo. It links to the canonical owner home instead of copying a schedule. PostPath offers an optional `POSTPATH_BRAND_DASHBOARD_URL` navigation link (HTTPS or loopback only, no URL credentials/query). Test configuration uses loopback only; no production configuration changed.
- Dashboard presentation is calmer and lighter, with owner-home navigation first and labeled business metrics collapsed. Synthetic daily sparklines were removed: distributing an aggregate over days is not observed daily analytics. Brand filters also scope the composer queue. SkillSprout connector reads are now profile-scoped and use published posts, not all drafts, when considering posting history.
- A token-free GET of hosted `/api/status` returned HTTP 502 on Dec 21. No vault or existing credential file was opened. Therefore current live mappings and OAuth health are **unconfirmed**. A profile's existence or historical connection is not authorization to publish.

## Pilot candidates and nonpublic capability

| Brand/platform | Safe project evidence | Current mapping | Nonpublic path in this product |
|---|---|---|---|
| STP YouTube | Older `SOCIAL_OWNER_HANDOFF.md` and `SOCIAL_POSTING.md` identify channel `UC86s7HqMAR-FSfxuv1N1Pwg` | Must be re-confirmed by owner; hosted metadata 502 | Adapter supports `private` and `unlisted`; default private. Only private is proposed for initial live acceptance. |
| 1ststep.ai YouTube | `public/llms.txt` lists `@1ststepdotai`; dashboard catalog confirms brand | Channel ID and active mapping unconfirmed | Private supported, pending exact account confirmation. |
| STP Instagram | Older handoff identifies `28230105726692205` | Historical only, not current confirmation | Current product normalizes Instagram to public; no private publish acceptance test permitted. |
| Facebook Pages | Meta adapter uses the profile's Page ID, public HTTPS video URL and official Page video edge | No current Page mapping verified | Adapter contains unpublished-video handling, but the current product privacy normalizer coerces non-YouTube drafts to public. Do not describe a private Facebook test as safe through this product. No public substitution. |
| TikTok | Inbox uploader exists | No verified pilot mapping | Handoff to creator inbox, not proof of public publishing or final private visibility; defer live acceptance. |
| Other platforms | README lists implemented text adapters; Snapchat/WhatsApp explicitly restricted | No pilot mappings verified | Do not broaden this pilot on the basis of adapter existence. |

Single-image Facebook/Instagram publishing is not proven by this code: the single-item path uses video/Reels APIs. Ordered Instagram image carousels have a separate adapter path. A successful mocked transport does not establish platform acceptance of those media.

## Implemented acceptance safeguards

- Existing desktop desk now leads with Upcoming, All brands/brand and account filters; only actionable approvals, failed/uncertain deliveries and disconnected targets follow. Every action opens a real approval or read-only post detail. Accounts/setup is collapsed; no fake analytics was added.
- Owner-only setup mutations, schedule reads and action reads retain the existing workspace owner boundary. Real credentials were not configured or changed.
- Approval preview shows only the post's actual platform account, not every connection in the brand. Owner can choose an ISO time with an explicit offset on the approval page; approval binds the final stored time.
- Reconnecting a target clears approvals and changes a connection revision in the reviewed content, voiding outstanding review links. An approved draft cannot silently switch to a replacement account.
- Dispatch errors retain `failed` plus `delivery_uncertain`; editing/rescheduling/retrying such a post is blocked until its platform outcome is reconciled. This deliberately favors duplicate prevention. A restart does not replay published, handed-off or in-flight states. There is no automatic reconciliation claim.
- MCP `publish_due` delegates to the same engine path as the desktop timer, avoiding a second scheduler and different clock/approval logic.
- Source Windows BAT launcher now uses Node directly and locked `npm ci`, without ExecutionPolicy Bypass. The generated ZIP bootstrap is also Node-based. Existing OS policies and signing checks were not changed.

## Evidence completed locally

- `packages/social-mcp/test/pilotAcceptance.test.js`: official MCP SDK Client connected to real PostPath tool handlers; two fixture brands named `swing-trade-pros` and `1ststep-ai`; correct account preview; owner HTTP approval; offset `2030-05-07T10:30:00-04:00` saved as `14:30Z`; cancellation followed by due dispatch made zero platform calls; one accepted delivery not replayed after a fresh engine; fixture credential envelope survived reload; ambiguous response blocked retry; replacement account revoked approval and old link returned 409. Only platform HTTP was mocked. This is protocol/backend evidence, not a claim of Grok/Cursor application UI acceptance or real platform publishing.
- The linked dashboard's actual `lib/postpath.ts` client was exercised against the real local PostPath HTTP server, ephemeral OAuth grant, and two fixture brands. Initialize/session negotiation, draft IDs, isolated list results and approval-denied publish passed. No real credentials or live platform calls.
- Fresh Windows source installation in `Documents/Codex/postpath-install-fixture-5206ab4c`: empty node_modules/storage, revised BAT, `npm ci` installed 95 packages with zero vulnerabilities, launched `http://127.0.0.1:48541/` using `--no-open`; `/api/status` returned PostPath, 0 profiles and 0 schedules. No PowerShell bypass. This does not prove signed installer/ZIP distribution or DPAPI acceptance.
- Actual browser UI on disposable `http://127.0.0.1:48461/`: reviewed Alpha Studio Facebook fixture and saw only Alpha's Page; approved it at `2026-12-22T10:30:00-05:00`, saw Tuesday 10:30 AM / Approved, cancelled it and verified it disappeared. Failure detail explained unknown delivery/no retry. Beta filter excluded Alpha tasks. Canonical home <-> existing business dashboard links worked. Dashboard STP and 1ststep filters each showed only the chosen brand card.
- Desktop fixture screenshot emitted inline. Mobile 390px agenda had one column and no horizontal overflow. Durable image export remains unavailable under the previously reported browser/file constraints; no alternate export bypass was attempted.

## Smallest real-platform test proposal — NOT EXECUTED

Request Evan's separate approval only after he confirms the current account mapping:

1. **Brand/account:** Swing Trade Pros, YouTube channel `UC86s7HqMAR-FSfxuv1N1Pwg`, only if the owner confirms that exact currently connected channel. Otherwise stop.
2. **Content:** prepared `docs/qa/postpath-private-owner-test.mp4`: a three-second, 1280x720 silent navy frame with white text `PostPath private owner pilot test`; SHA-256 `d74fb2927a66372d6aa9e3c68c2db14f0aa76683836965b292ae076f82f518d1`. Title: `PostPath private owner-pilot test - Swing Trade Pros - 2026-12-21`. Description: `Private owner integration test. Not for sharing. Remove after the acceptance check.` No tags, links, contests or sales copy.
3. **Surface/visibility:** one YouTube video uploaded by the real PostPath adapter with `privacy_status: private`. Immediate owner-approved upload only; no Auto-post mode, public transition, cross-post, notification campaign or scheduled follow-up.
4. **Expected evidence:** exact channel ID, one returned video ID, YouTube Studio shows Private, owner can play the complete clip, PostPath records the same ID/status. A token refresh failure, wrong account, unknown delivery or changed visibility stops the test; never retry blindly or switch to public.
5. **Cleanup:** owner reviews and deletes that exact private test video in YouTube Studio after checking it; deletion itself needs separate action-time approval. Record ID and outcome in the pilot report without tokens. No cleanup executed now.

A second private test for 1ststep.ai is deferred until Evan confirms its exact YouTube channel ID. No Instagram or Facebook public test is authorized as a substitute. Real OAuth login, credentials, app permissions, live upload and cleanup remain outside this implementation approval.

## Remaining blockers before “100% for personal brands”

Current hosted 502/account mappings, real owner OAuth/refresh, real platform upload/visibility/cleanup, signed packaged first run and Windows DPAPI policy acceptance remain unverified. The dashboard's same-line Next patch removes its critical advisory, but its remaining dependency audit findings require a supported resolution before live release; do not force a major migration or suppress the gate. All production and source-owner checkouts remain untouched.


## Current local regression results

PostPath package: 66 passed. Root Windows suite: 294 tests, 293 passed, only the existing DPAPI policy block failed. Build passed. A test-port collision with an older OAuth fixture was found during the first combined run and the new pilot test was moved to unique 48621/48622 ports; assertions were retained. Dashboard linked work: two protocol/integration tests, lint and build passed; remaining audit release blockers are explicitly recorded in its own pilot handoff.


## Read-only hosted availability follow-up

The 502 immediate cause is now confirmed as a Cloudflare-to-origin connection refusal at 127.0.0.1:47830. See `postpath-hosted-502.md`. No service restart or environment mutation was authorized or performed; the reason the origin stopped remains unverified. Linked dashboard draft #3 now fails closed without live owner authentication and has a development-only synthetic read-only fixture; its remaining Next-pinned PostCSS audit blocker requires a separately reviewed major/update decision.
