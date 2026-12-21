# Fresh owner and actual AI-host onboarding

Continues draft #111 and linked dashboard #3. This is an unreleased local owner pilot; no live accounts/publishing or hosted release.

## Human setup (copyable, synthetic fixture)

```text
node packages/social-mcp/test/helpers/ownerOnboardingPreview.js --preview-owner-onboarding
```

Open the printed loopback URL. This creates a genuinely empty temporary home, disables publishing transport and stops the due timer; it never opens an existing vault. Owner home -> Get started -> create brand without connecting -> enter name Fresh Pilot Fixture and id fresh-pilot -> Create brand without connecting. Review is default; no OAuth, account, client config or credentials changed. Follow Import and review, paste synthetic notes and create an X review draft. A recording/cue sheet is optional. No host credentials belong in chat.

This actual screen path passed: the empty calendar/action list, new brand, zero connected accounts and first review-only source draft were observed in browser. The setup fragment now opens its drawer. The actual created post/source IDs are in postpath-codex-client-receipt.json. Screenshot capture timed out; DOM entry-point acceptance passed, no new screenshot file is claimed.

## Actual installed client (verified only for this scope)

Codex CLI0.177.4 was installed and existing login status reported ChatGPT account without credentials being printed. No local Ollama/LM Studio CLI was found. Using the same running owner-created fixture, in another terminal:

```text
node packages/social-mcp/test/helpers/codexReadOnlyProbe.js --probe-codex "TEMPORARY_FIXTURE_DIRECTORY_PRINTED_ABOVE"
```

The probe only accepts a canonical non-symlink temporary postpath-fresh-owner-* directory. It creates an ephemeral posts:read OAuth grant inside that synthetic store, passes the token through one environment variable (not argv/chat/config), and runs the installed Codex with --ignore-user-config, --ephemeral, read-only sandbox and the fixture MCP endpoint. No trust/approval bypass flags, API-key environment, model override, credential copying or persistent MCP installation. Normal existing app authentication is used. It bounds execution to90seconds and stops on unavailable trust/client access; do not override those gates.

**Actual result:** Codex called only get_review_queue for fresh-pilot, returned the exact owner-UI post_4490208d606beb8d9a0f2f40 and content hash, owner_approved false, worker responding at2026-12-21T23:22:59.583Z/30second observation/always_on false, then exited0. No shell, filesystem, other provider, mutation, approval or publish tool ran. See sanitized JSON receipt. Only synthetic notes were involved. This is actual AI-host acceptance beyond the previously tested SDK.

Stop the fixture with Ctrl+C after inspection; its temporary store/grants are deleted. Do not use these helpers on production homes or existing user records.

## Scoped capability contract

MCP initialize/tools/list is authoritative discovery. /capabilities.json reports implemented tools, safety limits and verified client evidence; /owner/get-started gives concise human steps. Read-only scope posts:read cannot mutate drafts, create brands or start account connections. Drafting requires drafts:write. The four account/profile setup tools now explicitly require accounts:write rather than being unscoped; owner browser consent is still separate. Imported drafts remain per-item Review even under Auto-post, and media/account/revision changes revoke approval. No ability to self-approve is added.

Scopes are currently workspace-wide operation scopes, not per-brand grant ACLs. Profile filtering and attachment isolation do not substitute for a multi-user/tenant authorization layer. The read-only actual-host proof used a fresh synthetic workspace with no real brand data. Never represent it as an externally shareable multi-tenant credential.

Verified names/scope: local web owner UI, Codex CLI0.177.4 read-only fixture, official MCP SDK transport/handlers, actual Brand Command Center SDK and Next API integration. ChatGPT web, Claude, Cursor and Grok application acceptance are unverified; existing install hooks or protocol support are not certification. No guarantee that an AI interface recommends or automatically discovers the product.

## Owner pilot gates

Real exact account/channel confirmation, OAuth permissions/refresh, provider delivery/visibility/readback, Windows signed distribution/DPAPI policy and dashboard dependency gates remain open. No merge/deploy/service restart/public tunnel or directory submission occurred. Least-privilege hosted proposal: postpath-hosted-bridge-proposal.md.
