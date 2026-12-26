# Architecture Decision Log

## 2026-12-26: PostPath Phase 0 P0 fixes

- **Owner / status:** Requested by Evan. Local implementation on `cursor/postpath-phase0-p0-fixes-d41d`. No merge and no public deploy.
- **Decision:** Live Studio stays behind `POSTPATH_LIVE_STUDIO_ENABLED` (off unless `"true"` or `"1"`). While off, nav links are hidden and `/live`, `/workspace/live`, and `/api/live/*` return a coming-soon 503. Live Studio FFmpeg/RTMP process and stdio streams always get `error` handlers so a closed destination cannot crash Node. X is permanently removed from Live Studio destinations. Desk shutdown drains in-flight publishes, closes idle HTTP connections immediately, and closes remaining connections after the drain so keep-alive sockets cannot hang systemd. Live Studio's signal handler never calls `process.exit` ahead of `desk.stop()`. Approve All approves only drafts whose `content_hash` still matches the page-load hash; mid-session edits are held and the owner is sent back to `/owner` with a review banner. On viewports `<= 480px`, This week's goals starts collapsed as a one-line summary so Approve All stays reachable. Audio inspection fingerprints the first 60 seconds of mono 8 kHz PCM so 15–60 minute videos are not falsely marked `broken_audio`.
- **Why:** Phase 0 production needed Live Studio gated, crash-safe, and without X; deploys were hanging or cutting off publishes; Approve All was auto-approving unseen edits; weekly goals were covering Approve All on 375×667; and long videos overflowed ffmpeg's audio buffer.
- **Affected systems:** `packages/social-mcp` Live Studio, desk shutdown, Approve All, owner queue weekly goals, and upload audio inspection.
- **Supersedes:** The 2026-12-26 stale-approval decision that Approve All used each draft's latest version. Evan's Phase 0 decision holds unseen mid-session edits instead.
- **Rollback:** Revert the PR commits. Re-enable Live Studio only by setting `POSTPATH_LIVE_STUDIO_ENABLED=true`.

## 2026-12-26: PostPath live connection verification

- **Owner / status:** Requested for Evan's review. Local implementation on `cursor/live-connection-verify-f3e0`. No merge and no public deploy.
- **Decision:** PostPath pings each connected Facebook, Instagram, YouTube, LinkedIn, Pinterest, and TikTok account with a read-only live request. Auth, revoked, expired, permission, checkpoint, and suspension failures flip the row to `needs_reconnect`, store a plain-English `last_verify_error`, and fire the existing reconnect notice. A 5xx, 429, timeout, or network blip records `last_verify_warning` and leaves status unchanged. The Accounts page shows `Live · checked 4m ago` or `Not checked yet`, plus a Verify all connections button. `/owner/accounts/verify-all` and `/api/accounts/verify` run the same check. A 6-hour background interval uses `unref()` and is cleared on shutdown. YouTube verification stays workspace-internal and hidden from external MCP.
- **Why:** Stored tokens can die from a password change, revoked grant, or Meta checkpoint before a scheduled post fails. Owners need a live freshness check that does not false-alarm on temporary platform outages.
- **Affected systems:** `packages/social-mcp` account health probes, connection records, Accounts Hub, owner Accounts routes, owner API, desk shutdown, and YouTube MCP gating.
- **Rollback:** Revert the PR commits.

## 2026-12-26: PostPath weekly goals progress on the owner queue

- **Owner / status:** Requested by Evan. Local implementation on `cursor/weekly-goals-progress-363e`. No merge and no public deploy.
- **Decision:** After approvals, the owner queue shows a compact This week's goals card. Weekly targets default from platform-tuned Smart Cadence goals (Instagram 7, Facebook 7, YouTube 3, LinkedIn 5, Pinterest 10, X 14, TikTok 5) and honor an optional `weekly` override already stored on brand cadence. The week is Monday 00:00 through Sunday 23:59 in the brand/workspace time zone. Published live posts and approved scheduled posts count; TikTok inbox handoffs do not. The owner snapshot and read-only MCP tool `get_weekly_goals` expose the same report. External MCP callers still cannot see YouTube goals.
- **Why:** Evan needs to see which weekly posting goals were hit and which platforms are still short immediately after Approve All, and connected agents need the same gap list so they draft only what is missing.
- **Affected systems:** `packages/social-mcp` weekly goals helper, owner queue, `/api/status` snapshot, MCP tools, and YouTube web-only gating.
- **Rollback:** Revert the PR commits.

## 2026-12-26: Stale approval links refresh to the latest draft instead of dead-ending

- **Owner / status:** Requested for Evan's review. Local implementation on `cursor/stale-draft-approval-0a24`. No merge and no public deploy.
- **Decision:** A signed, unexpired approval token still identifies the draft after an in-place caption or media update. GET `/approve/:token` shows the latest draft and never approves. A signed-in Owner or Approver who taps Approve on a Queue card that already shows the latest `content_hash` can approve that version. A stale card refreshes in place with **Updated to latest — tap Approve**. Approve all approves waiting non-YouTube drafts at their latest version, shows a full-screen overlay with the official PostPath mark while the batch runs, then `303`s back to `/owner` with a green banner for the approved count and how many posts landed in open cadence windows. Message pages keep a tappable Back to Queue button on mobile. Repeat Approve, Approve All, and `/approve/:token` submits for a post that is already approved, scheduled, publishing, or published are idempotent no-ops that redirect back to `/owner` without publishing or re-slotting again. Save still refuses to overwrite a newer version. Token signatures, expiry, RBAC, YouTube individual approval, and Smart Cadence stay in force.
- **Why:** AI or teammate edits were changing `content_hash` and leaving people on a blocking "draft changed" error from an old link or an Approval Queue tab that loaded before the update.
- **Affected systems:** `packages/social-mcp` approval pages, queue cards, approve-all, and approval-link renewal.
- **Rollback:** Revert the PR commits.

## 2026-12-26: PostPath upload inspection, platform compliance, and publish reliability

- **Owner / status:** Requested by Evan. Local implementation on `cursor/upload-inspect-compliance-a42b`. No merge and no public deploy.
- **Decision:** Every uploaded image or video is hashed and, when ffprobe/ffmpeg are present, measured for size, length, and an audio fingerprint. Upload and draft responses warn about duplicate files, reused background music, silent video audio, and off-spec ratios or lengths. Draft create, update, score, and the web composer return plain `compliance_issues` and `fix_hints`, plus a safe Auto-format action. The desk drains in-flight publishes on shutdown, Meta `delivery_uncertain` posts are reconciled against recent live media, expiring Meta/LinkedIn/Google logins show a Reconnect banner and problem email, and new brands default to the browser time zone.
- **Why:** Reused files and music were slipping through without labels, platform rules were scattered, and deploy restarts could leave Instagram posts in `delivery_uncertain`.
- **Affected systems:** `packages/social-mcp` media upload, drafts, composer, Accounts Hub, notifications, desk shutdown, and Meta delivery checks.
- **Rollback:** Revert the PR commits.

## 2026-12-26: PostPath public roadmap is a compact Linear-style changelog

- **Owner / status:** Model Council redesign requested for Evan's review. Local implementation on `cursor/postpath-roadmap-redesign-0d4f`. No merge and no public deploy.
- **Decision:** Rebuild `/roadmap` as a compact, left-aligned product changelog. The page title comes from `hero.title`. Live, Next, Updates, and Later stay as jump links and also filter sections. A slim Room 1–5 rail jumps to live publishing or later rooms, with a pulse on Room 1. The live panel includes one lightweight 1-tap Approve demo. Recently shipped uses an expandable timeline. Fake CSS mockups, leftover `postpath.css` `.roadmap-*` rules, and repeated Live Now badges stay removed. Preview stays blue, platform approvals stay amber, and later rooms stay gray. LinkedIn, TikTok Direct Post, and Pinterest keep honest not-live copy. The footer keeps `Pancis Financial Consulting LLC d/b/a PostPath`.
- **Why:** The previous roadmap shoved the desktop headline off the shared left edge, hid live features below a tall hero, and used blank mockup panels that made the page hard to scan. Evan then asked the cleaned page to feel alive without adding heavy assets or bringing the fake wireframes back.
- **Affected systems:** `postpath/roadmap.json`, `scripts/postpath-roadmap.mjs`, `postpath/roadmap.css`, `postpath/roadmap.js`, `postpath/postpath.css`, generated `/roadmap` HTML and JSON.
- **Rollback:** Revert the PR commits.

## 2026-12-26: PostPath smart cadence, queue re-spacing, and connected-AI escalation

- **Owner / status:** Requested by Evan. Local implementation on `cursor/smart-cadence-respace-a671`. No merge and no public deploy.
- **Decision:** Each brand gets platform cadence defaults (Instagram/Facebook 2 per day and 6 hours apart, LinkedIn/YouTube 1 per day and 18 hours apart, TikTok 2 per day and 4 hours apart, Pinterest/X 4 per day and 2 hours apart). Approvals and schedules auto-slot into the next open window unless `allow_cadence_override` is set. The Re-space Queue button and workspace banner appear only when a scheduled queue actually conflicts. If a conflict sits unresolved for 60 minutes, PostPath emits `queue_cadence_conflict` when a workspace webhook is configured and surfaces a `respace_queue` action in MCP `status`.
- **Why:** Batch approval and same-hour scheduling could flood a feed. The queue UI should stay quiet until a real spacing problem exists, and a connected AI should be able to fix a stale conflict.
- **Affected systems:** `packages/social-mcp` cadence, schedule guard, queue, calendar, brand settings, MCP tools, and workspace webhooks.
- **Rollback:** Revert the PR commits.

## 2026-12-26: PostPath Help Center uses one JSON knowledge base

- **Owner / status:** Requested by Evan. Local implementation on `cursor/postpath-help-center-1411`. No merge and no public deploy.
- **Decision:** Add `/help` as a searchable PostPath Help Center. Articles live in `postpath/help-articles.json` with `id`, `category`, `title`, `keywords`, `summary`, and `answer` so the page and a later support chatbot share one source. Hash links such as `#connect-instagram` open the matching card. Footer and Guide link to Help. Top nav stays unchanged. Platform copy stays honest: TikTok Direct Post, LinkedIn Company Pages, and Pinterest Trial Access are not live.
- **Why:** Support answers were split across Guide, Pricing, and the workspace. Failed-post recovery needs a stable public URL for the exact fix.
- **Affected systems:** `postpath/` marketing site, sitemap, host rewrites, shared footer.
- **Rollback:** Revert the PR commits.

## 2026-12-26: PostPath send-back, duplicate checks, and draft fix hints

- **Owner / status:** Requested by Evan. Local implementation on `cursor/postpath-reject-dedupe-stats-2db3`. No merge and no public deploy.
- **Decision:** Owners and Approvers can send unapproved drafts and already-scheduled posts back to the drafting AI with one-tap reason chips and an optional free-text note. Rejected posts leave the schedule immediately, keep `approval.status = "rejected"`, and show up in `list_posts` with `drafted_by`, `approval.reason`, and `approval.note` / `feedback_note`. Draft create, update, schedule, publish, and `score_draft` refuse near-duplicate captions or reused media unless the caller passes `allow_duplicate`. Music-track reuse and close hooks return concrete `fix_hints` and Brand Memory `reuse_notes` before the owner reviews. The public live-stats viral note now distinguishes zero opt-in from opted-in workspaces with no viral posts yet. The default MCP surface adds `score_draft` and is 25 tools.
- **Why:** Evan asked for a safer reject path, fewer accidental duplicate queue items, earlier AI direction on weak or repetitive drafts, and an honest viral-stats sub-label.
- **Affected systems:** `packages/social-mcp` approval, queue, calendar, composer, MCP tools, Brand Memory, and `postpath.dev` live stats.
- **Rollback:** Revert the PR commits.

## 2026-12-26: PostPath homepage FAQ is compact with a crawlable see-all disclosure

- **Owner / status:** Requested by Evan. Local implementation on `cursor/postpath-faq-collapse-785f`. No merge and no public deploy.
- **Decision:** The PostPath FAQ shows the first category (4 questions) by default. A native `<details>` control labeled “View all 14 questions” reveals the remaining categories. All 14 questions and answers stay in the rendered HTML, and the existing `FAQPage` JSON-LD stays unchanged.
- **Why:** The stacked 5-category FAQ was too long to scan. Compact default height still has to keep Google and AI-search indexing of every Q&A.
- **Affected systems:** `src/partials/postpath-faq.html`, PostPath homepage and developers FAQ, `postpath/postpath.css`, `postpath/postpath.js`.
- **Rollback:** Revert the PR commits.

## 2026-12-26: PostPath failed-post recovery and not-live platform guard

- **Owner / status:** Requested by Evan. Local implementation on `cursor/postpath-failed-post-recovery-1de0`. No merge and no public deploy.
- **Decision:** PostPath keeps one publish-readiness check for every queue, schedule, approve, retry, and publish path. TikTok stays visible but cannot take posts until `TIKTOK_DIRECT_POST_APPROVED=true`. Failed posts show a plain-language recovery card with a next step, and TikTok-not-live failures offer Move to Drafts and Copy Text instead of Retry.
- **Why:** Users asked failed posts to explain how to fix them, and asked PostPath to stop sending posts to TikTok while Direct Post is still waiting on app review.
- **Affected systems:** `packages/social-mcp` engine, composer, CSV import, queue, Command Center, and recovery APIs.
- **Rollback:** Revert the PR commits.

## 2026-12-26: PostPath live automated-posts chart and opt-in viral milestones

- **Owner / status:** Requested by Evan. Implemented on `cursor/live-viral-milestones-chart-8619`. No merge and no public deploy.
- **Decision:** PostPath publishes a read-only `GET /api/public/live-stats` aggregate of real automated posts, a 30-day daily series, opted-in workspace count, and viral milestones. Viral counts include only Facebook and Instagram posts from workspaces that turned on `share_public_viral_stats` (default off). A post counts as viral at 10,000+ views or reach, or 10x that channel's usual views once three other measured posts exist. YouTube is excluded from viral aggregation under Google YouTube API Services policy III.E.4. The public homepage chart reads that endpoint and never invents fallback numbers.
- **Why:** Evan asked for a live public chart of automated posts and optional viral milestones, with privacy-safe opt-in and honest zeros.
- **Affected systems:** `packages/social-mcp` workspace settings, public stats endpoint, `postpath/` homepage and privacy page.
- **Rollback:** Revert the PR commits. The SQLite setting can remain unused.

## 2026-12-26: PostPath desktop workspace header and anchored account menu

- **Owner / status:** Requested desktop chrome fix after PR #183. Implementation on `cursor/postpath-desktop-nav-9ec7`. No merge and no public deploy.
- **Decision:** Desktop workspace chrome uses a single-row utility bar and an underline tab row. Plan and credits share one pill that opens Billing. Live Studio joins the desktop tabs. Setup, Guide, Settings, Team, and Billing stay in the account menu, so the extra `...` overflow is gone. The account menu is wrapped in a `position: relative` anchor and no longer uses `display: contents`, so the dropdown opens under the account button. The Light / Dark / System control uses three equal columns inside a 288px card. Phone navigation from PR #183 stays the five-tab bar plus modal More sheet.
- **Why:** On wide desktops the account menu opened against the viewport edge, System clipped inside the theme switcher, and the header controls wrapped into a second row.
- **Affected systems:** `packages/social-mcp` workspace pages, CSS, and navigation tests.
- **Rollback:** Revert the PR commits.

## 2026-12-26: PostPath public roadmap and homepage visual overhaul

- **Owner / status:** Model Council consensus, implemented on `cursor/postpath-visual-overhaul-8c11`. No merge and no public deploy.
- **Decision:** Rebuild `/roadmap` as a short visual changelog from `postpath/roadmap.json` and `scripts/postpath-roadmap.mjs`. Command Center, AI credits/BYOK, and Accounts Hub stay Live Now. Evergreen Vault/CSV and Live Studio stay Shipping Next until the Linode workspace deploy. TikTok Direct Post, LinkedIn, and Pinterest stay In Review or coming soon. Outlier Radar and hosted watch pages stay off the page. Homepage removes the hero pill, adds the Claude logo, and keeps PR #181 YouTube approval sentences verbatim.
- **Why:** The shipped grid collapsed into slivers, the roadmap repeated too much copy, and public pages still mixed 1stStep.ai publisher branding into PostPath.
- **Affected systems:** `postpath/` marketing pages, roadmap generator, FAQ partial, llms files, OG image, discovery publisher metadata.
- **Rollback:** Revert the PR commits.

## 2026-12-26: PostPath workspace chrome is standalone PostPath with a native mobile More sheet

- **Owner / status:** Council mobile UI/UX spec requested for implementation. Local implementation on `cursor/postpath-mobile-ui-redesign-1b38`. No merge and no public deploy.
- **Decision:** The signed-in PostPath workspace header, sign-in, compose/review, client pages, and footer use standalone **PostPath** with no `by 1stStep.ai` byline. Phone navigation keeps five bottom tabs and opens More as a modal `<dialog>` outside the tab bar. Email, MCP product-title, and launcher strings stay `PostPath by 1stStep.ai`.
- **Why:** The workspace should read as the same standalone PostPath product as the marketing lockup, and the old More sheet inherited tab-bar link styles because it lived inside `<nav class="phone-nav">`.
- **Affected systems:** `packages/social-mcp` workspace pages, CSS, and phone navigation.
- **Supersedes:** Desk lockup byline from “PostPath marketing lockup is standalone PostPath,” which left desk naming unchanged.
- **Rollback:** Revert the PR commits.

## 2026-12-26: PostPath legal hardening for AI credits, checkout, and copyright

- **Owner / status:** Model Council Legal Audit requested. Implementation on `cursor/postpath-legal-hardening-4c3f`. No merge and no public deploy.
- **Decision:** PostPath `/terms` and `/privacy` stay standalone PostPath pages and keep `Pancis Financial Consulting LLC d/b/a PostPath`. Terms add AI credit, top-up, BYOK, and AI-output clauses; an AS IS / AS AVAILABLE warranty disclaimer; indemnification for every user; current-paid-billing-period cancellation wording; live-streaming and recording-consent duties; and a DMCA notice, counter-notice, and repeat-infringer policy. Privacy adds AI provider prompt processing and Live Studio session-data disclosures. Workspace checkout, AI-key, top-up, and CSV panels show the matching plain-English micro-disclosures. PR #181 YouTube web-only, human-approval, and MCP-exclusion copy stays verbatim. Live Studio application files stay out of this change.
- **Why:** Buyers need the credit, key, checkout, copyright, and live-recording rules in the same plain language as the rest of PostPath before they pay or import content.
- **Affected systems:** `postpath/terms/index.html`, `postpath/privacy/index.html`, `packages/social-mcp` workspace settings, billing checkout, and CSV import copy.
- **Rollback:** Revert the PR commits.

## 2026-12-26: PostPath Live Studio generic v1

- **Owner / status:** Requested by Evan. Local implementation on `cursor/postpath-live-studio-b19a`. No merge and no public deploy.
- **Decision:** PostPath Live Studio lives at `/workspace/live` and is reached from the More menu so the five-tab desk bar stays intact. The browser records H.264/AAC fragmented MP4, and the 1-vCPU FFmpeg relay stream-copies that input (`-c copy`) to at most four encrypted RTMP/RTMPS destinations. Each live output uses `-bsf:v h264_mp4toannexb`, `-tag:v 0`, and FLV flags because this FFmpeg build rejects MP4 `avc1` tags on FLV, and the tee muxer does not apply that bitstream filter. The local recording stays a plain MP4 copy. If every destination fails, the broadcast status becomes `error` instead of staying `Live`. WebSocket ingest uses the same workspace session and owner PIN checks as `/api/live/*`. Recording uploads stream to disk with a 500 MiB cap. Relay processes are tracked process-wide and stopped with SIGTERM, then SIGKILL after 3 seconds. Browsers that cannot record H.264/AAC are told to use Chrome or Edge instead of triggering server transcoding. Stream keys are encrypted with the existing vault helper and returned only as last-4 masks. Named studio presets are generic per brand; `swing-trade-pros` receives one idempotent seeded preset. Ended broadcasts create Approval Queue review drafts only, and TikTok clips stay in Drafts / Inbox. YouTube Live stays pasted-RTMP and strictly human-initiated in the signed-in browser studio: MCP Live Studio tools never list YouTube destinations or broadcasts, never start or end a YouTube Live broadcast, never create or auto-schedule a YouTube clip, and never return YouTube clip draft IDs. Post-stream YouTube drafts always require owner approval, even on Auto-post brands.
- **Why:** Brands need a $0-fixed-cost, watermark-free browser studio on the existing VPS, plus post-stream clips that still wait for human approval.
- **Affected systems:** `packages/social-mcp` desk, SQLite vault, MCP tools, PostPath discovery docs.
- **Rollback:** Revert the PR commits.

## 2026-12-26: PostPath Evergreen Auto-Recycle Vault and Bulk CSV Import

- **Owner / status:** Evan approved building the Zero-AI Fallback Stack. Local implementation on `cursor/postpath-evergreen-csv-feed`. No merge and no public deploy.
- **Decision:** PostPath stores Evergreen items in SQLite per tenant, brand, and platform, with optional hook variations and a 30-day default cooldown. Cadence gaps can be filled from the vault with spaced peak slots. Recycled posts stay in Review unless Auto-post is on and the quality score is 90 or higher. Bulk CSV import previews scores and saves Review drafts only. MCP tools `save_evergreen`, `list_evergreen`, and `recycle_evergreen` join the default surface.
- **Why:** Brands should keep a posting cadence even when every external AI subscription is exhausted.
- **Affected systems:** `packages/social-mcp` vault, scheduler, composer, MCP tools, `postpath/roadmap.json`.
- **Rollback:** Revert the PR commits.

## 2026-12-26: PostPath homepage uses a trim Live Activity strip

- **Owner / status:** Evan changed the public proof decision. Local implementation on `cursor/proof-ledger-redesign-3f67`. No merge and no public deploy.
- **Decision:** Remove the bulky dogfood ledger from postpath.dev marketing pages and unlink `/proof` from nav and footer. The homepage shows a compact Live Activity strip of up to 4 micro-cards from `/public/proof`: platform icon and live dot, `Published via PostPath`, score, and relative time, plus an average-score pill. The strip stays hidden when the feed is empty or unreachable. `/proof` stays available as a slim unlinked live-check page. Marketing titles and homepage JSON-LD use standalone `PostPath`. The footer keeps `Pancis Financial Consulting LLC d/b/a PostPath`.
- **Why:** The ledger was too bulky for the public site. A small live pulse is enough.
- **Affected systems:** `postpath/` marketing pages, `postpath/proof.js`, shared footer, legal page titles, homepage JSON-LD.
- **Supersedes:** The public card-ledger presentation from “PostPath public proof ledger shows posts, not paperwork.” The `/public/proof` API remains.
- **Rollback:** Revert the PR commits.

## 2026-12-26: PostPath marketing lockup is standalone PostPath

- **Owner / status:** Evan confirmed YES. Local implementation on `cursor/proof-ledger-redesign-3f67`. No merge and no public deploy.
- **Decision:** Remove `by 1stStep.ai` from the PostPath header and footer logo on postpath.dev marketing pages, including `/`, `/proof`, `/roadmap`, and the shared legal/site chrome. Also remove the outlined byline from `public/assets/postpath/postpath-lockup.svg` so the master lockup reads as PostPath only. Keep `Pancis Financial Consulting LLC d/b/a PostPath` in the footer. Desk, email, and MCP product-title strings are unchanged.
- **Why:** postpath.dev should read as a standalone PostPath product. This updates the 2026-10-27 “PostPath by 1stStep.ai” naming decision for the public marketing lockup only.
- **Affected systems:** `postpath/` marketing pages, shared PostPath header/footer partials, `public/assets/postpath/postpath-lockup.svg`, `docs/POSTPATH_BRAND.md`.
- **Supersedes:** Marketing-lockup byline from “Product name is PostPath by 1stStep.ai” (2026-10-27). Product/desk naming is otherwise unchanged.
- **Rollback:** Revert the PR commits.

## 2026-12-26: PostPath public proof ledger shows posts, not paperwork

- **Owner / status:** Council design spec requested for implementation. Local implementation on `cursor/proof-ledger-redesign-3f67`. No merge and no public deploy.
- **Decision:** The public proof ledger on postpath.dev shows visual post cards. `/public/proof` adds whole-word `title`, `short_title` (max 32), a 0–100 `quality_score`, `avg_quality_score`, and `preview_url` only for posts already on the dogfood ledger. Preview images are served from `GET /public/proof/preview/:token` and never for customer posts. Cards omit dates and outbound “See it on…” links; those details open in a dialog with a `Recorded by PostPath` badge and the post score. The homepage “Run on PostPath” section keeps the 3 newest cards. `/proof` adds honest recent-post counts, platform filters, the average score, and a collapsed “What we check” note.
- **Why:** The previous ledger listed truncated captions, timestamps, and outbound links, which hid the posts themselves.
- **Affected systems:** `packages/social-mcp` public proof, `postpath.dev` homepage and `/proof`.
- **Rollback:** Revert the PR commits.
- **Note:** This council ledger replaces the earlier compact proof-card pass from “PostPath workspace nav, schedule spacing, scorer floor, and proof cards.”

## 2026-12-26: YouTube stays in the PostPath workspace and always needs human approval

- **Owner / status:** Requested to satisfy Google third-party data safety policies III.I.15, III.I.2, III.C.3, and III.E.3.d. Local implementation on `cursor/youtube-oauth-policy-8323`. No merge and no public deploy.
- **Decision:** MCP, full MCP, and other assistant surfaces enforce a shared `YOUTUBE_WEB_ONLY` policy from trusted routing, never from a caller flag. Assistants cannot read or write YouTube. The signed-in workspace at `mcp.postpath.dev` keeps connect, draft, score, cover, approve, schedule, publish, and analytics. YouTube always resolves to Review. A 90+ score or Auto-post never counts as consent. Each YouTube approval stores a web UI record, and the scheduler re-checks it before upload.
- **Why:** Outside apps must not access YouTube account data or publishing controls, and every YouTube upload needs a person's approval.
- **Affected systems:** `packages/social-mcp`, PostPath marketing, docs, guide, and privacy pages.
- **Rollback:** Revert the PR commits.

## 2026-12-26: PostPath Command Center brand cards and overview strip

- **Owner / status:** Requested by Evan. Local implementation on `cursor/command-center-cards-ee67`. No merge and no public deploy.
- **Decision:** Command Center opens with four overview stats (`Total Brands`, `Waiting Approval`, `Scheduled This Week`, `Avg Quality Score`). Each brand is a full card with a status badge, connected platform icons, a 2×2 metric grid, and one next-step action. Desktop uses an auto-fit grid with a 360px minimum card width; mobile stacks to one column. The 5-tab desktop nav and 5-item mobile bottom bar stay as shipped in PR #175. Card status, next post, and footer actions share one priority: reconnect, failed post, pending drafts or account changes, on track, then quiet. Next Post uses a local-time stamp and includes scheduled drafts waiting for approval. Workspace average quality is weighted by scored posts.
- **Why:** The previous brand rows packed name, follower counts, and badges into one line, so numbers and labels collided on desktop and mobile. After the card redesign, UTC-only next-post text, draft-only next times, and mixed approval counts still made the cards contradict each other.
- **Affected systems:** `packages/social-mcp` Command Center page, brief summary fields, desk CSS.
- **Rollback:** Revert the PR commits.

## 2026-12-26: PostPath hosted AI credits and BYOK studio

