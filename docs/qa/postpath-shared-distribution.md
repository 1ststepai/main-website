# Shared distribution contract and PCP readiness

Owner requirement: PostPath should help all brands with distribution. Continues draft #111 and linked existing dashboard #3; this is not authorization to connect or publish another brand, launch a worker, or release production.

## Required product behavior (acceptance contract, not a completion claim)

Use the existing PostPath owner home, queue and scheduler. Isolate exact brand/account mappings, queue, history, approvals and delivery receipts. Each platform AND operation must show READY, BLOCKED or UNSUPPORTED with its specific reason. Adapter existence, environment variables, historical profile migration and a successful mock never establish READY. READY requires verified current mapping, supported content/visibility, usable permission, exact owner approval and release readiness.

Reusable path: draft -> exact brand/account/content/visibility preview -> explicit owner approval -> supported delivery -> reconciled receipt and verified permalink. An API acceptance ID or TikTok inbox handoff must not be called a verified published permalink. Unknown outcomes remain uncertain and cannot retry blindly. Reconnecting targets invalidates approval. Prefer $0 supported routes; cost/plan eligibility must be checked rather than assumed.

No copied sessions/credentials, owner-PC control, shared DM6 UI, UR changes, second CRM or duplicate scheduler. Current storage supports one current account per brand/platform; broader same-brand multi-account support is a recorded product gap, not an implied capability.

## PCP platform-operation matrix

Evidence baseline: 3c5caa651b40c033aee1cefb48a4ffa7928514b7 and the existing postpath-pcp-capability-note.md / postpath-owner-pilot.md. No PCP live operation is READY.

| Operation | PCP readiness | Reason / exact next step |
|---|---|---|
| Local fixture draft, review, schedule/cancel | READY for fixtures only | Existing two-brand desktop/MCP acceptance evidence; no platform delivery claim. |
| Owned Facebook Page video | BLOCKED | Official Page video adapter exists. Confirm owner-authorized instance and exact Page ID/mapping first; then verify content requirements and permission. Current privacy normalization makes this public, so no private acceptance test or public substitute is authorized. |
| Facebook Page text/link or single image replacement | UNSUPPORTED in reviewed path | Existing Meta single-item adapter is video-based; do not route PCP text/link copy through it. |
| Instagram video/Reels | BLOCKED | Adapter exists; PCP account/linked Page and permissions unverified. Public-only product path prevents private live acceptance. |
| Instagram ordered image carousel | BLOCKED | Separate adapter exists; mapping/media acceptance unverified. No single-image capability inferred. |
| Facebook groups | UNSUPPORTED | No group adapter; Page delivery does not confer group support. |
| Nextdoor Business Page | UNSUPPORTED | No provider/adapter. Candidate page is not a PostPath destination. |
| Generic local forums | UNSUPPORTED | No generic forum integration. |
| Reddit text/subreddit | BLOCKED | Specific adapter exists; no PCP account/subreddit authorization or mapping verified. Not a generic forum route. |
| YouTube private video | BLOCKED | Private supported, but no PCP channel mapping/ownership verified. Requires exact owner-confirmed channel and separate exact private-test approval. |
| TikTok creator inbox | BLOCKED | Upload/handoff adapter, no verified PCP mapping; inbox receipt is not a published post/permalink. |
| Other catalog platforms | BLOCKED / operation unverified | Platform label alone is insufficient; inspect the precise adapter, restrictions, costs and PCP mapping before offering an operation. |

## Exact PCP readiness/owner step

First identify the approved PostPath instance/workspace for PCP without controlling the owner's PC or using a shared DM6 UI. Candidate Facebook Page 1556756950851473 and Instagram @parsippanycleaningpros remain unverified. Ask Evan to confirm that instance/workspace and those exact owned targets; confirmation is not publish consent.

Hosted metadata was last diagnosed as Cloudflare origin 127.0.0.1:47830 refusing connections; why it stopped is unknown. Restoration requires separate production authorization. Only after an authorized instance is available may an owner-led official connection/consent flow be separately approved. Read token-free metadata to verify the exact mapping; never copy tokens or existing browser sessions.

