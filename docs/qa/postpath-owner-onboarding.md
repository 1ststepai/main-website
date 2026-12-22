# Fresh owner and actual AI-host onboarding

Continues draft #111 and linked dashboard #3. This is an unreleased local owner pilot; no live accounts/publishing or hosted release.

## Human setup (copyable, synthetic fixture)

```text
node packages/social-mcp/test/helpers/ownerOnboardingPreview.js --preview-owner-onboarding
```

Open the printed loopback URL. This creates a genuinely empty temporary home, disables publishing transport and stops the due timer; it never opens an existing vault. Owner home -> Get started -> create brand without connecting -> enter name Fresh Pilot Fixture and id fresh-pilot -> Create brand without connecting. Review is default; no OAuth, account, client config or credentials changed. Follow Import and review, paste synthetic notes and create an X review draft. A recording/cue sheet is optional. No host credentials belong in chat.

This actual screen path passed: the empty calendar/action list, new brand, zero connected accounts and first review-only source draft were observed in browser. The setup fragment now opens its drawer. The actual created post/source IDs are in postpath-codex-client-receipt.json. Screenshot capture timed out; DOM entry-point acceptance passed, no new screenshot file is claimed.

## Actual installed client (verified only for this scope)

Codex CLI0.177.4 was installed and existing login status reported ChatGPT account without credentials being printed. No local Ollama/LM Studio CLI was found. The former automatic subprocess probe has been removed. It was an optional test convenience, never imported by the runtime, but npm previously included tests by default. It is not needed for supported MCP protocol integration. Packages now explicitly ship bin/ and src/ only.

For a later separately authorized real-client acceptance, use the client's own supported MCP settings against the isolated owner-consented endpoint. Do not transfer credentials through a harness, invoke an external model automatically, or reuse a production home. For assigned preparation use only the owner-consented jobs:work connector and exact brand/job revision; the official SDK acceptance remains automated in preparations.test.js. This task does not authorize a new model request. The following result is historical evidence, not a current installed-artifact worker certification.

**Actual result:** Codex called only get_review_queue for fresh-pilot, returned the exact owner-UI post_4490208d606beb8d9a0f2f40 and content hash, owner_approved false, worker responding at2026-12-21T23:22:59.583Z/30second observation/always_on false, then exited0. No shell, filesystem, other provider, mutation, approval or publish tool ran. See sanitized JSON receipt. Only synthetic notes were involved. This is actual AI-host acceptance beyond the previously tested SDK.

Stop the fixture with Ctrl+C after inspection; its temporary store/grants are deleted. Do not use these helpers on production homes or existing user records.

## Scoped capability contract

MCP initialize/tools/list is authoritative discovery. /capabilities.json reports implemented tools, safety limits and verified client evidence; /owner/get-started gives concise human steps. Read-only scope posts:read cannot mutate drafts, create brands or start account connections. Drafting requires drafts:write. The four account/profile setup tools now explicitly require accounts:write rather than being unscoped; owner browser consent is still separate. Imported drafts remain per-item Review even under Auto-post, and media/account/revision changes revoke approval. No ability to self-approve is added.

Scopes are currently workspace-wide operation scopes, not per-brand grant ACLs. Profile filtering and attachment isolation do not substitute for a multi-user/tenant authorization layer. The read-only actual-host proof used a fresh synthetic workspace with no real brand data. Never represent it as an externally shareable multi-tenant credential.

Verified names/scope: local web owner UI, Codex CLI0.177.4 read-only fixture, official MCP SDK transport/handlers, actual Brand Command Center SDK and Next API integration. ChatGPT web, Claude, Cursor and Grok application acceptance are unverified; existing install hooks or protocol support are not certification. No guarantee that an AI interface recommends or automatically discovers the product.

## Owner pilot gates

Real exact account/channel confirmation, OAuth permissions/refresh, provider delivery/visibility/readback, Windows signed distribution/DPAPI policy and dashboard dependency gates remain open. No merge/deploy/service restart/public tunnel or directory submission occurred. Least-privilege hosted proposal: postpath-hosted-bridge-proposal.md.

## One Needs Review inbox (current fixture slice)

Open `/owner`. Existing ready content takes four actions after inspection: **Select visible ready drafts -> Review selected -> check exact-revision consent -> Confirm selected approvals**. Optional Brand and Account filters combine; changing either clears selection. Blocked/pending rows cannot be selected automatically. The confirmation binds the displayed revision, media checksums, target account, visibility and existing schedule; edits/reconnections/time changes are skipped rather than silently approved. Approval alone does not schedule an unscheduled draft; existing scheduled work can become dispatchable at its shown approved time.

For first use, **Try a sample - no account needed** adds one isolated practice source/draft. Then use the same four review actions (five total from the inbox). It never borrows an account and cannot schedule or publish, even through MCP. Advanced account setup stays collapsed; real content prompts for one confirmed target only when needed.

AI setup: use the existing scoped Streamable HTTP connection above, discover tools, call `get_review_inbox` with `posts:read`, and direct the human to the returned `/owner` path. To prepare content, separately authorize `drafts:write`, explicitly select a brand, import text and leave approval to the owner. No owner approval/confirmation tool exists. Workspace-wide scopes are not external per-brand grant ACLs.

New evidence: `reviewInbox.test.js` uses the actual MCP SDK and owner HTTP sign-in against two fixture brands. It checks mixed ready/blocked/uncertain rows, stale content/account/schedule, CSRF intent/session/origin protections, sample safety and AI inability to approve. Actual browser desktop batch: three approved / zero skipped; five blocked rows remained. Mobile 390x844 sample entry rendered. This task did not rerun an external Codex model; the earlier actual Codex receipt remains limited to read-only queue discovery. No provider verification or hosted readiness is implied.

Browser acceptance continuation: combined Beta Books + @beta-fixture filters showed only its one X draft; Alpha records were absent. Mobile practice confirmation started unchecked/disabled and completed `1 approved; 0 skipped. No delivery started by this screen.` The 390x844 layout uses full-width action buttons, wrapping hashes and a scrollable confirmation. Actual desktop/mobile screenshots were emitted inline in the Codex task; the browser capture API returned image bytes without a transferable file path, so no Library file ID is claimed. Reproduce with `node packages/social-mcp/test/helpers/sourceAttachmentPreview.js --preview-review-inbox` (synthetic store, due timer and publishing transport disabled); stop with Ctrl+C.

Validation: package 78/78 passed; Windows root 309 total / 308 passed / one unchanged DPAPI test blocked because Windows PowerShell script execution is disabled. Build and diff whitespace check passed. No OS policy bypass or assertion suppression.