- **Owner / status:** Requested by Evan. Local implementation on `cursor/postpath-ai-credits-byok-47cc`. No merge and no public deploy.
- **Decision:** Hosted AI credits are hard-capped by plan: Free 0, Starter/trial 100, Growth 500, Agency 1,500. Copy costs 1 credit and images cost 5. BYOK keys and MCP drafting stay unlimited and spend 0 credits. Keys are encrypted with the existing vault helper and returned only as masked last-4. Monthly allowance is spent before non-expiring bonus credits. Failed hosted calls refund. Optional `$15 / 250` packs wire through `POSTPATH_STRIPE_CREDIT_PACK_PRICE_ID` and `checkout.session.completed`.
- **Why:** Hosted generation must never overrun the monthly cap or lose money, while Free workspaces keep zero-cost Canvas, CSV, MCP, and BYOK paths.
- **Affected systems:** `packages/social-mcp` SQLite vault, desk REST/UI, MCP tools, Stripe webhook.
- **Rollback:** Revert the PR commits.

## 2026-12-26: PostPath workspace nav, schedule spacing, scorer floor, and proof cards

- **Owner / status:** Requested by Evan. Merged on main in `#175`. The desk, scheduling, and scorer parts remain. The public proof-card pass is superseded by the council ledger redesign above.
- **Decision:** The desk header keeps every existing `?tab=` route and alias. Desktop primary nav is Command Center, Calendar, Approvals, Accounts, and Connect AI, with Get Started, Socials, Billing, and Settings in a More menu. Mobile uses a compact top bar and a 5-item bottom bar. Same-brand same-platform posts keep minimum gaps and flag near-duplicate captions. Thumbnail scores show only on video posts. `autoPolishDraft()` can lift fixable drafts to 85 without silently rewriting saved captions. The public Run on PostPath ledger uses compact proof cards and a detail modal.
- **Why:** The 9-tab desk bar clipped on desktop, stacked posts could collide, text posts were scored as missing YouTube thumbnails, and the proof ledger was too noisy.
- **Affected systems:** `packages/social-mcp` desk UI, draft scheduling, quality scorer, `postpath/` proof ledger.
- **Rollback:** Revert the PR commits.

## 2026-12-26: PostPath video covers, quality scores, and posting cadence

- **Owner / status:** Evan approved the full pipeline. Local implementation on `cursor/youtube-cover-studio-score-9ece`. No merge and no public deploy.
- **Decision:** Drafts can carry a shared cover (`thumbnail_asset_id`, `thumbnail_url`, `cover_timestamp_ms`) and YouTube category/playlist. The composer adds a frame-grabber studio. Publish maps covers to YouTube, Instagram, Facebook, TikTok, LinkedIn, and Pinterest. Every save computes a 0–100 `quality_score` from the draft, media, Brand Memory, and format-aware peak windows. Auto-post holds any of the 6 platforms under 90. Cadence health tracks weekly targets and suggests the next peak slot.
- **Why:** Video posts needed a cover path, YouTube metadata, and a zero-touch quality/cadence check that never uses stored analytics.
- **Affected systems:** `packages/social-mcp`, composer, MCP drafts, calendar, daily recap, `postpath/roadmap.json`.
- **Rollback:** Revert the PR commits.

## 2026-12-26: PostPath legal and compliance audit fixes, and standalone PostPath copy

- **Owner / status:** Evan approved one review PR. Local implementation on `cursor/postpath-legal-compliance-866f`. No merge and no public deploy.
- **Decision:** (1) Marketing pages disclose limited Meta/YouTube access for new workspaces, TikTok Drafts to Inbox, Founding Spot Starter requirement, LLC d/b/a PostPath, and a non-affiliation line. Claude is named in plain text. (2) Terms and privacy add YouTube/Google links; deletion turnaround is 7 days; YouTube disconnect revokes the Google token without blocking local disconnect. (3) Sign-in, MCP connect, Founding Spot checkout, paid-plan checkout, and client approval record explicit consent. (4) Composer drafts can mark Made with AI and YouTube Made for kids. (5) Drop the “1stStep.ai puts you on the PostPath” / “gets you in the door” tagline and lead with PostPath standalone copy for founders and small agencies. (6) Homepage and `/roadmap` heroes keep one primary CTA, name founders and small agencies, show a Room 1 preview, and link the live proof ledger plus contact. (7) PostPath meta descriptions stay 140–155 characters, `og:site_name` is `PostPath`, FAQ JSON-LD matches the visible FAQ, and `llms.txt` / `llms-full.txt` describe live Room 1 features with honest Meta/YouTube review status.
- **Why:** Platform review, ROSCA, YouTube API Services, the USPTO `1STEP.AI` conflict, the public-site roast, and search/AI citation quality required honest public copy, recorded consent, and cleaner discovery files.
- **Affected systems:** `postpath/`, `packages/social-mcp`, marketing tests, roadmap source, PostPath sitemap, robots, and LLM notes.
- **Rollback:** Revert the PR commits.
- **Note:** The roast asked for “6 live brands & 14 connected channels.” The public proof endpoint does not publish those counts, so the proof strip stays limited to the dogfood ledger that can be checked.

## 2026-12-26: PostPath web composer uploads media and writes drafts in the browser

- **Owner / status:** Requested by Evan. Local implementation on `cursor/web-composer-media-upload-02a8`. No merge and no public deploy.
- **Decision:** Signed-in editors get a `+ New Post` composer at `/workspace/compose`. They can save text-only drafts on platforms that allow them, attach images or video through the existing signed upload pipeline, and edit media on a waiting draft. Hashtag, keyword, and mention suggestions are ranked from the draft text, Brand Memory, and that brand's own posts. ChatGPT Ads is listed as Phase 2, after v1 platform reviews and paying users.
- **Why:** People without an AI/MCP handoff still need to write and attach media in the workspace. Suggestions stay local so the composer needs no extra API keys.
- **Affected systems:** `packages/social-mcp` desk composer, media upload routes, workspace CSS/JS, `postpath/roadmap.json`.
- **Rollback:** Revert the PR commits.

## 2026-12-26: PostPath workspace calendar is a compact volume view

- **Owner / status:** Requested by Evan. Local implementation on `cursor/compact-calendar-view-fcd5`. No merge and no public deploy.
- **Decision:** The desk Calendar keeps the same SQLite reads, brand/platform filters, and Approve / Review / Delete routes. Month view now uses fixed-height day cells, a 3-chip cap with `+N more`, a period volume strip, brand count pills, Week and Agenda views, and a slide-over inspector. Approve, reject/reschedule, and delete still go through the existing `/approve/`, review, and `/owner/post/delete` paths. Calendar return URLs are accepted the same way Command Center returns already were.
- **Why:** The previous month grid stacked full post cards, so one busy day stretched the week row and hid how much content was actually scheduled.
- **Affected systems:** `packages/social-mcp` calendar model/page, workspace CSS/JS, desk return handling, calendar tests.
- **Rollback:** Revert the PR commits.

## 2026-12-26: PostPath roadmap becomes an interactive public page, and Roadmap joins the header

- **Owner / status:** Requested by Evan. Local implementation on `cursor/postpath-roadmap-experience-78f9`. No merge and no public deploy.
- **Decision:** `/roadmap` keeps the same `roadmap.json` → build script → `/roadmap-data.json` pipeline and honesty rules. The page adds stage filters, a 5-room preview, expandable feature cards, and reduced-motion-safe CSS/SVG motion. The PostPath header now includes a Roadmap link after Proof, on desktop and in the mobile drawer. Marketing copy uses Evan's locked line: 1stStep.ai puts you on the PostPath. 1stStep.ai gets you in the door. PostPath takes it from there.
- **Why:** The first public roadmap was accurate and too static. Visitors also needed a top-nav path, not only the footer.
- **Affected systems:** `scripts/postpath-roadmap.mjs`, `postpath/roadmap.css`, `postpath/roadmap.js`, PostPath marketing headers, tests.
- **Rollback:** Revert the PR commits.

## 2026-12-26: PostPath publishes a data-driven public roadmap

- **Owner / status:** Requested by Evan. Locally verified on `cursor/postpath-roadmap-page-c6e7`. No merge and no public deploy.
- **Decision:** `postpath.dev/roadmap` and `postpath.1ststep.ai/roadmap` serve one public roadmap. `postpath/roadmap.json` is the editable source. A build script derives live status from repo markers, writes the page, and publishes the same payload at `/roadmap-data.json` for the page and the Ship-to-Social routine. `overrideStatus` can hold an item back or mark it by hand. Recently shipped cards may carry optional `demoUrl` and `updateUrl`. Manual drag-and-drop web media upload stays off Live Now until its marker file exists.
- **Why:** Visitors need an honest picture of Room 1 versus later Brand OS rooms, and the page should move when the repo ships without a separate copy edit.
- **Affected systems:** `postpath/roadmap.json`, `scripts/postpath-roadmap.mjs`, `/roadmap`, `/roadmap-data.json`, PostPath footer, host rewrites, sitemap, tests.
- **Rollback:** Revert the PR commits.

## 2026-12-26: PostPath Accounts Hub for every brand's social channels

- **Owner / status:** Requested by Evan. Locally verified on `cursor/accounts-hub-5456`. No merge and no public deploy.
- **Decision:** (1) Owners get a top-level Accounts tab that lists Facebook, Instagram, YouTube, LinkedIn, TikTok, and Pinterest for every brand in the signed-in workspace. (2) Filters, health counts, and Connect / Reconnect / Disconnect use the existing OAuth and `/workspace/disconnect` routes. Disconnect asks for confirmation and can return to the Hub. (3) The page reads only that workspace's public connection rows. Tokens stay server-side. Socials remains the per-brand posting-settings page.
- **Rationale:** Founders and agencies were opening each brand drawer to see channel health. One list makes reconnects and missing channels obvious without mixing tenants.
- **Affected systems:** `packages/social-mcp` desk nav, Accounts Hub model/page, disconnect return path, workspace CSS. OAuth scopes, publishing, and tenant stores are unchanged.
- **Evidence:** `packages/social-mcp/test/accounts-hub.test.js`; social-mcp tests; root `npm test` and `npm run build`; desktop/mobile Light+Dark screenshots.
- **Rollback:** Revert the PR commits.

## 2026-12-26: PostPath marketing copy names TikTok Drafts as live and keeps LinkedIn and Pinterest coming soon

- **Owner / status:** Requested by Evan. Local copy update on `cursor/postpath-pricing-faq-limits-2e77`. No merge and no public deploy.
- **Decision:** `postpath.dev` lists Facebook, Instagram, YouTube, and TikTok as live now. TikTok Drafts to Inbox is live now. Public Direct Post is waiting on TikTok's final audit. LinkedIn stays coming soon: personal profiles are ready, and Company Pages are in review. Pinterest stays coming soon, waiting on Pinterest Trial Access approval. X and Threads are not available yet. This replaces the older line that TikTok, X, Threads, and Pinterest were not available yet, and the March 2027 LinkedIn Company Pages date on the marketing pages.
- **Why:** Visitors were seeing outdated platform status. Pinterest is not advertised as live while Trial Access is pending.
- **Affected systems:** `postpath/`, `public/postpath/`, `src/partials/postpath-faq.html`, tests. No `packages/social-mcp` change.
- **Rollback:** Revert the PR commits.

## 2026-12-25: PostPath desk Light / Dark / System theme with semantic tokens

- **Owner / status:** Requested by Evan. Locally verified on `cursor/postpath-desk-light-dark-theme-4f0d`. No merge and no public deploy.
- **Decision:** (1) `workspace.css` uses semantic CSS variables for Light and Dark, with System following `prefers-color-scheme`. Dark remains the default when no preference is saved. (2) Preference is stored in `localStorage` (`postpath:theme`) and a non-HttpOnly `postpath_theme` cookie. The desk stamps `data-theme` on `<html>` from the cookie so the first paint matches. (3) An accessible Light / Dark / System control lives in the account menu, Settings → Appearance, sign-in, and client review pages. No inline scripts or `on*` handlers.
- **Rationale:** The desk was dark-only with many hardcoded hex values. Light mode needs WCAG AA text and status colors without regressing the executive dark look or CSP.
- **Affected systems:** `packages/social-mcp` desk CSS/JS, `pages.js`, `clientPage.js`, `theme.js`, desk `sendText` HTML stamping. OAuth callback pages keep their own dark inline styles.
- **Evidence:** `packages/social-mcp/test/theme.test.js`; full `packages/social-mcp` tests; root `npm test` and `npm run build`; Playwright desktop/mobile Light+Dark contrast and screenshot pass (`scripts/theme-visual-qa.mjs`).
- **Rollback:** Revert the PR commits.

## 2026-12-25: PostPath stops public PIN workspaces and retires a PIN once the email is proven

- **Owner / status:** Requested by Evan. Locally verified on `cursor/lock-workspace-create-0cfe`. No merge and no public deploy.
- **Decision:** (1) `POST /workspace/create` works only for the signed-in server owner, whatever `POSTPATH_ALLOW_PUBLIC_SIGNUP` says. The public signs up with Google or an email link. (2) When an email link proves a PIN workspace's address, or someone with that proven address switches to it, the PIN is removed along with its sessions, AI connections, teammates, invites, open client links, and Google accounts linked under another address. (3) Google alone still does not open a workspace that has a PIN. This closes open item (3) of the Google sign-in entry below.
- **Rationale:** Anyone could make a workspace with someone else's email and keep access after the real owner signed in. Clearing only the PIN would have left the other ways back in.
- **Affected systems:** `packages/social-mcp` desk routes, sign-in, MCP grants, team routes, and README. No data migration: older PIN workspaces are handled at their next verified sign-in.
- **Open for Evan:** (1) A real PIN customer who signs in by email link must reconnect AI apps and invite teammates again, once. (2) Brands, posts, and social accounts stay, because PostPath cannot tell a real owner's from a stranger's. (3) If a real owner already signed in to such a workspace before this release, its PIN works until their next verified sign-in.
- **Evidence:** `packages/social-mcp/test/pin-workspace-takeover.test.js`, with stubbed Google and Resend.
- **Rollback:** Revert the PR commits. Retired PINs and removed access do not come back.

## 2026-12-25: PostPath signs people in through its own Google client and remembers their Google account

- **Owner / status:** Requested by Evan. Locally verified on `cursor/postpath-google-signin-8b02`. No merge and no public deploy.
- **Decision:** (1) Sign-in reads only `POSTPATH_GOOGLE_LOGIN_CLIENT_ID` and `POSTPATH_GOOGLE_LOGIN_CLIENT_SECRET`, asks for `openid email profile`, and stays off if the ID matches the YouTube client. (2) Sign-in uses PKCE and an OpenID nonce, both tied to one browser cookie. (3) `tenants.json` maps Google's account ID to a person or a workspace. The ID is matched first, then a verified email. (4) Owners link and unlink Google in Settings. (5) Google does not open a PIN workspace by email alone, because that email was never checked. (6) PIN and sandbox sign-in sit in a closed section on the sign-in page.
- **Rationale:** Sign-in was running on the YouTube client, whose Google verification is pending. An email can change hands, and Google's account ID does not. The registry holds workspaces and people today, so the links live there and not in a new SQLite table.
- **Affected systems:** `packages/social-mcp` sign-in, registry, desk routes, sign-in and Settings pages, README; one bullet in `postpath/privacy/`. YouTube connect, its variables, and its scopes are unchanged.
- **Open for Evan:** (1) Create the sign-in client, ideally in a separate Google Cloud project, and set the two variables before deploying. Without them the Google button disappears and people use the email link. (2) Review the new privacy bullet. (3) An email link still opens a PIN workspace made with that email, so whoever made it keeps PIN access. Decide whether to close `POST /workspace/create` to the public.
- **Evidence:** `packages/social-mcp/test/google-sign-in.test.js`, `prelaunch-auth.test.js`, and a local browser run at 1440, 1280, and 390 px with a stand-in for Google. No real Google account was used.
- **Rollback:** Revert the PR commits. The previous version ignores the new registry field, but signs people in through the YouTube client again.

## 2026-12-25: PostPath shows a card after client approvals and publishes its own live check and post ledger

- **Owner / status:** Requested by Evan. Locally verified on `cursor/postpath-proof-loops-8e7f`. No merge and no public deploy.
- **Decision:** (1) After a client approves, the page may show one card linking to `postpath.dev` with `utm_source=client_approve&utm_medium=product_loop`, at most once per browser every 30 days. (2) Agency owners can hide PostPath branding on client pages; the plan is checked on every page. (3) Two monthly totals, `client_approval_cta_shown` and `client_approval_signup_ref`, measure the loop with no personal data. (4) `GET /public/proof` returns PostPath's own published posts and the result of a real server self-check. (5) `postpath.dev/proof` and the homepage show a ledger only from 3 complete posts, and say "Verified live" only after a passed check.
- **Rationale:** Social proof has to be real. Below the threshold the site says so instead of showing a small table. The requested tool names `list_channels` and `brand_brief` do not exist, so the check uses `list_accounts` and `get_posting_permissions`, which do those jobs.
- **Affected systems:** `packages/social-mcp` client pages, Team settings, sign-in, client link table (one new column), and a new public route; `postpath/` home, proof, and privacy pages; `vercel.json` routes and `connect-src`; `middleware.js`; `vite.config.js`; `llms.txt`; sitemap. Published posts, prices, OAuth scopes, and MCP tools are unchanged.
- **Open for Evan:** (1) Review the new "The card after an approval" item in `/privacy`, which covers the stored date and a referral cookie of up to 30 days. It should be live before the app is deployed. (2) The self-check covers PostPath's server, not each AI app; `/proof` says this next to the "Verified live" wording.
- **Evidence:** `packages/social-mcp/test/client-approval-loop.test.js`, `public-proof.test.js`, and `test/postpathProof.test.js`, with stubbed Google and Meta, and a local browser run at 1440, 1280, 768, and 390 px. No live post was sent.
- **Rollback:** Revert the PR commits. The previous version ignores the new column, tenant field, and totals.

## 2026-12-25: PostPath stops at 10 Founding Spots, retries busy networks, and drops the old waitlist

- **Owner / status:** Requested by Evan. Locally verified on `cursor/postpath-final-hardening-9a8f`. No merge and no public deploy.
- **Decision:** (1) SQLite is the only store that is written; `db.json` is read once when an older install has no SQLite file. (2) A scheduled post that meets a 429 or 5xx error is tried again after 2, 10, and 30 minutes, then fails. Networks are not contacted when nothing is due. (3) Founding Spots stop at 10. A spot is held while its Stripe page is open, and `POSTPATH_OWNER_EMAIL` is told about each sale. (4) Emailed sign-in links open a page with a Continue button, and only that button signs in. (5) Owners can delete posts and brands and disconnect AI apps. (6) Setup steps for each AI app live in `packages/social-mcp/src/aiGuides.js`, which fills both the workspace and the public guide. (7) The unused PostPath waitlist form, `/api/postpath-waitlist`, and its library are removed. Saved signups and the Supabase tables stay. (8) Any limit or server error on Instagram's last publishing step counts as "may be live", so it is never sent again on its own. (9) A Page is claimed only when the sign-in manages it and it was given to a brand. (10) With `POSTPATH_MULTI_TENANT=0` and a PIN set, changes and new AI connections need the PIN.
- **Rationale:** Mail scanners were able to use up one-time links. Rewriting the whole JSON file on every change slowed hosted workspaces. The public pages listed ten "Open" chips that nothing kept true, so they now state the limit instead.
- **Affected systems:** `packages/social-mcp` store, engine, billing, sign-in, rate limits, desk routes and pages, emails, and MCP wording; `postpath/` pages and styles; `vite.config.js`; `llms.txt` files. Prices, OAuth scopes, and MCP tools are unchanged.
- **Open for Evan:** (1) Set `POSTPATH_OWNER_EMAIL` and, behind the proxy, `POSTPATH_TRUST_PROXY=true` on the host before release. (2) An account that signs itself out is now noticed when a post is due, not within 30 seconds. (3) Earlier sales count only if they are marked on a workspace, so check Stripe for any others.
- **Evidence:** `packages/social-mcp/test/founding-spot.test.js`, `desk-hardening.test.js`, `workspace-controls.test.js`, `publish-retry.test.js`, `owner-pin-hosted.test.js`, and `test/postpathMarketing.test.js`, with stubbed Stripe, Google, Resend, and Meta, and a local browser run at 1280 and 390 px. No live payment, email, or post was sent.
- **Rollback:** Revert the PR commits. The previous version reads the same SQLite file and ignores the new fields.

## 2026-12-25: PostPath gets team roles, enforced seats, and client approval links without a login

- **Owner / status:** Requested by Evan. Locally verified on `cursor/postpath-client-approval-team-seats-e918`. No merge and no public deploy.
- **Decision:** (1) Workspaces have `owner`, `editor`, and `approver` roles, with email invites that work once and last 7 days. Seats are 1 / 2 / 10 / unlimited for Free, Starter, Growth, and Agency, and pending invites count. (2) Members can reach only the routes listed for their role, and the role is read again on every request. (3) Growth and Agency owners can create `/client-approve/{token}` links for one version of one post. A client's approval schedules or publishes the post with no further owner step. (4) Tokens are stored only as keyed hashes. (5) Public pages list seats and client links again, which replaces item (8) of the P0 audit entry below.
- **Rationale:** Agencies need client sign-off without giving clients an account. Binding a link to a hash of the post means a client can never approve words they did not see. A client's note stays off the post so an outsider's text cannot reach an AI session.
- **Affected systems:** `packages/social-mcp` tenants, runtime, sessions, desk routes and pages, engine approval history, billing seat limits, MCP sign-in and tool access; a new `client-links.sqlite` file and new registry fields per install; `postpath/` home, pricing, FAQ, privacy, and terms; `llms.txt` files. Prices, OAuth scopes, and publishing APIs are unchanged.
- **Open for Evan:** Review the new "Teammates and clients" section and the Resend sentence in `/privacy`, and the approval sentence in `/terms`. Decide whether owners should get an email when a client answers; none is sent today.
- **Evidence:** `packages/social-mcp/test/team.test.js`, `client-links.test.js`, and `test/postpathMarketing.test.js`, with stubbed Google, Resend, and Meta, and a local browser run at desktop and phone widths. No live email or post was sent.
- **Rollback:** Revert the PR commits. The previous version ignores the new fields and `client_links` table. Members lose access until the change is restored, and open client links stop working.

## 2026-12-25: PostPath reads how published posts did and shows it to owners and their AI apps

- **Owner / status:** Requested by Evan. Locally verified on `cursor/postpath-post-metrics-0c36`. No merge and no public deploy.
- **Decision:** `src/analytics.js` reads Facebook, Instagram, and YouTube counts for posts PostPath published and stores them in `post_metrics`, a separate table in each workspace's file. Averages, the best format and time, and up to 3 best posts appear in `brand_brief`, `command_center_brief`, the Command Center, and brand cards. `refresh_metrics` joins the default MCP surface, which is now 14 tools. A background refresh starts after publish cycles and is never waited on. OAuth scopes are unchanged, so Facebook and Instagram views stay blank until `read_insights` and `instagram_manage_insights` are approved.
- **Rationale:** Brand Memory knew what an owner approves, not what works. Only counts and allowlisted words are stored, so a stranger's comment can never reach an AI session. YouTube's developer policies forbid combining its counts with other networks and scoring videos, so networks stay separate and YouTube gets no learned format or time. Meta retired `impressions` and `plays`, so the current `post_media_view` and `views` metrics are used.
- **Affected systems:** `packages/social-mcp` store, engine, desk loop, Brand Memory, Command Center, pages, MCP tools and instructions; PostPath docs, `llms.txt` files, and the MCP server card; the YouTube sentence in the `postpath/` footer and `postpath/privacy/`. Publishing, approvals, prices, and OAuth are unchanged.
- **Open for Evan:** (1) Approve the new footer sentence and the Post results section in `/privacy`. They should be live before the app that reads the counts, and the Google verification answers should describe the same use. (2) Decide whether to ask Meta for the two insight permissions, which needs App Review and owners reconnecting.
- **Evidence:** `packages/social-mcp/test/post-metrics.test.js`, with stubbed Meta and YouTube, and a local browser run at desktop and phone widths. No live account was read.
- **Rollback:** Set `SOCIAL_MCP_METRICS_INTERVAL_MS=0` to stop the background refresh, or revert the PR commits. The previous version ignores the two new tables.

## 2026-12-25: PostPath owners edit the caption and time on the review page

- **Owner / status:** Requested by Evan. Locally verified on `cursor/postpath-inline-review-edit-1c19`. No merge and no public deploy.
- **Decision:** `/approve/{token}` and the queue cards let the owner edit the caption (title and description for YouTube) and pick a time or publish on approval. Save keeps the draft waiting for approval; Save & Approve does both. Edits reuse `POST /approve/{token}` with new `decision` values, so the origin check, signed link, owner session, and per-workspace key are unchanged. The review page now signs a new link for the version it shows; an older link still cannot approve newer words. No MCP tool can make an owner edit. Brand Memory adds one flag per approved post, `edited_before_approve`, and never the words. YouTube review shows the description, which is what gets published, instead of the caption.
- **Rationale:** Fixing a typo meant going back to the AI app and asking for a new link. Two related faults are fixed with it: a page opened from an older link always failed on Approve, and a draft whose time had been cleared failed to publish after approval.
- **Affected systems:** `packages/social-mcp` engine, approval links, review page, queue, Brand Memory, approval emails (none are sent for a version the owner just saved); one sentence in `postpath/privacy/`. MCP tools, prices, OAuth, and publishing APIs are unchanged.
- **Open for Evan:** Review the new sentence in `/privacy` about counting whether a draft was edited.
- **Evidence:** `packages/social-mcp/test/inline-review-edit.test.js`, with stubbed Meta, and a local browser run at 1440, 390, and 320 px. No live post was sent.
- **Rollback:** Revert the PR commits. The previous version ignores the extra column and post fields.

## 2026-12-25: PostPath P0 audit fixes for sign-in, billing, publishing, and public claims

- **Owner / status:** Requested by Evan. Locally verified on `cursor/postpath-p0-audit-fixes-3707`. No merge and no public deploy.
- **Decision:** (1) Sign-in links go only to one plain, normalized address, and signed-out visitors reach an explicit list of static files instead of any path with a dot. (2) Stripe events are remembered after they succeed, each workspace tracks the subscription that pays for its plan, ended subscriptions move to Free, and publishing pauses 7 days after a failed payment. (3) Growth and Agency cancel a separately bought Command Center add-on and credit its unused time. (4) Facebook accepts text-only posts. (5) Drafts can only target Facebook, Instagram, and YouTube. (6) A post left at `publishing` for 15 minutes becomes `delivery_uncertain` and is never resent on its own. (7) Assistants no longer see `media_path` or vault paths. (8) Seats and client approval links are removed from public pages because neither exists. Brand limits stay 1 / 3 / 15 / 50, which is what PostPath enforces.
- **Rationale:** A fine-tooth audit found ways to receive another owner's sign-in link, skip sign-in, lose or keep the wrong paid plan, and approve posts that could never publish. The public pages also promised features that do not exist and did not explain billing.
- **Affected systems:** `packages/social-mcp` sign-in, desk routes, billing, tenants, runtime, engine, publishing, media fetch, MCP tools and pages; `postpath/` home, pricing, terms, and privacy; `llms.txt` files. Prices, OAuth scopes, and approval rules are unchanged.
- **Open for Evan:** Review the refund and Founding Spot wording in `/terms`, which had no earlier approved policy. Confirm the live Billing Portal cancels at the end of the billing period, as the terms say.
- **Evidence:** `packages/social-mcp/test/p0-sign-in.test.js`, `p0-billing.test.js`, `p0-publishing.test.js`, and `test/postpathMarketing.test.js`, with stubbed Stripe, Resend, and Meta. No live charge, email, or post was sent.
- **Rollback:** Revert the PR commits. The previous version ignores the new billing fields.

