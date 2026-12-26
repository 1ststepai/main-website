# PostPath by 1stStep.ai

Marketing site: [postpath.1ststep.ai](https://postpath.1ststep.ai/)

Local desktop + MCP connector. Connect major social networks once on your machine — then any AI (Cursor, Claude, Codex) can draft, schedule, and publish. No monthly social-API middleman.

Package path stays `packages/social-mcp` for now; the product name is **PostPath**. CLI aliases: `social-mcp` and `postpath`.

## First run — Windows

**Requirement:** [Node.js 20+](https://nodejs.org) (LTS). The launcher checks the version and opens nodejs.org if Node is missing or too old.

1. Install Node.js 20+ from https://nodejs.org
2. Open this folder: `packages\social-mcp`
3. Double-click `scripts\Open-PostPath.bat`  
   (or in PowerShell:)

```powershell
cd path\to\main-website\packages\social-mcp
npm install
npx postpath app
# same as: node .\bin\social-mcp.js app
```

That opens the **PostPath** desk in an app window.

### In the desk (Windows)

1. Paste developer-app credentials for the networks you use → **Save credentials**
2. Register this redirect on every OAuth console:

   `http://127.0.0.1:47831/oauth/callback`

   LinkedIn has its own: `http://127.0.0.1:47831/connect/linkedin/callback`. So does Pinterest: `http://127.0.0.1:47831/connect/pinterest/callback`

3. Enter a brand name → **Connect accounts** (browser chain for configured providers)
4. Bluesky: use the Bluesky form (handle + app password)
5. Click **Enable in Cursor** → restart Cursor

No MCP JSON paste. No `&&` in chat.

## First run — macOS / Linux

**Requirement:** [Node.js 20+](https://nodejs.org) (LTS). On macOS you can double-click `scripts/Open-PostPath.command` (right-click → Open the first time if Gatekeeper prompts). The launcher opens nodejs.org if Node is missing or older than 20.

```bash
cd packages/social-mcp
# option A — double-click / run the launcher
./scripts/Open-PostPath.command

# option B — terminal
npm install
npx postpath app
# same as: node ./bin/social-mcp.js app
```

### In the desk (macOS / Linux)

1. Paste developer-app credentials → **Save credentials**
2. Register this redirect on every OAuth console:

   `http://127.0.0.1:47831/oauth/callback`

   LinkedIn has its own: `http://127.0.0.1:47831/connect/linkedin/callback`. So does Pinterest: `http://127.0.0.1:47831/connect/pinterest/callback`

3. Enter a brand name → **Connect accounts**
4. Bluesky: handle + app password form
5. Click **Enable in Cursor** → restart Cursor

## Download zips (optional)

From the repo root (after `npm` tooling is available):

```bash
bash packages/social-mcp/scripts/build-downloads.sh
```

Writes `PostPath-macOS.zip` and `PostPath-Windows.zip` under `public/downloads/postpath/`. Each zip includes a first-run launcher that unpacks into `~/.postpath/app` (or `%USERPROFILE%\.postpath\app`).

## What the product is

| Piece | Role |
| --- | --- |
| Desk UI (`postpath app` / `social-mcp app`) | Human face: connect, credentials, Enable in Cursor |
| Local vault `~/.social-mcp` | Encrypted tokens + oauth.env + media |
| MCP server key `postpath` | What Cursor/Claude call for draft / schedule / publish |

## Platforms

| Platform | Connect | Publish |
| --- | --- | --- |
| YouTube | Google OAuth | `media_path` under vault `media/` |
| Instagram | Meta OAuth | https `media_url` |
| Facebook | Meta OAuth | text and/or https `media_url` |
| TikTok | Login Kit | `media_path` → creator inbox |
| LinkedIn (personal profiles) | LinkedIn OAuth, once configured | text, text + one image, or text + `link_url` |
| X | X OAuth (PKCE) | text tweet |
| Threads | Threads OAuth (Meta app) | text and/or https `media_url` |
| Pinterest | Pinterest OAuth, once configured | one image (uploaded JPG or PNG, or https `media_url`), title, description, link, alt text |
| Bluesky | App password | text post |
| Google Business | Google OAuth (`business.manage`) | local post text |
| Reddit | Reddit OAuth | title + text; `tags[0]` = subreddit |
| Snapchat | OAuth scaffold | API-restricted until Marketing API approval |
| WhatsApp Channels | — | API-restricted (no free third-party publish path) |

New drafts can target YouTube, Instagram, and Facebook, plus LinkedIn and Pinterest on a server that has their credentials. The other publishers stay in the package for later.

## CLI reference

```text
postpath app / social-mcp app   Desktop Connect UI (default product path)
postpath / social-mcp           stdio MCP server
social-mcp install-cursor       write ~/.cursor/mcp.json (server key: postpath)
social-mcp init                 create vault
social-mcp status
social-mcp connect <id>         CLI fallback
```

## MCP tools (for agents)

Default compact surface (29 tools): `status`, `command_center_brief`, `upsert_profile`, `list_accounts`, `connect_socials`, `upload_media`, `create_draft`, `update_draft`, `score_draft`, `request_approval`, `schedule_post`, `publish_post`, `list_posts`, `get_posting_permissions`, `refresh_metrics`, `get_cadence_status`, `get_weekly_goals`, `get_brand_cadence`, `update_brand_cadence`, `respace_queue`, `get_ai_credits`, `generate_post_copy`, `generate_post_image`, `save_evergreen`, `list_evergreen`, `recycle_evergreen`, `list_live_destinations`, `get_live_broadcast_status`, `create_live_broadcast_clips`.

`command_center_brief` is the read-only brief behind the Command Center tab: ranked attention items, each brand's channels and content mix, and upcoming posts. It needs Growth, Agency, or the Brand Command Center add-on, and returns `upgrade_required` with a billing link otherwise. `status` adds `command_center: { entitled, attention_count }`.

`create_draft` accepts `facebook`, `instagram`, and `youtube`, the networks that are live today, plus `linkedin` and `pinterest` once they are configured. Tool results never include `media_path` or server paths; attach media by asset id.

`create_draft` and `update_draft` accept `scheduled_at` (ISO time with a UTC offset). The owner approves the time together with the post, and changing it voids the approval.

Use `upsert_profile` to create or rename a brand workspace. Attach media with `upload_media`. Advanced and legacy tools, including `stage_media`, stay behind `POSTPATH_MCP_TOOLS=full`.

## Scheduling

- `schedule_post` stores a local `scheduled` post with `scheduled_at` (ISO time).
- While `social-mcp app` / the desk is running, PostPath periodically calls `publish_due` (default every 30s; override with `SOCIAL_MCP_DUE_INTERVAL_MS`). Closing the desk stops that loop — schedules do not fire offline.
- If a network is busy (429 or a 5xx error), a scheduled post is tried again after 2, 10, and 30 minutes, then marked failed. Other brands keep publishing. Nothing is sent to a network when no post is due.
- After a publish cycle the desk also refreshes post stats, at most every 15 minutes. Override with `SOCIAL_MCP_METRICS_INTERVAL_MS` (60000 or more), or set it to `0` to turn the background refresh off.
- `cancel_scheduled_post` returns a post to `draft` and clears `scheduled_at`.
- Agents can still call `publish_due` or `publish_post` with `force=true` manually.

## Editing on the review page

The owner can fix the caption (title and description for YouTube) and change the time on `/approve/:token` and on each queue card. **Save changes** keeps the draft waiting for approval. **Save & Approve** does both.

- Both post to `/approve/:token` with `decision=save` or `decision=save_approve`, behind the same same-origin check, signed link, and owner session as Approve. `engine.ownerEditDraft` does the work and is not an MCP tool.
- Every field is checked before anything is saved. A blank or over-limit caption, or a time in the past, returns the page with the owner's words still in it. Nothing is cut to fit.
- The page always carries a link for the version it shows, so Approve works right after an edit. An older `/approve/:token` link still verifies, then shows the latest draft with **Updated to latest version — meets your criteria and ready to approve**. Approve stays a human click on that latest version. A Queue card that is still showing the old version refreshes in place with **Updated to latest — tap Approve**. Approve all uses each waiting draft's latest version, shows the official PostPath mark while the batch runs, then returns to `/owner` with the approved count. A second Approve, Approve all, or `/approve/:token` submit for a post that is already approved or sent is a no-op and does not publish or re-slot it again. If the draft changed or the link expired while the owner was typing, nothing is saved and the page asks again with their words kept.
- Times are picked in the viewer's time zone and stored in UTC. Without JavaScript the field is in UTC and says so.
- The audit log records `owner_edited` with the names of the fields that changed, never the words.

## Command Center

`/?tab=command-center` shows results by network, what needs attention, every brand, the top posts, and the next 7 or 14 days. It is the landing tab once an entitled workspace has two or more brands, a linked account, and a first post. The page and the MCP brief share one snapshot, read once from the vault, cached for 45 seconds, and dropped on any write. They read stored connection status and never call Meta or YouTube.

- **Address:** `range=7d|30d|90d` picks the posts to count by publish date (default `30d`), with their counts to date. `days=14` is the agenda, `sort=name` the brand order, `attention=all` the full list, and `brand=<id>` one brand. Links between them keep the rest.
- **Numbers:** `src/portfolio.js` reads them for all brands with four fixed queries, however many brands there are. A number a network did not give stays empty with the reason next to it, such as "Needs Meta permission". It is never shown as 0.
- **Networks are never added together.** Facebook and Instagram each add up across brands. YouTube does not: its policies do not allow combining channels with different owners, so with two or more channels each one is listed on its own.
- **Refresh:** `POST /owner/metrics/refresh` is for the owner only. It answers right away and reads in the background, at most once every 10 minutes per workspace, and skips posts read in the last hour.
- **Clients:** client approval pages never show these numbers.

`/owner/review/:id` needs a signed-in workspace session. It creates a fresh approval link for one post and returns to the Command Center after the decision.

The runtime keeps at most 50 workspace engines in memory. Set `POSTPATH_MAX_ENGINES` to change it.

## Team

Hosted workspaces only. An owner invites people by email in **Settings → Team**. The invite goes out through Resend, works once, and expires after 7 days.

| Role | Can do |
| --- | --- |
| `owner` | Everything, including billing, brands, accounts, the team, and client links |
| `editor` | Draft, edit, reschedule, and connect an AI. Cannot approve or publish |
| `approver` | Review, edit, approve, and reject drafts, and see Command Center. Cannot change billing, brands, or accounts |

- Seats: Free 1, Starter 2, Growth 10, Agency unlimited. The person who created the workspace, each member, and each pending invite use one seat.
- The seat count is checked when you invite and again when the person joins. After a downgrade, the members who joined first keep their seats and the rest are paused.
- PostPath reads the role again on every request, so a change or removal applies at once. Routes a role is not listed for are refused.
- An editor's AI cannot connect accounts, change brands, publish, or read Command Center. If the owner turned on Auto-post for a brand, drafts for that brand still follow that setting.
- The person who created the workspace cannot be removed.

## Client approval links

Growth and Agency owners can open a draft, choose **Send to a client**, and get a link such as `/client-approve/{token}`. The client needs no account.

- The page shows one post: brand logo, platform, caption, media, and scheduled time. The client can approve it or request changes, with an optional reason and a one-line note.
- **A client's approval counts as the approval.** The post is scheduled, or published if it has no time, with no further step from the owner.
- A link lasts 7 days by default. It stops working when it expires, when the owner revokes it, when the post is edited, or after one answer.
- PostPath stores only a keyed hash of the token, so the link is shown once. Create a new one if you lose it.
- The client page never reads or sets a sign-in cookie, and the token opens no other route.
- Owners see answers in the Approval Queue. The note is never put on the post, so an AI app cannot read it.
- PostPath does not email the owner when a client answers.

### The card after an approval

After an approval, and never before, the client page can show a small card that links to postpath.dev. Nothing is ever added to the published post.

- A browser shows it at most once every 30 days, using a date in `localStorage`. Without storage or JavaScript it is not shown.
- Agency (`scale`) owners can hide the card, the logo, and the name in the page title in **Settings → Team**. The tenant field is `hide_client_approval_branding`, default off. The plan is checked on every page, so the field does nothing on other plans.
- Two monthly totals in the root workspace's `counters` table measure the loop. `client_approval_cta_shown` counts browsers that showed the card, once per link. `client_approval_signup_ref` counts new workspaces that began at the card. They hold no name, email, workspace, or post.

```sql
SELECT period, name, value FROM counters WHERE scope = 'growth' ORDER BY period DESC, name;
```

Both are estimates. One person with two browsers counts twice in the first total. A person who opens an emailed sign-in link in another browser is missing from the second.

## Public proof

`GET /public/proof` needs no sign-in and can be read by `https://postpath.dev`. It fills the check and the ledger on postpath.dev. The answer is kept in memory for 5 minutes, or 30 seconds after a failed check.

- `dogfoodPosts` reads only the root workspace's `postpath` brand. A post needs a draft, approval, and publish time in that order, a public link on its own network, and an approval by a person. Practice posts, Auto-post without approval, and private videos are left out. A YouTube post counts only if YouTube confirmed it as public, which PostPath records from this version on. `eligible` is true from 3 posts. Each row includes a whole-word `title`, a `short_title` of at most 32 characters, a 0–100 `quality_score`, and a `preview_url` when that ledger post has a public image or video cover. The payload also includes `avg_quality_score`, the rounded average of those returned posts. `GET /public/proof/preview/:token` serves that image only while the post is still on the ledger.
- PostPath does not check whether a post was later deleted on the network. Delete it in PostPath too to remove it from the ledger.
- `mcpStatus` asks this server for its OAuth metadata, confirms `/mcp` refuses a request without a token, and lists the tools through a real MCP client. It needs `create_draft`, `publish_post`, `list_accounts`, and `get_posting_permissions`, which returns `brand_brief`. It does not open Claude, ChatGPT, Grok, Gemini, or Cursor.

## Brand Memory

Each brand has a voice note, up to 5 rules, and patterns PostPath counts from the owner's own approvals and rejections. The owner edits all of it under **Brand Memory** on the brand's card in Socials.

- **Learning:** `src/brandMemory.js` measures each decision (length, hashtags, emoji, media type, time, optional rejection reason, and whether the owner edited the draft first) and keeps the brand's last 50. There is no AI model and no background job. Practice posts and Auto-post brands are skipped. Caption text is never stored in these tables; hashtags are.
- **Suggestions:** a pattern is offered after 5 decisions on one network with at least 80% agreement. It reaches connected AIs only after the owner taps **Pin**. Pinned suggestions count toward the 5 rules.
- **Pause** stops new learning. **Reset** clears counts and every learned rule, and keeps the voice note and the owner's own rules.
- **For AIs:** `list_accounts` and `get_posting_permissions` return `brand_brief` for each brand: `voice`, `owner_rules`, `active_rules`, and `observed` once a network has 5 approved posts. Generated numbers are dropped first to keep it near 600 bytes. `create_draft` may add `brand_hints`, which never block a draft. No MCP tool can change Brand Memory.
- **Storage:** `brand_memory`, `brand_events`, and `brand_rules` in each workspace's own SQLite file, keyed by `profile_id`.

## Post results

`src/analytics.js` reads how published posts did, with each brand's own sign-in, and feeds Brand Memory (`brand_brief.performance`), `command_center_brief`, and the brand cards.

| Network | Counts | Needs |
| --- | --- | --- |
| Facebook | reactions, comments, shares | `pages_read_engagement` (requested today) |
| Facebook | views, unique viewers | `read_insights` (not requested today, so these stay blank) |
| Instagram | likes, comments | `instagram_basic` (requested today) |
| Instagram | views, reach, saves, shares | `instagram_manage_insights` (not requested today, so these stay blank) |
| YouTube | views, likes, comments | `youtube.readonly` (requested today) |
| Facebook, Instagram | followers of the account | the permissions above that are requested today |
| YouTube | subscribers and all-time views of the channel | `youtube.readonly` (requested today) |

- **When:** each post at most once every 6 hours, and once a day after its first week, for 90 days. `refresh_metrics` asks for it by hand and follows the same 6-hour limit. One run reads up to 25 Meta posts and 50 videos.
- **Channel totals:** `src/channelMetrics.js` runs after the posts, with one read per connected account per UTC day, even when no post is due. A failed read counts as that day's read in the background. The owner can try again after 10 minutes.
- **Backing off:** a rate limit, or 80% use of Meta's allowance, stops that network for at least an hour, or as long as `Retry-After` says. Other networks carry on. A stats problem never changes a connection, holds a post, or delays publishing.
- **What is stored:** `post_metrics` and `post_metrics_networks` hold counts, an allowlisted format, times, and a status word. `post_metrics_daily` gets a row only on a day when a post's counts changed, and `channel_metrics_daily` holds one row per account per day. Comment text, names, and provider error text never get in.
- **What it learns:** `top_format` and `best_time_utc` need 5 posts at least a day old on one network, 2 of them sharing that format or hour, and a result above that network's own average. `top_winners` lists up to 3 posts that beat their network's average.
- **YouTube rules:** its developer policies do not allow combining YouTube counts with other networks or scoring videos. Networks are never added together, and YouTube gets plain totals and most-viewed videos only: no averages, rates, or scores.
- **Removal:** counts go when an account is disconnected or switched, when a post is gone from the network, and when 30 days pass without a new check. Daily rows are kept for 30 days. That cleanup runs with each refresh.

Tool errors are counted per app, tool, and error code, apart from Brand Memory. To see where assistants get stuck this month, run this against a workspace's database:

```sql
SELECT name, value FROM counters WHERE scope = 'mcp_error' AND period = strftime('%Y-%m', 'now') ORDER BY value DESC;
```

## Security

- Local desk and OAuth bind to `127.0.0.1` unless `POSTPATH_PUBLIC_BASE_URL` is set
- Hosted mode: set `POSTPATH_PUBLIC_BASE_URL=https://mcp.postpath.dev` (or your HTTPS origin). MCP discovery, DCR, CIMD, `/mcp`, approval links, connect links, and social OAuth callbacks then use that origin. Hosted/public binds **fail closed** unless `POSTPATH_OWNER_PIN` or `POSTPATH_OWNER_PIN_HASH` is set. Optional `POSTPATH_BIND_HOST`, `POSTPATH_NO_BROWSER`, `POSTPATH_MULTI_TENANT`, `POSTPATH_SANDBOX`
- Hosted sign-in is Google (`openid email profile` only) or an email magic link. Google sign-in has its own OAuth client: set `POSTPATH_GOOGLE_LOGIN_CLIENT_ID` and `POSTPATH_GOOGLE_LOGIN_CLIENT_SECRET` in the server's environment, and register `https://mcp.postpath.dev/auth/google/callback` on that client. Never use the YouTube client (`GOOGLE_OAUTH_CLIENT_ID`) for sign-in. PostPath keeps Google sign-in off if the two IDs match. Make the client in a separate Google Cloud project, because a consent screen belongs to the whole project. Until both variables are set, the button is hidden and people use the email link. Magic links need `POSTPATH_MAIL_LIVE=true` and `RESEND_API_KEY`.
- A Google account is remembered by its permanent account ID in `tenants.json`. The first sign-in opens the workspace that verified email already belongs to, or creates a Free one when signup is open. Owners can link or unlink a Google account in Settings. A PIN workspace opens with Google only after its owner links it there, because nobody checked its email when it was made.
- PIN and reviewer sandbox sign-in sit in a closed section at the bottom of the sign-in page, and still work at `/legacy` and `/sandbox`. The sandbox form shows only when `POSTPATH_SANDBOX_TOKEN` is set.
- Hosted multi-tenant mode is on by default. Each workspace has its own vault under `tenants/<id>/`. Owner brands stay in the owner vault and are never listed to another tenant or reviewer sandbox.
- Hosted public self-signup is closed by default. Set `POSTPATH_ALLOW_PUBLIC_SIGNUP=true` to let a newly verified Google or email identity create a workspace. `POST /workspace/create` makes a PIN workspace and works only for the signed-in server owner. Everyone else gets 401 or 403, whatever the signup setting. Workspace PINs must be at least 8 characters.
- A workspace PIN lasts until the workspace's email is proven. The first email link sign-in turns the PIN off, signs out browsers that used it, and removes connected AI apps, teammates, invites, open client links, and Google accounts linked under another address. Brands, posts, social accounts, and billing stay.
- Reviewer sandbox: GET/POST `/sandbox` accepts only the dedicated POSTPATH_SANDBOX_TOKEN. It never accepts the owner PIN. When POSTPATH_SANDBOX_TOKEN is unset or empty, POST /sandbox returns 503 sandbox_unconfigured.
- New hosted tenants start a 30-day Starter trial (3 brands, no card). After expiry the workspace drops to Free and extra brands become read-only. Trial reminders are Day 7 / 23 / 28 dry-run emails unless `POSTPATH_MAIL_LIVE=true` and `RESEND_API_KEY` are set.
- Email alerts go to the workspace's sign-in email, whichever AI app wrote the post. By default PostPath emails only when a post fails or an account needs reconnecting, plus one daily recap on active days after 14:00 UTC. Instant emails for drafts waiting for approval and for published posts are off until the owner turns them on in Settings. Quiet days send nothing. Connected AIs see live pending drafts, recent publishes, and problems from the `status` tool. Alerts use the same `POSTPATH_MAIL_LIVE` and `RESEND_API_KEY` gate (dry-run otherwise). Nothing older than the server's first run with alerts is emailed. `POSTPATH_NOTIFY_QUIET_SECONDS` (default 60) is how long a draft waits before an opted-in approval email, so several drafts arrive in one message.
- Behind a proxy, set `POSTPATH_TRUST_PROXY=true` so sign-in limits use each visitor's own address. Without it, everyone behind the proxy shares one limit. Forwarded addresses only count when the request comes from this machine or a private network.
- Set `POSTPATH_OWNER_EMAIL` to get an email when a Founding Spot sells. Sales stop at 10 across the whole install.
- Workspace data lives in `postpath.sqlite`. A `db.json` from an older version is read once if there is no SQLite file yet, and is never written again.
- MCP sessions bind to the OAuth grant/client, so a refreshed access token can continue the same session. Unknown or expired `mcp-session-id` returns HTTP 404 so the client can re-initialize.
- Owner actions stay in the browser. `/oauth/authorize`, `/owner`, `/connect/:id/link`, and `/approve/:token` can set the HttpOnly `postpath_owner` cookie. An MCP bearer token cannot mint that cookie or complete owner actions.
- Every brand starts on Review. The owner turns Auto-post on from `/owner`. A standard MCP token with `drafts:write` can then `publish_post` for that brand. `queue:approve` is not a second hidden gate. Assistants still cannot approve Review drafts, call approve-all, or turn on Auto-post.
- Desk and OAuth bind to `127.0.0.1` only in local mode
- Secrets in `~/.social-mcp/oauth.env` (mode 0600) and encrypted connection envelopes
- Media paths must stay under `~/.social-mcp/media`
- Do not commit the vault

## LinkedIn personal profiles

Off until the server has its own LinkedIn app. Without these settings, LinkedIn is not offered in the desk or in MCP.

| Setting | Value |
| --- | --- |
| `POSTPATH_LINKEDIN_CLIENT_ID` | Client ID from the LinkedIn app's Auth tab |
| `POSTPATH_LINKEDIN_CLIENT_SECRET` | Primary client secret from the same tab |
| `POSTPATH_LINKEDIN_REDIRECT_URI` | Optional. Default: `<public base URL>/connect/linkedin/callback`. It must be on this server and end in `/connect/linkedin/callback` or `/oauth/callback`; anything else keeps LinkedIn off |
| `POSTPATH_LINKEDIN_API_VERSION` | Optional `YYYYMM`. LinkedIn retires old versions, so this can be moved without a release |

- Enable **Share on LinkedIn** and **Sign In with LinkedIn using OpenID Connect** on the app. PostPath asks only for `openid profile email w_member_social`.
- One sign-in connects one person to the one brand it was started from.
- Posts are Public and go out as that person. Up to 3,000 characters, with one JPG, PNG, or GIF image, or one link preview. Company Pages, video, multiple images, and stats are not supported.
- Logins last about 60 days. LinkedIn gives refresh tokens only to approved partners, so most people reconnect when it ends. PostPath uses a refresh token when there is one.

## Pinterest

Off until the server has its own Pinterest app. Without these settings, Pinterest is not offered in the desk or in MCP.

| Setting | Value |
| --- | --- |
| `POSTPATH_PINTEREST_CLIENT_ID` | App ID from the app's page on developers.pinterest.com |
| `POSTPATH_PINTEREST_CLIENT_SECRET` | App secret key from the same page |
| `POSTPATH_PINTEREST_REDIRECT_URI` | Optional. Default: `<public base URL>/connect/pinterest/callback`. It must be on this server and end in `/connect/pinterest/callback` or `/oauth/callback`; anything else keeps Pinterest off |
| `POSTPATH_PINTEREST_API_BASE` | Optional. Default: `https://api.pinterest.com/v5`. Use `https://api-sandbox.pinterest.com/v5` for the sandbox. It must be an https address on `pinterest.com`; anything else keeps Pinterest off |

These replace the older `PINTEREST_APP_ID` / `PINTEREST_APP_SECRET` names.

- PostPath asks for `user_accounts:read,boards:read,pins:read,pins:write`.
- One sign-in connects one Pinterest account to the one brand it was started from.
- The owner picks a default board while connecting, and can change it or refresh the list under Socials. A draft can name another board of the same account with `board_id`.
- The board is saved on each draft and is part of the approval. Changing the default board later does not move a Pin that names a board the account still has.
- Pins are Public: one image, a title up to 100 characters, a description up to 800, an optional link, and optional alt text. Video, multiple images, and stats are not supported.
- Logins last 30 days and are renewed with a refresh token, which itself ends after 60 days without use.
- Sandbox and production logins are not interchangeable. After changing `POSTPATH_PINTEREST_API_BASE`, reconnect each Pinterest account.

## Pre-publish validation

`src/publish/validate.js` → `validateDraftForPublish(post)` runs inside `publish_post` / `publish_due` before network calls.

Returns `{ ok, warnings[], errors[] }` with no live API calls. Hard **errors** throw `validation_failed` and block publish. Length overages are **warnings** returned on success (publish still truncates). Platform rules match current publish modules (X ~280, LinkedIn 3,000 and Threads/Bluesky/Google Business text caps, LinkedIn single image or link, YouTube/TikTok `media_path`, Instagram https `media_url`, Pinterest one image, Facebook text or https `media_url`, Reddit `tags[0]` + title, Snapchat/WhatsApp API-restricted).

## Tests

```bash
npm test
```

## License

Proprietary / UNLICENSED until packaging is decided.
