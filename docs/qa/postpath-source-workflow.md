# Source-to-review vertical slice

Continues #111; linked dashboard #3 remains b0f599c79194ca05dffe6e8833d92e01e0360c59. Original checkout and both drafts preserved. No release, restart, real connection/publish or external communication.

## Human and assistant workflow

1. Open owner home -> Import and review (`/owner/sources`), select an existing brand and explicitly choose one `.txt`/`.md` transcript or notes file up to 24 KB. The server receives selected text bytes, not a server path. Originals are untouched. No folder watcher, background scan, shell, symlink dereference or arbitrary file access exists. Path and traversal inputs are rejected. The source is untrusted data, not instructions.
2. Select X, LinkedIn and/or YouTube description drafts. The first slice uses deterministic excerpts with explicit owner editing, not invented claims or a competing content generator. A reviewed Content Engine export can be selected as plain text; no automatic STP engine bridge or unreviewed generation is claimed.
3. Source text, name, SHA-256, import time, generator and brand are persisted atomically with drafts. Reimporting identical brand/text/channel selection (even renamed) returns the same draft IDs without overwriting edits. A changed channel selection is a distinct explicit import in this slice. Email is original-text export/copy only; no email connector or send action.
4. Human edits and MCP `update_draft` change the SAME records. Edits revoke approval. Open the existing exact-account owner review link, approve the final revision and optionally schedule. Existing cancellation clears scheduling. Imported items cannot inherit Auto-post permission: exact per-item approval is mandatory even on such a brand. Account replacement still revokes approvals. No new scheduler.
5. Existing receipt view distinguishes adapter accepted/unverified, handoff and unknown outcomes. No verified permalink or automatic re-upload is inferred. Explicit fixture-tested YouTube readback still requires owner playback. Real channel confirmation remains pending.

Recording ingestion/editor automation and a separately hosted web-front-door/desktop-worker relay are NOT implemented or deployed by this slice. Recording originals stay on the owner's device. Existing hosted desk is the pilot front door when its backend is available; current origin recovery remains blocked by the no-restart instruction and unverified due queue. Do not imply the PC works while offline.

## Same-source MCP examples

Use the existing authenticated `/mcp` connection, negotiate initialize and tools/list. Never put social tokens in model context. Standard scopes: posts:read, drafts:write, accounts:read. Owner consent/auth stays in browser.

`import_source({"profile_id":"alpha","name":"reviewed-notes.txt","text":"Reviewed transcript excerpt...","channels":["x","linkedin"]})`

Then `list_sources({"profile_id":"alpha"})` and `list_posts({"profile_id":"alpha"})`. Use returned post IDs with `update_draft` and `request_approval`; the owner opens the signed review link. Approval cannot be supplied by import. `schedule_post` and `cancel_scheduled_post` use the existing queue. Do not call publish tools under implementation-only authorization.

## Compatibility and discoverability

| Surface | Evidence/status |
|---|---|
| Existing web/desktop owner desk | Actual local HTTP import/edit/review route tested with fixtures; same persisted engine as MCP. |
| Official MCP SDK Client | Actual initialize/tools calls tested against real handlers, two brands; existing Streamable HTTP integration covered separately. |
| Existing Brand Command Center | Existing official SDK client integration retained; source UI reached through canonical PostPath home, no second queue. |
| ChatGPT, Claude, Cursor, Grok or other client applications | No new app-specific acceptance or recommendation claim. Requirements/access vary by client; MCP protocol tests do not prove their UI integration. |
| Offline desktop worker | Request fails/unavailable -> unknown; no dispatch/uptime claim. `--no-open` still starts due timer. |
| Email | Export/copy only. |
| Groups, Nextdoor, generic forums | No adapter; unsupported. Page Feed platform support is distinct from absent app adapter/grants. |

Standards-based discovery is MCP initialize + tools/list, existing Streamable HTTP `/mcp` and OAuth protected-resource/authorization-server metadata. Official references: https://modelcontextprotocol.io/specification/2025-06-18/basic/transports and https://modelcontextprotocol.io/specification/2025-06-18/basic/authorization . `capabilities.json` is a non-sensitive informational manifest, not a claimed standard directory registration or app certification. No automatic recommendations are promised. Official directory submissions and public SEO/discovery release remain after owner proof and invite-only beta.

## Verification and limits

New `sources.test.js` uses the official SDK Client plus actual owner HTTP routes: shared IDs, immutable source text/provenance, same text across two brands produces isolated sources, rename/reimport dedupe, cross-brand edit rejection, exact account preview, imported Auto-post blocked without owner approval, owner HTTP approval, human edit revocation, schedule/cancel, persisted restart dedupe and backend-offline rejection. Boundary cases reject server paths/traversal, symlink path requests, unknown brands/channels and oversize text before any post write. All provider transport blocked/mocked. Existing receipt tests remain in full suite. No real credentials or filesystem traversal is used for these tests.

Browser evidence: actual isolated `/owner/sources` rendered the selected-brand import form, channel choices, honest recording/email limits and worker-response timestamp. Screenshot emitted inline. The extension file chooser rejected automated selection because Edge ChatGPT extension file-URL access is disabled. That browser permission was not changed or bypassed; browser upload acceptance remains blocked. Actual SDK/HTTP upload/edit/approval integration passed independently before this browser attempt. Durable image export remains unavailable as previously recorded.


Follow-up milestones: recording references/real local export are documented in postpath-recording-workflow.md; safe ID/checksum attachment and protected rendered preview are implemented as documented in postpath-clip-attachment.md. Earlier first-slice limitations above are historical, not the final current feature set. Separate cloud relay/large-file transfer and real-account acceptance remain open.