## 2026-12-25: PostPath learns each brand from the owner's decisions, with no AI model

- **Owner / status:** Requested by Evan. Implemented on `cursor/postpath-brand-memory-8550`. No merge and no public deploy.
- **Decision:** Add Brand Memory: an editable voice note, up to 5 rules, and patterns counted from the brand's last 50 owner approvals and rejections. It lives in dedicated SQLite tables in each workspace's file, never in the main database blob. Learned rows hold numbers, allowlisted values, and hashtags, never caption text. A pattern becomes a suggestion after 5 decisions with 80% agreement, and only a signed-in owner can pin it. Auto-post brands and practice posts do not teach it. MCP reads `brand_brief` and `brand_hints` and has no way to write memory or change trust. Tool errors are counted separately as `client:tool:code`.
- **Rationale:** Assistants started every session without knowing what an owner approves. Counting real decisions costs nothing to run, gives the same answer every time, and keeps a draft from planting instructions that a later AI session reads. The main blob is rewritten on each save and profiles are rebuilt on each upsert, so history stored there could be lost.
- **Affected systems:** `packages/social-mcp` store, engine, desk route `POST /workspace/brand/memory`, brand cards, `/approve/{token}` rejection reasons, MCP tool results and instructions. Prices, OAuth, publishing APIs, and approval rules are unchanged.
- **Open for Evan:** `postpath/privacy/` lists what PostPath stores and does not mention Brand Memory yet.
- **Rollback:** Revert this branch. The previous version ignores the three new tables.

## 2026-12-25: PostPath gets one Brand Command Center for people and AI apps

- **Owner / status:** Requested by Evan. Implemented on `cursor/brand-command-center-f7e1`. No merge and no public deploy.
- **Decision:** Add `/?tab=command-center` and the read-only MCP tool `command_center_brief`, both built from `buildCommandCenterBrief`. The default MCP surface is now 13 tools. Access goes through one helper, `canUseCommandCenter`, and Stripe Price IDs decide `plan` and `bcc_enabled`. A Starter workspace that adds Command Center later buys it as a second subscription. `create_draft` and `update_draft` accept a proposed `scheduled_at` that the owner approves with the post. MCP instructions tell every AI to find brands itself and never ask for a brand id. There is no bulk approval in the Command Center; each post keeps its own review page.
- **Rationale:** Owners with several brands had no single view of broken accounts, failed posts, and approvals. Checkout metadata alone could store the wrong plan after a Billing Portal change. The snapshot is read once, cached for 45 seconds, and never calls Meta or YouTube, and the runtime keeps at most 50 workspaces in memory, because production is a 1 GB server.
- **Affected systems:** `packages/social-mcp` billing, trial, store, runtime, engine, desk routes, pages, MCP tools and instructions; PostPath docs, `llms.txt`, and the MCP server card. Prices, OAuth, and publishing APIs are unchanged.
- **Rollback:** Revert this branch. The previous version ignores the new `bcc_subscription_id` field, and it already honors approvals that include a time.

## 2026-12-25: PostPath gets a vector logo, a redesigned workspace, and a one-post review page

- **Owner / status:** Requested by Evan. Implemented on `cursor/postpath-flagship-ui-b9a2`. No merge and no public deploy.
- **Decision:** Replace the PostPath mark with a vector ribbon P and use the same files on `postpath.dev` and `mcp.postpath.dev`. Rebuild the workspace, sign-in, guide, and review screens on one external stylesheet and script. `/approve/{token}` shows only the post under review. Trust mode moves to each brand's card in Socials. Every post shows its brand logo, content type, and exact date and time, and the queue, Socials, and review page list what is already scheduled for the brand. Brand logos come from an optional https link or the connected account's avatar, and PostPath fetches, checks, stores, and serves them itself.
- **Rationale:** The review page opened with trust buttons for every brand and repeated the account name and practice notice. Owners with several brands could not see which brand a post belonged to or when it would go out. Serving logos from PostPath keeps the page CSP at `img-src 'self'` and survives expiring avatar links.
- **Affected systems:** `packages/social-mcp` pages, desk routes (`/brand-logo/{id}`, `POST /workspace/brand/logo`), brand records (`logo_url`), `postpath/` pages and shared partials, PostPath brand assets. MCP tools, billing, OAuth, and approval rules are unchanged. The locked 1stStep.ai logo is unchanged.
- **Rollback:** Revert this branch. A saved `logo_url` is ignored by the previous version.

## 2026-12-24: PostPath email defaults stay quiet; connected AI is the live status channel

- **Owner / status:** Requested by Evan for PostPath agencies and solo users. Implemented on `cursor/postpath-quiet-email-recap-3868`. Draft PR only. No merge and no public deploy.
- **Decision:** Default workspace email to `problems` and `daily_recap` on, and keep instant `approvals` and `published` emails strictly opt-in. Unset preference keys take those defaults; an explicit `true` or `false` is preserved. The daily recap sends at most once per 24 hours after 14:00 UTC, skips quiet days, and does not fire in the first minute of a brand-new empty workspace. MCP `status` returns `recent_activity` and `alerts` so a connected AI can see pending drafts, recent publishes, and problems without extra email.
- **Rationale:** Instant per-post mail was noisy for agencies. Owners still need failure mail, a once-a-day recap on active days, and live status in the connected AI. This supersedes the earlier 2026-12-24 choice that turned approval, published, and problem emails on by default.
- **Affected systems:** `packages/social-mcp` notifications, settings UI, MCP status, `/guide`, `postpath/guide`.
- **Rollback:** Revert this branch. Production stays on the previous all-on email defaults until a later approved deploy.

## 2026-12-24: PostPath polish keeps live signup copy, multi-brand UI, and surgical confirmations

- **Owner / status:** High-priority PostPath polish and SEO cleanup. Implemented on `cursor/postpath-polish-seo-b6b9`. No merge and no public deploy.
- **Decision:** Add an in-workspace **+ Add brand** flow with plan-cap upgrade links, hide Agency upgrade CTAs on Billing, scrub Early Access / waitlist / owner-pilot marketing copy in favor of live signup and Stripe billing, add guide/pricing/docs schema and Twitter cards, publish `mcp.postpath.dev/robots.txt`, and set the MCP registry namespace to `dev.postpath/postpath`. Keep confirmations surgical: single-brand Connect and Approve stay one click with the brand named on the button; confirm only multi-brand connect, disconnect, and Auto-post. Hide Developer from the main nav. Strip vault filesystem paths from MCP `status`.
- **Rationale:** Growth and Agency users could not add brands in the web UI. Public pages still described waitlist checkout. Extra confirmations on first-run Connect/Approve would slow onboarding.
- **Affected systems:** `packages/social-mcp` workspace UI, billing panel, MCP status, robots route, `postpath/` marketing pages, `llms.txt`, `server.json`, tests.
- **Rollback:** Revert this branch. Production stays on the previous workspace and Early Access marketing copy until a later approved deploy.

## 2026-12-24: PostPath signed-in workspace and public guide stay beginner-plain

- **Owner / status:** Human onboarding redesign for `mcp.postpath.dev` and `postpath.dev`. Implemented on `cursor/postpath-guided-workspace-991e`. Draft PR only. No merge and no public deploy.
- **Decision:** Replace the signed-in desk, owner inbox, consent, connect, approval, billing, and error screens with one calm PostPath workspace. Show only Facebook, Instagram, and YouTube as live networks. Keep LinkedIn, X, TikTok, Pinterest, and similar networks as coming soon. Hide vault paths, MCP JSON, and workspace ids from the primary view. Add a 3-step guide plus copy-paste AI prompts in the workspace and at `postpath.dev/guide`. Keep locked pricing, `?plan=` checkout CTAs, `© 2026 PostPath`, and the Google API disclosure.
- **Rationale:** After Google sign-in, a non-technical owner could not tell what PostPath was or which button to click. The old desk listed unlaunched networks, red NEEDED badges, and server filesystem paths.
- **Affected systems:** `packages/social-mcp` pages and desk routes, `postpath/` marketing pages, `llms.txt`, tests, rewrites.
- **Rollback:** Revert this branch. Production stays on the previous desk and Early Access marketing copy until a later approved deploy.

## 2026-12-24: PostPath hosted pages use same-origin Referrer-Policy and YouTube OAuth disables include_granted_scopes

- **Owner / status:** Production verification follow-up for `packages/social-mcp` on `mcp.postpath.dev`. Implemented on `cursor/social-mcp-referrer-oauth-33e9`. No merge and no public deploy.
- **Decision:** Send `Referrer-Policy: same-origin` on interactive PostPath HTML and API responses so Chrome includes `Origin` and `Referer` on same-origin owner form POSTs. Keep `Referrer-Policy: no-referrer` on sandboxed media downloads and the sandboxed OAuth callback pages. Keep `assertOwnerBrowserRequest()` strict: `Origin: null`, foreign origins, and missing Origin/Referer still return 403. Set Google/YouTube `include_granted_scopes` to `"false"` so consent requests only `youtube.upload`, `youtube.readonly`, and `openid`.
- **Rationale:** Live YouTube OAuth Production Verification found that `no-referrer` made Chrome submit owner forms with `Origin: null` and no `Referer`, which `assertOwnerBrowserRequest()` correctly rejected as 403. Incremental Google scopes also re-surfaced previously granted deprecated scopes such as `youtube.force-ssl`.
- **Affected systems:** `packages/social-mcp` desk headers, MCP HTTP headers, YouTube authorize URL, owner CSRF checks, tests. The VPS Caddyfile is not in this repository; live `mcp.postpath.dev` already returns `referrer-policy: same-origin`.
- **Rollback:** Revert this branch. Hosted PostPath stays on the previously deployed Referrer-Policy and Google scope settings until a later approved deploy.

## 2026-12-24: PostPath self-serve trial and Stripe Checkout stay draft-safe

- **Owner / status:** Launch-readiness checkout and trial path for PostPath. Implemented on `cursor/postpath-stripe-checkout-f1e5`. Draft PR only. No merge, no public deploy, and no live Stripe charges.
- **Decision:** Carry `?plan=` from `postpath.dev` through `/workspace` Google and magic-link sign-in into `/billing/checkout`. Support Free, Starter, Growth, Agency, Brand Command Center, and the `$250` Founding Spot. Keep Checkout and Billing Portal in dry-run unless `POSTPATH_STRIPE_LIVE=true` and the matching Stripe secrets are set. Accept every `v1=` webhook signature during secret rotation. Point public Free / paid / Founding CTAs at `https://mcp.postpath.dev/workspace`. Show a 3-step empty-state checklist on a new desk. Leave `© 2026 PostPath` and the homepage Google OAuth disclosure unchanged.
- **Rationale:** Waitlist and `mailto:` founding CTAs were the remaining conversion bottleneck after hosted Google and magic-link sign-in landed. Live charges still need Evan's Price IDs and an explicit live-flag approval.
- **Affected systems:** `packages/social-mcp` billing, desk, auth return paths, onboarding UI, `postpath/` marketing CTAs, tests, Stripe readiness docs.
- **Rollback:** Revert this branch. Production stays on the previous waitlist CTAs and dry-run billing scaffold until a later approved deploy.

## 2026-12-24: PostPath default MCP surface includes brand creation

- **Owner / status:** Launch-readiness Step 2 for PostPath MCP and public docs. Implemented on `cursor/postpath-compact-upsert-profile-6181`. Draft PR only. No merge and no public deploy.
- **Decision:** Add `upsert_profile` to the default compact MCP toolset so a new workspace can create or rename its first brand from an AI client. Keep the default surface at 12 tools: `status`, `upsert_profile`, `list_accounts`, `connect_socials`, `upload_media`, `create_draft`, `update_draft`, `request_approval`, `schedule_post`, `publish_post`, `list_posts`, `get_posting_permissions`. Keep advanced and legacy tools, including `stage_media`, behind `POSTPATH_MCP_TOOLS=full`. Publish `https://mcp.postpath.dev/mcp` as the live hosted MCP URL and sync `postpath.dev` docs plus `llms.txt` to that 12-tool surface.
- **Rationale:** The compact default omitted brand creation, so a brand-new workspace could not create its first brand from Claude, ChatGPT, Cursor, or Grok. Public docs still listed the old 17-tool set, `stage_media`, and the previous fallback host after `mcp.postpath.dev` began serving HTTPS.
- **Affected systems:** `packages/social-mcp` MCP tools and instructions, PostPath docs, `llms.txt`, MCP server card, registry manifest, tests.
- **Rollback:** Revert this branch. Production stays on the previous compact 11-tool surface and stale public docs until a later approved deploy.

## 2026-12-24: PostPath hosted sign-in uses Google or email magic link

- **Owner / status:** Pre-launch P0 onboarding and auth overhaul for `packages/social-mcp`. Implemented on `cursor/postpath-prelaunch-auth-76e8`. Draft PR only. No merge and no public deploy.
- **Decision:** Replace the public `/owner` and `/workspace` workspace-id + PIN + sandbox-token form with a styled PostPath sign-in that offers Continue with Google and an email magic link. Resolve or create the workspace from the verified email. Keep PIN auth on hidden `/legacy`. Keep reviewer sandbox token auth on hidden `/sandbox`. Treat the resulting browser session as enough for social mapping, owner approval, and MCP OAuth consent.
- **Rationale:** The raw hosted sign-in screen is a public-launch blocker. Users should not type workspace ids, memorize PINs, or see reviewer sandbox controls. Claude, ChatGPT, Cursor, and Grok should reuse the same human session against `https://mcp.postpath.dev/mcp`.
- **Affected systems:** `packages/social-mcp` desk, pages, tenants, MCP OAuth, mailer, tests, README.
- **Rollback:** Revert this branch. Production stays on the previous hosted PostPath until a later approved deploy.

## 2026-12-24: 1ststep.ai homepage footer names Pancis Financial Consulting LLC

- **Owner / status:** Meta Business Verification follow-up for `1ststep.ai`. Implemented on `cursor/homepage-legal-name-footer-2d14`. No merge and no public deploy.
- **Decision:** Add the legal business name `Pancis Financial Consulting LLC` to the visible `1ststep.ai` homepage footer copyright line. Keep the existing founder credit. Leave `postpath/index.html` on `© 2026 PostPath`.
- **Rationale:** Meta Business Verification returned Action Required because the legal business name was not present on `https://1ststep.ai/`. The homepage footer is the public place reviewers can confirm the operating entity without changing PostPath marketing copy.
- **Affected systems:** `index.html`, `test/publicConversionPaths.test.js`.
- **Rollback:** Revert this branch. Production stays on the previous 1ststep.ai homepage until a later approved deploy.

## 2026-12-24: PostPath homepage footer states purpose and Google API acceptable use

- **Owner / status:** Google Cloud OAuth branding follow-up for `postpath.dev`. Implemented on `cursor/postpath-oauth-footer-disclosure-7259`. No merge and no public deploy.
- **Decision:** Add one muted homepage-footer disclosure that states PostPath’s scheduling purpose, limited YouTube channel list/upload use, NCII prohibition including AI-generated NCII, and Google API Services User Data Policy compliance. Keep the public footer brand line as `© 2026 PostPath`. Leave `/privacy`, `/terms`, `/data-deletion`, legal-entity footer language, and the rest of the homepage copy unchanged.
- **Rationale:** Google’s automated OAuth branding check asked the homepage to outline the application purpose and confirm Google APIs are not used for AI NCII. The disclosure belongs on the public homepage footer so reviewers can read it without changing legal pages or adding LLC/DBA names to the marketing footer.
- **Affected systems:** `postpath/index.html`, `postpath/postpath.css`, `test/postpathMarketing.test.js`.
- **Rollback:** Revert this branch. Production stays on the previous PostPath homepage until a later approved deploy.

## 2026-12-24: PostPath marketing uses obvious sample brands

- **Owner / status:** Buyer-clarity follow-up for `postpath.dev`. Implemented on `cursor/postpath-example-brands-cee2`. No merge and no public deploy.
- **Decision:** Replace SkillSprout and Swing Trade Pros on PostPath public marketing pages, the interactive demo, FAQ, developers isolation copy, and `llms-full.txt` with Northside Coffee and Harbor Fitness. Use Oakridge Dental as the third story-card brand. Keep 1stStep.ai as builder attribution, legal-page operator disclosures, locked pricing, and waitlist wiring unchanged. This supersedes the 2026-12-23 decision to show Evan’s owned brands as PostPath sample pages.
- **Rationale:** First-time buyers should not need to know SkillSprout or Swing Trade Pros to understand brand isolation. A coffee shop, a neighborhood gym, and a dental office read as obviously different businesses.
- **Affected systems:** `postpath/index.html`, `postpath/postpath.js`, `postpath/postpath.css`, `postpath/developers/index.html`, `src/partials/postpath-faq.html`, `public/postpath/llms-full.txt`, `test/postpathMarketing.test.js`.
- **Rollback:** Revert this branch. Production stays on the previous PostPath marketing pages until a later approved deploy.

## 2026-12-24: PostPath post-merge audit pins SSRF DNS, restores OAuth sign-in, and closes remaining launch gates

- **Owner / status:** Independent post-merge Claude audit follow-up for `packages/social-mcp`. Implemented on `cursor/postpath-ssrf-oauth-pin-a15b`. No merge and no public deploy.
- **Decision:** Resolve media and client-metadata hosts once, reject private/NAT64/IPv4-embedded addresses, and pin the outbound TLS connection to the validated IP with SNI plus a `socket.remoteAddress` recheck. Keep `/oauth/authorize` query strings across workspace sign-in. Enforce PIN lockout on every PIN-checking owner route, raise workspace PIN length to 8, default hosted public signup to closed unless `POSTPATH_ALLOW_PUBLIC_SIGNUP=true`, scope media-import slots per tenant, send hosted “Open desk” to `/workspace`, and put `tenantId` in signed upload tokens.
- **Rationale:** The post-merge audit found a DNS-rebinding TOCTOU window, a NAT64 SSRF bypass, a signed-out MCP OAuth dead-end, unthrottled PIN surfaces, open waitlist-era self-signup, a global import slot starve, a hosted `/` 404 after signup, and an O(n) upload-token tenant scan.
- **Affected systems:** `packages/social-mcp` media, MCP auth/HTTP, desk, owner auth, tenants, rate limits, tests, README.
- **Rollback:** Revert this branch. Production stays on the previous hosted PostPath until a later approved deploy.

## 2026-12-24: PostPath marketing pages drop legal-entity clutter and repeated copy

- **Owner / status:** Follow-up polish for `postpath.dev` marketing pages. Implemented on `cursor/postpath-marketing-polish-51cc`. No merge and no public deploy.
- **Decision:** Keep Pancis Financial Consulting LLC, Morris Plains NJ, and DBA disclosures on `/privacy`, `/terms`, and `/data-deletion`. Public marketing pages keep a short founder note on `/about` without hometown or legal-entity boilerplate. Trim repeated LinkedIn/network lines, duplicate AI-app lists, and wordy Early Access paragraphs. Leave locked pricing, the four core differentiators, the interactive demo, waitlist wiring, and legal-page disclosures unchanged.
- **Rationale:** After the footer copyright simplification, About and several marketing ledes still repeated legal-entity facts and the same network/roadmap paragraph. Visitors should get the product in plain language, with legal details on the review pages.
- **Affected systems:** `postpath/index.html`, `postpath/about/index.html`, `postpath/pricing/index.html`, `postpath/developers/index.html`, `postpath/postpath.css`, `test/postpathMarketing.test.js`.
- **Rollback:** Revert this branch. Production stays on the previous PostPath marketing pages until a later approved deploy.

## 2026-12-24: PostPath conversion, clarity, and compliance rebuild

- **Owner / status:** Pre-launch site batch for `postpath.dev`. Implemented on `cursor/postpath-conversion-rebuild-f21d`. No merge and no public deploy.
- **Decision:** Keep locked monthly prices and add 10 numbered Done-For-You Founding Spots at `$250` one-time. Replace `Join Early Access` with `Try it free with 1 brand`. Move the Popular badge to Growth. Cut the waitlist to email-only. Add a browser-only approval-loop demo. Publish `/data-deletion`, Google Limited Use privacy text, dated LinkedIn roadmap copy, and a PostPath-host 404 for `/admin`. Keep the waitlist instead of a live MCP quickstart because `mcp.postpath.dev` is not serving the hosted MCP yet.
- **Rationale:** A first-time visitor should understand the product in a few seconds, see brand isolation, and find the legal pages Meta and Google review require.
- **Affected systems:** `postpath/`, `public/postpath/`, `middleware.js`, `vercel.json`, `vite.config.js`, PostPath legal partials, waitlist normalization, PostPath tests.
- **Rollback:** Revert this branch. Production stays on the previous PostPath marketing site until a later approved deploy.

## 2026-12-24: PostPath PR 121 round-2 closes OAuth session binding, rate-limit isolation, and media import bounds

- **Owner / status:** Independent round-2 re-audit of `cursor/postpath-p0-p1-security-4320`. No merge and no public deploy.
- **Decision:** Hosted `/oauth/connect` and `/oauth/callback` require the matching workspace session, and the OAuth nonce cookie is bound to that workspace id. Per-IP and per-tenant rate limits run before the global 4,000/min bucket, and unauthenticated floods cannot 429 healthy tenants. Workspace sign-in returns to `/workspace`. Media imports stream to disk, cap concurrency at 3, and unlink rejected files. OAuth client-metadata fetches use the same SSRF validator as media import. Instagram image URLs stay images. Transient publish failures keep approval, and PIN lockout is keyed by workspace as well as IP.
- **Rationale:** Round-2 found an unauthenticated account-linking path, a global rate-limit DoS, a post-login 404, unbounded concurrent media buffering, leftover rejected uploads, weaker metadata SSRF checks, Instagram image URLs defaulting to Reels, approval loss on retry, and cross-workspace PIN lockout reset.
- **Affected systems:** `packages/social-mcp` desk, OAuth, MCP auth, media, publish, rate limits, tests.
- **Rollback:** Revert this follow-up commit. Earlier PR 121 security commits remain until the branch is closed.

## 2026-12-24: PostPath PR 121 re-audit closes stored XSS, proxy spoofing, and publish URL expiry

- **Owner / status:** Independent re-audit of `cursor/postpath-p0-p1-security-4320`. No merge and no public deploy.
- **Decision:** `stage_media` accepts only raster images and common videos after magic-byte checks, and `/media/assets/:id` is served as an attachment with nosniff and a sandboxed CSP. Client IP ignores spoofed `X-Real-IP` unless a trusted proxy is explicitly configured. Authenticated API/MCP limits are keyed by tenant. Media downloads stream with a hard byte cap. Social OAuth state is bound to an HttpOnly browser nonce cookie. Publish remints signed media URLs at send time. Root and social-mcp lockfiles were updated so `npm audit --audit-level=high` is clean.
- **Rationale:** The re-audit confirmed the original P0s were closed and found stored XSS, proxy-header spoofing, stale signed URLs, shared-IP tenant throttling, unbounded downloads, and OAuth login CSRF.
- **Affected systems:** `packages/social-mcp` media, desk, OAuth, publish, rate limits, tests, root and package lockfiles.
- **Rollback:** Revert this follow-up commit. Earlier PR 121 security commits remain until the branch is closed.

## 2026-12-24: PostPath closes 2026-12-23 P0/P1 social-mcp security findings

- **Owner / status:** Independent post-merge audit follow-up for `packages/social-mcp`. Implemented on `cursor/postpath-p0-p1-security-4320`. No merge and no public deploy.
- **Decision:** Fail closed on Stripe webhooks without `STRIPE_WEBHOOK_SECRET`. Stop minting `postpath_owner` from MCP OAuth consent. Bind owner/workspace cookies to `tenant_id` and PIN fingerprint, reject garbage Bearer as a desk gate bypass, and require signed media URLs or a workspace session for `/media/assets/:id`. Map public Agency to 50 brands, stamp Checkout `tenant_id`, bind Meta/Google identities on direct `connect_accounts`, preserve approval across first schedule, sign upload `public_url`, poll Instagram containers, block SSRF redirects, and enforce plan MCP/API rate limits.
- **Rationale:** The 2026-12-23 audit reproduced unsigned billing events, owner-session minting, cross-tenant media reads, and the listed P1 control gaps on hosted PostPath.
- **Affected systems:** `packages/social-mcp` desk, billing, OAuth, media, publish, rate limits, tests.
- **Rollback:** Revert this branch. Production stays on the previous hosted PostPath until a later approved deploy.

## 2026-12-24: PostPath host about/pricing pages, approval-first copy, and hosted MCP tool list

- **Owner / status:** Audit follow-up for `postpath.dev`. Implemented on `cursor/postpath-audit-fixes-4117`. No merge and no public deploy.
- **Decision:** Serve PostPath About and Pricing at `postpath.dev/about` and `postpath.dev/pricing` through host rewrites plus middleware, because the 1stStep.ai `/about` and `/pricing` files otherwise win on those paths. Keep `www.1ststep.ai/about` and `www.1ststep.ai/pricing` unchanged. Homepage copy stays approval-first: every AI draft goes to Queue Draft, and per-brand Auto-post is optional after the owner opts in. Public MCP docs list the hosted tool set and omit `connect_socials`, `create_upload_url`, and `import_media`. Public plan labels follow the locked Free / Starter / Growth / Agency names at `$0` / `$29` / `$89` / `$199`.
- **Rationale:** Visitors on the PostPath host should never land on 1stStep.ai consultancy pages. Approval-first copy must match optional Auto-post. Developer docs must not advertise MCP tools the hosted server does not expose.
- **Affected systems:** `middleware.js`, `vercel.json`, `vite.config.js`, `postpath/`, `public/postpath/`, `public/.well-known/mcp/server-card.json`, `test/postpathMarketing.test.js`, `test/seoAeoSocialAudit.test.js`.
- **Rollback:** Revert this branch. Production stays on the previous PostPath host routing until a later approved deploy.

## 2026-12-24: PostPath hosted desk is multi-tenant, PIN fail-closed, and token-health aware

- **Owner / status:** Launch-audit blockers for `packages/social-mcp`. Implemented on `cursor/postpath-tenant-pin-health-f75a`. No merge and no public deploy.
- **Decision:** Hosted/public PostPath isolates each user in a tenant vault, refuses to start without `POSTPATH_OWNER_PIN` or `POSTPATH_OWNER_PIN_HASH`, and marks Meta/YouTube connections `needs_reconnect` when Graph/Google return invalid-token errors such as Meta code 190. Reviewer sandbox workspaces are empty and cannot see owner brands. Stripe checkout remains dry-run scaffolding.
- **Rationale:** A single shared vault on `mcp.postpath.dev` would expose the owner's brands. Unlocked desk pages and stale `connected` status were launch blockers.
- **Affected systems:** `packages/social-mcp` store, desk, MCP OAuth, publish health, tests, readiness docs.
- **Rollback:** Revert this branch. Localhost desk stays single-owner when `POSTPATH_PUBLIC_BASE_URL` is unset.

## 2026-12-24: PostPath audit fixes for approval, signup, billing, and SQLite

