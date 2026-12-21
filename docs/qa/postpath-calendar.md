# PostPath calendar integration evidence

Date: 2026-12-21. Owner: Codex integration owner. Branch: `codex/postpath-schedule-calendar`. Base: `07e20616793fb857aa26b27aa5cf2a46d2e229b6` (merged #109). Local release candidate only.

## Verified handoff and preserved work

- Running checkout: `C:/postpath-mcp/main-website`, main `f502004` (#104). Only untracked `packages/social-mcp/postpath-mcplogspostpath.log`; left untouched. Implementation is in `C:/Users/evanp/Documents/Codex/postpath-finalize`.
- Read the authorized GrokBot **Marketing Desk** UI. Dec 19 7:46 PM history claims six migrated profiles and 32 drafts at `postpath-mcp.1ststep.ai`, with zero duplicates and nothing scheduled/published then. Dec 19 8:50 PM explicitly identifies that hosted URL as the actual desk app and `postpath.dev` as marketing. Dec 20 7:59 AM says OAuth refresh could not be confirmed; latest Dec 20 10:47 AM task is obtaining Meta/YouTube account mapping links. These are historical claims, not a production data audit.
- No dedicated exported PostPath engineering handoff was found in the inspected project/export locations. The repository's `SOCIAL_OWNER_HANDOFF.md` is an older Oct 26 STP handoff and was not treated as current authority. No existing vault, cookie or credential file contents were inspected or printed. No messages were sent through GrokBot.
- Current GitHub main includes #100/#101/#104 and marketing through #109. Older #51/#53 and the still-open #99 analytics draft were not merged, duplicated, or adopted as the baseline. No active checkout was changed.

## Implemented behavior

- Existing desktop Scheduled section now appears before the long connection status list and contains a seven-day week view; below 850px it becomes a compact agenda. Default view is the current week's upcoming entries; counts show upcoming entries across all weeks, with week navigation and an Upcoming reset.
- Combinable brand/platform/current account selectors use real persisted schedules. Same-network accounts remain distinct by brand, label and platform account identifier. Local date/time and IANA timezone are visible. Overlapping entries are separate cards.
- A read-only dialog displays content, current target account, privacy, exact schedule and readiness, with a link to the existing owner approvals inbox. No approval or publish action was added to the calendar. Existing cancellation management remains available and refreshes the calendar immediately.
- Only `scheduled` records with valid timestamps and a profile in this workspace appear. Draft, failed, cancelled, publishing, handed-off and published records are excluded even if they contain an old scheduled timestamp. Missing connections are labeled; another brand's connection is never substituted.
- `GET /api/schedule` and the legacy status read require an owner session when hosted or PIN-protected. Unauthenticated reads return 401 with no schedule; the UI links to existing owner sign-in. Cancellation requires an owner and same-origin browser request. Responses use `no-store`; schedule DTOs exclude credentials and media paths.
- Fixed terminal-state rescheduling/review, approval bound before final scheduling time, and the desktop timer's missing Review approval gate. The due checker now follows the same approval requirement as MCP. Rescheduling voids approval as before. Auto-post is labeled separately from per-post approval.
- Connection status now scopes its account lookup to the chosen profile instead of collapsing all brands by platform.

## Test evidence

- `npm --prefix packages/social-mcp test`: **65 passed, 0 failed** on final functional code.
- New `test/scheduleCalendar.test.js`: owner sign-in through the real HTTP entry, denied anonymous reads/cancel, persisted reload, two brands, two Instagram accounts plus YouTube, overlapping times, combined filters, cross-brand exclusion, unmapped target, approval/Auto-post labels, reschedule, cancellation, invalid data, terminal statuses and due-loop approval enforcement. All social transport is mocked/blocked.
- Root `npm test`: **293 tests, 291 passed, 2 failed**. Remaining failures are pre-existing Windows issues in unchanged files: `test/brandLogo.test.js:39` converts a file URL pathname to `C:/C:/...`; `test/desktopDevice.test.js:74` cannot run `desktop/credential.ps1` because Windows execution policy disables scripts. No OS policy, signing or security checks were bypassed. Therefore `npm run check` is not a full PASS on this PC.
- `npm run build`: **passed**, Vite 6.4.5; existing large chunk warning.
- `git diff --check`: passed.
- `npm audit`: existing **critical Vite network-exposed dev-server RCE** and moderate semver ReDoS. Lockfiles/dependencies unchanged. CI's audit gate remains a release blocker.

## Actual browser checks

Used the actual desk `/` served by `node packages/social-mcp/test/helpers/schedulePreview.js --preview-calendar` at `http://127.0.0.1:48461/`. The helper creates disposable storage, rejects outgoing publisher fetches and stops the due loop. It never opens the real vault or connects a real account.

- Three overlapping fixture schedules initially rendered across Alpha Studio and Beta Books, with two distinct Facebook Page accounts and one Instagram account.
- Alpha Studio + facebook yielded only the studio-tour entry; All brands + Beta Books Page yielded only Summer reading list. Next week yielded a correct empty state and count of future matches.
- Clicking the studio-tour card opened correct content, target, privacy, date/time and America/New_York timezone.
- Existing Manage scheduled posts > Cancel on the Beta fixture removed it from the calendar immediately; remaining count was two, and cancelled content did not return during refresh.
- Desktop 1440x1000: seven columns. Mobile 390x844: one-column agenda, document width 390px (no horizontal overflow). Screenshots captured inline in this task's browser evidence. Browser console: no errors.
- The account status header and connections were scoped to Alpha Studio after refresh. Production OAuth and account links were not exercised.

## Remaining release gates

- No merge, deployment, production restart, credential changes, live publishing or payments performed.
- Real install/first run and Windows DPAPI/signing cannot be declared verified while script execution is blocked. Do not bypass that protection.
- Real Meta/Google account mapping, OAuth refresh and platform outcomes still need a separately authorized owner-led check. Historical draft/account claims were not read from the production vault.
- One current connection per brand/platform is the existing store contract. This change distinguishes same-network accounts across brands; it does not add multiple accounts inside one brand/platform. Calendar target is explicitly the current connection, not a historical immutable account snapshot.
- No independent release sign-off or production claim. Resolve audit/test blockers and review the draft before requesting a live release approval.


## Follow-up: compatible dependency fixes and Windows triage

Continuation on the same draft #111 from `b51adc4a0b5faee5e97fa7730075e097c9d26d0a` after CI failed its audit gate.

- Root lockfile updates: Vite **6.4.5 -> 6.4.6**, semver **6.3.1 -> 6.3.2**. Both remain within the existing package ranges; no major/toolchain migration or manifest change.
- Runtime lockfile updates: `@hono/node-server` **2.1.5 -> 2.1.13**, `hono` **4.13.14 -> 4.13.27**, `cross-spawn` **7.0.6 -> 7.1.2**. These remain within the existing MCP SDK dependency ranges and Node requirements. npm also synchronized the already-existing `postpath` bin alias into the lockfile root entry; the manifest was not changed.
- After updates, both root `npm audit --audit-level=high` and `npm --prefix packages/social-mcp audit --audit-level=high` report **0 vulnerabilities**. No ignores, thresholds, gates or tests were weakened. No vulnerability was reproduced.
- Fixed the existing Windows test bug in `test/brandLogo.test.js`: convert the file URL with Node's `fileURLToPath` instead of passing `.pathname` to filesystem APIs. Main contains the same malformed pathname use; this was a pre-existing test portability defect, not a calendar regression. The existing logo assertions were retained and now pass on Windows.
- Root `npm test` after the fix: **293 tests / 292 passed / 1 failed**. Only `desktopDevice.test.js:74` remains blocked. `npm run check` stops there, so its package/build stages were run separately: **65/65 PostPath tests pass**, **Vite 6.4.6 build passes**, `git diff --check` passes.
- DPAPI triage: neither `desktop/credential.ps1` nor its test differs from main. The actual child `powershell.exe -NoProfile -NonInteractive` reports **Restricted** with all policy scopes undefined and refuses `-File desktop/credential.ps1` before the DPAPI code runs. The outer shell reports LocalMachine RemoteSigned, so an unrestricted real-user Windows baseline is not established here. This is an execution-context/policy blocker, not evidence of a cryptography or credential-storage failure. No ExecutionPolicy override, unblocking, signing change, command-string substitution, test skip or policy bypass was used.
- Refreshed the fixture desk after runtime updates; the actual page rendered three overlapping entries, two brands, two distinct Facebook accounts plus Instagram. A fresh fixture-only PNG was captured and emitted inline to the task's tool output. A durable file export could not be completed: local Paint/Notepad launch attempts failed, and browser policy rejected data-URL navigation. That rejected action was not retried or bypassed. No shareable file URL is claimed.
- The original running checkout remains at `f502004b6020b92e6d0c358217f02cfe18bd701f` with its original untracked log. No merge, deployment, production restart, credentials or live publishing changed.