Then prepare a PCP-scoped draft and review account, media, visibility, cost and supported operation. Return its exact live-test proposal for separate approval. No public test, credential change, connection or dispatch is authorized here. Group/Nextdoor/text-link gaps stay UNSUPPORTED rather than being automated through a browser.

## Implementation and verification boundary

Existing owner-pilot account isolation, approval revocation, queue/calendar and duplicate prevention are covered by the linked pilot evidence. The comprehensive per-operation readiness UI and verified-permalink reconciliation contract above are outstanding engineering acceptance criteria, not newly tested features.

The Windows environment is currently unavailable. This update records the requirement and matrix in the existing draft via GitHub only; no application code or local test result is claimed for this documentation commit. Continue UI/receipt implementation in the same isolated workstream when the computer is restored. Preserve both drafts and original checkout.

## Read-only operation readiness implementation

The actual owner home now links to `/owner/distribution`. Owner authentication is required; responses are non-cacheable. Brand selection is constrained to this workspace. The view lists operation-level adapter support and reasons, exact stored account identity, content-bound approval evidence separately, and explicitly unverified live permission/ownership. Label-only connections are not exact account mappings. Expired metadata is blocked. No stored connection is promoted to READY from local evidence.

Receipts preserve attempted-account snapshots and remote IDs. A returned URL is only a candidate, validated against platform HTTPS hosts and labeled unverified; there is no link for unsafe schemes, credentials or lookalike hosts. Adapter acceptance, inbox handoff, unknown outcome and no delivery have distinct states. No local status or generated URL is a verified permalink. This is the owner reconciliation review surface; automated official-platform read-back and a durable verified reconciliation result are still outstanding. No untested owner attestation or fabricated verification was introduced.

Verification: 68 package tests passed, including owner-authenticated actual HTTP readiness page, no-store, two-brand isolation, unknown-brand rejection, truthful receipt states and unsafe candidate URL rejection. Existing approval/restart/cancel tests retained. Build/diff checks passed. Fixtures only; no real connection, publish, origin recovery, release or worker mutation in this continuation. The latest integration-owner instruction limited this continuation to fixtures, leaving the separate PCP live recovery/setup request pending coordination.

## Restart and exact-ID YouTube readback safety

`node packages/social-mcp/bin/social-mcp.js app --no-open` suppresses only browser opening. `desk.start()` still starts the due timer. It is NOT a dry-run or safe production recovery command. Actual hosted startup/service/version, overdue queue and uncertain delivery queue remain unverified. Inspect them only within authorization; no restart or runtime mutation was performed in this continuation.

The YouTube upload response now separates reported privacy (null if absent) from requested privacy, and explicitly labels adapter acceptance unverified. An upload ID, constructed URL or requested-privacy fallback is never proof of private delivery.

`readYouTubePrivateReceipt` is an explicit, exported read-only probe, not wired into upload, startup or scheduling. Fixture tests require authenticated GET owned-channel evidence and exact video ID readback: returned ID and channel must match expectations, privacy must explicitly be private, upload must be processed and processing must have succeeded. Missing fields, wrong ownership/identity, public visibility, incomplete processing or API failure stay unverified. Even successful API evidence stays unverified until the owner plays the exact private video; API processing alone cannot establish playback. No automatic retries/re-uploads, live request, token access or channel confirmation was performed. Prior owner channel confirmation remains pending without a new prompt.

Facebook Page Feed text/link is supported by the platform, but the reviewed app lacks that adapter and its required grants are unverified. The app operation is not ready; this says nothing about group support. Group/Nextdoor routes remain absent.

## Compact owner-home completion

The existing owner home includes a collapsed read-only Distribution readiness section, using its existing authenticated `/api/owner-home` response and calendar brand filter. Each brand expands to platform/operation/account/status/reason and unverified grants, linking to the detailed receipts. Missing backend evidence clears the view to an honest unavailable state. No action buttons, connection flow or second scheduler were added.

Null inputs, label-only accounts, malformed/expired expiry metadata, missing grants and explicit fixture evidence are tested and never promoted to READY/live verified. Provider evidence is currently absent, so the live verification flag remains false. 71 package tests pass; targeted authenticated HTTP home/brand isolation tests and browser script syntax/diff checks pass. Existing receipt/readback limits remain unchanged. No browser visual acceptance is claimed for this incremental section.