- **Owner / status:** Independent audit follow-up on PR #119. No merge and no live Stripe/Meta submission.
- **Decision:** Rejected scheduled posts are unscheduled. `publishDue` rechecks approval, destination lock, and past-due billing. OAuth `state` uses a separate HMAC purpose, one-time nonce, and no PKCE verifier in the token. Self-signup cannot write server OAuth app credentials. Workspace signup needs a normalized email and IP cap. Trial starts on first Meta/Google link. `$89` Agency is 15 brands; `$199` Scale is 50. Storage uses SQLite WAL with `db.json` migration.
- **Rationale:** The audit reproduced approval bypasses, credential overwrite, open media, unlimited workspaces, and billing mistakes on this branch.
- **Affected systems:** `packages/social-mcp` desk, engine, store, billing, OAuth, MCP tools, tests.
- **Rollback:** Revert the audit-fix commit. Earlier tenant/PIN/trial commits remain.

## 2026-12-24: PostPath hosted tenants start a 30-day Pro trial

- **Owner / status:** Added to the same launch-audit PR after the tenant isolation work. No merge, no live Stripe, no Meta submission.
- **Decision:** New hosted tenants get a 30-day Pro trial (3 brands, no card). After `trial_ends_at` without a paid subscription they drop to Free (1 writable brand; extras stay read-only). Brand slots are enforced in `store.upsertProfile`. Meta/Google account IDs cannot start a second trial. Checkout and Customer Portal stay dry-run unless `POSTPATH_STRIPE_LIVE=true`.
- **Rationale:** Reviewers and new users need Pro limits without exposing owner brands or taking payment in this change set.
- **Affected systems:** `packages/social-mcp` tenants, store, desk UI, billing hooks, reminder mailer, tests.
- **Rollback:** Revert the trial commits. Isolation, PIN, and token-health fixes remain if only the trial commit is reverted.

## 2026-12-24: PostPath hero uses the branded 45-second demo

- **Owner / status:** Evan asked to replace the four-step animated hero loop with the approved 45-second demo, then add a branded frame and a synced three-beat chapter strip. No merge and no public deploy.
- **Decision:** Keep the real demo player in the hero. Wrap it in a PostPath stage with the logo, wordmark, and `PostPath · 45-sec walkthrough` badge. Add three chapter beats — Draft in your AI, Approve every post, and Queue safely per brand — that highlight from `currentTime` and jump the video when clicked. Keep the rest of the guided journey, locked pricing, and waitlist unchanged.
- **Rationale:** A first-time visitor should see the real product and the three actions in a few seconds, without reading a paragraph.
- **Affected systems:** `postpath/index.html`, `postpath/postpath.css`, `postpath/postpath.js`, `test/postpathMarketing.test.js`.
- **Rollback:** Revert this follow-up. Production stays on the previous PostPath landing until a later approved deploy.

## 2026-12-24: PostPath Agency and Scale include Brand Command Center

- **Owner / status:** Founder pricing-copy update during the guided-journey rebuild. No merge and no public deploy.
- **Decision:** Keep locked monthly prices at `$0` / `$29` / `$89` / `$199`. Include Brand Command Center + AI-readable Founder Brief in the `$89` and `$199` tiers. Offer the same pair as an optional `+$29/mo` add-on on the `$29` tier. Keep the pricing cards scannable and free of protocol jargon.
- **Rationale:** Buyers need to see what the higher plans include without leaving the pricing section.
- **Affected systems:** `postpath/index.html`, `postpath/developers/index.html`, `public/postpath/llms.txt`, `public/postpath/llms-full.txt`, `test/postpathMarketing.test.js`.
- **Rollback:** Revert the pricing-copy lines. Locked tier prices stay unchanged.

## 2026-12-24: PostPath homepage becomes a guided customer-journey landing

- **Owner / status:** A visitor told the founder they still could not tell what PostPath does from the long landing page. Evan asked for a Linear/Vercel-grade guided journey with no scroll fatigue. No merge and no public deploy.
- **Decision:** Rebuild `postpath.dev` as a short human path: minimal header, jargon-free hero with a four-step animated product loop, a three-panel Problem → Relief → Payoff story, locked `$0` / `$29` / `$89` / `$199` pricing, and the existing Join Early Access waitlist. Park MCP, OAuth, brand isolation, AI clients, FAQ, and operating limits on `/developers`, with rewrites for `postpath.dev/developers` and preview `/postpath/developers`. Keep JSON-LD, `llms.txt`, `llms-full.txt`, `/docs`, and `/api/postpath-waitlist` payload keys `email`, `primary_ai_client`, and `use_case`. Preserve the later main-branch entity facts: Evan Pancis, Pancis Financial Consulting LLC / 1stStep.ai, and the updated FAQ JSON-LD.
- **Rationale:** First-time visitors need the whole product in one glance. Developers and AI search still need the technical facts, just not in the conversion path.
- **Affected systems:** `postpath/index.html`, `postpath/developers/index.html`, `postpath/postpath.css`, `postpath/postpath.js`, `vercel.json`, `vite.config.js`, `public/postpath/llms.txt`, `public/postpath/llms-full.txt`, `public/postpath/sitemap.xml`, `test/postpathMarketing.test.js`.
- **Rollback:** Revert this branch. Production stays on the previous PostPath landing until a later approved deploy.

## 2026-12-24: Homepage becomes a two-path journey

- **Owner / status:** Requested homepage conversion rewrite for `www.1ststep.ai`. Local implementation only. No merge and no public deploy.
- **Decision:** Replace the long portfolio tour with a two-path first screen: business owners book through the existing `/book/` calendar, and learners go to `/course/`. Put the Universal Relocations story immediately below the hero using only facts already on the homepage. Collapse services into Audit, Build, and Automate lanes. Remove DaySetGo and Lyons Life from the homepage. Keep privacy, terms, FAQ, course, booking, and the Facebook URL, which returned 200 rather than 400. Add the existing `partners.1ststep.ai` footer link. Leave SEO title, description, canonical, OG tags, and JSON-LD unchanged.
- **Rationale:** The previous homepage asked visitors to scroll through seven projects and six services before the next step was obvious.
- **Affected systems:** `index.html`, `src/home-v3.css`, `src/home-v3.js`, homepage tests.
- **Rollback:** Revert this branch. Production stays on the current homepage until a later approved deploy.

## 2026-12-23: PostPath landing uses plain-English copy for business owners

- **Owner / status:** Evan asked for a focused clarity rewrite after visitor feedback that the page did not explain what PostPath does, then asked to drop the landing page to a 5th-grade reading level. No merge and no public deploy.
- **Decision:** Change the H1 to “AI writes your social posts. You approve before they go live.” Make How it works a visual 3-step storyboard. Keep the visual upgrades, locked pricing, Join Early Access CTA, waitlist form, and machine-readable MCP/OAuth specs. Use dead-simple visible copy. Label SkillSprout / Swing Trade Pros / 1stStep.ai as sample business pages inside PostPath. Keep MCP, OAuth, API, token, and revision-lock jargon out of visible headlines and main copy. Keep complete SoftwareApplication and FAQPage JSON-LD plus llms.txt / llms-full.txt for AI search, including Evan Pancis, Pancis Financial Consulting LLC / 1stStep.ai.
- **Rationale:** Humans should get the product in a few seconds from pictures and short lines. AI search still needs the exact protocol, official API, pricing, and entity facts.
- **Affected systems:** `postpath/index.html`, `postpath/postpath.css`, `postpath/postpath.js`, `test/postpathMarketing.test.js`.
- **Rollback:** Revert this follow-up. Production stays on the previous PostPath landing until a later approved deploy.

## 2026-12-23: PostPath waitlist accepts Vercel KV and Upstash REST env names

- **Owner / status:** Evan requested a follow-up so `/api/postpath-waitlist` keeps using the attached `main-website-repo` KV / Upstash Redis REST store, including standard Upstash and prefixed env names. No merge and no public deploy.
- **Decision:** Resolve waitlist Redis REST credentials from `KV_REST_API_URL` + `KV_REST_API_TOKEN`, then `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN`, then a prefixed pair of those names. Prefer that KV backend whenever a pair is present. Keep `POSTPATH_SUPABASE_URL` + `POSTPATH_SUPABASE_SERVICE_ROLE_KEY` as the fallback. Do not truncate REST tokens. Keep namespaced `postpath:waitlist:` keys, lowercase-email dedupe, honeypot/rate/size hygiene, and fail-closed `503` when no store is configured.
- **Rationale:** The shared project store is already attached as Vercel KV. Supporting the equivalent Upstash REST names and prefixed variants keeps preview or alternate integrations from returning `503 waitlist_unavailable`. Preferring KV matches the store already used by the rest of this project.
- **Affected systems:** `api/postpath-waitlist.js`, `lib/postpath/waitlist.js`, `test/postpathWaitlist.test.js`, `postpath/index.html`, `postpath/postpath.js`, `.env.example`, `docs/POSTPATH.md`.
- **Rollback:** Close the draft PR. Production stays on the current KV waitlist path until a later approved deploy.

## 2026-12-23: PostPath landing sells the three controls and keeps specs machine-readable

- **Owner / status:** Evan reviewed the live PostPath page and asked to bundle conversion and UI fixes into the Grok/Gemini icon PR. No merge and no public deploy.
- **Decision:** Replace the three flat “Three controls” wireframes with interactive mini-UI demos for brand isolation, revision-locked approval, and Brand Command Center. Remove the visible Security, Specs & Builder section from the human page flow. Keep builder attribution in the footer. Keep MCP, OAuth, media, and network specs in JSON-LD and `llms.txt`. Restyle the Join Early Access form as a premium conversion card without changing the waitlist endpoint, locked pricing, H1, or primary CTA text.
- **Rationale:** Human visitors need product proof and a clear waitlist path. Technical operating limits still need to stay available to AI search without interrupting the conversion flow.
- **Affected systems:** `postpath/index.html`, `postpath/postpath.css`, `postpath/postpath.js`, `public/postpath/llms.txt`, `public/postpath/llms-full.txt`, `test/postpathMarketing.test.js`.
- **Rollback:** Revert this follow-up on the draft PR. Production stays on the previous PostPath landing until a later approved deploy.

## 2026-12-23: PostPath hero workspace shows full brand creatives

- **Owner / status:** Follow-up polish on the PR #113 hero workspace after the first compact layout still cropped the SkillSprout worksheet and letterboxed locked-brand previews. No merge and no public deploy.
- **Decision:** Show each brand creative at its native 4:5 or 16:9 frame inside a centered platform card. Use the canonical 1stStep.ai logo on the 1stStep drafts. Keep the approval rail, scope lock, and 45-second demo player unchanged in behavior.
- **Rationale:** A cropped worksheet and a postage-stamp chart made the workspace look unfinished even after the developer chrome was removed.
- **Affected systems:** `postpath/index.html`, `postpath/postpath.css`, `postpath/postpath.js`, `public/assets/postpath/`, `test/postpathMarketing.test.js`.
- **Rollback:** Revert this follow-up on the draft PR. Production stays on the previous PostPath landing until a later approved deploy.

## 2026-12-23: PostPath hero workspace uses a compact two-column SaaS layout

- **Owner / status:** Evan rejected the previous hero sandbox screenshot as amateur and asked for a Linear / Vercel / Raycast-grade workspace on PR #113. No merge and no public deploy.
- **Decision:** Replace the three-column sandbox with a compact app window: 208px workspace sidebar, one platform post card with inline caption editing, and a right approval rail. Keep SkillSprout active, Swing Trade Pros and 1stStep.ai locked, owner approval, and caption-edit re-approval. Remove debug traces, revision hashes, duplicate preview cards, and the separate caption textarea. The 45-second demo player stays unchanged. The preview never claims public live publishing.
- **Rationale:** The previous stage had empty columns, duplicate images, raw form chrome, and developer copy that made the product look unfinished.
- **Affected systems:** `postpath/index.html`, `postpath/postpath.css`, `postpath/postpath.js`, `public/assets/postpath/`, `test/postpathMarketing.test.js`.
- **Rollback:** Revert this commit on the draft PR. Production stays on the previous PostPath landing until a later approved deploy.

## 2026-12-23: PostPath sandbox uses SkillSprout, Swing Trade Pros, and 1stStep.ai

- **Owner / status:** Evan asked the PostPath hero sandbox on PR #113 to use his real owned brands. No merge and no public deploy.
- **Decision:** Replace the Velo Running, Apex Coffee, and Northshore Studio placeholders with SkillSprout as the active brand and Swing Trade Pros plus 1stStep.ai as locked brands. Use the live SkillSprout icon and worksheet, the live Swing Trade Pros logo and sample dashboard chart, and the canonical 1stStep.ai logo. Keep owner approval, revision-hash reset, and the 45-second demo player. The preview never claims public live publishing.
- **Rationale:** Placeholder brands did not show the actual multi-brand desk Evan runs. Authentic marks and product visuals make brand isolation readable without inventing client logos.
- **Affected systems:** `postpath/index.html`, `postpath/postpath.css`, `postpath/postpath.js`, `public/assets/postpath/`, `test/postpathMarketing.test.js`.
- **Rollback:** Revert this commit on the draft PR. Production stays on the previous PostPath landing until a later approved deploy.

## 2026-12-23: PostPath hero stage becomes a clickable brand-isolated sandbox

- **Owner / status:** Evan asked for the hero product card on PR #113 to become a clickable PostPath workspace. No merge and no public deploy.
- **Decision:** Replace the sparse chapter card with a local interactive preview. Velo Running stays the active brand. Apex Coffee and Northshore Studio stay locked, with a scope-lock explanation and an owner-only read-only peek. Approval queues a draft and a later caption edit requires re-approval. The 45-second demo player is unchanged. The preview never claims public live publishing.
- **Rationale:** The previous hero card showed one chat bubble and did not let a visitor try brand isolation or revision-locked approval.
- **Affected systems:** `postpath/index.html`, `postpath/postpath.css`, `postpath/postpath.js`, `public/assets/postpath/`, `test/postpathMarketing.test.js`.
- **Rollback:** Revert this commit on the draft PR. Production stays on the previous PostPath landing until a later approved deploy.

## 2026-12-23: PostPath landing embeds the approved 45-second product demo

- **Owner / status:** Evan approved the 45-second PostPath product demo and asked for it on PR #113. No merge and no public deploy.
- **Decision:** Serve `public/assets/postpath/postpath-demo.mp4` and `postpath-demo-poster.webp` from the PostPath static assets folder. Embed the player in `#demo-video-stage` with muted autoplay, a control pill, and a caption that the workflow uses illustrative brands. Change the hero headline to “Draft in AI. Approve each post. Queue safely.” so one approval is not described as covering every brand. Keep Join Early Access, owner-pilot status, and brand isolation.
- **Rationale:** The previous player used the older 28-second walkthrough. The approved demo is the current product recording, and the headline has to match the end card without implying one approval publishes every brand.
- **Affected systems:** `postpath/index.html`, `postpath/postpath.css`, `postpath/postpath.js`, `public/assets/postpath/`, `test/postpathMarketing.test.js`.
- **Rollback:** Revert this commit on the draft PR. Production stays on the previous PostPath landing until a later approved deploy.

## 2026-12-23: PostPath marketing page uses a centered widescreen product stage

- **Owner / status:** Evan rejected the previous PostPath preview layout and approved a centered widescreen overhaul. Draft PR only. No merge and no public deploy.
- **Decision:** Replace the two-column hero with a centered obsidian stage. H1 is “Draft in AI. Approve once. Queue every brand.” Primary CTA stays Join Early Access. The waitlist form moves below the fold. The product stage uses Velo Running, Apex Coffee, and Northshore Studio instead of Brand A / Brand B placeholders. Keep owner-pilot / Meta App Review status, locked pricing, the 6 FAQ items, and builder attribution. The existing 28-second walkthrough stays in the demo player until a later recording replaces it.
- **Rationale:** The previous preview was too wordy and did not show what the tool does. The approved layout has to make social publishing obvious in the first screen.
- **Affected systems:** `postpath/index.html`, `postpath/postpath.css`, `postpath/postpath.js`, `test/postpathMarketing.test.js`.
- **Rollback:** Revert this commit on the draft PR. Production stays on the previous PostPath landing until a later approved deploy.

## 2026-12-23: PostPath marketing rebuild for Early Access, MCP desk, and AI search

- **Owner / status:** Evan requested a PostPath marketing rebuild with Marketing Desk compliance copy. Draft PR only. No merge and no public deploy.
- **Decision:** Rebuild `postpath.dev` as an MCP-native multi-brand publishing desk in Early Access. Keep Join Early Access as the primary CTA. Do not claim public live publishing or self-serve OAuth onboarding is open. Keep locked pricing, brand isolation, official-API positioning, and builder attribution. Serve PostPath `/llms-full.txt` on PostPath hosts without replacing the 1stStep.ai file. Name Buffer and Metricool only in architectural comparison copy.
- **Rationale:** The previous landing claimed live Facebook, Instagram, and YouTube publishing. Marketing Desk required Early Access language, owner-pilot / Meta App Review status, and exact FAQ/GEO copy. Hosted MCP certificates and public onboarding remain unverified as generally available.
- **Affected systems:** `postpath/`, `public/postpath/`, `middleware.js`, `vercel.json`, sitemaps, PostPath tests.
- **Rollback:** Close the draft PR. Production stays on the previous PostPath landing until a later approved deploy.

## 2026-12-23: PostPath waitlist persists in existing Vercel KV

- **Owner / status:** Evan requested a draft PR that switches PostPath waitlist storage to the existing Vercel KV / Upstash Redis store on `main-website-repo`. No merge and no public deploy.
- **Decision:** Persist `/api/postpath-waitlist` signups in the shared KV store already used by this project through `KV_REST_API_URL` and `KV_REST_API_TOKEN`. Keep optional Supabase writes only when `POSTPATH_SUPABASE_URL` and `POSTPATH_SUPABASE_SERVICE_ROLE_KEY` are both set. Namespace KV keys under `postpath:waitlist:` with a per-lead record, a brand + lowercase email claim key, and a brand sorted-set index.
- **Rationale:** Production currently returns `503 waitlist_unavailable` because Supabase waitlist env vars are unset, while the attached KV store is already available at no extra service.
- **Affected systems:** `api/postpath-waitlist.js`, `lib/postpath/waitlist.js`, `test/postpathWaitlist.test.js`, `.env.example`, `docs/POSTPATH.md`.
- **Rollback:** Close the draft PR. Production stays on the current fail-closed waitlist until a later approved deploy.

## 2026-12-19: PostPath walkthrough video on the landing page

- **Owner / status:** Evan requested a draft PR that embeds the approved 28-second 16:9 PostPath walkthrough and poster. No merge and no public deploy.
- **Decision:** Restore the landing-page walkthrough player now that a real recording exists. Serve `public/assets/postpath/postpath-walkthrough.mp4` and `public/assets/postpath/postpath-walkthrough-poster.png` at `/assets/postpath/` so `postpath.dev`, `www.1ststep.ai/postpath/`, and Vercel previews resolve the same files. Keep the existing 3-step showcase, single `<h1>`, and SEO/AEO tags. The player uses native `controls`, `playsinline`, `preload="metadata"`, the poster image, and an MP4 `<source>`, with a download fallback instead of the old empty-player placeholder.
- **Rationale:** PR #108 removed the empty player until a real recording existed. The approved walkthrough is that recording.
- **Affected systems:** `postpath/index.html`, `postpath/postpath.css`, `public/assets/postpath/`, `test/postpathMarketing.test.js`.
- **Rollback:** Close the draft PR. Production stays on the current PostPath landing until a later approved deploy.

## 2026-12-19: PostPath teardown copy, waitlist CTA, and locked pricing

- **Owner / status:** Evan requested seven PostPath teardown fixes as a draft PR off current `main`. No merge and no public deploy.
- **Decision:** Remove the empty walkthrough `<video>` player until a real recording exists. Replace waitlist “Connect Free” CTAs with “Join Early Access”. State live networks as Facebook Pages, Instagram, and YouTube, with LinkedIn and TikTok on the waitlist. Replace the agency cross-post line with strict brand-isolation copy. Lock public pricing at Free `$0/mo` (1 brand, 1 seat), Pro `$29/mo` (up to 3 brands, 2 seats), Agency `$89/mo` (up to 15 client brands, 10 seats), and Scale `$199/mo` (up to 50 client brands, unlimited seats, custom over 50). Remove the vidIQ comparison. Add a Security, Specs & Builder section above FAQ using only verified `packages/social-mcp` behavior.
- **Rationale:** The live landing over-claimed networks, called a waitlist a free connect, showed a broken player, used price ranges, and compared PostPath to vidIQ.
- **Affected systems:** `postpath/index.html`, `postpath/docs/index.html`, `postpath/postpath.css`, `public/postpath/llms.txt`, `test/postpathMarketing.test.js`.
- **Rollback:** Close the draft PR. Production stays on the previous PostPath landing until a later approved deploy.

## 2026-12-19: SEO, AEO, and social-link audit fixes for 1stStep.ai and PostPath

- **Owner / status:** Evan requested a draft preview of the Dec 19 SEO, AI-search, and social-link audit. Implemented on `cursor/seo-aeo-social-audit-0fd7` as a draft PR targeting `main`. No merge and no public deploy.
- **Decision:** Point SkillSprout at `https://skillsproutworksheets.com/`. Add visible homepage social links and expand 1stStep.ai Organization `sameAs`. Shorten the homepage title and description. Publish `/llms-full.txt`. Give PostPath its own `llms.txt`, `sitemap.xml`, and `robots.txt`, serve `https://postpath.dev/` as a 200 rewrite, keep a single PostPath `<h1>`, add PostPath Organization/WebSite JSON-LD, and ship a 1200×630 Open Graph image. Host-scoped `vercel.json` rewrites are not enough when the 1stStep files already exist on disk, so Routing Middleware rewrites those PostPath host paths before the filesystem. The apex `1ststep.ai` → `www.1ststep.ai` 307 is a Vercel Domain setting, not a `vercel.json` redirect.
- **Rationale:** Search and answer engines were seeing stale SkillSprout URLs, incomplete social identity, oversized homepage metadata, a missing `llms-full.txt`, and PostPath hosts serving 1stStep discovery files plus a temporary root redirect.
- **Affected systems:** homepage, work page, about JSON-LD, `public/llms.txt`, `public/llms-full.txt`, sitemaps, PostPath landing, `vercel.json`, `middleware.js`, tests.
- **Rollback:** Revert this draft branch. Production stays unchanged until a later approved deploy.

## 2026-12-19: PostPath conversion, waitlist, docs, and pricing overhaul

- **Owner / status:** Evan requested a PostPath conversion overhaul as a draft PR only. No merge and no public deploy.
- **Decision:** Keep the PostPath midnight/electric/violet identity, dark connector bar, and existing logo. Rewrite the public landing around early-access capture, a plain-English hero, a 3-step product showcase, and four pricing tiers that scroll to the waitlist. Move OAuth 2.1, PKCE, Human/Agent view, MCP tool tables, and client JSON to `/docs`. Store leads in shared `waitlist_leads` through a service-role API. Analytics read `VITE_POSTHOG_KEY` and `VITE_CF_ANALYTICS_TOKEN` and no-op when unset.
- **Rationale:** The previous page mixed buyer conversion with developer setup and self-limiting demo labels. Creators and agencies need a clear waitlist path; developers still need the MCP setup on `/docs`.
- **Affected systems:** `postpath/`, `api/postpath-waitlist.js`, `src/analytics.js`, `supabase/migrations/20261219_create_waitlist_leads.sql`, host-scoped `vercel.json` docs rewrites, tests. `1ststep.ai` pages, discovery files, and lockfiles stay unchanged.
- **Rollback:** Close the draft PR. Production PostPath remains the previous landing until a later approved deploy.

## 2026-12-19: PostPath privacy, terms, and live Auto-post copy

- **Owner / status:** Evan asked to prepare `postpath.dev` for AI/MCP marketplace submissions and to update Auto-post copy after PR #101 and PR #104. Implemented on `cursor/postpath-legal-marketplace-5b54` as a draft PR targeting `main`. No merge and no public deploy.
- **Decision:** Publish PostPath-specific Privacy Policy and Terms of Service at `postpath/privacy/index.html` and `postpath/terms/index.html`. Host-scoped Vercel rewrites serve `https://postpath.dev/privacy` and `https://postpath.dev/terms` (and the `www` hosts) from those files. `1ststep.ai` keeps `/privacy.html` and `/terms.html`. Landing-page Auto-post copy now describes the live owner-only per-brand toggle beside default Review. Unshipped inbox, analytics, comment-to-DM, kill switch, Brand Firewall, GoHighLevel webhooks, and the agency partner program stay labeled Roadmap.
- **Rationale:** Marketplace listings need crawlable product legal pages and honest live-versus-roadmap copy. Auto-post shipped; the public page should say so without claiming unshipped inbox or attribution features.
- **Affected systems:** `postpath/`, `vercel.json`, `vite.config.js`, discovery files, sitemaps, marketplace checklist, `test/postpathMarketing.test.js`.
- **Rollback:** Revert this branch. Production stays on the previous PostPath pages until a later approved deploy.

## 2026-12-19: PostPath visual-first landing tighten

- **Owner / status:** Evan reviewed the draft preview and asked for less Human-view text, GUI walkthrough mockups, and a connector row modeled on his AI connector screenshot with the PostPath logo. Implemented on draft PR #102. No merge and no public deploy.
- **Decision:** Shorten the Human landing page and show the three-step flow as app-window mockups. Step 1 uses a dark connector row with the existing PostPath mark, “PostPath Hosted”, “Connected · 1 account”, Add account, and Manage. The row is labeled illustrative. Kill switch, Brand Firewall, GoHighLevel webhooks, and the agency partner program stay marked Roadmap. Long OAuth and tool detail stays in Agent view, FAQ, and discovery files.
- **Rationale:** The preview was too text-heavy. The connector row should look like the control people already use in Grok, Claude, ChatGPT, and Cursor.
- **Affected systems:** `postpath/index.html`, `postpath/postpath.css`, `postpath/postpath.js`, `test/postpathMarketing.test.js`.
- **Rollback:** Revert this commit on the draft branch.

## 2026-12-19: PostPath canonical domain and landing controls

- **Owner / status:** Evan purchased `postpath.dev` and approved folding domain wiring and landing upgrades into draft PR #102. No merge and no public deploy.
- **Decision:** Treat `https://postpath.dev/` as the canonical PostPath site and `https://mcp.postpath.dev/mcp` as the canonical MCP URL. Keep `postpath.1ststep.ai`, `/postpath/`, and the currently responding MCP host `https://postpath-mcp.1ststep.ai/mcp` working and disclosed, because `postpath.dev` and `mcp.postpath.dev` resolved in DNS but did not complete HTTPS when checked. Add a Human/Agent view, an illustrative approval sandbox, a security strip, and buyer tabs. Agency Brand Firewall, GoHighLevel webhooks, and an Agency Partner program stay labeled not live. The approval sandbox is a browser demo and does not publish.
- **Rationale:** The purchased domain should be the public canonical once attached, without sending agents only to a host that is not yet serving TLS, and without claiming unshipped agency features.
- **Affected systems:** `postpath/`, discovery files, robots, sitemaps, `vercel.json` host rewrites, tests, marketplace checklist.
- **Rollback:** Revert this commit on the draft branch.

## 2026-12-19: PostPath AI search and MCP discovery files

- **Owner / status:** Evan asked to make `postpath.1ststep.ai` and the PostPath MCP tool easier for AI search, agents, and MCP directories to discover. Implemented on `cursor/postpath-landing-rebuild-8104` as part of draft PR #102. No merge and no public deploy.
- **Decision:** Publish static discovery files and page markup: AI crawler allow rules, PostPath `llms.txt`, MCP server card, registry `server.json`, JSON-LD, and a visible Connect in Any AI block. Hosted MCP URL is `https://postpath-mcp.1ststep.ai/mcp`. Claims stay limited to live OAuth metadata, current tools, and labeled roadmap items. No marketplace “featured on” badges. This request explicitly allows `Google-Extended` and `Applebot-Extended`, which a 2026-11-11 note had left off the named robots list.
- **Rationale:** Agents and directories need crawlable HTML plus machine-readable MCP metadata. The hosted endpoint already answers OAuth discovery and returns 401 without a token.
- **Affected systems:** `postpath/`, `public/llms.txt`, `public/postpath/`, `public/.well-known/mcp/server-card.json`, robots, sitemaps, `vercel.json` host rewrites for PostPath `llms.txt` and `server.json`, tests, marketplace checklist.
- **Rollback:** Revert this commit; discovery files and crawler allow rules return to the previous public set.

## 2026-12-19: PostPath landing page conversion rebuild

- **Owner / status:** Evan requested a PostPath landing rebuild modeled on a high-converting SaaS lead flow, then clarified: keep PostPath’s own color scheme and brand identity; copy conversion flow only. After review of PR #102, Evan asked that the public page not name a competing scheduler. Implemented on `cursor/postpath-landing-rebuild-8104` as a draft PR targeting `main`. No merge and no public deploy.
- **Decision:** Rebuild `/postpath/` with a clear conversion cadence: strong above-the-fold headline and CTA, value band, alternating feature showcases, honest PostPath vs traditional social schedulers comparison, numbered steps, FAQ, and closing CTA. Keep the existing PostPath kit: Midnight `#0B1020`, Electric `#3B82F6`, Violet `#8B5CF6`, Sunrise `#FF6B6B`, Sora + Inter, and the 3D P+play mark. Do not name a competing product on the public page. Roadmap items stay labeled Coming Soon. No fake metrics, testimonials, or partner claims.
- **Rationale:** The previous page sold a local connector demo. The current product is MCP-first publishing with owner approvals. The page needs a clearer lead path without changing PostPath identity or `packages/social-mcp`.
- **Affected systems:** `postpath/index.html`, `postpath/postpath.css`, `postpath/postpath.js`, `test/postpathMarketing.test.js`. Host rewrites, logo assets, and the social MCP package stay unchanged.
- **Rollback:** Revert this branch; production `/postpath/` remains the previous marketing page until a later approved deploy.

## 2026-12-19: PostPath Auto-post publish uses owner trust, not a hidden queue:approve gate

- **Owner / status:** Evan reported a live PostPath UX bug: after turning Auto-post on, `publish_post` still failed unless the MCP token had `queue:approve`. Implemented on `cursor/postpath-autopost-publish-scope-61d6` as a draft PR targeting `main`. No merge and no deploy.
- **Decision:** The authenticated owner page is the only place that can switch a brand between Review and Auto-post. When Auto-post is on, `publish_post` accepts a standard MCP token with `drafts:write`. `queue:approve` is not required for that path. Review drafts still need owner approval. Assistants cannot self-approve, approve-all, or raise trust mode. Hosted MCP now enforces token scopes; local stdio stays ungated.
- **Rationale:** Auto-post is an owner trust decision. A second buried OAuth checkbox made that click look successful while publish still failed. Scope `queue:approve` must never become assistant self-approval.
- **Affected systems:** `packages/social-mcp` MCP tools, OAuth consent copy, owner trust UI, posting-permissions payload, tests.
- **Rollback:** Revert this branch. Brands stay in their stored trust mode; Review remains the default.

## 2026-12-19: PostPath P0 hosted MCP, approval links, and media uploads

- **Owner / status:** Evan requested P0 of the PostPath Universal AI-Client Full-Automation Blueprint. Implemented on `cursor/postpath-p0-universal-mcp-b193` as a draft PR targeting `main`. No merge and no public deploy.
- **Decision:** Keep local stdio + desk mode, and add a configurable public HTTPS base (`POSTPATH_PUBLIC_BASE_URL`) for MCP discovery, DCR, CIMD, social OAuth callbacks, 1-click approval links, and `connect_socials`. Approvals are content-hash bound. Assistants cannot self-approve or raise trust mode. `pin_required` copy is driven by whether `POSTPATH_OWNER_PIN` is set. Media uploads use short-lived signed URLs plus `import_media`; `stage_media` stays for local base64.
- **Rationale:** `main` currently has the earlier local connector. P0 prepares hosted MCP without requiring a local desk for approval or connection, while preserving localhost.
- **Affected systems:** `packages/social-mcp` engine, desk, OAuth, MCP HTTP, media, tests, README.
- **Deferred to P1:** Modes B/C guardrails, directory listings, ChatGPT fileParams, Drive/Dropbox import, OpenAPI gateway, passkey login.
- **Rollback:** Revert the P0 branch; local desk behavior remains the previous default when `POSTPATH_PUBLIC_BASE_URL` is unset.

## 2026-11-11: Public conversion polish preview

- **Owner / status:** Evan authorized implementation on `site/conversion-polish`, commit/push, and a draft PR only. Locally verified; no production deployment or merge authorized.
- **Decision:** Use the approved “Get more from the business you already have.” hero outcome with one booking action. Standardize public booking actions as “Free Bottleneck Call,” a free 30-minute conversation with Evan, at `/book/`. This explicitly supersedes the older hero/CTA and website-only calendar-label decisions for this scope; the LeadConnector URL stays exactly unchanged.
- **Rationale:** Reduce competing first-screen actions, align the offer through pricing/services/booking, and improve contrast and mobile readability while retaining PR #81’s dark/lime Archivo direction and intact official logo.
- **Affected systems:** Homepage, pricing, service pages, booking/confirmation, work/tools chrome, and standard public header labels. Journey, fit check, campaign and tool behavior remain unchanged. No new data handling, APIs, integrations, payments, calendar configuration, or pricing changes.
- **Preserved authority:** Commit `05bc3a9` remains an ancestor; `/card` and `og-home-v3` assets are unchanged. PR #82 is excluded and should be rebased later. Existing course mailto waitlist and approved prices remain.
- **Evidence / dependencies:** See `docs/qa/conversion-polish/README.md`. Preview deployment is a review artifact, not production verification. Calendar booking submission and downstream notifications are not exercised. Production release requires separate approval and release verification.
- **Rollback:** Revert the conversion-polish commit; do not remove the preceding share-image/card commit.


## 2026-11-09: Homepage redesign preview from Evan's mockup

- **Status / owner:** Evan supplied a new homepage mockup and approved building it as a preview with truth corrections. Draft PR only. No merge, no production deploy, no domain or DNS change.
- **Decision:** The homepage follows the mockup: dark hero with the H1 "Turn your business into a connected, lead-generating system.", eyebrow "Websites • Automation • Apps", Get Started (to `/book/`) and See Our Work (to `#work`), and a CSS Business Command Center laptop labeled Illustrative data with no percentages. A light band holds three pillars, Lyons Life and Universal Relocations case cards (illustrative and fictional-sample labels), a SkillSprout card, and a course banner for Practical AI for Business Beginners at a planned $297, marked coming soon with an email waitlist and no checkout. Services and starting prices, Audit/Build/Grow, the Alon Bendory video, the six Google reviews, founder, FAQ, and a booking band follow. Nav: Services menu, Work, SkillSprout, Course, Pricing, Morris Plains, NJ, and Let's Talk. Consulting is listed at $200/hr on the homepage, `/pricing/`, and `public/llms.txt`, per Evan's approved price list.
- **Corrections vs. mockup:** "Mastering Business AI" / "THE PREMIUM COURSE" replaced by the official course name with no enrollment claim; mockup metrics (+37%, +62%, +28%, Active Leads 128 / +34%) removed; "AI" dropped from the eyebrow; SkillSprout spelling; "See It In Action (2 min)" replaced by See Our Work because no two-minute video exists.
- **Affected systems:** `index.html`, `src/home-v3.css`, `src/home-v3.js`, `pricing/index.html`, `public/llms.txt`, homepage tests. `src/home-v2.css` and `src/home-v2.js` stay for `/work/` and `/pricing/`.
- **Rollback:** Close the draft PR, or revert the branch commit.

## 2026-10-27: PostPath marketing site on postpath.1ststep.ai

- **Status / owner:** Evan named the product URL `postpath.1ststep.ai` and asked for a conversion-focused marketing site with live demo. Implemented on `cursor/social-local-mcp-c683`. Preview/PR only until domain is attached and deploy is approved.
- **Decision:** Ship `postpath/index.html` as the PostPath marketing site. Canonical host is `https://postpath.1ststep.ai/`. Same page is available at `https://www.1ststep.ai/postpath/`. Vercel host rewrites map `postpath.1ststep.ai` to `/postpath/*`. Visual system copies the approved PostPath brand kit (`postpath-brand-board.png` + `postpath-hero-banner.png`): Midnight `#0B1020`, Electric `#3B82F6`, Violet `#8B5CF6`, Sunrise `#FF6B6B`, Sora + Inter, 3D glass P+play mark, neon rings/light trails, laptop Connected Accounts hero, capability icons, keyword pills, glowing social tiles, nav “Download for Mac”. Early access uses a prefilled mailto to `evan@1ststep.ai` (nothing stored on the page). The on-page desk is a simulated interactive demo, labeled as such. No fake testimonials or metrics. Parent homepage CTA stays Begin Your Journey / Book a call—PostPath is a product subdomain. The locked 1stStep logo is never replaced.
- **Rationale:** The sellable connector needs its own conversion surface without stealing the consultancy homepage.
- **Affected systems:** `postpath/`, `vercel.json`, Vite input, sitemaps, `public/llms.txt`, discoverability test.
- **Verification:** `npm test` discoverability; visual screenshot of `/postpath/`. DNS + Vercel domain `postpath.1ststep.ai` still require Evan to attach in the Vercel project.
- **Rollback:** Remove `postpath/` route and host rewrites; drop sitemap entries.

## 2026-10-27: Product name is PostPath by 1stStep.ai

- **Status / owner:** Evan chose the name. Same branch `cursor/social-local-mcp-c683`. No production website deploy.
- **Decision:** The sellable connector is named **PostPath by 1stStep.ai**. UI, docs, and launchers use that name. MCP server key in Cursor is `postpath`. Technical package path remains `packages/social-mcp` and vault dir `~/.social-mcp` for continuity.
- **Rationale:** Consumer name should not say MCP. PostPath is clear and brandable under 1stStep.ai.
- **Affected systems:** `packages/social-mcp` brand strings, desk UI, Windows `Open-PostPath` launchers, docs.
- **Verification:** Desk status `product` is `PostPath`; tests updated.
- **Rollback:** Revert brand string commit.

## 2026-10-27: PostPath desk is the human product surface

- **Status / owner:** Evan rejected chat/CLI MCP setup friction and asked to fully build desktop + MCP connectors. Same branch `cursor/social-local-mcp-c683`. No production website deploy.
- **Decision:** The product entrypoint is `social-mcp app` (Windows: `scripts/Open-PostPath.bat`). A local desk on `127.0.0.1:47830` handles profile naming, OAuth app credentials (`oauth.env`), Connect accounts, and **Enable in Cursor** (merges `~/.cursor/mcp.json`). MCP stdio remains the agent interface and loads `oauth.env` automatically. Humans should not paste MCP JSON into chat.
- **Rationale:** MCP is plumbing. A sellable connector needs a one-window connect path on the user’s OS.
- **Affected systems:** `packages/social-mcp/src/desk/`, `bin/social-mcp.js`, Windows launchers, `docs/SOCIAL_MCP.md`.
- **Verification:** `cd packages/social-mcp && npm test` including desk HTTP tests.
- **Rollback:** Remove desk/launcher files; CLI/MCP server can remain.

## 2026-10-26: Local Social MCP as a sellable connector product

- **Status / owner:** Evan asked to build a local desktop/MCP connector so any AI can connect socials for any brand/user, draft, schedule, and publish — instead of paying social-API SaaS aggregators. Scaffold on branch `cursor/social-local-mcp-c683`. No production website deploy.
- **Decision:** Ship `packages/social-mcp` as a local-first MCP server (`@1ststep/social-mcp`). Profiles are arbitrary brands/users. OAuth callback listens on `127.0.0.1:47831`. Connection tokens are AES-256-GCM encrypted under `~/.social-mcp`. Connect chain is YouTube → Meta (Facebook Page + Instagram) → TikTok. YouTube and TikTok publish from a local `media_path`; Instagram/Facebook require an https `media_url` because Meta’s APIs do. The hosted studio queue on `1ststep.ai/admin` remains the owner desk for 1stStep brands; this package is the portable product surface.
- **Rationale:** The paid SaaS middlemen mostly sell OAuth + a stable API. MCP is that API for agents. Keeping tokens on-device is the trust wedge and removes the recurring micro-subscription for the core loop.
- **Affected systems:** `packages/social-mcp/`, this decision log, `docs/SOCIAL_MCP.md`.
- **Verification:** `cd packages/social-mcp && npm test`. No live platform upload in CI.
- **Rollback:** Remove `packages/social-mcp`. Users delete `~/.social-mcp` locally. No production env change.

## 2026-10-26: Social publishers and the Swing Trade Pros owner path

- **Status / owner:** Evan asked to finish the studio social queue on PR #29. Review only. No production deploy and no production env changes.
- **Decision:** The studio at `/admin/` remains the control plane. One short can be queued for YouTube, Instagram, Facebook, and TikTok with separate copy. YouTube still uploads private first and still requires vidIQ scores or a typed override; this server does not call vidIQ. Swing Trade Pros YouTube must be channel `UC86s7HqMAR-FSfxuv1N1Pwg` and Instagram must be `28230105726692205`, or the connection is refused. Instagram `media_publish` runs only when privacy is public. Facebook private finishes as an unpublished Page Reel (`handed_off`). TikTok uses the inbox upload and is not marked published. X stays unimplemented.
- **Rationale:** Those are the platform APIs that can run with the permissions we can request. Marking a builder as published would be false. The known STP account ids are the ownership check.
- **Affected systems:** `lib/social/`, `api/social/`, `src/admin/SocialDesk.jsx`, `docs/SOCIAL_POSTING.md`, `docs/SOCIAL_OWNER_HANDOFF.md`.
- **Verification:** `test/socialPosting.test.js`. No live platform upload in this change. The Bitcoin short file is not in this repository.
- **Rollback:** Revert this PR. Disconnect the brand in the studio, then delete `social:v1:` KV keys and the private Blob prefix `social/`. Do not add the new env vars to Production as part of this work.

## 2026-10-25: Multi-brand social queue, YouTube first

- **Status / owner:** Evan asked for a lean v1 inside the existing studio. Review PR only. No production deploy and no production env changes.
- **Decision:** Brands live in `lib/social/brands.js`. Posts, hashed brand tokens, the audit log, and encrypted YouTube connections are records in the existing Vercel KV store, under `social:v1:` keys, separate from the studio workspace. Video and thumbnail bytes go to a private Vercel Blob store through a client upload token. Serverless functions never receive the file body. The owner approves from `/admin/`. A YouTube post cannot be approved unless the title score and thumbnail score are at least 90 and keywords are present, unless the owner types an override reason that is written to the audit log. Brand tokens can draft only for their own brand. The server does not call vidIQ. Instagram, Facebook, TikTok, and X have publisher stubs only. Scheduled posts move through a manual Publish due action and `POST /api/social/cron` with `SOCIAL_CRON_SECRET`. No cron is declared in `vercel.json`.
- **Rationale:** The studio already has owner auth and KV. Blob client uploads are the path that survives the function body limit. A separate encryption key keeps YouTube refresh tokens away from the studio and payment keys.
- **Affected systems:** `lib/social/`, `api/social/`, `src/admin/SocialDesk.jsx`, studio navigation, `docs/SOCIAL_POSTING.md`.
- **Verification:** `test/socialPosting.test.js` covers token hashing, encryption round trip, brand scope, the score gate, owner override, and that agents cannot approve.
- **Rollback:** Remove the social routes, library, and studio page. KV keys under `social:v1:` and the Blob store can be deleted. No production env was changed by this work.

## 2026-10-22: Universal Relocations origin demo

- **Status / owner:** Evan asked for the Origin Service US overview on the pricing preview branch. No production deploy.
- **Decision:** `/work/universal-relocations/` hosts the staff portal for the U.S. origin leg. The only disclosure is one muted line: fictional placeholders, and nothing on the page is a quote or a rate. The homepage proof strip places it beside Lyons Life. `/work/` includes the same case. No metrics are added.
- **Rationale:** The portal is a real piece of work. The names and lanes in the walk-through are placeholders, so the page says that once.
- **Affected systems:** `public/work/universal-relocations/index.html`, `index.html`, `work/index.html`, `src/home-v2.css`, `public/home-v2/universal-relocations.webp`, sitemap, `public/llms.txt`, Vite routes, `vercel.json`.
- **Rollback:** Remove the page, the proof card, the portfolio piece, and the sitemap entry.

## 2026-10-22: Homepage conversion order

- **Status / owner:** Evan approved a conversion-focused homepage restructure on the pricing preview branch. No production deploy.
- **Decision:** Homepage order is hero, problem, how it works, services and pricing, proof, founder, a hidden testimonial slot, FAQ, then a final call band. The hero has one primary button, Book a free 20-min call, and a text link, See pricing. The full portfolio, including the studio reel, lives at `/work/`. The homepage proof strip features the Lyons Life Command Center and small thumbnails. The testimonial slot is in the page and hidden, with no quotes. A mobile bar says Book a call. The website-strategy calendar is still `/book/`.
- **Rationale:** Pricing and the next step should sit high. The large portfolio was pushing them down. Empty testimonial slots should not invent quotes.
- **Affected systems:** `index.html`, `work/index.html`, `pricing/index.html`, `src/home-v2.css`, shared Work links, sitemap, `public/llms.txt`, Vite input, `vercel.json`.
- **Rollback:** Restore the previous homepage section order and point Work links at `/#work`. Do not merge this branch unless Evan asks.

## 2026-10-22: Published starting ranges

- **Status / owner:** Evan listed the ranges and asked for a homepage Pricing section plus `/pricing/`, preview only. No production deploy.
- **Decision:** The homepage and `/pricing/` show six cards: Business & Bottleneck Audit $750–$1,500 flat, credited toward the build; Website Build from $3,500; Automations & Integrations from $2,500 per workflow; App Development from $10,000 (MVP); Build Rescue & Handoff starts with a $1,000 code review; Consulting & Support $150–$200/hr or retainers from $1,500/mo. Each card links to `/book/` with the label Book a call. The note is “Every project is scoped on a free call.” The primary nav says Pricing. The studio reel is not a priced offer.
- **Rationale:** Visitors should see the real starting ranges without a cartoon-ad price or a claim that the website-strategy calendar is a systems audit.
- **Affected systems:** `index.html`, `pricing/index.html`, `src/home-v2.css`, `src/motion.css`, shared primary nav, sitemap, `public/llms.txt`, Vite input, `vercel.json`.
- **Rollback:** Remove the section, page, nav link, and sitemap entry. Do not merge this branch to production unless Evan asks.

## 2026-10-22: Product names restored before production

- **Status / owner:** Evan approved production and asked for the product names and awkward swaps to be corrected first. Preview, then merge of PR #19.
- **Decision:** Swing Trade Pros keeps the product names Node AI and Nova AI. The app stays Job Agent, which is the name on app.1ststep.ai. Discovery copy says search and chat answers, visibility in search and chat assistants, and SEARCH & ASSISTANT SHARE OF VOICE. The OS line reads as engineering with agents. 1stStep.ai stays.
- **Rationale:** Node AI and Nova AI are names on swingtradepros.com. The job product is labeled Job Agent in the app. The earlier substitutes “answer search” and “answer engines” did not read as finished copy.
- **Affected systems:** Homepage, `/os`, tools listings, revenue FAQ, outgrown-website campaign, `public/llms.txt`.
- **Rollback:** Revert this commit. Production stays on the previous main deployment until this merge is deployed.

## 2026-10-22: Visible copy drops the standalone word AI

- **Status / owner:** Evan asked for the word AI to leave user-visible copy, on the same preview branch. No production deploy.
- **Decision:** Nav, headings, buttons, and body copy use agents, automation, assistant, or team training instead of the standalone word AI. Named swaps: Agent Operations, Assistant, Agents that work for your business, with you in control, and Team Training. 1stStep.ai stays, including the blue .ai wordmark. File names, URLs, schema organization name, and non-visible keys such as `ai-system-agent` and `genome-ai` stay.
- **Rationale:** The brand already carries .ai. Repeating AI in the interface made the copy sound generic.
- **Affected systems:** Homepage, Lyons Life demo, service pages, `/os`, tools listings, fit check, journey, app idea checker, foundry labels, admin labels, `public/llms.txt`.
- **Rollback:** Restore the previous visible labels. Do not rename 1stStep.ai while rolling back.

## 2026-10-22: One quiet disclosure on each showcase

- **Status / owner:** Evan asked for premium copy on the site, the Lyons Life demo, and the AI console. Preview only. No production deploy.
- **Decision:** Repeated sample, example, and simulated badges come off the hero, the lost-to-booked path, the AI console, and the Lyons Life demo. Each of those showcases keeps one muted line, “Illustrative data.” Lyons safety states read Supervised, Approval-gated, and Approval required, with the approval control drawn on. The brief buttons are Generate brief and Download brief. Selected work now says “Products we built.” The App Idea Checker preview keeps one quiet “Illustrative data” line beside the sample score. Concept-versus-live labels on 1stStep OS and the Auto Model Router stay, because those pages are not presenting invented results as a product demo.
- **Rationale:** A showcase should feel finished. The numbers are still not real results, so one quiet line carries that, instead of a badge on every panel.
- **Affected systems:** `index.html`, `src/home-v2.css`, `public/work/lyons-life-demo/index.html`, `public/home-v2/lyons-life.webp`, `public/llms.txt`, `app-idea-viability-checker.html`.
- **Rollback:** Restore the previous badge copy and the sample banner.

## 2026-10-22: Lyons Life sample motion stays cheap and stops offscreen

- **Status / owner:** Evan asked for staggered section motion and an ambient background on the hosted sample. Preview only. No production deploy.
- **Decision:** Website rows slide in with a stagger, and the green and amber status dots pulse. Organic search numbers count up from zero in order, then the visibility bars fill one after the other. On Executive reports, the period control, Generate button, and brief sections arrive in sequence, and Download has a repeating shine. A slow gradient drift and a few particles sit behind the demo. They use transform and opacity, pause while the browser tab is hidden, and stay still under reduced motion.
- **Rationale:** The sample should feel alive without a canvas loop or a cost while the visitor is in another tab.
- **Affected systems:** `public/work/lyons-life-demo/index.html`.
- **Rollback:** Remove the ambient layer, the pause class, and the staggered delays.

## 2026-10-22: Lyons Life sample uses a dark command center

- **Status / owner:** Evan asked for a premium redesign of the hosted sample. Preview only. No production deploy.
- **Decision:** `/work/lyons-life-demo/` is a dark cinematic command center with a light theme control. Panels are glass, accents are lime and blue, and motion is fade, slide, count-up, row, and bar fill. Reduced motion shows the finished states with no pulse and no count-up. Tab switching, the site filter, Generate sample brief, and download stay. The sample banner stays. Site labels stay Acquisition Site A, B, and C, plus Lyons Life. The homepage card image is a new shot of that dark Overview.
- **Rationale:** The sample should look like a product a visitor would want built, without adding names or claims.
- **Affected systems:** `public/work/lyons-life-demo/index.html`, `public/home-v2/lyons-life.webp`, `index.html`, `public/llms.txt`.
- **Rollback:** Restore the previous light demo file and card image.

## 2026-10-22: Generic demo site labels, and an example AI console

- **Status / owner:** Evan asked for a privacy pass on the hosted Lyons Life demo and a new homepage AI operations section. Preview only. No production deploy.
- **Decision:** Florida Private Health, Self Employed Health, and ACA Florida in the sample demo are now Acquisition Site A, B, and C. Lyons Life stays. The homepage gains an example console between the lost-to-booked path and the closing call. The headline is “AI agents that work for your business, with you in control.” Book a call goes to `/book/`. Four agents, a task feed, a typed prompt, and an Approve chip run a 14 second loop of transform and opacity. It plays only while the section is in view. Reduced motion shows the approval frame still and hides Pause animation. The board is marked “Example console, simulated” and names no clients and no results.
- **Rationale:** The sample names looked like real agency sites. The console should show human control without inventing a customer or a metric.
- **Affected systems:** `public/work/lyons-life-demo/index.html`, `public/home-v2/lyons-life.webp`, `index.html`, `src/home-v2.css`, `src/home-v2.js`, `public/llms.txt`.
- **Rollback:** Restore the previous demo names and remove the `#agents` section.

## 2026-10-22: Lyons Life Command Center card links to Evan's sample demo

- **Status / owner:** Evan supplied a self-contained interactive sample and asked for it on the Selected work card. Preview only. No production deploy. This supersedes the empty-slot sentence in the motion-layer entry below.
- **Decision:** The card is named Lyons Life Command Center. Its visible description is the portfolio sentence Evan supplied. The one-line reveal says “Try the interactive demo” and the card links to `/work/lyons-life-demo/`. The demo file is UTF-8, titled Lyons Life, and keeps the banner that all names and figures are invented. The homepage does not repeat those figures. The card image is a screenshot of the Overview tab inside the existing device frame. The page is `noindex` so the sample counts are not a search result. Directory requests rewrite to `index.html`.
- **Rationale:** The demo is the asset. Its counts are labeled as invented, so they stay inside the demo and off the marketing card.
- **Affected systems:** `index.html`, `src/home-v2.css`, `public/work/lyons-life-demo/index.html`, `public/home-v2/lyons-life.webp`, `public/llms.txt`, `vite.config.js`, `vercel.json`.
- **Rollback:** Point the card back at the empty slot and remove the demo page, the screenshot, and the rewrite.

## 2026-10-22: Portfolio and pages share a light motion layer

- **Status / owner:** Evan asked for the rest of the site to feel as considered as the hero, with the current layout and the blue “.ai” kept. Preview only. No production deploy.
- **Decision:** Work cards rise and scale in as they enter, staggered. Hover tilts the card a few degrees, lifts it, zooms the image, lights a lime and blue edge, and reveals the existing one-line caption. Lyons Life Command Center is an empty slot labeled “Case study coming soon.” No facts were added because there are no assets. Other headings, cards, and panels use the same reveal. Section breaks carry a thin lime-to-blue line. Page changes use a cross-document fade where the browser supports it, and a short fade-in otherwise. Reduced motion leaves everything still. Nothing hijacks scroll.
- **Rationale:** The hero was moving and the rest of the site was not. The new card has a place ready without inventing a case study.
- **Affected systems:** `index.html`, `src/home-v2.css`, `src/motion.css`, `src/motion.js`, `vite.config.js`.
- **Evidence:** Local production preview, mobile Lighthouse performance 91 (FCP 1.1s, LCP 3.5s, TBT 0, CLS 0). Cards start hidden and rise only on the way in. Hover on a fine pointer lifts, tilts, zooms, and lights the edge. Touch keeps the caption visible. Reduced motion adds no reveal class.
- **Rollback:** Remove the motion stylesheet and script injection. Remove the Lyons card and the tilt wrappers.

## 2026-10-22: Homepage desk hero is lit and the example dashboard moves

- **Status / owner:** Evan asked for the desk hero to come more to life, closer to the Swing Trade Pros homepage density, without trading content. Preview only. No production deploy.
- **Decision:** The background plate is a brighter photographic desk. The monitor is still HTML. It holds a business snapshot with sparklines, five example leads, an automation flow, an assistant thread, and booked cards. A 12 second loop slides in a lead, lights the flow, flicks a toggle, slides in a booking, and types a reply. Motion is transform and opacity. It pauses offscreen and when Pause animation is pressed. Reduced motion shows the populated screen still. Scroll moves the photo, the desk props, and the monitor at three small rates, throttled with one animation frame. A diagonal light sweeps the dashboard once, for 1.2 seconds, when the hero enters view. A small pointer parallax shifts the plate and the monitor. There is no custom cursor and no scroll library. Every panel stays labelled EXAMPLE or SIMULATED. There are no client names, prices, or result counts.
- **Rationale:** The previous screen was too dark and the panels sat still. The reference is a full, lit monitor with things arriving.
- **Affected systems:** `index.html`, `src/home-v2.css`, `src/home-v2.js`, `public/home-v2/desk-scene.webp`, `public/llms.txt`.
- **Rollback:** Restore the previous desk hero markup and the darker plate. Leave the wordmark blue and the reel card in place.

## 2026-10-22: Header wordmark “.ai” uses the logo blue

- **Status / owner:** Evan asked for the nav “.ai” to leave lime and use the blue from the canonical logo, with readable contrast on the dark header. Preview only. No production deploy.
- **Decision:** `.wordmark i` is `#007BF8` on the homepage and on every `body.v2` header. That hex is an opaque pixel in `public/assets/firststep-logo-transparent-cleaned.png` (105 pixels). The most common bright-blue pixel in that file is `#006EEC`, which measures 4.14:1 against header ink `#0D0C0A`. The homepage wordmark is 18px and the mobile size is 16px, so the text needs 4.5:1. `#007BF8` is the nearest common exact logo blue that clears it, at 4.83:1. Lime stays on buttons, eyebrows, and example labels. The logo file is unchanged.
- **Rationale:** The “.ai” should match the logo’s blue and stay readable on `#0D0C0A`.
- **Affected systems:** `src/home-v2.css`, `src/v2-site.css`.
- **Rollback:** Set `.wordmark i` back to `var(--acid)` on the homepage and `#D4FF3A` on `body.v2`.

## 2026-10-22: Homepage hero matches the Swing Trade Pros desk composition

- **Status / owner:** Evan sent a screenshot of the Swing Trade Pros homepage and asked for that composition on 1stStep. Preview only. No production deploy. This supersedes the node-diagram hero.
- **Decision:** The first screen keeps the headline “Get more from the business you already have.” The subline is “Websites, integrations, automations, and custom apps.” Book a call still goes to `/book/`. A second control, “See our work,” goes to `#work`. The right side is a dark desk with a monitor. The screen is a live HTML dashboard: sidebar, new-lead rows, automation toggles, booked-today cards, and a small assistant thread. Every panel is marked EXAMPLE or SIMULATED. There are no counts, prices, or client names. The mug uses the canonical logo file. Notebook and book-spine words are HTML. A feature strip sits along the bottom, with the line “Start with what you have. We’ll build the rest.” Motion is transform and opacity. It runs only while the hero is on screen, and Pause animation freezes it. Reduced motion shows the populated scene still and hides the pause control. The header logo stays `firststep-logo-transparent-cleaned.png`, at 48px tall with the 1147:946 ratio locked so the mark is not squeezed. The reel stays a smaller selected-work card.
- **Rationale:** Evan wanted the Swing Trade Pros hero’s layout and life, in the 1stStep palette, without trading content or invented results.
- **Affected systems:** `index.html`, `src/home-v2.css`, `src/home-v2.js`, `public/home-v2/desk-scene.webp`, `public/llms.txt`.
- **Rollback:** Restore the node-diagram hero. Leave the reel card, the music credit, and the canonical logo file in place.

## 2026-10-21: Homepage hero is a quiet system diagram, and the reel is a work card

- **Status / owner:** Evan asked to take the cartoon reel out of the first screen and to match the feel of the Swing Trade Pros homepage hero, adapted to 1stStep. Preview only. No production deploy.
- **Decision:** The hero is the headline “Get more from the business you already have.”, one subline, and Book a call to `/book/`, over a low-contrast diagram. Scattered nodes labeled Lead, Call, Form, and Tool drift, then lines draw into one path that ends at Booked. The word Example sits on that end node. The loop is about 12 seconds. It runs only while the hero is on screen (`is-on` via IntersectionObserver, the same pause idea as Swing Trade Pros’ `.desk-is-running`). Reduced motion shows the connected diagram still, with no draw and no drift. The approved v4 reel moves into Selected work as a smaller card: muted, looping, playsinline, with one Tap for sound control that restarts at the beginning. The card loads when it nears the viewport and pauses when it leaves. The footer music credit stays. Reference studied: the live hero at https://swingtradepros.com/ (`header.animated-desk-hero`). Its scene uses a CSS wipe (`.desk-chart-wipe`, `desk-fixed-chart-reveal`, 12s, scaleX) and a faint scanline, paused until `.desk-is-running`, and hidden under `prefers-reduced-motion`. No Swing Trade Pros source repository was available from this environment. This supersedes the full-bleed reel placement in the entry below. The headline, `/book/`, the reel file, the music credit, the headshot, and the honesty rules stay.
- **Rationale:** The film was in front of the offer. The first screen should read as the offer, with motion that shows a system coming together and does not compete with the type.
- **Affected systems:** `index.html`, `src/home-v2.css`, `src/home-v2.js`, `public/llms.txt`.
- **Rollback:** Restore the full-bleed reel hero from the previous homepage commit. Leave the reel file and the music credit in place.

## 2026-10-21: Homepage leads with the reel and the product frames

- **Status / owner:** Evan said the short studio page had too much text and was not impressive enough. Preview only. No production deploy.
- **Decision:** The first screen is the approved v4 reel, full bleed, with the headline “Get more from the business you already have.” and Book a call. Selected work is five device frames: DaySetGo, SwingTradePros, Job Agent, SkillSprout, and Real-Rank.ai. Captions are labels. A before/after board shows a lost lead beside a booked lead and is marked “Example, not a client's data.” It has no counts and no client name. The founder photograph sits with the closing Book a call. Motion is a hero reveal, a scroll-in, a short parallax on the frames, and a hover scale. Those use transform and opacity, driven by CSS, with no scroll library and no custom cursor. Reduced motion leaves the reel on its poster and shows the boards in place. The video file waits until the browser is idle, and it does not autoplay on a slow or data-saver connection. This supersedes the section density in the short-studio-page entry. The headline, `/book/`, the reel credit, the headshot, and the honesty rules stay.
- **Rationale:** The page should show the film and the shipped products, and stay smooth.
- **Affected systems:** `index.html`, `src/home-v2.css`, `src/home-v2.js`, `public/llms.txt`.
- **Rollback:** Restore the previous short studio homepage.

## 2026-10-21: Homepage is a short studio page, and the custom cursor is gone

- **Status / owner:** Evan replaced the long homepage brief and asked to keep the cursor and performance cleanup. Preview only. No production deploy.
- **Decision:** The homepage is five parts: a hero (“Get more from the business you already have.”, one subline, Book a call), selected work, what we do, a short founder strip, and a closing Book a call. Selected work is DaySetGo, SwingTradePros, Job Agent, SkillSprout, Real-Rank.ai (a capture of the public homepage), and the approved v4 reel. Book a call still goes to `/book/`. The label is “Book a call”. The custom cursor, Lenis, GSAP, ScrollTrigger, the grain layer, and the long homepage sections are removed. Motion is a hero reveal, a scroll-in on each work piece, and a hover scale on the work image. Those use transform and opacity. Reduced motion turns them off and leaves the reel on its poster, with the sound control hidden. The fixed header on subpages uses a solid ink background instead of a blur. The integrations row stays on the five service pages. This supersedes the long v2 section order, the custom-cursor entry below, and the empty testimonial and client-reel slots. Those slots are removed, not filled. The v4 reel file, its poster, the music credit, the founder photograph, and the locked logo stay.
- **Rationale:** Evan asked for a cleaner page that shows the design work, and for the pointer lag to stop.
- **Affected systems:** `index.html`, `src/home-v2.css`, `src/home-v2.js`, the fixed header in `src/v2-site.css`, `public/home-v2/real-rank.webp`, `public/llms.txt`.
- **Rollback:** Restore the previous homepage files, the cursor, and the header blur. Leave the service-page integrations in place.

## 2026-10-21: Homepage reel is the approved v4 cut

- **Status / owner:** Evan approved `1ststep_reel_16x9_v4_web` for the homepage preview. Preview only. No production deploy.
- **Decision:** The hero and the cartoon-ad cinema play `public/home-v2/1ststep-reel-v4.mp4`, the supplied file copied without re-encoding. Phone and desktop use that same file. Posters are a frame at two seconds: the full 16:9 frame, and a center 9:16 crop for the phone still. Autoplay stays muted and looping, with playsinline. “Tap for sound” still unmutes, restarts at the beginning, and mutes again. The homepage footer credits Kevin MacLeod’s “Happy Boy Theme” under CC BY 4.0, and notes BigSoundBank for the sound effects. The old `reel_16x9.mp4` and `reel_9x16.mp4` files are removed. This supersedes the soundtrack file named in the earlier reel entry.
- **Rationale:** The v4 cut is the reel Evan approved. The phone should not keep playing the previous film.
- **Affected systems:** Homepage hero, cartoon-ad cinema, posters, homepage footer.
- **Rollback:** Restore the previous reel files and posters, and remove the music credit.

## 2026-10-21: The homepage founder photo is Evan’s real headshot

- **Status / owner:** Evan supplied a 400×400 headshot for the homepage v2 preview. Preview only. No production deploy.
- **Decision:** Replace the “Evan photo here” slot with that photograph, square, uncropped, and without a color filter. Serve AVIF and WebP, with JPEG as the fallback, and use the JPEG URL as the Person image on the homepage Organization founder. Testimonials and the client sample reel stay empty. This supersedes only the photo clause in the homepage v2 honesty note below.
- **Rationale:** The placeholder was waiting on a real photo. The supplied file is that photo.
- **Affected systems:** Homepage founder section, `public/home-v2/evan-pancis.*`, homepage JSON-LD.
- **Rollback:** Restore the dashed photo slot and remove the image files and the schema image URL. Leave testimonials and the client reel untouched.

## 2026-10-21: Homepage cursor dot follows the pointer with no ease

- **Status / owner:** Evan asked for this on the homepage v2 preview. Preview only. No production deploy.
- **Decision:** The main cursor dot is positioned in the pointer event, with no duration and no lerp. The ring eases at 0.65 per frame and snaps once it is within half a pixel. While the ring is the visible cursor (the hover label), it uses the same instant position as the dot. The system cursor stays visible until that first placement, and stays visible on touch and when reduced motion is requested. The custom cursor does not run in those cases.
- **Rationale:** Hiding the system cursor while the replacement eases behind the pointer reads as lag.
- **Affected systems:** Homepage cursor in `src/home-v2.js` and `src/home-v2.css`.
- **Rollback:** Restore the previous quickTo durations and show the custom cursor on load for any fine pointer.

## 2026-10-21: Integrations row uses only marks the brands allow

- **Status / owner:** Evan asked for a “works with” logo row on the homepage preview, after the paths section, and on the service pages when that was straightforward. Preview only. No production deploy.
- **Decision:** Show Zapier, Make, n8n, Calendly, Square, and Supabase. The marks are the Simple Icons 16.35.0 paths, unmodified, filled with each brand’s published hex. None of those six icons carries a non-CC0 license note. They sit on cream plates so a dark mark stays legible without recoloring it. The row loops, pauses on hover and focus, and becomes a static wrap when the visitor asks for reduced motion. The line under it is: “Logos are trademarks of their respective owners. 1stStep.ai connects with these tools and is not affiliated with or endorsed by them.” The word “partner” is not used.
- **Excluded:** GoHighLevel (brand kit is for their agencies and team, not an unaffiliated site). QuickBooks and Mailchimp (Intuit forbids product logos without a written license). ManyChat (no Simple Icons mark and no public license for this use). Google Workspace, Gmail, and Google Calendar (Google forbids its logos in business marketing). Microsoft 365 and Outlook (a license is required for third-party marketing use of the marks). Slack and Salesforce (Salesforce forbids altering its marks or passing on rights to them; Simple Icons removed both). Shopify and HubSpot (written permission required before a logo goes on a website). Follow Up Boss (press-kit files only, no license for this page). Twilio (the logo requires written permission). OpenAI (do not use the logo without permission; Simple Icons removed it when that permission was not obtained). Meta, Facebook, Instagram, and WhatsApp (only their own brand-center files, which forbid recoloring and logos taken from anywhere else). Notion (logo use has to be an approved mark, and the required credit says it is used with permission). Airtable (compatibility mentions are allowed, but the logo may not be redrawn, and the approved file was not a public SVG). Stripe (the mark is only for the part of a site that directly handles Stripe, such as checkout). Vercel (marks are not for marketing collateral of a commercial service).
- **Rationale:** A compatibility row is useful. A logo the owner forbids is not.
- **Affected systems:** Homepage after the paths section, the five service pages, `src/integrations.css`, `public/integrations/`.
- **Rollback:** Remove the section, the stylesheet link, and the SVG files.

## 2026-10-21: Public subpages use the homepage v2 theme

- **Status / owner:** Evan asked for this on the homepage v2 preview branch, after the reel soundtrack. Preview only. No production deploy.
- **Decision:** Tools, the App Idea Checker, services, journey, fit-check, booking, campaigns, startup checker, legal pages, and the public `/os` concept use the homepage v2 system: ink `#0D0C0A`, cream `#F1EADB`, lime `#D4FF3A`, self-hosted Archivo and Instrument Serif, the shared header and footer, outline “Book a 20-min call” pills, and lime primary buttons. Copy, forms, and routes stay as they were. Shared rules live in `src/v2-site.css`.
- **Exceptions:** The 1stStep OS and OS Audit tool pages keep the same header and footer look without “Book a 20-min call,” Begin Your Journey, or `/book/`, because those pages stay listings, not hire-us intake. The five service pages omit the footer link to the App Idea Checker so website and systems visitors stay on their own paths. The homepage is unchanged. Fictional makeover pages, admin, demos, Foundry, and OG render sources keep their own artwork.
- **Rationale:** Leftover navy and lavender made the rest of the site look like a different brand from the approved homepage.
- **Affected systems:** Public HTML routes listed above, their CSS, and `src/v2-site.css`. Status colors for scores and errors stay green, amber, and red.
- **Rollback:** Remove `src/v2-site.css` and restore the previous page headers, footers, and color values. Do not alias the preview to production.

## 2026-10-21: Homepage cartoon reel plays with sound on request

- **Status / owner:** Evan supplied a web-ready 16:9 reel with an AAC track and asked for it on the homepage preview. Preview only. No production deploy.
- **Decision:** Replace `public/home-v2/reel_16x9.mp4` with that file everywhere the 16:9 reel is used (hero desktop and the cartoon-ad cinema). Keep the existing poster. Autoplay stays muted. A “Tap for sound” control on the hero and on the cinema unmutes that copy, restarts it at the beginning, and switches to a mute icon. The portrait hero file keeps its video frames and now carries the same AAC track, copied rather than re-encoded, so the phone hero can unmute too. This supersedes the “reels have no audio” note in the homepage v2 entry.
- **Rationale:** Browsers block audible autoplay. The soundtrack is part of the reel Evan delivered, and the portrait crop is the same film.
- **Affected systems:** Homepage hero, cartoon-ad cinema, `public/home-v2/reel_16x9.mp4`, `public/home-v2/reel_9x16.mp4`.
- **Rollback:** Restore the previous silent reel files and remove the sound controls.

## 2026-10-21: Homepage “Book a 20-min call” uses the Website Strategy Call

- **Status / owner:** Evan directed this on the v2 homepage preview branch. Preview only. No production deploy.
- **Decision:** Every homepage control labeled “Book a 20-min call” links to `/book/`, the existing LeadConnector Website Strategy Call. Remove the visible booking TODO. Remove “Watch with sound” because the reel files have no audio track; the hero still plays muted. The three path rows and “Ask about a cartoon ad” still scroll to the closing section. This supersedes the booking bullet in the homepage v2 entry below.
- **Rationale:** Evan named `/book/` as the destination. The calendar page keeps its own Website Strategy Call label.
- **Affected systems:** Homepage header, hero, and closing CTA; `public/llms.txt`; homepage tests.
- **Rollback:** Point those three controls back to an approved booking URL, or restore the TODO, without relabeling `/book/` itself.

## 2026-10-21: Homepage v2 replaces the Signal Path first screen on a preview branch

- **Status / owner:** Implementing on `cursor/homepage-v2-1b3b` from the approved v2 handoff. Evan owns the design. This change is preview-only. It does not authorize a production deploy or any change to the live `1ststep.ai` / `www.1ststep.ai` domains.
- **Decision:** Rebuild the public homepage from the v2 static prototype (ink `#0D0C0A`, cream `#F1EADB`, acid `#D4FF3A`, Archivo + Instrument Serif, film grain, reel hero, pinned fictional makeover, pinned lead-to-booked flow, horizontal portfolio, three paths, cartoon-ads cinema, founder, CTA). Keep the Vite multi-page app, the existing routes, SEO head (canonical `https://www.1ststep.ai/`, OG image, Organization JSON-LD), the locked logo, and the LeadConnector calendar on `/book/`. Self-host Archivo and Instrument Serif. Vendor GSAP 3.12.5, ScrollTrigger, and Lenis. Do not mount the Signal Path figure on the homepage. Leave `src/signal-path.js` in the repo, unmounted, so the previous motion model can be restored.
- **Booking:** The v2 copy says “Book a 20-min call.” `/book/` is the 30-minute Website Strategy Call, so the homepage button does not use it. The control scrolls to a visible TODO until Evan names the destination. Footer links keep `/journey/` and `/fit-check/` reachable.
- **Honesty:** Bramblewick is labeled “Example makeover · fictional business,” and `/makeover/before.html` and `/makeover/after.html` are `noindex`. SkillSprout has no metrics. SwingTradePros shows only 8,000+ Discord members, 4,000+ YouTube subscribers, and the name Node AI. No TradingView mention and no performance claim. The Evan photo, testimonials, and client sample reel stay empty placeholders. The lead flow is labeled illustrative.
- **Fixes in this pass:** A heavier lower scrim sits behind the hero type so burned-in reel captions do not read through the subtext. Makeover tiles are clipped with `overflow: hidden` and `clip-path: inset(0)` on the browser viewport. Hero and cinema video stay off until needed. Below-fold stills are WebP with `loading="lazy"`. Reels were re-encoded at CRF 27 (SSIM about 0.987 and 0.990) and have no audio track.
- **CSP:** Homepage fonts, scripts, images, and video are same-origin, which the existing policy already allows. Google Fonts stays allowed for the fictional makeover pages and the rest of the site. The homepage does not embed the LeadConnector frame.
- **Alternatives:** Point the new CTA at `/book/` or `/fit-check/`; rewrite the page as React; delete the Signal Path module.
- **Verification:** Local build, existing route tests updated for the homepage contract, and browser checks at 1440 and 390. Preview URL when Vercel provides one. Production verification is out of scope.
- **Rollback:** Revert this branch. Do not alias the preview to production. The previous production homepage remains the live site until a separate release decision.
## 2026-10-01: Pair the Newsletter Studio desktop app once

- **Status / owner:** Evan approved cloud sync with one-time PC pairing. Implementation and local installation complete; independent security review, production approval, release and live pairing remain pending.
- **Decision:** Reuse Studio's existing compiled interface and encrypted pipeline/workspace store in a local Node/Brave app. Add owner-approved, ten-minute pairing requests and persistent revocable device credentials restricted to pipeline/workspace methods. Windows DPAPI protects local credentials; cloud stores only hashes. Password, MFA and website session duration remain unchanged. No sending/payment permission, new packages, paid storage or Job Agent changes.
- **Rationale:** A website shortcut still required repeated admin login. A separate paired credential addresses that friction while keeping owner approval and revocation explicit. The pairing screen follows the familiar code-confirmation/linked-device pattern; no retention or adoption outcome is claimed.
- **Affected systems:** Desktop launcher/helper; Studio pairing/device management UI; desktop pairing API; pipeline/workspace authentication guards. `app.1ststep.ai` is outside scope.
- **Verification:** Build and 142 tests passed, including actual Windows encryption round trip. Installed icon/loopback UI verified, anonymous loopback denied, isolated browser fixture verified wrong-code recovery and successful approval. Tests are implementation evidence, not independent audit or live cloud acceptance.
- **Release / rollback:** Follow [desktop runbook](../newsletter-desktop.md). Current production remains `dpl_DXZirLrdQFDreQdHuBJYAdo79UDh`; explicit release approval and independent security review are required before changing it. Preserve existing pipeline/workspace keys. Real pairing and repeat-open cloud sync remain unverified.

## 2026-09-30: Newsletter outreach lives in the consultancy's private Studio

- **Status / owner:** Implementation authorized by Evan; local release candidate, deployment approval pending.
- **Decision:** Add a Newsletter Pipeline section to the existing 1ststep.ai admin. Reuse owner auth, KV and encryption; use a separate encrypted key with atomic compare-and-set. Import the private CSV/ledger projection rather than embed contacts in public assets or add another sending service.
- **Rationale:** One attention queue and saved next-action dates reduce missed follow-ups while preserving suppression, dated evidence and the independent sending hold.
- **Affected systems:** Studio admin and a new protected API; no app.1ststep.ai or public proposal-site changes.
- **Evidence / limits:** See `docs/newsletter-pipeline.md` and the scoped tests. Gmail/automation data is imported, not live-synced; production access and persistence are not yet verified.
- **Rollback:** Revert this scoped release; preserve the separate encrypted KV key for recovery. No existing workspace migration or credential changes.

## 2026-09-21: 1stStep OS Cycle 1 is a public free core, not a hosted product

- **Status / owner:** Approved by Evan via the public-site update request; implemented on `/tools/1ststep-os/`, `/tools/`, and `/os`. Evan retains authority for claiming a hosted OS product, deploying a compile API, or offering a ZIP generator on Vercel or 1ststep.ai.
- **Decision:** Treat 1stStep OS as honestly **live** only as a **public free core**: clone https://github.com/1ststepai/1ststep-os and run Cycle 1 locally (`npm install && npm test && npm run build && npm start`, then http://localhost:3000/os) for idea → project profile → Project OS markdown ZIP. The listing at `/tools/1ststep-os/` and the Tools hub card must link that GitHub URL and give the exact local commands. `/os` may point at the repo and local ZIP path without overselling. Keep illustrative demos labeled illustrative. Do **not** claim a full agent OS, hosted control plane, or production-ready product. Do **not** add a hosted ZIP generator. Cycle 1 is not production-ready; the unauthenticated compile API must not be deployed publicly. Auto Model Router listing stays intact. Primary CTAs remain GitHub / local run / concept page, not hire-us. Supersedes the GitHub-404 and “no ZIP demo” clauses of the earlier 2026-09-21 tools-hub OS listing; Audit CLI honesty rules still hold.
- **Rationale:** The OS repository is now public and Cycle 1 exists as a local thin vertical. Visitors should be able to click from `/tools` to GitHub and know how to run the ZIP path. Calling that a hosted product would overclaim.
- **Affected systems:** `/tools/`, `/tools/1ststep-os/`, `/os`, `/tools/1ststep-os-audit/` companion copy, sitemap lastmod for `/os`, `public/llms.txt`, README, homepage OS showcase/bridge copy.
- **Alternatives:** Keep “source available soon”; add a hosted ZIP UI on the marketing site; label Cycle 1 as a finished agent OS.
- **Implementation / audit:** Tests must require the public OS GitHub href, `localhost:3000/os`, the exact npm command chain, Cycle 1, “free core,” and honest limits (not hosted, not a full agent OS, not a control plane, not production-ready, no hosted ZIP generator). Reject hire-us primary CTAs on the OS tools page. AMR marketplace honesty tests stay unchanged.
- **Reversal:** Requires a new owner decision before labeling 1stStep OS as a hosted product, deploying the compile API, or offering a ZIP generator on 1ststep.ai / Vercel.

## 2026-09-21: Tools hub lists OS Audit live and OS foundation with honest status

- **Status / owner:** Implemented on `/tools/`; **partially superseded** by the Cycle 1 public-core decision above for GitHub linking and local ZIP copy. Audit CLI listing and “no hire-us CTA” rules still hold. Evan retains authority for claiming a hosted OS product or publishing a ZIP generator on this site.
- **Decision:** Add two listings to the public Tools hub. **1stStep OS Audit** is a live, usable free CLI at `/tools/1ststep-os-audit/` with GitHub `https://github.com/1ststepai/1ststep-os-audit`. Pitch: evidence over docs, zero metered API cost path, CLI `--help`, scores can be draft, does not rewrite the target repo. **1stStep OS** was listed at `/tools/1ststep-os/` as foundation / in development (Phase 0, idea→profile→ZIP in progress, free core) until the public repo and Cycle 1 vertical existed. Primary public reference is `https://www.1ststep.ai/os`. Do not claim a hosted OS product. Primary CTAs on these pages are GitHub/CLI or the concept page, not a hire-us path. Extends the 2026-09-20 hub rule: live tools stay live; in-development work may be named only with an explicit status label.
- **Rationale:** The audit CLI is public and usable. At the time of this entry the OS repo was not public; that constraint is lifted by the later Cycle 1 decision.
- **Affected systems:** `/tools/`, `/tools/1ststep-os-audit/`, `/tools/1ststep-os/`, `/os` audit section link, sitemap, Vite/Vercel inputs, `public/llms.txt`, README.
- **Alternatives:** Wait until OS GitHub is public; hide OS until ZIP exists; treat Audit as an `/os` subsection only.
- **Implementation / audit:** Tests must keep GitHub href for Audit, require honest OS status matching the current owner decision, and “does not rewrite.” No hire-us primary CTA on the new tool pages.
- **Reversal:** Requires a new owner decision before labeling 1stStep OS as a hosted product or linking a ZIP generator on this site.

## 2026-09-20: Auto Model Router listings stay honest about marketplace status

- **Status / owner:** Implemented on the public Tools pages; Evan retains authority for claiming an official marketplace is live.
- **Decision:** Advertise Auto Model Router install with real public URLs only: GitHub (install works today) and the cursor.directory community listing. Label cursor.directory as community and do not claim it is live in Cursor’s official Marketplace. Show Cursor official Marketplace and Claude community plugin catalog as “Submitted — pending review” with no invented product URLs. Optional Anthropic docs link for how community plugins are discovered is allowed. Codex public directory remains out of scope. The plugin must not be described as guaranteeing billing or token savings. The live-motion demo from the later-merged pass remains on the same page and is a separate honesty rule (motion replay, not savings proof).
- **Rationale:** Marketplace submissions can exist before a public product page. Linking `/marketplace/publish` or a guessed slug would over-claim availability.
- **Affected systems:** `/tools/auto-model-router/`, `/tools/`, `public/llms.txt`, site README.
- **Alternatives:** Hide pending catalogs; wait until official product URLs exist; invent marketplace slugs.
- **Implementation / audit:** Tests must keep GitHub and cursor.directory hrefs, require the pending status strings, and reject `cursor.com/marketplace/publish` or a fake official product URL.
- **Reversal:** Requires a new owner decision before labeling official Cursor or Claude listings as live.

## 2026-09-20: Auto Model Router live demo is a motion replay of the real pass, not a slide deck

- **Status / owner:** Implemented on `/tools/auto-model-router/`; Evan remains authority for any later billing or estimator claims. Supersedes the earlier “play Evan’s recorded Codex MP4 as a 40-second session recording” presentation after Evan rejected the instructional slide-deck cut.
- **Decision:** Ship the Live demo as a Codex-style chat motion replay of the real suggest → wait → confirm pass (`amr-codex-live-demo.mp4`). Label it as a motion replay, not a slide explainer. Use a wait-state frame as the video poster. Keep the exact real-pass reply strings. Keep the CSS animation labeled `Example flow (illustrative)`. Do not present the demo as billing, invoice, or token-savings evidence. Do not recreate title-card slide decks as the live demo.
- **Rationale:** Visitors need to see the flow happening in a chat UI. A slide deck does not demonstrate suggest → wait → confirm.
- **Affected systems:** `/tools/auto-model-router/`, Tools hub copy, `public/assets/amr-codex-live-demo.mp4`, `public/assets/amr-codex-live-pass.png`, `public/assets/amr-codex-live-demo.vtt`, README, `llms.txt`.
- **Alternatives:** Keep the rejected slide-deck MP4; claim a raw unedited Codex screen recording; claim estimator savings on the public page.
- **Implementation / audit:** The live section must embed the motion-replay MP4 with controls and the wait-frame poster. Exact replies must remain the real-pass strings. Honest copy must say suggest → wait → confirm, not savings or slides. The illustrative kicker stays `Example flow (illustrative)`.
- **Reversal:** Requires a new owner decision before removing the live-motion replay or treating the page as a billing dashboard.

## 2026-09-20: Auto Model Router live demo is a real Codex session, not savings proof

- **Status / owner:** Superseded by the motion-replay decision above after Evan rejected the slide-deck cut. Honesty rule (no billing or token-savings claim) still holds.
- **Decision:** Add a Live demo section labeled “Real Codex session” that plays Evan’s recorded Codex pass (`amr-codex-live-demo.mp4`), quotes the activation and `getUserName` → `fetchUserName` replies, and uses the session frame as the video poster. Keep the existing CSS animation, labeled as an illustrative example only. Offer a copy-paste “Try this in Codex” rename prompt. Do not present the demo as billing, invoice, or token-savings evidence.
- **Rationale:** Visitors need to see suggest → wait before they install. The recorded pass is the real session; the illustrative animation only explains the four-step flow. Mixing those labels, or implying cost savings, would overclaim.
- **Affected systems:** `/tools/auto-model-router/`, Tools hub copy, `public/assets/amr-codex-live-demo.mp4`, `public/assets/amr-codex-live-pass.png`, README, `llms.txt`.
- **Alternatives:** Keep only the still frame; replace the CSS animation; claim estimator savings on the public page.
- **Implementation / audit:** The live section must embed the recorded MP4 with controls and the session-frame poster. Exact replies must remain the real-pass strings. Honest copy must say suggest → wait, not savings. The illustrative kicker stays `Example flow (illustrative)`.
- **Reversal:** Requires a new owner decision before removing the live session or treating the page as a billing dashboard.

## 2026-09-20: Homepage first screen is owner-offer + fit-check, architecture below the fold

- **Status / owner:** Implemented on the public site; complementary to Tools PRs #10 and #11. Evan retains authority for CTA or booking-path changes.
- **Decision:** The homepage first screen states the offer in owner language—websites, apps, and AI systems that capture and follow up leads—with one primary CTA to `/fit-check/`. Service pages are secondary links. The architecture story, Begin Your Journey, and System Audit email stay below the fold. `/book/` remains the website-strategy calendar and is not the homepage primary CTA. Canonical host is `www.1ststep.ai`.
- **Rationale:** Busy owners need the offer and next step in the first screen. Fit Check is the lighter website-intent start. Journey remains the systems diagnosis. This sprint does not change Tools pages owned by open PRs #10 and #11.
- **Affected systems:** Homepage hero/FAQ, service H1s and OG, sitemap, robots, `llms.txt`, fit-check/book metadata.
- **Alternatives:** Keep Journey as the only first-screen CTA; send all owners to `/book/`.
- **Implementation / audit:** JSON-LD FAQ must match visible FAQ text. Do not label `/book/` as a System Audit. No guaranteed-revenue copy.
- **Reversal:** Requires a new owner decision before moving the primary homepage CTA off `/fit-check/`.

## 2026-09-20: Public Tools hub is for builder utilities, not client services

- **Status / owner:** Implemented on the public site with the Auto Model Router page.
- **Decision:** Publish `/tools/` as a short hub for free/open tools that help people build with AI coding agents. List only live, usable tools. Auto Model Router is the first card. Future directions may be mentioned as unlisted work, never as fake products. Homepage primary nav and Explore footer link to the hub. Distinguish this shelf from `/services/internal-tools.html`.
- **Rationale:** A single signup URL is not enough of a public home for OSS builder tools. A hub keeps later tools from becoming one-off URLs and keeps services vs. utilities separate.
- **Affected systems:** Homepage nav/footer, `/tools/`, `/tools/auto-model-router/`, sitemap, Vite/Vercel `/tools` rewrite.
- **Alternatives:** Keep only the Auto Model Router URL; mix OSS tools into the OS or services pages.
- **Implementation / audit:** Hub copy must stay honest. Email remains optional on the Auto Model Router form.
- **Reversal:** Requires a new owner decision before removing the hub or treating Tools as a paid catalog.

## 2026-09-20: Auto Model Router public feedback is opt-in only

- **Status / owner:** Implemented for the public site; Evan retains authority for any later CRM or marketing-list expansion.
- **Decision:** Publish `/tools/auto-model-router/` as an optional feedback page for the MIT Auto Model Router skill. Accept written feedback without an email. Require a visible opt-in before storing or emailing a submitted address. Deliver submissions through the existing Resend owner-notification path used by Fit Check and the App Idea Checker. Do not add a new SaaS vendor, silent list capture, or a requirement to sign up to use the skill.
- **Rationale:** The skill is open source and must remain usable without contact details. Reusing the current CORS, rate-limit, idempotency, allowlist, and Resend contract keeps delivery honest without inventing a lead store.
- **Affected systems:** Public site page, `POST /api/auto-model-router-feedback`, Resend admin notification, sitemap, privacy copy.
- **Alternatives:** Formspree; GHL forwarding; a new database table. All add a vendor or persistence surface the repo does not already use for this kind of note.
- **Implementation / audit:** Validation requires feedback or email, and opt-in when email is present. Success is `201` only after Resend accepts the message; otherwise `503`. Analytics events must not include the email or feedback text.
- **Reversal:** Remove the page and endpoint, or replace delivery only after an approved alternative that preserves the same opt-in and no-harvest contract.

## 2026-09-13: Public-site and OS engineering authority

- **Status / owner:** Approved by Evan Pancis through the public-site master operating prompt; Evan retains human authority for material business and risk decisions.
- **Decision:** The public-site agent owns `1ststep.ai`, `/os`, and the public/business experience, including UI/UX, responsive and design-system quality, brand integrity, conversion, technical SEO, analytics/attribution, performance, visual QA, accessibility, security, and release verification. The site leads with systems architecture and automation consultancy; `/os` develops the distinct AI Engineering Operating System and AI-engineering service direction. The dedicated `app.1ststep.ai` Engineering Orchestrator owns the authenticated Job Agent application and its engineering domain. Cross-app needs become explicit contracts and handoffs; this agent does not independently implement app-owned changes.
- **Rationale:** Give the public site and AI Engineering OS one accountable technical steward, preserve the canonical logo decision, and avoid competing authorities or overlapping application edits.
- **Affected systems:** Main website, `/os`, Begin Your Journey, public integrations, public-facing Lead OS/Pain Finder, and interfaces to `app.1ststep.ai`.
- **Alternatives:** Split public-site ownership across unrelated agents; allow the website agent to edit app engineering independently. Both increase drift and collision risk.
- **Implementation / audit:** `AGENTS.md` and `docs/PUBLIC_SITE_AGENT_OPERATING_CHARTER.md` carry the operating responsibilities. Verify task ownership, evidence, and release gates on each substantial change; this entry is not proof those workflows already exist.
- **Reversal:** Requires a new explicit owner decision and a reconciled authority contract. No decision is superseded by this entry.

## 2026-07-22: Keep the checker deterministic and vendor-light

- **Decision:** Preserve deterministic scoring and the Vercel function architecture; do not add a paid model provider.
- **Context:** The product offers an instant first-pass assessment and lead intake, not autonomous AI decision-making.
- **Alternatives:** Add a hosted model; move the flow into GHL; rebuild as a larger application.
- **Rationale:** Lower cost, smaller secret surface, predictable output, and no new availability dependency.
- **Risk:** Marketing must not imply that a model performed analysis.
- **Reversal:** Add a server-side provider only after owner approval, budget controls, privacy review, timeouts, and output validation.

## 2026-07-22: A success response requires real delivery

- **Decision:** Return `200` only when KV persistence, Resend notification, or an approved webhook succeeds; otherwise return `503`.
- **Context:** No-op storage previously allowed the UI to claim a report was saved even when it could be dropped.
- **Alternatives:** Always return success; require KV only.
- **Rationale:** Truthful failure behavior while preserving low-cost delivery choices.
- **Risk:** Misconfigured production environments will expose an error rather than silently collect nothing.
- **Reversal:** Add another verified delivery adapter that satisfies the same success contract.

## 2026-07-22: Minimize browser-resident lead data

- **Decision:** Remove legacy raw lead storage, preserve `appIdeaCheckerLastResponse`, and store only a small non-contact result summary.
- **Context:** Raw contact details, idea text, and generated previews were persisted in browser storage.
- **Alternatives:** Encrypt client-side; retain full local history.
- **Rationale:** Client-side encryption would not solve same-origin script access; full lead data is unnecessary for the user flow.
- **Risk:** Old local history is cleared when the checker loads.
- **Reversal:** Add an authenticated, server-backed history feature with a documented need and deletion controls.

## 2026-07-22: Layer application controls with deployment controls

- **Decision:** Add strict input allowlisting, same-origin CORS, request IDs, per-instance rate limiting, and warm-instance idempotency without a new dependency.
- **Context:** The public endpoint had permissive CORS and no abuse or duplicate-delivery protection.
- **Alternatives:** Add a paid rate-limit vendor; rely only on Vercel Firewall.
- **Rationale:** Immediate defense in depth with no new vendor.
- **Risk:** Serverless instances do not share the in-memory limits or idempotency cache.
- **Reversal:** Replace the in-memory layer with an approved durable store while keeping the same response contract.

## 2026-09-23: Outcome-led commercial homepage; Foundry remains separate

- **Owner / authority:** Evan's explicit outcome-led homepage instruction. Preview only; no merge or Production approval.
- **Base:** 0d8eb5ae59fc02770b7f1992000b0251008ff4b7. Isolated branch astra/outcome-homepage-preview.
- **Decision:** Lead with business outcomes and the Build / Finish / Automate paths. Use a six-second, one-shot illustrative workflow transformation with pause/replay and static reduced-motion behavior. Keep the entire Foundry implementation unchanged at /foundry/, linked as optional capability proof.
- **Preserved:** Intake/API/security/analytics/attribution implementation, intent identifiers, approved client-control language and counsel gate. No absolute ownership claim. No new packages.
- **Proof boundary:** Three first-party products/projects, never paid-client engagements. DaySetGo public-demo screenshot, Job Agent public-entry screenshot and Nova public-access screenshot were captured 2026-09-22 and reused without fabricating interfaces or results. Sources: https://www.daysetgo.ai/plan?mode=demo ; https://app.1ststep.ai/concierge ; https://swingtradepros.com/ai-assistant-demo . Authenticated service completion is not claimed. Prior owner-approved Google excerpts and their exact source links are preserved; review status is separate from paid-client status.
- **Verification:** Existing security/intake tests remain intact. Updated homepage tests assert the approved headline, three honest project stories, optional Foundry link, correct intake paths and FAQ parity. Browser checks cover 1440/1280/768/390/320 widths, no overflow, all intent/attribution paths, keyboard FAQ, pause/finite motion, reduced motion and no Foundry renderer request on the homepage. No external form submitted.
- **Release gate / rollback:** Owner Preview review required. No merge or Production. Previous candidate remains available at the base SHA.

## 2026-09-23 - Homepage Original / Light appearance (owner approved)

- Owner: Evan. Status: implementation for isolated Preview review, not Production.
- Base and rollback: 62297119b619b666462d6cf2b566efba0956a977.
- Preserve the outcome-led structure and all commercial copy/routes. Original navy/blue/cyan is default; ivory/forest remains Light. One homepage, one motion system, centralized semantic CSS tokens, native Appearance select.
- Explicit preference is local-only under firststep-home-appearance; allowlisted pre-style restoration. Storage denial safely retains Original on reload. No theme analytics. Foundry and all non-home routes remain independent.
- Scope: index.html, src/outcome-home.css, src/outcome-home.js and this decision. No backend, intake, attribution, schema, reviews, ownership, Handoff Standard or Foundry changes. Captions receive opaque themed surfaces; decorative workflow icons hide at 320px to avoid text collision.
- Local evidence: 126 tests pass; build passes. Browser checks at 1440,1280,768,390,320 for both themes: no horizontal overflow; computed text contrast passes WCAG AA thresholds (including gradient endpoints). Desktop/mobile screenshots inspected; focus and native keyboard selection verified. All three intent/attribution paths and back/reload preference restoration pass in both themes. Reduced-motion mode retains static accessible content. No console warnings/errors observed.
- Bootstrap checks: missing, invalid, Original, Light and blocked storage. Restoration executes before CSS/content. Preference is origin-local, so different Preview URLs do not share it. JS/storage disabled cannot restore a saved preference; page defaults to Original.
- Preview SHA and deployment verification recorded in delivery; no merge or Production authorization. Existing Foundry build chunk warning remains outside this theme scope. No lint/typecheck script exists in package.json.

## 2026-09-26 - Signal Path hero and restored Journey secondary path (owner approved, Slice 1)

- **Owner / authority:** Evan's explicit Slice 1 authorization. Zero-user Preview only; no merge to main and no Production.
- **Base and rollback:** 8af9397a9343cfa13a4fc425c7accd15e4b30df6 (`codex/outcome-theme-preview`, the build matched to current Production), treated as the immutable baseline. Isolated branch `claude/signal-path-hero`. Production/main drift is a separate release-management item that must be reconciled before any Production release.
- **Decision:** Replace the scattered-card hero figure with the Signal Path: one illustrative inquiry travels Source, Capture, Qualify, Route, Follow up, Convert and Measure, and attribution returns to the source. It starts disconnected (duplicate entry, no owner, follow-up not sent, unattributed outcome), comes online once in about six seconds, and rests. Pause and Replay are kept. On desktop (at least 1280px) a slim, non-interactive status rail carries the same system state through Problem, Work, Services, How, Reviews and the final CTA. It never pins, hijacks or gates scrolling. Below 1280px the figure is a vertical, tappable signal path with no rail.
- **CTA hierarchy:** Fit Check stays the only primary CTA ("Tell us what you need built"). Begin Your Journey is restored as a text-link secondary path in the hero and final section ("Need to understand what's broken first?"), tracked as `journey_start_click` with a placement. This reverses the hero's earlier "no /journey/ link" test assertion by owner decision. "Deploy Our OS" is not introduced. The headline is unchanged.
- **Honesty:** Figure values are labeled illustrative (not live data, not a client). No metrics, clients or results are implied.
- **Engineering:** No new dependencies and no WebGL. It uses semantic HTML, inline SVG, CSS transitions and one requestAnimationFrame clock (`src/motion/core.js`), with choreography in `src/signal-path.js` loaded by dynamic import after the page is usable. Every visual state is a `reach-*` class, shared by the animation, step-through, rail and static fallback. The no-JS markup ships fully resolved. An inline script holds the disconnected first frame only when motion is allowed, and it restores the resolved state if the module has not initialized within 4s. A failed import also restores it. Reduced motion shows the complete system with a six-step inspector and no autoplay. Offscreen or hidden tabs pause the clock.
- **Affected systems:** `index.html` (hero figure, secondary Journey links), `src/outcome-home.css` (removed dead scattered-card rules and tokens; added Signal Path, rail and secondary-link styles), `src/outcome-home.js`, new `src/motion/core.js`, new `src/signal-path.js`, `test/signalPath.test.js`, `test/publicDiscoverability.test.js`.
- **Verification / release gate:** See the Slice 1 delivery report (Lighthouse before/after, width matrix, reduced motion, no-JS, blocked-module and keyboard checks). Owner visual review is required before Slice 2, merge or Production.
- **Release (2026-09-26):** Evan explicitly approved Production. `caa1468` (diagram breakpoint raised to 1280px) was deployed by Vercel CLI from a clean checkout as `main-website-repo-e3zwfry1d-1ststep.vercel.app`, aliased to www.1ststep.ai. The previous Production was confirmed content-identical to `8af9397` before the release, so the release only adds this slice.
- **Production verification:** www and apex resolve and serve the Signal Path markup, both secondary Journey placements, source-linked reviews and canonical. All assets and the /journey/, /fit-check/, /foundry/, /os, /tools/, app-checker, robots and sitemap routes return 200. In a live browser, Vercel Analytics loads and nothing else fails; there are no console errors. Pause/resume, step announcements, all six rail states, reduced motion at 1440 and 390, the 1279/1280 layout switch and zero overflow all pass.
- **Live Lighthouse, median of 3 (before -> after):** mobile perf 69 -> 71, LCP 7.20s -> 6.14s, CLS 0.105 -> 0.106. Desktop perf 96 -> 96, LCP 1.37s -> 1.38s, CLS 0.005 -> 0.009.
- **Rollback:** Vercel instant rollback to `dpl_5uV2cw18AL1uRUmfJPWaeP9aa4wo` (`main-website-repo-75gz2vvt8-1ststep.vercel.app`, content `8af9397`).
- **Still open:** `main` (324e589) does not contain `8af9397` or this slice. A Production deploy built from `main` would roll the live homepage back. Fast-forward `main` to `caa1468` (it contains all of `main`) before any main-based deploy.

## 2026-09-30 — Newsletter pilot quote draft
- Owner: Evan. Implementation: Codex. Status: locally verified; proposed pricing and deployment await owner approval.
- Reuse Studio quote editor, existing payment-plan normalization and PDF/email paths. Add a one-time four-week pilot (four issues), proposed editable USD 600, full payment before starting, no automatic renewal. Existing owner price book is unchanged.
- Scope includes supplied-brand layout, copy, subjects/preheaders, CTA/link checks and one revision per issue; client explicitly approves and sends through their own platform. Exclude platform fees/integration, list acquisition, photography and extra revisions. No outcome guarantees.
- Create blank drafts or fill from a saved non-suppressed prospect; reuse client by email. Disable quote creation after failed workspace load or while prospect edits are unsaved. Draft creation never sends email, creates payment links or changes prospect follow-up dates.
- Evidence: 139 tests pass, production build passes, sample PDF generation passes; desktop preview and mobile layout checked. Prospect recipient, duplicate-client reuse and suppression block verified in DEV-only memory preview. Production KV, live sending and deployment remain unverified. Rollback: prior production remains active; no deployment performed.

## 2026-09-30 — Newsletter Studio production code release
- Evan explicitly approved deploying dashboard and quote builder in this chat. Deployed clean tracked commit 6cb6913 to dpl_2HYyUG3rbQ6VbY2G6H7NKGDpYBZM, https://main-website-repo-8960cekak-1ststep.vercel.app, aliased to www.1ststep.ai and apex. The candidate contains origin/main 74d6062; public homepage source is unchanged by this feature.
- Production checks: admin page and feature bundle load; newsletter and workspace APIs return 401/no-store without owner authentication. Browser verifies password + MFA login, including when preview=1 is requested. Public homepage retains Signal Path and Journey; journey, fit-check, foundry, os, tools, app checker and canonical logo return 200. Prior local evidence: 139 passing tests and build; Vercel build passed.
- Important limitation: production environment list lacks KV_REST_API_URL and KV_REST_API_TOKEN, and no project storage integration is listed. Authenticated persistence/import/quote save are unverified and unavailable until existing KV storage is configured. No production contacts imported; no quote sent, payment link created or auth protection changed. Code deployed does not mean workflow activation complete.
- Rollback: previous production dpl_236X6Ho5aV1PhLm8VNk7mWuPSNSt, https://main-website-repo-hs1eptzz6-1ststep.vercel.app. Local receipt .codex-qa/newsletter-release.json. Current branch must be reconciled into canonical main before a later main-based deployment, or these admin changes will be removed.

## 2026-10-01 — Free Studio storage connected and verified
- Evan authorized free storage and supplied the existing Upstash database. Verified Free Tier, USD 0.00, 256 MB / 500k monthly commands, no enabled payment method. No paid upgrade or additional database created; rate-limit keys untouched.
- Added production KV_REST_API_URL and sensitive KV_REST_API_TOKEN to main-website-repo. Credentials stayed server-side, out of logs, repository and client assets. Redeployed unchanged code 6cb6913 as dpl_DXZirLrdQFDreQdHuBJYAdo79UDh, main-website-repo-dpwr06ssy-1ststep.vercel.app, aliased to www.1ststep.ai. Rollback deployment: dpl_2HYyUG3rbQ6VbY2G6H7NKGDpYBZM. Environment changes are separate from alias rollback.
- Owner signed in. Imported the existing authorized 25-record snapshot through live admin; full reload retained all records, two suppressions and January 5, 2027 follow-up. Saved blank pilot quote FS-0001 through workspace API and verified reload. Client details required; USD 600 remains proposed and draft.
- Independent read of the two Studio keys confirmed protected encrypted envelopes and no expiration. Anonymous APIs remain 401/no-store. No other database keys changed, outreach sent or payment link created. Sender authentication hold stays in effect. Temporary credentials/env files and clipboard cleared.
- Receipt: .codex-qa/storage-persistence.json; private screenshot production-storage-connected.png. Runtime code unchanged; prior 139 tests/build remain current. Canonical main reconciliation remains necessary before any later main-based deployment.

## 2026-10-01: Desktop pairing security review and approved release

- Evan approved review and deployment. Independent review found an overbroad workspace write permission; `d158f10` enforces draft/client writes after normalization, protects pricing/templates and issued/payment-linked/delivery records, and clarifies read permissions. Re-review PASS; actual-handler valid saves and six rejected changes verified with isolated fake storage.
- Build and all 143 tests passed. Production `dpl_96JTApXwier5uuHcnvbACDETMc3D` (`main-website-repo-qowxowe97-1ststep.vercel.app`) now serves www.1ststep.ai. Anonymous protected API checks are 401/no-store; home/admin are 200.
- Installed desktop created a live pending pairing request. Owner password/MFA and code approval remain required once. Live saved-data sync/reopen/revocation remain unknown until owner pairing; no emails, payments or pipeline/workspace records changed. Rollback: `dpl_DXZirLrdQFDreQdHuBJYAdo79UDh`.
- Private receipts: `.codex-qa/desktop-independent-review.md`, `.codex-qa/desktop-release.json`; screenshot `desktop-live-pair-request.png`. Public proposal copy was not changed by this deployment.

## 2026-10-01: Newsletter desktop retrieves and generates newsletter quotes only

- Evan narrowed quote scope to newsletters. Device GET/PUT responses expose only quotes using the newsletter-pilot agreement; writes preserve hidden other-service quotes, reject other quote types/reclassification and retain issued/payment/delivery safeguards. Supporting client/template/pricing reads remain available. The website owner session retains all quote types.
- Desktop New quote uses the newsletter preset. Generic quote assistant, sending and payment actions are hidden; status changes are disabled. Numbering accounts for hidden quote numbers. Independent actual-handler security review PASS; all 143 tests/build PASS. Browser fixture verified newsletter FS-0100 and only newsletter agreement/no send-payment actions/no overflow.
- Released ba4bdd3 as dpl_3h2AZffV7mwy9qCfch3nk7KsjMjx, aliased to www.1ststep.ai, under ongoing approved desktop pairing release. Live admin/bundle verified and anonymous APIs 401/no-store. Installed app files refreshed. Owner pairing and authenticated live device data remain pending. Receipt .codex-qa/newsletter-only-desktop.json; rollback dpl_96JTApXwier5uuHcnvbACDETMc3D.

## 2026-10-01: UGC pipeline release candidate

- Owner: Evan; implementation: Codex. Requested UGC pipeline capability alongside newsletters. Status: locally verified; deployment and installed desktop update pending approval.
- Reused pipeline workflow with separate encrypted UGC storage, bounded creative briefs, revision checks, service-specific imports/exports and newsletter suppression checks. No new sending automation or account limit.
- UGC draft quotes use creative-project agreements and editable price; zero is explicitly a placeholder. Creator consent, licensed usage and client approval are required in draft terms. Desktop access remains limited to newsletter/UGC draft quotes; unrelated quotes, delivery and payment actions remain protected.
- Evidence: 146 tests and production build PASS; synthetic local prospect saved, converted to UGC quote and retained across navigation while newsletter preview stayed empty. No live prospect writes. Receipt: .codex-qa/ugc-pipeline.json.
- Release dependency: current production baseline, deployment approval, desktop refresh and authenticated live verification. Existing deployed version remains unchanged; rollback is dpl_3h2AZffV7mwy9qCfch3nk7KsjMjx.

## 2026-10-01: Studio native window for Windows taskbar identity

- Owner: Evan; implementation: Codex. Request: replace Brave's taskbar appearance with the 1stStep logo. Installed locally; no website deployment or UGC/action-items desktop refresh.
- Reused the existing loopback helper and DPAPI pairing in a WinForms/WebView2 window. Windows derives taskbar identity from the dedicated 1stStep Studio.exe; its icon and desktop/Start Menu shortcuts use the canonical 1stStep artwork. SDK Microsoft.Web.WebView2 1.0.4258.31 from official NuGet; existing Microsoft WebView2 runtime reused.
- Helper communicates its existing short-lived bootstrap URL through a private redirected pipe. Existing loopback Host/Origin/cookie validation and cloud API restrictions are unchanged; the installed helper retains its existing newsletter-only API scope. The native window blocks nonlocal main-frame navigation and opens user-initiated HTTPS links in the default browser; permission requests are denied.
- Verification: native compilation, four desktop security/workspace tests, protected URL launch, native titled window and navigation completion PASS. Executable icon extracted and inspected. Actual taskbar pin/appearance and cloud content rendering remain visually unverified because native UI controls are unavailable; user must pin the new native window. Receipt .codex-qa/studio-window.json.
- Rollback: restore .codex-qa/studio-shortcut-before-native.lnk and .codex-qa/desktop-helper-before-native.mjs to their original installed paths. Credential file was not changed. New SDK binaries are local build/installation artifacts, not committed source.

## 2026-10-01: User-reviewed reply queue through the existing Gmail connection

- Owner: Evan; implementation: Codex. Evan selected the existing Gmail connection with queued/sent status instead of a new direct Gmail integration. Status: locally verified release candidate; production deployment, independent release challenge and installed desktop refresh remain pending.
- The existing encrypted, revision-checked service pipelines persist inbound summaries, editable suggestions and an immutable recipient/thread/body approval. Only the explicit Studio review button queues a draft. Worker bridge reuses Windows-protected pairing and cannot approve replies. Suppression, requested dates, stale drafts, duplicate approvals, forged imports and recipient changes fail closed. Claimed sends with uncertain outcomes require reconciliation; only matching verified Gmail receipts complete a send.
- Existing reply monitor updated in place to five-minute checks with a private disabled release gate. Until approved deployment and live verification, it retains monitoring-only behavior. No new Gmail permissions, no unreviewed sends and no email sent during this implementation.
- Verification: 149 tests and production build PASS; synthetic rendered review/edit/queue/refresh/cancel path PASS; mobile reply form fits at 344 CSS pixels. Real paired bridge read succeeded against the existing newsletter pipeline (44 records, revision 11). Actual reviewed-send Gmail execution and new production queue operations remain unverified. Private receipt: .codex-qa/reviewed-replies.json.
- Rollback: keep reply-worker-release.json disabled, restore prior five/15-minute monitor prompt as appropriate, and promote the verified prior deployment dpl_3h2AZffV7mwy9qCfch3nk7KsjMjx if a later release needs rollback. Preserve pairing credentials and pipeline data; do not reinstall the old VBS shortcut over the native window.

## 2026-11-08: Unpublished local course and prompt library draft

- Owner: Evan; implementation: Codex. Status: locally verified draft, unpublished. Authority: current task and V4 copy/design specs supplied with task.
- Scope: /course and /course/library only, isolated loopback Vite config; normal production build inputs, sitemap, public navigation, deployment configuration and existing APIs unchanged. No push, PR, merge, deployment, live requests, emails or credentials.
- Forms use a loopback-only mock adapter. Addresses are validated in memory and never persisted or sent; a single anonymous simulation record verifies persistence. Library delivery and unchecked optional course-update consent remain separate. Public host submissions fail closed.
- Visual system follows supplied ink/cream/lime mockups with local Archivo/Instrument Serif fonts and the intact canonical logo. Full source copy governs abbreviated mockups; all six prompt entries and optional bonus are provided as selectable text and downloadable Markdown. CSS steps are a local approximation of the reference illustration.
- Evidence: tests/course-local-adapter.test.mjs; evidence/course/verify.mjs and screenshots. Five adapter tests plus 38 selected existing static regressions passed; isolated build with cached Vite 8.3.2 passed. Standard npm build blocked by absent worktree dependencies; repository-pinned Vite 6 build remains unverified. No lint/typecheck scripts. Independent integration, build and security concerns reviewed by separate agents with disjoint ownership in this already isolated worktree; no merges.
- Release dependencies: owner review, real delivery workflow and privacy/retention/consent policy approval, approved test accounts, repository dependency installation/build, full release/accessibility gates and separate publication authorization. This draft grants no launch authority.


## COURSE-COMPETITOR-LOCAL-2026-11-08 — Unpublished research-pattern revision

- Owner: Evan (product approval); Codex root (UI), delegated build/platform/security reviewers.
- Status: implemented local draft for review; no release authority.
- Authority: current user task, specs/competitor-landing-page-research.md recommended outline; V4 copy/design remain the base.
- Decision: separate early fit, fictional Oak Street lesson, workshop artifacts, live practice loop and instructor; hide all proof until owner supplies verified video/work links/permissioned results. Retain single repeated waitlist action, ink/cream/lime and existing fonts/logo.
- Consent: explicit separate unchecked waitlist checkbox required for local simulation; library course opt-in stays optional and separate. No email persisted or sent. Adapter stays loopback-only.
- Rationale: explain capability, fit and teaching method without manufacturing proof or changing public commitments. New labels and consent wording are DRAFT for Evan review (markup comments and visible consent marker).
- Affected systems: course/index.html, src/course CSS/forms/local adapter, local tests/evidence only. Production configuration, library resource content, app authority and live integrations unchanged.
- Evidence: evidence/course-competitor/; baseline b32cbac on course/competitor-patterns-local. Current request authorizes local implementation only.
- Dependencies: Evan review of new copy/artifacts and verified proof inputs; production/privacy/delivery/accessibility/release gates remain unapproved. No push, PR, merge or deploy. Local rollback is reverting this scoped diff; no external state changed.


## COURSE-FAQ-OBJECTIONS-LOCAL-2026-11-08 — Honest objections and owner decisions

- Owner: Evan (policy/product); Codex (local implementation). Status: unpublished local draft, no release authority.
- Authority: current FAQ task; buyer-questions-objections-research.md Themes A/B/C/F/H/I and heytony-seo-methods-applied.md organization guidance. Baseline b4cc6f9 on course/faq-objections-local.
- Decision: explain planned $297 as four structured live workshops on the buyer’s tasks with take-home prompts/checklists; explicitly disclaim income/ROI guarantees. Add coding and existing-ChatGPT fit answers. Keep question-first, answer-first FAQ in existing cream/divider layout.
- Refunds, recordings/missed sessions, hours, tools/costs, feedback, post-cohort access and extra participation policies remain visible Evan-to-decide DRAFT stubs. No policy is resolved by this implementation. Existing advanced-builder exclusion remains consistent.
- Affected systems: course HTML, narrowly scoped marker CSS, local evidence. Forms, consent, library, platform integrations, credentials, noindex and production configuration unchanged.
- Rationale: address supplied buyer objections without manufactured proof or customer commitments. Alternatives rejected: inventing refund/recording terms or borrowing competitor outcomes.
- Evidence: evidence/course-faq/STATUS.md, test/build logs, browser verifier and screenshots; separate read-only copy and platform/security review roles.
- Dependencies: Evan policy decisions and separate release/privacy/integration/accessibility gates before publication. No push/PR/merge/deploy authorized. Rollback: revert scoped local source diff; no external state changed.


## 2026-11-11: Approved course FAQ policies

- Owner: Evan. Status: approved for local unpublished draft. Authority/evidence: Evan approved the seven course policy answers in the 2026-11-11 task.
- Decision: state the approved refund, recordings, weekly hours, tool costs, workshop feedback, post-course access and participation policies in the FAQ, including a separate live-attendance question.
- Rationale: replace unresolved policy placeholders with clear approved terms. This supersedes the open-policy state in COURSE-FAQ-OBJECTIONS-LOCAL-2026-11-08 only.
- Affected: course/index.html FAQ; unused marker styling and local FAQ verification updated alongside it.
- Dependencies: local regression and responsive verification; separate publication/release approval remains required. Still unpublished, payments closed; no form, adapter or publication behavior changes.

## 2026-11-11: Course signup through same-origin API

- Owner: Evan (product authorization); Codex (implementation). Status: implemented and committed locally; awaiting Evan push. Production Vite build not run (dependencies missing); isolated course build and mocked-API browser smoke test passed.
- Authority: current task authorizes course email collection in GoHighLevel, publication copy cleanup and privacy disclosure. Supersedes the simulation-only implementation boundary above. Seven approved policy answers remain unchanged.
- Decision: public hosts use `/api/course-signup`; loopback keeps offline simulation. Server validates consent, uses the isolated `course-signup` IP rate-limit scope under existing default limits, and existing best-effort in-memory idempotency with namespaced fingerprints. Upsert sends location, email and source only, followed by additive existing tags. Library requests do not opt into waitlist updates unless checked. Browser downloads begin after acceptance, without file-email promises.
- Affected: course pages, privacy, browser adapter, API, GHL, Vite and Vercel routes. No raw email or upstream response logging; credentials stay server-side.
- Evidence: tests/course-signup.test.mjs and evidence/course-faq/PRODUCTION-WIRING.md. No live API calls or deployment performed.
- Dependencies: server configuration, restored project dependencies, build, responsive/browser checks, independent review and explicit release approval. Payments stay closed; dates unannounced. Rollback: revert local diff; no external state changed.

## 2026-11-10 — Static blog and Free Bottleneck Call naming

- Owner: Evan (scope/copy authorization); public-site agent (implementation).
- Status: approved in current request; local implementation, no release approval.
- Decision: publish three supplied drafts under `/blog/` as static HTML, lead-follow-up guide first, with existing site styling, explicit Vite inputs/Vercel rewrites and sitemap discovery. Retain source drafts unchanged; remove editorial notes from public HTML. Unconfirmed course details remain “Details coming soon”; no waitlist CTA until a verified destination exists.
- Booking decision: current user instruction supersedes prior Website Strategy Call naming with Free Bottleneck Call, 30 minutes. Preserve calendar URL/embed ID, attribution/event identifiers, and separate email-based System Audit handoff.
- Rationale/evidence: current user request; `content/blog-drafts/`; existing multipage routing in `vite.config.js` and `vercel.json`. No CMS, dependencies, payment or data handling changes.
- Affected systems: public blog, booking copy, navigation/footer, search metadata and discovery, public conversion tests.
- Verification dependencies: build, relevant tests, responsive browser/SEO checks. No deployment; live behavior and third-party calendar’s internal copy remain unverified. Rollback: revert this implementation commit.

## 2026-11-11 — Cache-busted homepage sharing and Evan’s digital card

- Owner/approval: Evan Pancis; implementation: Codex on `site/og-card-page`, based on `3a56216`. Status: locally verified; draft PR for review, no merge or production deployment authorized in this task.
- Decision: publish the approved navy `og-home-v2.png` bytes at `og-home-v3.png`; update homepage Open Graph/Twitter titles and image metadata. Add `image_src`, HTTPS image metadata and a structured-data primary image as crawler hints while retaining the SkillSprout case study. Preview selection/cache refresh on iMessage remains outside local verification.
- Decision: add public, indexable `/card`, following the supplied digital reference with the intact canonical logo, existing Archivo typography, dark/lime colors, contact links and exact supplied vCard download. Add footer discovery, sitemap and explicit build/hosting routes. A save-contact button takes the optional QR position; no QR service or new dependency. Existing homepage layout/nav styling stays unchanged.
- Waitlist finding: homepage course CTA is already a visitor-initiated `mailto:evan@1ststep.ai` with a course-waitlist subject. There is no connected submission endpoint for that CTA. Preserve the truthful email path; do not present an unverified form or claim a signup was stored. Mail delivery was not tested or sent.
- Evidence: production build passes (existing >500 kB chunk warning); site tests 219 passed, one skipped; social-MCP tests 44 passed; no lint/typecheck scripts exist. Local built-page browser checks cover 1440, 1280, 768 and 390 widths, no overflow, logo loading, contact links, vCard download, `/card` variants, footer navigation, share metadata, retained case-study image and keyboard focus. Screenshots reviewed against the supplied reference in ignored `output/og-card/`. Chromium reports a view-transition opt-in/abort warning during cross-page navigation; navigation succeeds. No application error observed.
- Dependencies/limits: no production or hosted-preview verification; real device contact import and iMessage recrawl await release. Rollback is a revert of this additive change; no data migration or external writes.

## 2026-11-11 — AI-search citation page drafts (DRAFT, not approved)

- Owner: Evan Pancis (approval pending); prepared by Marketing Desk.
- Status: proposed. Local branch `ai-search-citation-pages` off `blog-and-bottleneck-rename` (PR #82). Not pushed, not merged, not deployed.
- Change: adds /about/ facts page and five /blog/ guides (bottleneck audit, agency vs freelancer vs DIY, GoHighLevel automation cost, insurance agencies, real estate brokerages); pricing FAQ section + FAQPage JSON-LD (no price changes); explicit robots.txt groups for answer/user fetchers; llms.txt entity summary, disambiguation and guide links; sitemap, vercel rewrites and vite inputs for the new paths.
- New pages shipped after Evan's go-live approval on Nov 11, 2026. Unconfirmed copy blanks were omitted rather than invented. Google-Extended and Applebot-Extended were left off the named robots list (the catch-all User-agent: * is unchanged). Directory sign-ups and outreach were not started.
- Rationale: baseline search on 2026-11-11 showed 1stStep.ai absent from 19 of 20 buyer queries and the branded query summarized as a job-search tool.
- Evidence: `npm test` 219 pass / 1 skip; `npm run build` passes locally.

## 2026-11-11 — Replace public lime with restrained official logo blue

- **Owner/approval:** Evan Pancis, explicitly approved in this session; implementation: Codex on `site/conversion-polish` for existing draft PR #84. Status: approved design decision; local verification recorded in `docs/qa/logo-blue/README.md`. No merge or production deployment authorized.
- **Decision:** Evan dislikes lime. Supersede the earlier instruction to retain lime on buttons, eyebrows and example labels (and the digital card's dark/lime adaptation). Use exact official-logo blue `#007BF8` as the primary accent, sparingly for wordmarks, focus states and the card's thin bottom bar. Use paper `#F3F4F0`, existing cream and muted colors for labels, charts, secondary chrome and decorative effects; no blue/cyan/purple glow replacement.
- **Accessible button variant:** white `#FFFFFF` on `#007BF8` measures **4.047:1**, failing normal-text AA. Filled primary buttons therefore use **`#006EEC`**, the common opaque logo pixel already documented above, with white text at **4.728:1**, passing 4.5:1. Preserve that pair on hover and mobile sticky CTAs.
- **Affected systems:** public homepage/card, pricing/services, booking/confirmation, legal pages, Journey, fit-check, campaigns and inherited public OS/tools styling. Preserve conversion copy, prices, “Illustrative data,” official logo bytes/proportions, `og-home-v3`, booking embed `Rb4aqLM1NdU5kvZcqNmj`, APIs and all lead/persistence safeguards. Demo sandboxes, PostPath, Studio and admin source remain outside this change.
- **Evidence/dependencies:** local test/build and responsive rendered evidence live alongside this entry's QA record. Hosted preview depends on the branch push's Vercel integration; production remains untouched. Rollback: revert this accent commit on the review branch. No DNS, Stripe, data, booking configuration, paid API or repo-creation changes.


## 2026-11-11 — Course-cluster article publication styling

- **Owner/authority:** Evan Pancis explicitly approved the two articles after blue-and-white restyling; implemented by Codex on `blog/course-first-articles`. Status: locally verified, publication-ready presentation; no remote release authorized.
- **Decision:** Apply the existing course Archivo/paper/white/blue design to `/blog/how-to-start-using-ai-in-your-small-business/` and `/blog/ai-for-business-privacy-and-checking-answers/` only, with course-style home navigation, Blog label and required footer paths. Remove only byline Draft status; preserve teaching copy, fictional examples, metadata and schema.
- **Rationale/scope:** Align beginner learning content with its course/library destinations while retaining existing styling elsewhere. A dedicated body-scoped stylesheet replaces dark chrome; shared blog CSS returns to its pre-article baseline. No course, API, integration, privacy or deployment configuration changes.
- **Evidence/dependencies:** `evidence/blog-course-first-articles/README.md` records 237 passing tests, successful build, ten responsive checks, AA text/link contrast, five reviewed screenshots and local-only limits. Analytics/hosted/production verification remains pending. Rollback: revert this new local commit. No push, PR, merge or deployment.

## 2026-11-11 — Firewall audit and application rate-limit hardening (draft)

- **Owner/approval:** Evan Pancis, via Marketing Desk (9:15 PM ET, 11 Nov 2026); implementation on `security/firewall-rate-limit`. Status: draft PR only. No merge, production deploy, live firewall publish, Attack Challenge Mode, or paid plan change is authorized in this task.
- **Audit:** Vercel project `main-website-repo` (team `1ststep`, Pro). Platform DDoS mitigation is on. Custom WAF rules: none. IP blocks: none. Attack Challenge Mode: off. Bot Protection: off. AI Bots: allow. BotID: basic. OWASP managed ruleset: unavailable without paid Security Plus. Existing security headers in `vercel.json` (CSP, HSTS, frame and content-type protections, stricter admin headers) were left in place. Booking embed ID and the home-277197 site were not changed.
- **Decision:** Extend the existing free in-memory limiter rather than add a paid store. Trust `x-real-ip` / `x-vercel-forwarded-for` ahead of `X-Forwarded-For` (rightmost address only). Escalate from a windowed 429 with `Retry-After` to a temporary block. Log each denied hit with a hashed IP, never a raw address or secret. Apply limits to previously uncovered admin, payment, email, PDF, reviews, booking-webhook, and social routes. Document exact proposed WAF rules and emergency toggles in `docs/SECURITY-RUNBOOK.md` for Evan to apply later; do not publish them in this change.
- **Limits of the chosen store:** counters are per serverless instance, so total allowed traffic can scale with the number of instances. Cross-instance enforcement is deferred to approved Vercel Firewall rate-limit rules.
- **Evidence/dependencies:** unit and handler tests for throttle, escalation, spoofed forwarded-for, 429 headers, and log redaction. CI and SonarCloud must be green on the draft PR. Rollback is a revert of this branch or a previous production deployment.

## 2026-11-13 — Course waitlist start-date vote and $297 disclosure

- **Owner/authority:** Evan Pancis, explicit task on `course/date-vote-included`, baseline `135d7815228eec81a50d6656b965aabd99e1446a`. Status: locally verified; screenshot review pending. No release authorized.
- **Decision:** Offer an optional, accessible multi-select vote for Dec 13, 2026; Jan 3, 2027; Jan 10, 2027; or none. Show the approved seven-item $297 disclosure beside the hero CTA and link date reminders to the single waitlist form. Preserve the dark baseline and use paper/white and official blue only for new modules. Preserve the seven approved policy answers and library date copy.
- **Data contract:** Shared allowlist canonicalizes waitlist `startDates` in calendar order, dedupes and rejects invalid types/keys with `invalid-request`. Dates participate in existing idempotency hashing and map only to `course-date-{key}` tags after existing tags. Library date input is dropped. UI clears conflicting none/Sunday selections; server deliberately accepts any allowlisted combination. No new GHL fields. Localhost persists one anonymous simulation record, never an email, and never contacts GHL.
- **Rationale/affected systems:** Make inclusions and scheduling choices explicit without enrollment, payment or reservation. Scope: course HTML/CSS, form adapter, signup normalization and mocked tests. Existing same-origin endpoint, server-side token handling and upsert-then-tag delivery remain intact.
- **Evidence/dependencies:** `evidence/course-date-vote/README.md`, screenshots and browser checks. Full tests/build and local preview only; no real GHL, production or deployment checks. Evan reviews screenshots before any publication; future deployment needs separate approval and release gates. Rollback: revert this task's commit.

## 2026-12-24 — PostPath approval, email alert, and subscriber checkout behavior

- **Owner/authority:** Evan Pancis requested the PostPath launch audit and these fixes; implemented by a cloud agent on `cursor/postpath-final-audit-notifications-f2c9`. Status: locally verified; Evan approved all three product choices below on 2026-12-24. Draft PR; this entry does not record a merge or deployment.
- **Decision:** (1) Approving a post on the approval page publishes it (or keeps its schedule) and turns publishing on for that brand; the page says so before the click. (2) Email alerts for pending approval, published, and failed/reconnect are on by default for the workspace sign-in email, with per-category opt-out. (3) A workspace with a live subscription that chooses a plan is sent to the Stripe billing portal instead of a second Checkout.
- **Rationale:** Approval previously recorded consent without publishing, owners had no notice outside the AI chat, and a second Checkout could bill a subscriber twice.
- **Affected systems:** `packages/social-mcp` (engine, desk server, pages, billing, mailer use, store). No new OAuth scopes, paid APIs, GHL forwarding, or repo creation.
- **Evidence/dependencies:** `packages/social-mcp/test/launch-audit.test.js` with stubbed Google, Stripe, Resend and Meta; no live Stripe, Resend or Meta call. Live verification of checkout and mail delivery is pending deployment approval. Rollback: revert the PR commits.

## 2026-12-25: PostPath IndexNow key, branded HTML email, 38-second demo, and audit copy fixes

- **Owner / status:** Evan requested all of these in one PR. Locally verified. No merge and no public deploy.
- **Decision:** (1) Publish the IndexNow key as `public/postpath/2121caed6d5d15e9991f4c2f16278325.txt`, served at the `postpath.dev` root by the existing host rewrite. An IndexNow key is public by design. (2) Every PostPath email keeps its plain text and adds an HTML version whose only links are the caller's button and the Email alert settings footer. (3) Replace the 45-second demo and poster with the 38-second recording, and retime and reorder the three chapters to match it. This supersedes the 45-second demo entries above. (4) Per the founder, PostPath pages and llms files say Facebook, Instagram, and YouTube are live, with no platform review wording. Command Center links point to `https://mcp.postpath.dev/?tab=command-center`, and the public guide names Settings → Email alerts.
- **Affected systems:** `public/postpath/`, `packages/social-mcp` mail path, `postpath/` pages, `public/assets/postpath/`, tests.
- **Rollback:** Revert the PR commits.

## 2026-12-25: PostPath LinkedIn personal profile posting (Phase 1)

- **Owner / status:** Evan requested it. Locally verified against stubbed LinkedIn responses; no live LinkedIn call yet. Open PR, no merge and no deploy.
- **Decision:** (1) Personal profiles only, with `openid profile email w_member_social`. Company Pages need LinkedIn's reviewed Community Management API and are out of scope. (2) LinkedIn appears in the desk and MCP only when `POSTPATH_LINKEDIN_CLIENT_ID` and `POSTPATH_LINKEDIN_CLIENT_SECRET` are set, so other deployments are unchanged. These replace the older `LINKEDIN_CLIENT_ID` / `LINKEDIN_CLIENT_SECRET` names. (3) A LinkedIn sign-in belongs to the brand it was started from, and the server refuses any other. (4) A post that may already be live is marked delivery uncertain, never sent again on its own. (5) Public marketing copy does not claim LinkedIn until credentials are set and a live test passes.
- **Affected systems:** `packages/social-mcp` (OAuth, connect, publish, approval, desk, MCP), tests.
- **Rollback:** Unset the two settings to turn LinkedIn off, or revert the PR commits.

## 2026-12-25: PostPath marketing copy names LinkedIn and the newly shipped features

- **Owner / status:** Evan requested it. Locally verified. Open PR, no merge and no deploy.
- **Decision:** (1) `postpath.dev` lists Facebook, Instagram, YouTube, and LinkedIn as live. LinkedIn means personal profiles; Company Pages are next (March 2027 target kept, pending LinkedIn API approval). TikTok, X, Threads, and Pinterest are "not available yet". This replaces the January 2027 LinkedIn date. (2) The homepage gains a features section: editing on the Approve screen, client links, Brand Memory results, team seats, Google sign-in, and the proof page. (3) `/privacy` gains a LinkedIn section. (4) Pricing is unchanged; Agency cards now name the white-label client page that already ships.
- **Release condition:** Point 5 of the LinkedIn Phase 1 entry above still applies: before this copy is published, LinkedIn credentials must be set on `mcp.postpath.dev` and one live post must succeed. Neither could be confirmed from this change.
- **Known gap:** The demo video still shows three networks.
- **Affected systems:** `postpath/`, `public/postpath/`, `src/partials/postpath-*`, tests. No `packages/social-mcp` or 1ststep.ai change.
- **Rollback:** Revert the PR commits.

## 2026-12-25: PostPath marketing copy says LinkedIn is coming soon

- **Owner / status:** Evan chose this after #158 merged. Locally verified. Open PR.
- **Decision:** `postpath.dev` lists Facebook, Instagram, and YouTube as live and says LinkedIn is coming soon, starting with personal profiles. This replaces point 1 of the entry above. The rest of that entry stands. The LinkedIn privacy and data-deletion text stays, marked as coming soon.
- **Why:** #158 reached production before a live LinkedIn post was confirmed.
- **To announce LinkedIn later:** Set the LinkedIn credentials on `mcp.postpath.dev`, publish one real post, then revert this change.
- **Affected systems:** `postpath/`, `public/postpath/`, `src/partials/postpath-faq.html`, tests. No `packages/social-mcp` change.

## 2026-12-25: PostPath Pinterest connect and Pin publishing

- **Owner / status:** Evan requested it. Locally verified against stubbed Pinterest responses; no live or sandbox Pinterest call yet. Open PR, no merge and no deploy.
- **Decision:** (1) Pinterest appears in the desk and MCP only when `POSTPATH_PINTEREST_CLIENT_ID` and `POSTPATH_PINTEREST_CLIENT_SECRET` are set. These replace the older `PINTEREST_APP_ID` / `PINTEREST_APP_SECRET` names. (2) A Pinterest sign-in belongs to the brand it was started from, and the server refuses any other. (3) Each draft stores its board, filled from the brand's default, and the board is part of the approval. Changing the default never redirects an approved Pin. If the board is no longer on the account, the draft moves to the new default and needs a new approval. (4) A Pin that may already be live is marked delivery uncertain, never sent again on its own. (5) `POSTPATH_PINTEREST_API_BASE` must be on `pinterest.com`, because the app secret and logins are sent there. (6) `postpath.dev` does not claim Pinterest.
- **Open question:** Evan's scope list is `user_accounts:read,boards:read,pins:read,pins:write`. Pinterest's API reference also lists `boards:write` for creating Pins. A sandbox Pin has to confirm whether it is needed.
- **Affected systems:** `packages/social-mcp` (OAuth, connect, publish, approval, desk, MCP), tests.
- **Rollback:** Unset the two settings to turn Pinterest off, or revert the PR commits.

## 2026-12-26: PostPath TikTok OAuth and Content Posting API v2

- **Owner / status:** Evan requested it. Locally verified against stubbed TikTok responses; no live TikTok call yet. Open PR, no merge and no deploy.
- **Decision:** (1) TikTok appears in the desk and MCP only when `POSTPATH_TIKTOK_CLIENT_KEY` and `POSTPATH_TIKTOK_CLIENT_SECRET` are set, with a redirect URI on this server. (2) OAuth uses Login Kit with PKCE (`user.info.basic`, `video.upload`, `video.publish`). A sign-in belongs to the brand it started from (`open_id` brand isolation). (3) Approve loads fresh `creator_info`, requires an explicit privacy level (no silent public default), leaves Comment/Duet/Stitch off unless checked, supports commercial disclosure, and requires TikTok's Music Usage Confirmation for Direct Post. (4) Owners choose Direct Post or Draft Inbox per video. (5) Publish uses `FILE_UPLOAD` (chunked) plus status polling so domain verification is not required; Draft Inbox is marked `handed_off`. (6) A post that may already be processing is marked delivery uncertain and never resent. (7) `postpath.dev` marketing copy is unchanged; `/privacy` gains a TikTok section.
- **Affected systems:** `packages/social-mcp` (OAuth, connect, publish, approval, desk, calendar filter, MCP), `postpath/privacy/`, tests.
- **Rollback:** Unset the TikTok settings to turn it off, or revert the PR commits.

## 2026-12-25: PostPath Command Center engagement dashboard and channel totals

- **Owner / status:** Evan requested it. Locally verified against stubbed Meta and YouTube responses; no live network call yet. Open PR, no merge and no deploy.
- **Decision:** (1) PostPath reads follower, subscriber, and channel view totals once a day per connected Facebook, Instagram, or YouTube account, with the permissions it already asks for. (2) Networks are never added together. (3) YouTube averages are removed everywhere, including the MCP brief, and replaced with plain totals. (4) With more than one YouTube channel, the All Brands card lists each channel instead of one sum. (5) An unavailable number is stored as null and shown with its reason, never as 0. (6) Daily rows are kept for 30 days, the limit the privacy page already promises. The 90-day range uses each post's current counts. (7) Refresh is for the owner only, with a 10-minute wait per workspace and 1 hour per post. AI tools keep the 6-hour limit.
- **Why:** The YouTube API Developer Policies do not allow combining data from channels with different owners (III.E.2) or making new metrics from API data (III.E.4.h).
- **Privacy page:** `/privacy` now covers channel totals and the Pinterest integration. It says Pinterest is offered once Pinterest approves the app, and that PostPath asks for `pins:read` but does not read existing Pins today. Update it if either changes.
- **Affected systems:** `packages/social-mcp` (analytics, engine, desk, MCP wording), `postpath/privacy/`, `postpath/data-deletion/`, tests.
- **Rollback:** Revert the PR commits. The two new tables are additive and can stay unused.
