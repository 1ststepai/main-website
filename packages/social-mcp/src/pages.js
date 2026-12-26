import { MAX_RULES, MIN_DECISIONS, REJECT_REASONS, RULE_MAX_CHARS, VOICE_MAX_CHARS } from "./brandMemory.js";
import { WINDOW_DAYS } from "./analytics.js";
import { AI_APP_NAMES, AI_GUIDES, cursorInstallLink } from "./aiGuides.js";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { POSTPATH_TIERS } from "./billing.js";
import { GOOGLE_G, MARK_SVG, QUEUE_EMPTY_ART, brandTile, icon } from "./icons.js";
import { EMAIL_ALERTS_COPY, NOTIFICATION_PREFS, heldForPayment, networkName, plainReason } from "./notifications.js";
import { recoveryCard, recoverySummary } from "./recoveryView.js";
import { getPlatformPublishStatus } from "./platformReadiness.js";
import { DRAFT_FIELD_LIMITS } from "./publish/validate.js";
import { TIKTOK_MUSIC_CONFIRMATION, TIKTOK_PRIVACY_LABELS } from "./publish/tiktok.js";
import { WEEKDAYS, contentType, hasTitle, isLater, textLimit, upcomingPosts } from "./postView.js";
import { channelAvatarPath } from "./brandLogo.js";
import { ONE_BRAND_LOGINS } from "./platforms.js";
import { safeOwnerReturnPath, workspaceReturnPath } from "./ownerAuth.js";
import { CLIENT_LINK_DAYS, CLIENT_NAME_MAX, DEFAULT_CLIENT_LINK_DAYS } from "./clientLinks.js";
import { FEEDBACK_NOTE_MAX, draftedByLabel, needsRevision, rewritePrompt } from "./revision.js";
import { SIGNUP_CLOSED_COPY } from "./userAuth.js";
import { mcpDataSharingCopy, SIGN_IN_AGREEMENT } from "./complianceFlags.js";
import { ROLE_COPY, TEAM_ROLES, plainWorkspaceName, roleLabel } from "./team.js";
import { normalizeTheme, themeColorFor } from "./theme.js";
import { CADENCE_PLATFORMS, publicCadenceSettings } from "./brandCadence.js";
import { computeWeeklyGoals, weeklyGoalsCardHtml } from "./weeklyGoals.js";
import { liveStudioEnabled } from "./liveStudio.js";

/** What the page may offer. The server decides this again for every request, so a hidden button is never the only guard. */
const OWNER_ACCESS = Object.freeze({ role: "owner", roleLabel: "Owner", manage: true, approve: true, connectAi: true, commandCenter: true, member: false, email: "", workspaces: [] });

export function esc(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export const STARTER_SETUP_PROMPT =
  "Connect to my PostPath account at https://mcp.postpath.dev/mcp. Once connected, check which brands and social accounts (Facebook, Instagram, or TikTok) are linked, ask me what I want to share today, and save 1 draft post to PostPath for my approval. Never publish without my approval.";

export const EVERYDAY_PROMPTS = [
  {
    id: "draft",
    label: "Draft a post",
    text: "Draft a short post for my brand and save it to PostPath for my approval.",
  },
  {
    id: "pending",
    label: "Check pending drafts",
    text: "Show me the PostPath drafts that are waiting for my approval.",
  },
  {
    id: "status",
    label: "Status recap",
    text: "Give me a quick PostPath status recap: which brands and Facebook, Instagram, or TikTok accounts are connected, and what is waiting for my approval.",
  },
];

export const LIVE_NETWORKS_NOTE = "Facebook, Instagram, and YouTube are live today.";
export const ROADMAP_NOTE = "More platforms (LinkedIn, X, TikTok, Pinterest, and more) are coming soon.";

/** Names LinkedIn, Pinterest, and TikTok only on a server where they can be connected. */
function networksNote({ linkedin, pinterest, tiktok } = {}) {
  if (!linkedin && !pinterest && !tiktok) return `${LIVE_NETWORKS_NOTE} ${ROADMAP_NOTE}`;
  const live = [
    "Facebook",
    "Instagram",
    "YouTube",
    linkedin && "LinkedIn personal profiles",
    pinterest && "Pinterest",
    tiktok && "TikTok",
  ].filter(Boolean);
  const later = [
    linkedin ? "LinkedIn Company Pages" : "LinkedIn",
    "X",
    tiktok ? "TikTok publishing until app review approval" : "TikTok",
    !pinterest && "Pinterest",
  ].filter(Boolean);
  return `Connect ${live.slice(0, -1).join(", ")}, and ${live.at(-1)}. ${later.join(", ")}, and more are not available yet.`;
}

const readPublic = (name) => readFileSync(new URL(`./desk/public/${name}`, import.meta.url));
const ASSET_VERSION = createHash("sha256").update(readPublic("assets/workspace.css")).update(readPublic("workspace.js")).update(readPublic("assets/composer.js")).digest("hex").slice(0, 10);

const MARK_IMG = '<img src="/assets/postpath-mark.svg" width="34" height="34" alt="" />';

export function brandLockup(href = "https://postpath.dev/", { className = "", mark = MARK_IMG } = {}) {
  return `<a class="brand${className ? ` ${className}` : ""}" href="${esc(href)}">${mark}<span class="brand-copy"><span class="wordmark">Post<span>Path</span></span></span></a>`;
}

export function themeToggle({ current = "dark", id = "theme" } = {}) {
  const value = normalizeTheme(current);
  const option = (theme, label, glyph) =>
    `<button type="button" class="theme-opt" data-theme-set="${theme}" aria-pressed="${value === theme ? "true" : "false"}">${icon(glyph)}<span>${label}</span></button>`;
  return `<div class="theme-toggle" role="group" aria-label="Color theme" data-theme-control="${esc(id)}">${option("light", "Light", "sun")}${option("dark", "Dark", "moon")}${option("system", "System", "system")}</div>`;
}

export function htmlShell(title, body, { wide = false, home = "/", branded = true, theme = "dark" } = {}) {
  const value = normalizeTheme(theme);
  const main = wide ? body : `<main class="card reveal">${branded ? brandLockup(home) : ""}${body}</main>`;
  return `<!doctype html><html lang="en" data-theme="${value}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><meta name="theme-color" content="${themeColorFor(value)}"><title>${esc(title)}</title><link rel="icon" href="/assets/postpath-favicon.svg" type="image/svg+xml"><link rel="apple-touch-icon" href="/assets/postpath-touch-180.png"><link rel="preload" href="/assets/fonts/inter-latin-var.woff2" as="font" type="font/woff2" crossorigin><link rel="stylesheet" href="/assets/workspace.css?v=${ASSET_VERSION}"></head><body><div class="bg" aria-hidden="true"></div>${main}<script src="/workspace.js?v=${ASSET_VERSION}"></script><script src="/assets/composer.js?v=${ASSET_VERSION}"></script></body></html>`;
}

/** The OAuth callback runs under a sandboxed CSP that blocks every external file, so it carries its own styles. */
const CALLBACK_STYLE = `
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;background:radial-gradient(50% 40% at 20% 10%,rgba(34,211,238,.12),transparent 70%),radial-gradient(50% 45% at 85% 12%,rgba(139,92,246,.16),transparent 70%),#060913;color:#cbd5e1;font:16px/1.6 Inter,system-ui,-apple-system,"Segoe UI",sans-serif}
main{width:min(480px,100%);padding:32px;border:1px solid rgba(148,163,184,.16);border-radius:18px;background:rgba(15,23,42,.72);box-shadow:inset 0 1px 0 rgba(255,255,255,.07),0 30px 70px -30px #000}
.brand{display:inline-flex;align-items:center;gap:11px;margin-bottom:26px;color:#fff;text-decoration:none}
.brand-copy{display:flex;flex-direction:column;line-height:1.08}
.wordmark{font-size:1.22rem;font-weight:800;letter-spacing:-.03em}
.wordmark span{background:linear-gradient(96deg,#22d3ee,#3b82f6 45%,#a78bfa);-webkit-background-clip:text;background-clip:text;color:transparent}
.brand em{margin-top:3px;color:#94a3b8;font-style:normal;font-size:.7rem}
h1{margin:0 0 10px;color:#f8fafc;font-size:1.6rem;line-height:1.2;letter-spacing:-.03em}
p{margin:0 0 22px;overflow-wrap:anywhere}
.btn{display:flex;align-items:center;justify-content:center;min-height:50px;border-radius:11px;background:linear-gradient(180deg,#3b7bf0,#2563eb);color:#fff;font-weight:600;text-decoration:none;box-shadow:inset 0 1px 0 rgba(255,255,255,.22)}
.btn:focus-visible,.brand:focus-visible{outline:2px solid #7dd3fc;outline-offset:3px}
.mark{display:grid;place-items:center;width:60px;height:60px;margin:0 0 20px;border-radius:50%;color:#fde68a;border:1px solid rgba(251,191,36,.4);background:rgba(251,191,36,.1)}
.mark.good{color:#fff;border:0;background:radial-gradient(circle at 30% 20%,#34d399,#0e7490);box-shadow:0 0 0 8px rgba(52,211,153,.1),0 0 44px -6px rgba(52,211,153,.75);animation:pop .55s cubic-bezier(.34,1.56,.64,1)}
.mark svg{width:30px;height:30px}
@keyframes pop{from{transform:scale(.4);opacity:0}}
@media (prefers-reduced-motion:reduce){.mark.good{animation:none}}
`;

function callbackShell(title, body) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)}</title><style>${CALLBACK_STYLE}</style></head><body><main>${brandLockup("/", { mark: MARK_SVG })}${body}</main></body></html>`;
}

const TONE_MARK = {
  success: `<div class="mark-ok">${icon("check")}</div>`,
  problem: `<div class="mark-stop">${icon("alert")}</div>`,
};

export function messagePage({ title, heading, body, actionHref = "/", actionLabel = "Back to PostPath", extra = "", tone = "" } = {}) {
  return htmlShell(
    title || heading || "PostPath",
    `${TONE_MARK[tone] || ""}<h1>${esc(heading || title || "PostPath")}</h1>
<p>${esc(body || "")}</p>
${extra}
<p><a class="btn yes big block" href="${esc(actionHref)}">${esc(actionLabel)}</a></p>`,
  );
}

export function oauthResultPage({ ok = true, heading, body } = {}) {
  return callbackShell(
    heading || (ok ? "Connected" : "Connection problem"),
    `<div class="mark${ok ? " good" : ""}">${icon(ok ? "check" : "alert")}</div><h1>${esc(heading || (ok ? "Connected" : "Connection problem"))}</h1>
<p>${esc(body || "")}</p>
<a class="btn" href="/">Continue to Workspace</a>`,
  );
}

function planLabel(trial) {
  const plan = String(trial?.plan || "free").toLowerCase();
  if (plan === "trial") return trial?.expired ? "Free" : "Trial";
  if (plan === "starter" || plan === "pro") return "Starter";
  // Billing stores Growth as "agency" and Agency as "scale".
  if (plan === "growth" || plan === "agency") return "Growth";
  if (plan === "scale") return "Agency";
  return "Free";
}

const isConnected = (row) => !row.status || row.status === "connected";

/** connected, broken (needs reconnecting), or none, for one network of one brand. */
function networkState(connections, platform) {
  const rows = (connections || []).filter((row) => row.platform === platform);
  const live = rows.find(isConnected);
  const row = live || rows[0] || null;
  return { platform, row, state: live ? "connected" : row ? "broken" : "none", label: row?.account_label || "" };
}

function liveNetworkState(connections) {
  const facebook = networkState(connections, "facebook");
  const instagram = networkState(connections, "instagram");
  const youtube = networkState(connections, "youtube");
  const linkedin = networkState(connections, "linkedin");
  const pinterest = networkState(connections, "pinterest");
  const tiktok = networkState(connections, "tiktok");
  const all = [facebook, instagram, youtube, linkedin, pinterest, tiktok];
  return {
    facebook,
    instagram,
    youtube,
    linkedin,
    pinterest,
    tiktok,
    metaConnected: facebook.state === "connected" || instagram.state === "connected",
    youtubeConnected: youtube.state === "connected",
    any: all.some((row) => row.state === "connected"),
    connected: all.filter((row) => row.state === "connected").length,
    broken: all.filter((row) => row.state === "broken").length,
  };
}

/** Accounts across every brand, where one brand's working login must not hide another's broken one. */
function accountTotals(connections) {
  const connected = (connections || []).filter(isConnected).length;
  return { any: connected > 0, connected, broken: (connections || []).length - connected };
}

function brandScope(connections, brand) {
  return brand ? (connections || []).filter((row) => !row.profile_id || row.profile_id === brand.id) : connections || [];
}

export function copyButton(target, label, className = "yes") {
  return `<button type="button" class="btn ${className} copy-btn" data-copy-target="${esc(target)}">${icon("copy", "icon-copy")}${icon("check", "icon-check")}<span data-copy-label>${esc(label)}</span></button>`;
}

function promptCard(id, label, text) {
  return `<article class="prompt-card">
<h3>${esc(label)}</h3>
<p class="prompt-text" id="${esc(id)}">${esc(text)}</p>
${copyButton(id, "Copy prompt", "no")}
</article>`;
}

function guideBlocks({ networks = networksNote(false) } = {}) {
  return `<section class="panel" id="guide">
<h2>Beginner guide</h2>
<p class="note">Three short steps. You do not need any technical setup.</p>
<ol class="how">
<li><span class="num" aria-hidden="true">1</span><div><h3>Sign in and connect Facebook, Instagram, or YouTube.</h3><p class="note">Use the Connect buttons. PostPath never asks for your social passwords.</p></div></li>
<li><span class="num" aria-hidden="true">2</span><div><h3>Paste one link into your AI app.</h3><p class="note">Copy the PostPath link and paste it into ${AI_APP_NAMES}. <a href="/?tab=ai">Connect AI</a> shows the two steps for each one. Sign in with the same Google account or email you used here.</p></div></li>
<li><span class="num" aria-hidden="true">3</span><div><h3>Paste this prompt into your AI and approve your first post.</h3><p class="note">Your AI writes a draft. Nothing goes live until you tap Approve.</p></div></li>
</ol>
${promptCard("starter-prompt", "Starter Setup Prompt", STARTER_SETUP_PROMPT)}
</section>
<section class="stack">
<div><h2>Everyday prompts</h2><p class="note">Copy one into your AI whenever you need it.</p></div>
<div class="prompts">
${EVERYDAY_PROMPTS.map((row) => promptCard(`prompt-${row.id}`, row.label, row.text)).join("")}
</div>
${networks ? `<p class="note">${esc(networks)}</p>` : ""}
<p class="note">Your connected AI sees post status live. By default, PostPath only emails you if something fails and sends one daily recap on active days.</p>
</section>`;
}

/** Claims nothing until workspace.js reads the live check, so a visitor without scripts sees only which apps work. */
function mcpStrip() {
  return `<p class="mcp-strip" data-mcp-strip><span class="dot" aria-hidden="true"></span><span><strong>Claude · ChatGPT · Grok · Gemini · Cursor</strong> <span data-mcp-state>— One PostPath link works in all five</span></span></p>`;
}

export function beginnerGuidePage({ signedIn = false } = {}) {
  return htmlShell(
    "PostPath beginner guide",
    `<main class="wrap stack">
<section class="hero-card guide-hero reveal"><div class="hero-in"><div class="story">
${brandLockup(signedIn ? "/" : "https://postpath.dev/", { className: "large" })}
<div><h1>How to use PostPath</h1>
<p class="lede">Ask AI to write a post. You tap Approve. Facebook, Instagram, and YouTube are live today.</p>
<div class="actions"><a class="btn glow" href="${signedIn ? "/" : "https://mcp.postpath.dev/workspace"}">${signedIn ? "Back to workspace" : "Sign in to PostPath"}${icon("arrow")}</a>
<a class="btn no" href="https://postpath.dev/guide">Open the public guide</a></div></div>
</div></div></section>
${mcpStrip()}
${guideBlocks()}
</main>`,
    { wide: true },
  );
}

/** Exact date and time. workspace.js rewrites it in the viewer's own time zone. */
export function whenTag(value) {
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return "";
  const part = (options) => at.toLocaleString("en-US", { timeZone: "UTC", ...options });
  const year = at.getUTCFullYear() === new Date().getUTCFullYear() ? {} : { year: "numeric" };
  return `<time datetime="${at.toISOString()}" data-local-time>${part({ weekday: "short", month: "short", day: "numeric", ...year })} · ${part({ hour: "numeric", minute: "2-digit" })} UTC</time>`;
}

export function brandAvatar(profile, size = "") {
  const letter = initial(brandName(profile));
  return profile?.logo_path
    ? `<span class="mono logo ${size}"><img src="${esc(profile.logo_path)}" alt="" data-avatar data-avatar-initial="${esc(letter)}" /></span>`
    : `<span class="mono ${size}" aria-hidden="true">${letter}</span>`;
}

/** Brand logo with the network it posts to pinned on the corner. */
export function brandOnNetwork(profile, platform, size = "xl") {
  return `<span class="pair">${brandAvatar(profile, size)}${brandTile(platform, 22)}</span>`;
}

const TYPE_ICONS = { video: "video", short: "short", photo: "image", carousel: "layers", text: "text", media: "image", link: "link" };

export function typePill(type, extra = "") {
  return `<span class="pill type type-${type.id}">${icon(TYPE_ICONS[type.id] || "text")}${esc(type.label)}${extra}</span>`;
}

function postSummary(post) {
  return (post.platform === "youtube" && post.title) || post.caption || post.title || post.description || "";
}

function lineupRow(post, { approve = false } = {}) {
  return `<li>${brandTile(post.platform, 26)}<div class="who"><strong>${whenTag(post.scheduled_at)}</strong><span class="text">${esc(postSummary(post))}</span></div>${typePill(contentType(post))}${approve ? sendBackForm(post) : ""}</li>`;
}

/** What is already going out for a brand: how many, which types, and exactly when. */
function lineup({ posts = [], pendingItems, profileId, excludeId, limit = 3, approve = false }) {
  const list = upcomingPosts({ posts, pendingItems, profileId, excludeId });
  // Posts held for a missed payment have their own banner. Reconnecting would not send them.
  const held = posts.filter((post) => post.profile_id === profileId && post.status === "on_hold" && !post.sample_only && !heldForPayment(post)).length;
  const heldNote = held
    ? `<p class="held">${icon("alert")}${held} scheduled post${held === 1 ? " is" : "s are"} on hold. Reconnect the account in Accounts to send ${held === 1 ? "it" : "them"}.</p>`
    : "";
  if (!list.length && held) return `<div class="lineup">${heldNote}</div>`;
  if (!list.length) return `<div class="lineup"><p class="lineup-head">${icon("calendar")}<strong>Nothing scheduled yet</strong></p></div>`;
  const counts = new Map();
  for (const post of list) {
    const { label } = contentType(post);
    counts.set(label, (counts.get(label) || 0) + 1);
  }
  const types = [...counts].map(([label, count]) => `${count} × ${esc(label)}`).join(", ");
  const rest = list.slice(limit);
  return `<div class="lineup">${heldNote}<p class="lineup-head">${icon("calendar")}<strong>${list.length} already scheduled</strong><span class="note">${types}</span></p>
<ol>${list.slice(0, limit).map((post) => lineupRow(post, { approve })).join("")}</ol>
${rest.length ? `<details class="rest"><summary>Show ${rest.length} more</summary><ol>${rest.map((post) => lineupRow(post, { approve })).join("")}</ol></details>` : ""}</div>`;
}

const NO_STATS_YET = "Stats populate after posts go live";
const RESULT_FORMATS = { video: "Videos", image: "Photos", carousel: "Carousels", text: "Text posts" };
export const shortNumber = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });

/** Only the counts a network really gave us. A missing one is left out, never shown as zero. */
export function resultFigures({ views, likes, comments }) {
  return [["view", views], ["like", likes], ["comment", comments]]
    .filter(([, value]) => value !== null && value !== undefined)
    .map(([word, value]) => ({ label: `${word}${value === 1 ? "" : "s"}`, value: shortNumber.format(value) }));
}

const figureLine = (counts) => resultFigures(counts).map(({ label, value }) => `<b>${value}</b> ${label}`).join(" · ");

function networkResult(row) {
  const best = [row.best_format && RESULT_FORMATS[row.best_format], row.best_slot && slotTag(row.best_slot)].filter(Boolean);
  return `<li><p class="results-net">${brandTile(row.platform, 26)}<strong>${esc(networkName(row.platform))}</strong><span class="note">${row.totals ? "Total for" : "Average of"} ${row.n} post${row.n === 1 ? "" : "s"}</span></p>
<dl>${resultFigures(row.totals || row).map(({ label, value }) => `<div><dd>${value}</dd><dt>${label}</dt></div>`).join("")}</dl>
${best.length ? `<p class="note">Best so far: ${best.join(", ")}</p>` : ""}</li>`;
}

function topPost(row, post) {
  const link = /^https:\/\//.test(post.published_url || "") ? post.published_url : "";
  const text = esc(postSummary(post));
  return `<li>${brandTile(row.platform, 26)}<div class="who"><strong>${link ? `<a href="${esc(link)}" target="_blank" rel="noopener noreferrer">${text}</a>` : text}</strong><span class="text">${figureLine(row)}</span></div></li>`;
}

/** Real numbers from the networks. Each network keeps its own row, since a view is not the same thing on each. */
function results(performance, posts, { top = true } = {}) {
  if (!performance) return `<div class="lineup results"><p class="lineup-head">${icon("chart")}<span class="note">${NO_STATS_YET}</span></p></div>`;
  const byId = new Map(posts.map((post) => [post.id, post]));
  const winners = top ? performance.winners.filter((row) => byId.has(row.post_id)) : [];
  return `<div class="lineup results"><p class="lineup-head">${icon("chart")}<strong>How posts are doing</strong><span class="note">Last ${WINDOW_DAYS} days</span></p>
<ul class="results-nets">${performance.networks.map(networkResult).join("")}</ul>
${winners.length ? `<p class="results-top">Top posts</p><ol>${winners.map((row) => topPost(row, byId.get(row.post_id))).join("")}</ol>` : ""}</div>`;
}

const TABS = {
  "command-center": ["/?tab=command-center", "Command Center", "command"],
  start: ["/?tab=start", "Get Started", "start"],
  accounts: ["/?tab=accounts", "Accounts", "accounts"],
  socials: ["/?tab=socials", "Socials", "socials"],
  ai: ["/?tab=ai", "Connect AI", "ai"],
  queue: ["/owner", "Approvals", "queue"],
  calendar: ["/?tab=calendar", "Calendar", "calendar"],
  billing: ["/?tab=billing", "Billing", "billing"],
  settings: ["/?tab=settings", "Settings", "tune"],
  team: ["/?tab=team", "Team", "team"],
  guide: ["/guide", "Guide", "guide"],
  live: ["/workspace/live", "Live Studio", "live"],
};

export const TAB_ALIASES = {
  channels: "socials",
  "get-started": "start",
  "connect-ai": "ai",
  approvals: "queue",
};

export function resolveWorkspaceTab(tab) {
  const asked = String(tab || "");
  return TAB_ALIASES[asked] || asked;
}

function withBrand(href, brandId) {
  return brandId ? `${href}${href.includes("?") ? "&" : "?"}brand=${encodeURIComponent(brandId)}` : href;
}

function tabIsCurrent(tab, id) {
  return tab === id || (id === "settings" && tab === "team") || (id === "accounts" && tab === "socials");
}

function moreRouteIsCurrent(tab) {
  return MORE_TABS.has(tab);
}

/** Everyday destinations on the desktop tab row. Setup, billing, and guide live in the account menu. */
function primaryNavTabs(access, { commandCenter, liveStudio = false }) {
  if (!access.manage) {
    return [access.commandCenter && commandCenter && "command-center", "calendar", "queue", liveStudio && access.edit && "live", access.connectAi && "ai"].filter(Boolean);
  }
  return ["command-center", "calendar", "queue", "accounts", liveStudio && "live", access.connectAi && "ai"].filter(Boolean);
}

function phoneNavTabs(access, { commandCenter }) {
  if (!access.manage) {
    return [access.commandCenter && commandCenter && "command-center", "calendar", "queue"].filter(Boolean);
  }
  return ["command-center", "calendar", "queue", "accounts"];
}

const PHONE_LABELS = {
  queue: "Approvals",
  "command-center": "Command",
  calendar: "Calendar",
  accounts: "Accounts",
  socials: "Socials",
  ai: "Connect AI",
  guide: "Guide",
};

const MORE_TABS = new Set(["start", "live", "billing", "settings", "team", "guide", "ai"]);

function navLink(id, { tab, brandId = "", pendingCount = 0, label = TABS[id][1] } = {}) {
  const [href, full, glyph] = TABS[id];
  const count = id === "queue" && pendingCount ? `<span class="count">${pendingCount}<span class="sr-only"> waiting</span></span>` : "";
  const current = tabIsCurrent(tab, id);
  const to = id === "guide" || id === "command-center" || id === "live" ? href : withBrand(href, brandId);
  const aria = label !== full ? ` aria-label="${esc(full)}"` : id === "queue" ? ` aria-label="Approvals"` : "";
  return `<a href="${to}"${current ? ' aria-current="page"' : ""}${aria}>${icon(glyph)}<span class="label">${esc(label)}</span>${count}</a>`;
}

function moreLink(id, { tab, brandId = "" } = {}) {
  const [href, label, glyph] = TABS[id];
  const current = tabIsCurrent(tab, id);
  const to = id === "guide" || id === "command-center" || id === "live" ? href : withBrand(href, brandId);
  return `<a href="${to}"${current ? ' aria-current="page"' : ""}>${icon(glyph)}${esc(label)}${current ? icon("check") : ""}</a>`;
}

function workspaceNav(tab, { access = OWNER_ACCESS, pendingCount = 0, brandId = "", commandCenter = false, liveStudio = false } = {}) {
  const order = primaryNavTabs(access, { commandCenter, liveStudio });
  return `<nav class="nav" aria-label="Workspace">
${order.map((id) => navLink(id, { tab, brandId, pendingCount, label: id === "command-center" ? "Command Center" : TABS[id][1] })).join("\n")}
</nav>`;
}

function planCreditLabel({ trial, aiCredits, manage = true, access = OWNER_ACCESS } = {}) {
  const plan = manage ? planLabel(trial) : access.roleLabel;
  if (!aiCredits) return plan;
  const credits = creditPillLabel(aiCredits);
  if (!credits || credits === plan) return plan;
  return `${plan} · ${credits}`;
}

function planCreditPill({ trial, aiCredits, manage = true, access = OWNER_ACCESS } = {}) {
  const href = manage ? "/?tab=billing" : "/?tab=settings#ai-credits";
  return `<a class="plan plan-credit-pill" href="${href}">${esc(planCreditLabel({ trial, aiCredits, manage, access }))}</a>`;
}

function billingBadge(trial, aiCredits) {
  if (aiCredits && !(aiCredits.plan_tier === "free" && !aiCredits.bonus_credits)) {
    const remaining = Number(aiCredits.monthly_remaining);
    if (Number.isFinite(remaining)) return `${remaining} credit${remaining === 1 ? "" : "s"}`;
  }
  return planLabel(trial);
}

function sheetRow(id, { tab, brandId = "", badge = "" } = {}) {
  const [href, label, glyph] = TABS[id];
  const current = tabIsCurrent(tab, id);
  const to = id === "guide" || id === "command-center" || id === "live" ? href : withBrand(href, brandId);
  return `<a class="sheet-row" href="${to}"${current ? ' aria-current="page"' : ""}>${icon(glyph)}<span class="sheet-label">${esc(label)}</span>${badge ? `<span class="sheet-badge">${esc(badge)}</span>` : ""}${icon("next", "sheet-chevron")}</a>`;
}

function phoneMoreButton(tab) {
  const current = moreRouteIsCurrent(tab);
  return `<button type="button" class="phone-more-btn" data-phone-more aria-controls="phone-more" aria-haspopup="dialog" aria-expanded="false"${current ? ' aria-current="page"' : ""}>${icon("more")}<span class="label">More</span></button>`;
}

function phoneMoreSheet(tab, { access = OWNER_ACCESS, showSettings = false, showTeam = false, brandId = "", theme = "dark", userEmail = "", aiCredits = null, trial = null, liveStudio = false } = {}) {
  const setup = access.manage
    ? ["start", liveStudio && "live", "ai", "guide"].filter(Boolean)
    : [liveStudio && access.edit && "live", access.connectAi && "ai", "guide"].filter(Boolean);
  const account = access.manage ? ["billing", showSettings && "settings", showTeam && "team"].filter(Boolean) : [];
  const group = (rows) => (rows.length ? `<div class="sheet-group">${rows.join("\n")}</div>` : "");
  return `<dialog class="phone-sheet" id="phone-more" aria-modal="true" aria-labelledby="phone-more-title">
<div class="sheet-frame">
<header class="sheet-head">
<div>
<h2 id="phone-more-title">More</h2>
${userEmail ? `<p class="sheet-email">${esc(userEmail)}</p>` : ""}
</div>
<button type="button" class="sheet-close" data-phone-more-close aria-label="Close">${icon("close")}</button>
</header>
<div class="sheet-scroll">
${group(setup.map((id) => sheetRow(id, { tab, brandId })))}
${group(account.map((id) => sheetRow(id, { tab, brandId, badge: id === "billing" ? billingBadge(trial, aiCredits) : "" })))}
</div>
<footer class="sheet-foot">
<div class="sheet-appearance"><span>Appearance</span>${themeToggle({ current: theme, id: "phone-theme" })}</div>
<form method="post" action="/workspace/logout"><button class="signout" type="submit">${icon("signout")}Sign out</button></form>
</footer>
</div>
</dialog>`;
}

/** Kept outside `.shell` so `position: fixed` is not trapped by the shell backdrop-filter. */
function phoneNav(tab, opts = {}) {
  const { access = OWNER_ACCESS, pendingCount = 0, brandId = "", commandCenter = false, liveStudio = false } = opts;
  const phone = phoneNavTabs(access, { commandCenter });
  return `<nav class="phone-nav" aria-label="Primary">
${phone.map((id) => navLink(id, { tab, brandId, pendingCount, label: PHONE_LABELS[id] || TABS[id][1] })).join("\n")}
${phoneMoreButton(tab)}
</nav>
${phoneMoreSheet(tab, opts)}`;
}

function phoneBrandBar({ profiles, selected, tab, allBrands = false, manage = true }) {
  if (!profiles?.length) return "";
  const switcher = brandSwitcher({ profiles, selected, tab, allBrands, manage });
  if (!switcher) return "";
  return `<div class="phone-brand phone-only">${switcher}</div>`;
}

function withPhoneBrandBar(body, bar) {
  if (!bar) return body;
  const headerEnd = body.search(/<\/header>/i);
  if (headerEnd !== -1) return `${body.slice(0, headerEnd + 9)}${bar}${body.slice(headerEnd + 9)}`;
  const at = body.search(/<\/h1>/i);
  if (at === -1) return `${bar}${body}`;
  return `${body.slice(0, at + 5)}${bar}${body.slice(at + 5)}`;
}

function accountsSocialsSwitch(tab, brandId = "") {
  if (tab !== "accounts" && tab !== "socials") return "";
  return `<nav class="seg account-seg" aria-label="Accounts and Socials">
<a href="${withBrand("/?tab=accounts", brandId)}"${tab === "accounts" ? ' aria-current="page"' : ""}>Accounts</a>
<a href="${withBrand("/?tab=socials", brandId)}"${tab === "socials" ? ' aria-current="page"' : ""}>Socials</a>
</nav>`;
}

function initial(name) {
  return esc([...String(name || "?").trim()][0] || "?");
}

/** With allBrands, the page can also cover every brand at once, and does when nothing is selected. */
function brandSwitcher({ profiles, selected, tab, allBrands = false, manage = true }) {
  // Everyone else works in the queue, which already covers every brand.
  if (!manage && !allBrands) return "";
  if (!profiles?.length) return !manage ? "" : `<a class="btn no" href="/?tab=start">${icon("plus")}Create a brand</a>`;
  const base = !TABS[tab] || tab === "guide" ? TABS.start[0] : TABS[tab][0];
  const name = selected ? brandName(selected) : "All brands";
  return `<details class="menu switcher">
<summary aria-label="Brand: ${esc(name)}. Switch brand">${selected ? brandAvatar(selected, "lg") : icon("layers", "lead")}<span class="name">${esc(name)}</span>${icon("chevron")}</summary>
<div class="pop"><nav class="brand-switch" aria-label="Brands">
${allBrands ? `<a href="${base}"${selected ? "" : ' aria-current="true"'}>${icon("layers", "lead")}All brands${selected ? "" : icon("check")}</a>` : ""}${profiles
  .map((profile) => {
    const current = selected?.id === profile.id;
    return `<a href="${withBrand(base, profile.id)}"${current ? ' aria-current="true"' : ""}>${brandAvatar(profile)}${esc(brandName(profile))}${current ? icon("check") : ""}</a>`;
  })
  .join("")}
</nav>${manage ? `<hr><a class="add" href="#add-brand" data-open-dialog="add-brand">${icon("plus")}Add brand</a>` : ""}</div>
</details>`;
}

function workspaceSwitch(workspaces) {
  if (!(workspaces?.length > 1)) return "";
  return `<p class="who">Workspaces</p>${workspaces
    .map(
      (row) =>
        `<form method="post" action="/workspace/switch"><input type="hidden" name="tenant_id" value="${esc(row.tenant_id)}" /><button type="submit"${row.current ? ' aria-current="true" disabled' : ""}>${esc(row.name)}<span class="note">${esc(roleLabel(row.role))}</span>${row.current ? icon("check") : ""}</button></form>`,
    )
    .join("")}<hr>`;
}

function accountMenu({ userEmail, showSettings, showTeam = false, access = OWNER_ACCESS, theme = "dark", tab = "", brandId = "" }) {
  const extras = access.manage ? ["start", "guide"] : ["guide"];
  return `<div class="account-anchor desk-only">
<details class="menu me">
<summary aria-label="Account${userEmail ? `: ${esc(userEmail)}` : ""}"><span class="mono lg avatar">${initial(userEmail || "P")}</span><span class="name">${esc(userEmail ? userEmail.split("@")[0] : "Account")}</span>${icon("chevron")}</summary>
<div class="pop right" role="menu">
${userEmail ? `<div class="who">Signed in as <span class="account" title="Signed in as">${esc(userEmail)}</span></div><hr>` : ""}
${workspaceSwitch(access.workspaces)}
<div class="who theme-label">Theme</div>
${themeToggle({ current: theme, id: "account-theme" })}
<hr>
${extras.map((id) => moreLink(id, { tab, brandId })).join("\n")}
${access.manage ? `${showSettings ? `<a href="/?tab=settings">${icon("settings")}Settings</a>` : ""}
${showTeam ? `<a href="/?tab=team">${icon("team")}Team</a>` : ""}
<a href="/?tab=billing">${icon("billing")}Billing</a>` : ""}
<form method="post" action="/workspace/logout"><button class="signout" type="submit">${icon("signout")}Sign out</button></form>
</div></details>
</div>`;
}

function statusLink(live, brandId) {
  const [tone, short, long] = live.broken
    ? ["warn", "Reconnect", " needed"]
    : live.connected
      ? ["on", `${live.connected} connected`, ""]
      : ["", "Not connected", ""];
  return `<a class="status-link" href="${withBrand("/?tab=accounts", brandId)}" title="Social account status"><span class="dot ${tone}"></span><span>${short}${long ? `<span class="long">${long}</span>` : ""}</span></a>`;
}

function progressBar({ socialsDone, aiDone, approveDone, active }) {
  const steps = [
    { id: 1, title: "Connect your socials", done: socialsDone },
    { id: 2, title: "Connect your AI", done: aiDone },
    { id: 3, title: "Approve your first post", done: approveDone },
  ];
  return `<ol class="steps" aria-label="Setup progress">
${steps
  .map((step) => {
    const state = step.done ? "done" : active === step.id ? "active" : "";
    return `<li class="step ${state}"${state === "active" ? ' aria-current="step"' : ""}><span class="num" aria-hidden="true">${step.done ? icon("check") : step.id}</span><span><strong>${esc(step.title)}</strong><small>${step.done ? "Done" : active === step.id ? "You are here" : "Next"}</small></span></li>`;
  })
  .join("")}
</ol>`;
}

function brandName(profile) {
  return profile?.name || profile?.id || "this brand";
}

function selectedBrand(profiles, selectedBrandId) {
  const list = profiles || [];
  return list.find((profile) => profile.id === selectedBrandId) || list[0] || null;
}

function brandLimit(trial) {
  if (trial?.max_brands == null) return 1;
  return Number(trial.max_brands) || 1;
}

function recommendedTier(trial) {
  const plan = String(trial?.plan || "free").toLowerCase();
  if (plan === "scale") return "";
  if (plan === "agency" || plan === "growth") return "agency";
  if (plan === "pro" || plan === "starter" || plan === "trial") return "growth";
  return "starter";
}

function upgradeHref(trial) {
  const tier = recommendedTier(trial);
  return tier ? `/billing/checkout?tier=${tier}` : "/?tab=billing";
}

function timezoneField() {
  return `<label>Time zone
<select name="timezone" data-timezone-select>
<option value="">Use this device's time zone</option>
</select>
</label>
<p class="note" data-timezone-note>Scheduled times use this time zone.</p>`;
}

function firstBrandForm() {
  return `<form method="post" action="/workspace/brand">
<div class="fields"><label>What's your brand or business name? <input name="name" type="text" autocomplete="organization" required maxlength="80" placeholder="Northside Coffee" /></label>
<label>Short description or voice note (optional) <textarea name="voice" maxlength="280" rows="3" placeholder="Warm, local, and short."></textarea></label>
${timezoneField()}
<div><button class="btn yes big" type="submit">Create Brand</button></div></div>
</form>`;
}

function addBrandDialog({ profiles, trial, subscribed = false, brandLimitHit = false } = {}) {
  const count = (profiles || []).length;
  if (!count) return "";
  const limit = brandLimit(trial);
  const full = count >= limit || brandLimitHit;
  const canUpgrade = planLabel(trial) !== "Agency";
  const content = full
    ? `<p>This workspace is using ${count} of ${limit} brand${limit === 1 ? "" : "s"} on the ${esc(planLabel(trial))} plan.</p>
${canUpgrade ? "" : `<p class="note">Agency is the highest plan. Manage billing if you need a custom brand count.</p>`}
<div class="actions">${canUpgrade ? `<a class="btn yes" href="${esc(upgradeHref(trial))}">Upgrade to add another brand</a>` : ""}
${subscribed ? `<a class="btn no" href="/billing/portal">Manage billing</a>` : ""}</div>`
    : `<p class="note">Each brand keeps its own social accounts and drafts. You are using ${count} of ${limit}.</p>
<form method="post" action="/workspace/brand">
<div class="fields"><label>Brand or business name <input name="name" type="text" autocomplete="organization" required maxlength="80" placeholder="Harbor Fitness" /></label>
<label>Short description or voice note (optional) <textarea name="voice" maxlength="280" rows="3" placeholder="Friendly coach, plain language."></textarea></label>
${timezoneField()}
<div><button class="btn yes block" type="submit">Add brand</button></div></div>
</form>`;
  return `<dialog id="add-brand" aria-labelledby="add-brand-title"${brandLimitHit ? " data-open" : ""}>
<div class="dialog-head"><h2 id="add-brand-title">${full ? "Brand limit reached" : "Add a brand"}</h2><a class="btn icon-btn" href="#" data-close-dialog aria-label="Close">${icon("close")}</a></div>
${content}
</dialog>`;
}

function addBrandButton() {
  return `<a class="btn no" href="#add-brand" data-open-dialog="add-brand">+ Add brand</a>`;
}

function connectConfirmAttrs({ brandCount, brand, platform }) {
  if (brandCount < 2) return "";
  const name = brandName(brand);
  return ` data-confirm="${esc(`You're about to connect ${platform} to ${name}. Is ${name} the right brand?`)}"`;
}

function disconnectForm({ brand, platform, label }) {
  const name = brandName(brand);
  return `<form method="post" action="/workspace/disconnect" data-confirm="${esc(`Are you sure you want to disconnect ${label} from ${name}?`)}">
<input type="hidden" name="profile_id" value="${esc(brand.id)}" />
<input type="hidden" name="platform" value="${esc(platform)}" />
<button class="btn quiet danger" type="submit">Disconnect<span class="sr-only"> ${esc(label)} from ${esc(name)}</span></button>
</form>`;
}

const STATE_PILLS = {
  connected: '<span class="pill on"><span class="dot on"></span>Connected</span>',
  broken: '<span class="pill warn"><span class="dot warn"></span>Needs reconnect</span>',
  none: '<span class="pill">Not connected</span>',
};

function channelFace({ brand, platform, avatar, letter }) {
  const brandLogo = brand?.logo_path || "";
  const channel = channelAvatarPath(brand?.id, platform, avatar);
  const src = channel || brandLogo;
  if (!src) return `<span class="hub-avatar mono avatar" aria-hidden="true">${esc(letter)}</span>`;
  const fallback = channel && brandLogo && brandLogo !== channel ? brandLogo : "";
  return `<span class="hub-avatar mono avatar logo" aria-hidden="true"><img src="${esc(src)}" alt="" data-avatar data-avatar-fallback="${esc(fallback)}" data-avatar-initial="${esc(letter)}" /></span>`;
}

function accountRow({ platform, state, label, row }, empty, brand) {
  const letter = initial(label || brandName(brand) || networkName(platform));
  return `<li>${channelFace({ brand, platform, avatar: row?.avatar, letter })}${brandTile(platform, 28)}<div class="who"><strong>${esc(networkName(platform))}</strong><span>${esc(label || empty)}</span></div>${STATE_PILLS[state]}</li>`;
}

/** The owner's default board for new Pins. A Pin already approved keeps the board it was approved for. */
function boardForm(brand, connection, boards) {
  const id = `board-${esc(brand.id)}`;
  const chosen = boards.some((board) => board.id === connection.board_id) ? connection.board_id : "";
  return `<form class="fields board-form" method="post" action="/workspace/pinterest/board"><input type="hidden" name="profile_id" value="${esc(brand.id)}" />
${
  boards.length
    ? `<div><label for="${id}">Default board</label><select id="${id}" name="board_id">${boardOptions(boards, chosen)}</select>
<p class="note">${chosen ? "New Pins go here unless the draft names another board." : "Choose where new Pins go. A Pin cannot be approved without a board."}</p></div>`
    : `<p class="note">This account has no boards yet. Create one on Pinterest, then refresh.</p>`
}
<div class="actions">${boards.length ? `<button class="btn no" type="submit" data-busy-label="Saving"><span data-label>Save board</span></button>` : ""}<button class="btn quiet" type="submit" name="action" value="refresh" data-busy-label="Refreshing"><span data-label>Refresh boards</span></button></div></form>`;
}

function boardOptions(boards, chosen) {
  const options = boards.map((board) => `<option value="${esc(board.id)}"${board.id === chosen ? " selected" : ""}>${esc(board.name)}</option>`).join("");
  return `${chosen ? "" : `<option value="" selected>Choose a board</option>`}${options}`;
}

function socialCards(connections, { setupBlocked = false, brand = null, brandCount = 1, linkedin = false, pinterest = false, tiktok = false, boardsOf = () => [] } = {}) {
  const state = liveNetworkState(brandScope(connections, brand));
  const name = brandName(brand);
  const brandQuery = brand?.id ? `&brand=${encodeURIComponent(brand.id)}` : "";
  const verb = (rows) => (rows.some((row) => row.state !== "none") ? "Reconnect" : "Connect");
  const card = ({ provider, platform, title, about, rows, connected, action = "", canConnect = true, canDisconnect = connected, extra = "" }) => `<article class="connect-card item">
<h2>${esc(title)}</h2>
<p class="note">${esc(about)}</p>
<ul class="accounts grow">${rows}</ul>
${extra}<div class="actions">${canConnect ? `<a class="btn ${connected ? "no" : "yes"}" href="/connect/start?provider=${provider}${brandQuery}"${connectConfirmAttrs({ brandCount, brand, platform: title })}>${action ? `${verb(platform)} ${esc(action)}<span class="sr-only"> for ${esc(name)}</span>` : `${verb(platform)}<span class="sr-only"> ${esc(title)} for ${esc(name)}</span>`}</a>` : ""}
${canDisconnect && brand ? disconnectForm({ brand, platform: provider === "meta" ? "facebook" : provider, label: title }) : ""}</div>
</article>`;
  return `<div class="grid">
${card({
  provider: "meta",
  platform: [state.facebook, state.instagram],
  title: "Facebook & Instagram",
  about: `One Meta sign-in connects the Facebook Page and Instagram account for ${name}.`,
  rows: accountRow(state.facebook, "No Page connected yet", brand) + accountRow(state.instagram, "No account connected yet", brand),
  connected: state.metaConnected,
})}
${card({
  provider: "youtube",
  platform: [state.youtube],
  title: "YouTube",
  about: `Connect the YouTube channel for ${name}. Uploads stay private unless the draft says otherwise.`,
  rows: accountRow(state.youtube, "No channel connected yet", brand),
  connected: state.youtubeConnected,
})}
${linkedin || state.linkedin.state !== "none" ? card({
  provider: "linkedin",
  platform: [state.linkedin],
  title: "LinkedIn",
  action: "LinkedIn (Personal Profile)",
  about: linkedin
    ? `Connect one person's LinkedIn profile for ${name}. Posts are public and go out under that person's name. Company Pages are not supported.`
    : "LinkedIn is turned off on this PostPath server, so posts to it will not go out. You can still disconnect this profile.",
  rows: accountRow(state.linkedin, "No profile connected yet", brand),
  connected: state.linkedin.state === "connected",
  canConnect: linkedin,
  canDisconnect: state.linkedin.state !== "none",
}) : ""}
${pinterest || state.pinterest.state !== "none" ? card({
  provider: "pinterest",
  platform: [state.pinterest],
  title: "Pinterest",
  action: "Pinterest",
  about: pinterest
    ? `Connect one Pinterest account for ${name}. Pins go to the board you choose.`
    : "Pinterest is turned off on this PostPath server, so Pins will not go out. You can still disconnect this account.",
  rows: accountRow(state.pinterest, "No account connected yet", brand),
  connected: state.pinterest.state === "connected",
  canConnect: pinterest,
  canDisconnect: state.pinterest.state !== "none",
  extra: pinterest && brand && state.pinterest.state === "connected" ? boardForm(brand, state.pinterest.row, boardsOf(brand.id)) : "",
}) : ""}
${tiktok || state.tiktok.state !== "none" ? card({
  provider: "tiktok",
  platform: [state.tiktok],
  title: "TikTok",
  action: "TikTok",
  about: tiktok
    ? `Connect one TikTok account for ${name}. You choose Direct Post or Draft Inbox when you approve each video.`
    : "TikTok is turned off on this PostPath server, so videos will not go out. You can still disconnect this account.",
  rows: accountRow(state.tiktok, "No account connected yet", brand),
  connected: state.tiktok.state === "connected",
  canConnect: tiktok,
  canDisconnect: state.tiktok.state !== "none",
}) : ""}
</div>
${setupBlocked ? `<p class="error">PostPath isn't finished setting up connections yet. Try again later.</p>` : ""}
<p class="note">${esc(networksNote({ linkedin, pinterest, tiktok }))}</p>`;
}

/** Names in a step are written **like this**, as they appear on screen. */
const guideStep = (step) => esc(step).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");

function appGuide(app, mcpUrl) {
  return `<ol class="install-steps">${app.steps.map((step) => `<li>${guideStep(step)}</li>`).join("")}</ol>
${app.id === "cursor" ? `<p><a class="btn no" href="${esc(cursorInstallLink(mcpUrl))}">${brandTile("cursor", 22)}Add to Cursor</a></p>` : ""}
<p class="note">${app.note ? `${esc(app.note)} ` : ""}<a href="${esc(app.help)}" target="_blank" rel="noopener noreferrer">See ${esc(app.name)}'s own guide</a></p>`;
}

/** Every AI that can still reach this workspace, including ones teammates connected. */
/** Apps name themselves, such as "Claude Code", so the tile goes by the product in the name. */
function aiAppTile(name) {
  const known = AI_GUIDES.find((app) => name.toLowerCase().includes(app.id));
  return known ? brandTile(known.id, 40) : `<span class="glyph" aria-hidden="true">${icon("ai")}</span>`;
}

function connectedAppsPanel(apps, done) {
  if (!apps?.length && !done) return "";
  const rows = (apps || []).map(
    (app) => `<li>${aiAppTile(app.name)}<div class="who"><strong>${esc(app.name)}</strong><span class="note">${app.connected_by ? `Connected by ${esc(app.connected_by)} · ` : ""}Last active ${whenTag(app.last_used_at)}</span></div>
<div class="act"><form method="post" action="/workspace/ai/disconnect" data-confirm="${esc(`Disconnect ${app.name}? It stops working with PostPath right away. Your drafts and posts stay.`)}"><input type="hidden" name="app_id" value="${esc(app.id)}" /><button class="btn quiet danger" type="submit">Disconnect<span class="sr-only"> ${esc(app.name)}</span></button></form></div></li>`,
  );
  return `<section class="panel reveal" id="connected-apps" style="--i:2"><h2>Connected AI apps</h2>
${done ? savedNote("Disconnected. That app can no longer open this workspace.") : ""}
${rows.length ? `<ul class="history ai-apps">${rows.join("")}</ul>` : `<p class="note">No AI app is connected right now.</p>`}</section>`;
}

function aiPanel(mcpUrl, { apps = null, done = "", manage = true, mcpConsentAt = "" } = {}) {
  const url = mcpUrl || "https://mcp.postpath.dev/mcp";
  const consent = mcpConsentAt
    ? `<p class="note">${esc(mcpDataSharingCopy())} Consent recorded ${esc(mcpConsentAt)}.</p>
<div class="copy-row"><code id="mcp-url">${esc(url)}</code>${copyButton("mcp-url", "Copy Link")}</div>`
    : `<p class="note">${esc(mcpDataSharingCopy())}</p>
${manage ? `<form method="post" action="/workspace/ai/consent"><label class="confirm-row"><input type="checkbox" name="mcp_consent" value="1" required /><span>I understand and allow an AI app to read this workspace data.</span></label><button class="btn yes" type="submit">Enable connection link</button></form>` : `<p class="note">Ask a workspace owner to enable the connection link.</p>`}`;
  return `<header class="page-head reveal"><div><h1>Connect your AI assistant</h1><p>Use the AI app you already have. It writes drafts, and you approve them here.</p></div></header>
<section class="panel reveal" id="connect-ai" style="--i:1">
<ol class="rail">
<li><span class="num" aria-hidden="true">1</span><div><h2>Copy your PostPath link</h2><p class="note">This one link connects any of the apps below.</p>
${consent}</div></li>
<li><span class="num" aria-hidden="true">2</span><div><h2>Add it to your AI app</h2><p class="note">Pick your app. Each one takes two steps and needs no API key.</p>
<div class="apps" role="tablist" aria-label="AI apps">
${AI_GUIDES.map((app, index) => `<button type="button" role="tab" id="app-${app.id}" aria-controls="steps-${app.id}" data-client-tab="${app.id}" aria-selected="${index === 0}">${brandTile(app.id, 40)}${app.name}</button>`).join("\n")}
</div>
${AI_GUIDES.map((app, index) => `<div class="app-guide" role="tabpanel" id="steps-${app.id}" aria-labelledby="app-${app.id}" data-client-panel="${app.id}"${index === 0 ? "" : " hidden"}>${appGuide(app, url)}</div>`).join("\n")}
</div></li>
<li><span class="num" aria-hidden="true">3</span><div><h2>Send the starter prompt</h2><p class="note">Your AI checks your accounts, asks what to share, and saves one draft for you.</p>
<p class="prompt-text" id="starter-prompt-ai">${esc(STARTER_SETUP_PROMPT)}</p>
${copyButton("starter-prompt-ai", "Copy Starter Prompt")}</div></li>
</ol>
<details class="manual"><summary>Advanced setup</summary>
<p class="note">Most people only need the steps above. If your AI asks for a config file, paste this:</p>
<pre class="prompt-text" id="mcp-json">{ "mcpServers": { "postpath": { "url": "${esc(url)}" } } }</pre>
<div>${copyButton("mcp-json", "Copy JSON", "no")}</div>
${manage ? `<p class="note"><a href="/?tab=developer">Developer details</a> has your workspace ID for support.</p>` : ""}
</details>
</section>
${manage ? connectedAppsPanel(apps, done === "ai") : ""}`;
}

function mediaItem(item, index, total) {
  if (item.type === "link") {
    return `<div class="frame plain">${icon("image")}<a href="${esc(item.url)}" rel="noopener" target="_blank">Open the attached image or video</a></div>`;
  }
  if (item.type === "remote") {
    // workspace.js drops the picture if it cannot be loaded, which leaves the link.
    return `<div class="frame remote"><img src="${esc(item.url)}" alt="Image attached to this post" data-remote-image /><a href="${esc(item.source)}" rel="noopener" target="_blank">Open the attached image</a></div>`;
  }
  const count = total > 1 ? `<span class="pill more">${index + 1} of ${total}</span>` : "";
  return `<div class="frame">${
    item.type === "video"
      ? `<video src="${esc(item.url)}" controls playsinline webkit-playsinline preload="metadata"></video>`
      : `<img src="${esc(item.url)}" alt="${total > 1 ? `Image ${index + 1} of ${total}` : "Image attached to this post"}" />`
  }${count}</div>`;
}

function mediaFrame(previews = []) {
  if (!previews.length) return "";
  const items = previews.map((item, index) => mediaItem(item, index, previews.length)).join("");
  return previews.length > 1 ? `<div class="slides" tabindex="0" role="group" aria-label="Carousel, ${previews.length} items">${items}</div>` : items;
}

function counter(id, length, limit, network) {
  return `<span class="counter" id="${id}"${length > limit ? ' data-over=""' : ""}><b data-count>${length.toLocaleString("en-US")}</b> / ${limit.toLocaleString("en-US")}<span class="sr-only"> characters</span>${network ? ` for ${esc(network)}` : ""}</span>`;
}

/**
 * The words, editable where they are shown. `draft` is what the owner typed when a save did not go through.
 * Lengths use the same count as the publishing code, so a caption that fits here is not cut later.
 */
function wordsEditor(item, { draft = null, invalid = "" } = {}) {
  const id = `edit-${esc(item.id)}`;
  const titled = hasTitle(item.platform);
  const text = draft?.text ?? item.text ?? "";
  const title = draft?.title ?? item.headline ?? "";
  const words = titled ? "description" : "caption";
  const label = titled ? "Edit title and description" : item.text ? "Edit caption" : "Add a caption";
  const bad = (field) => (invalid === field ? ' aria-invalid="true" autofocus' : "");
  const heading = titled
    ? `<div><div class="field-head"><label for="${id}-title">Title</label>${counter(`${id}-title-count`, title.length, DRAFT_FIELD_LIMITS.title)}</div>
<input id="${id}-title" name="title" type="text" value="${esc(title)}" data-limit="${DRAFT_FIELD_LIMITS.title}" aria-describedby="${id}-title-count"${bad("title")} /></div>`
    : "";
  const open = draft && (invalid !== "time" || text !== (item.text ?? "") || title !== (item.headline ?? ""));
  return `<details class="edit words"${open ? " open" : ""}><summary>${icon("edit")}<span class="if-closed">${label}</span><span class="if-open">Preview</span></summary>
<div class="edit-body">${heading}<div><div class="field-head"><label for="${id}-text">${titled ? "Description" : "Caption"}</label>${counter(`${id}-count`, text.length, textLimit(item.platform), networkName(item.platform))}</div>
<textarea id="${id}-text" name="text" rows="6" data-words="${words}" data-limit="${textLimit(item.platform)}" aria-describedby="${id}-count"${bad("text")}>
${esc(text)}</textarea></div></div></details>`;
}

function linkCard(link) {
  if (!link) return "";
  return `<div class="frame plain">${icon("link")}<strong>${esc(link.title)}</strong><a href="${esc(link.url)}" rel="noopener noreferrer" target="_blank">${esc(link.url)}</a></div>`;
}

function pinFacts(pin) {
  if (!pin) return "";
  const board = pin.board ? `<li>${icon("image")}<span>Board: ${esc(pin.board)}</span></li>` : `<li class="warn">${icon("alert")}No Pinterest board chosen yet</li>`;
  return `<ul class="facts pin">${board}${pin.alt_text ? `<li>${icon("eye")}<span>Alt text: ${esc(pin.alt_text)}</span></li>` : ""}</ul>`;
}

/** The post laid out the way its network shows it: YouTube, Instagram, and Pinterest lead with media, Facebook and LinkedIn with text. */
export function postPreview(item, profile, editing = null) {
  const brand = brandName(profile);
  const network = networkName(item.platform) || item.platform || "Post";
  const account = item.account_label && item.account_label !== brand ? ` · ${item.account_label}` : "";
  const type = item.content_type || contentType(item);
  const media = `${mediaFrame(item.previews)}${linkCard(item.link)}`;
  const text = item.text ?? item.title ?? "";
  const editor = editing ? wordsEditor(item, editing) : "";
  const caption = text || editor ? `<div class="caption-wrap"><p class="caption${media ? "" : " only"}" data-live="text" data-caption${text ? "" : " hidden"}>${esc(text)}</p>${text ? `<button type="button" class="caption-more phone-only" data-caption-toggle hidden>Show more</button>` : ""}</div>` : "";
  const words = `${item.headline ? `<p class="headline" data-live="title">${esc(item.headline)}</p>` : ""}${caption}${editor}`;
  const score = item.quality_score?.total != null ? `<span class="score-pill" data-bracket="${esc(item.quality_score.bracket || "")}">${esc(String(item.quality_score.total))}</span>` : "";
  return `<div class="post-head">${brandOnNetwork(profile, item.platform)}<div class="who"><strong>${esc(brand)}</strong><span>${esc(network)}${esc(account)}</span></div><span class="post-badges">${typePill(type)}${score}</span></div>
${["facebook", "linkedin"].includes(item.platform) ? `${words}${media}` : `${media}${words}`}${pinFacts(item.pin)}`;
}

const NOW_COPY = "Publishes right after you tap Approve";
const NOW_COPY_EDITOR = "Publishes right after it is approved";

function scheduleRow(item, { approve = true } = {}) {
  if (item.sample_only) return `<p class="when">${icon("shield")}<span>Practice post. Approving still won't publish.</span></p>`;
  return `<p class="when">${icon(isLater(item.scheduled_at) ? "calendar" : "send")}<span>${isLater(item.scheduled_at) ? `Scheduled: ${whenTag(item.scheduled_at)}` : approve ? NOW_COPY : NOW_COPY_EDITOR}</span></p>`;
}

/** The same row, opened to change it. The picker is in UTC until workspace.js moves it to the viewer's time zone. */
function timeEditor(item, { draft = null, invalid = "", approve = true } = {}) {
  const nowCopy = approve ? NOW_COPY : NOW_COPY_EDITOR;
  const id = `when-${esc(item.id)}`;
  const saved = isLater(item.scheduled_at);
  const later = draft?.when ? draft.when === "later" : saved;
  const asked = draft?.when ? draft.utc_at : saved ? item.scheduled_at : "";
  const at = new Date(asked || NaN);
  const iso = Number.isNaN(at.getTime()) ? "" : at.toISOString();
  const open = Boolean(draft?.when) && (invalid === "time" || later !== saved || (later && iso.slice(0, 16) !== new Date(item.scheduled_at).toISOString().slice(0, 16)));
  return `<details class="edit time"${open ? " open" : ""}><summary class="when" data-when="${saved ? "later" : "now"}">${icon("calendar", "is-later")}${icon("send", "is-now")}<span data-when-label data-now-label="${nowCopy}">${saved ? `Scheduled: ${whenTag(item.scheduled_at)}` : nowCopy}</span><span class="change"><span class="if-closed">Change</span><span class="if-open">Close</span><span class="sr-only"> when this post goes out</span></span></summary>
<div class="edit-body"><fieldset class="choices"><legend class="sr-only">When should this post go out?</legend>
<label class="choice"><input type="radio" name="when" value="now"${later ? "" : " checked"} /><span><strong>Publish immediately on Approve</strong><span class="note">It goes out as soon as you approve it.</span></span></label>
<label class="choice"><input type="radio" name="when" value="later"${later ? " checked" : ""} /><span><strong>Pick a date and time</strong><span class="note">Once it is approved, PostPath sends it then.</span></span></label></fieldset>
<div class="pick"><label for="${id}">Date and time</label>
<input id="${id}" name="local_time" type="datetime-local" max="9999-12-31T23:59" value="${iso ? iso.slice(0, 16) : esc(draft?.local_time || "")}"${iso ? ` data-utc="${iso}"` : ""} aria-describedby="${id}-zone"${invalid === "time" ? ' aria-invalid="true" autofocus' : ""} />
<p class="note" id="${id}-zone">${icon("clock")}<span data-edit-zone>This time is in UTC</span></p>
<input type="hidden" name="utc_at" value="" /></div></div></details>`;
}

/** Shown instead of Approve and Reject while the owner is editing. */
function editActions({ approve = true, discardHref, name, className = "" }) {
  return `<div class="edit-actions ${className}"><a class="btn quiet" href="${esc(discardHref)}" data-discard>Discard<span class="sr-only"> edits to the ${esc(name)} post</span></a><button class="no" type="submit" name="decision" value="save" data-busy-label="Saving"><span data-label>Save changes</span></button>${
    approve ? `<button class="glow" type="submit" name="decision" value="save_approve" data-busy-label="Approving">${icon("check")}<span data-label>Save &amp; Approve</span></button>` : ""
  }</div>`;
}

/** Enter in a text field presses a form's first button. This makes that Save, never Approve. */
const ENTER_SAVES = `<button class="sr-only" type="submit" name="decision" value="save" tabindex="-1" aria-hidden="true">Save changes</button>`;

/** Conditions the owner has to know before approving. Each one appears once. */
function reviewScoreFact(item, score) {
  if (!score) return "";
  const video = item.platform === "youtube" || String(item.media_content_type || "").startsWith("video/");
  const thumb = video && score.thumbnail_score != null ? ` · Thumbnail ${esc(String(score.thumbnail_score))}` : "";
  const hold = item.hold_reason ? ` · ${esc(item.hold_reason)}` : "";
  return `<li><span class="score-pill" data-bracket="${esc(score.bracket || "")}">${esc(String(score.total))} / 100</span>${thumb}${hold}</li>`;
}

function reviewFacts(item, profile) {
  const brand = brandName(profile);
  const network = networkName(item.platform) || item.platform;
  const facts = [
    item.connected === false && !item.sample_only ? `<li class="warn">${icon("alert")}${esc(network)} is not connected for ${esc(brand)}</li>` : "",
    item.publishing_on === false && !item.sample_only ? `<li class="warn">${icon("alert")}Publishing is currently off for ${esc(brand)}. Approving turns it on.</li>` : "",
    item.platform === "youtube" ? `<li>${icon("eye")}YouTube visibility: ${esc(item.privacy_status || "private")}</li>` : "",
    item.platform === "youtube" ? `<li>${icon("eye")}Audience: ${item.made_for_kids ? "Made for kids" : "Not made for kids"}</li>` : "",
    item.platform === "youtube" ? `<li class="note">YouTube always requires your approval.</li>` : "",
    item.platform === "youtube" && item.title ? `<li>Title: ${esc(item.title)}</li>` : "",
    item.platform === "youtube" && (item.description || item.caption) ? `<li>Description: ${esc(item.description || item.caption)}</li>` : "",
    item.platform === "youtube" && item.account_label ? `<li>Channel: ${esc(item.account_label)}</li>` : "",
    reviewScoreFact(item, item.quality_score),
    item.evergreen ? `<li>Saved in the Evergreen Vault</li>` : "",
    item.cover_url ? `<li><img class="cover-preview" src="${esc(item.cover_url)}" alt="Video cover" /></li>` : "",
  ].join("");
  return facts ? `<ul class="facts">${facts}</ul>` : "";
}

/** TikTok Content Sharing UX: creator, mode, privacy, interactions, commercial disclosure, music confirmation. */
function tiktokPublishControls(tiktok, draft = null) {
  if (!tiktok) return "";
  const mode = draft?.publish_mode === "inbox" || draft?.tiktok_publish_mode === "inbox" ? "inbox" : "direct";
  const privacy = String(draft?.privacy_level || draft?.tiktok_privacy_level || "");
  const disclose = draft?.commercial_disclosure === "on" || draft?.commercial_disclosure === "1" || draft?.tiktok_commercial_disclosure;
  const options = (tiktok.privacy_level_options || [])
    .map((value) => `<option value="${esc(value)}"${privacy === value ? " selected" : ""}>${esc(TIKTOK_PRIVACY_LABELS[value] || value)}</option>`)
    .join("");
  const nick = tiktok.creator_nickname || tiktok.creator_username || "TikTok";
  const handle = tiktok.creator_username ? `@${String(tiktok.creator_username).replace(/^@/, "")}` : "";
  const check = (name, label, disabled, checked) =>
    `<label class="confirm-row"><input type="checkbox" name="${name}" value="1"${checked ? " checked" : ""}${disabled ? " disabled" : ""} /><span>${esc(label)}${disabled ? " (unavailable on this account)" : ""}</span></label>`;
  return `<div class="tiktok-publish fields" data-tiktok-publish>
<p class="note"><strong>Posting as ${esc(nick)}</strong>${handle ? ` (${esc(handle)})` : ""} on TikTok</p>
<fieldset class="mode-switch">
<legend>How should this go to TikTok?</legend>
<label class="confirm-row"><input type="radio" name="publish_mode" value="direct"${mode === "direct" ? " checked" : ""} data-tiktok-mode /><span>Direct Post</span></label>
<label class="confirm-row"><input type="radio" name="publish_mode" value="inbox"${mode === "inbox" ? " checked" : ""} data-tiktok-mode /><span>Send to TikTok Drafts / Inbox</span></label>
</fieldset>
<div class="tiktok-direct"${mode === "inbox" ? " hidden" : ""} data-tiktok-direct>
<label>Who can view this video
<select name="privacy_level" aria-label="TikTok privacy level">
<option value=""${privacy ? "" : " selected"} disabled>Choose privacy level</option>
${options}
</select></label>
${check("allow_comment", "Allow Comment", tiktok.comment_disabled, false)}
${check("allow_duet", "Allow Duet", tiktok.duet_disabled, false)}
${check("allow_stitch", "Allow Stitch", tiktok.stitch_disabled, false)}
<label class="confirm-row"><input type="checkbox" name="commercial_disclosure" value="1" role="switch" data-tiktok-commercial${disclose ? " checked" : ""} /><span>Commercial Content Disclosure</span></label>
<div class="tiktok-commercial"${disclose ? "" : " hidden"} data-tiktok-commercial-fields>
${check("your_brand", "Your Brand", false, Boolean(draft?.your_brand || draft?.tiktok_your_brand))}
${check("branded_content", "Branded Content", false, Boolean(draft?.branded_content || draft?.tiktok_branded_content))}
</div>
<label class="confirm-row music"><input type="checkbox" name="music_confirmation" value="1" /><span>${esc(TIKTOK_MUSIC_CONFIRMATION)}</span></label>
</div>
</div>`;
}

function evergreenReviewToggle(item, post, path) {
  if (item.sample_only) return "";
  const on = Boolean(item.evergreen);
  const next = on ? "0" : "1";
  const label = on ? "Remove from Evergreen" : "Save as Evergreen";
  return `<form method="post" action="/workspace/compose/evergreen" class="evergreen-toggle"><input type="hidden" name="post_id" value="${esc(post.id)}" /><input type="hidden" name="return" value="${esc(path)}" /><input type="hidden" name="evergreen" value="${next}" /><button class="btn quiet" type="submit">${label}</button></form>`;
}

function approvePath(approvalUrl) {
  try {
    const { pathname } = new URL(approvalUrl, "https://postpath.invalid");
    return pathname.startsWith("/approve/") ? pathname : "";
  } catch {
    return "";
  }
}

/**
 * Lives outside the card's own form, because forms cannot be nested. The button carries the question, since
 * workspace.js looks for it on whatever was pressed.
 */
function deletePostForm(postId, returnTo = "") {
  return `<form id="delete-${esc(postId)}" method="post" action="/owner/post/delete"><input type="hidden" name="post_id" value="${esc(postId)}" />${returnTo ? `<input type="hidden" name="return" value="${esc(returnTo)}" />` : ""}</form>`;
}

function deletePostButton(post, { brand, question, label = "Delete" }) {
  return `<button class="btn quiet danger" type="submit" form="delete-${esc(post.id)}" data-confirm="${esc(question)}">${icon("trash")}${label}<span class="sr-only"> this ${esc(networkName(post.platform))} post for ${esc(brand)}</span></button>`;
}

const DELETE_DRAFT = "Delete this draft? This can't be undone.";

function waitingClient(links) {
  if (!links?.length) return "";
  const names = links.map((link) => link.client_name).filter(Boolean);
  return `<p class="when">${icon("link")}<span>Waiting for ${esc(names.length ? [...new Set(names)].join(", ") : "your client")}. The link works until ${whenTag(Math.max(...links.map((link) => link.expires_at)))}.</span></p>`;
}

function postQueueCard(item, profile, { ownerSignedIn, scheduled, access = OWNER_ACCESS, sent = [], canSend = false, env = process.env, updatedLatest = false }) {
  const brand = brandName(profile);
  const verb = isLater(item.scheduled_at) ? "schedule" : "publish";
  const ready = getPlatformPublishStatus(item.platform, { env });
  // One-click approval only when the card already shows everything the review page would.
  const reviewPath = ownerSignedIn ? approvePath(item.approval_url) : "";
  const direct = ready.live && access.approve && item.connected && !item.changed && !item.sample_only && item.platform !== "youtube" ? reviewPath : "";
  const editable = Boolean(item.editable && reviewPath);
  const card = `${postPreview(item, profile, editable ? {} : null)}
<div class="card-foot">
${editable ? timeEditor(item, access) : scheduleRow(item, access)}
${waitingClient(sent)}
${scheduled.length ? `<p class="note">${scheduled.length} already scheduled for this brand. Next: ${whenTag(scheduled[0].scheduled_at)}</p>` : ""}
${item.changed ? `<ul class="facts"><li class="warn">${icon("alert")}This draft changed after you approved it</li></ul>` : ""}
${updatedLatest ? `<p class="ok" role="status"><span class="pill on">Updated to latest — tap Approve</span></p>` : ""}
${!ready.live ? `<p class="note" role="status">${esc(ready.reason)}</p>` : ""}
${reviewFacts(item, profile)}
${editable ? editActions({ approve: Boolean(direct), discardHref: "/owner", name: brand, className: "queue-actions" }) : ""}
<div class="queue-actions settled">${
    direct
      ? `<button class="btn glow queue-approve" type="submit" name="decision" value="approve" data-busy-label="${verb === "schedule" ? "Scheduling" : "Publishing"}">${icon("check")}<span data-label>Approve &amp; ${verb}<span class="sr-only"> to ${esc(brand)}</span></span></button><a class="btn no desk-only" href="${esc(item.approval_url)}">Review</a>`
      : `<a class="btn yes queue-approve" href="${esc(item.approval_url || "/owner")}">${ready.live ? `Review &amp; ${access.approve ? "approve" : "edit"}` : "Review"}<span class="sr-only"> for ${esc(brand)}</span></a>`
  }${item.editable ? `<a class="btn no queue-edit" href="/workspace/compose?post=${encodeURIComponent(item.id)}">Edit</a>` : ""}${
    (canSend && reviewPath && !item.sample_only && !profile.read_only && item.platform !== "youtube") || (access.manage && ownerSignedIn) || (direct && item.approval_url)
      ? `<details class="menu queue-more"><summary aria-label="More actions">${icon("more")}<span class="phone-only">More</span></summary><div class="pop right">${direct && item.approval_url ? `<a class="phone-only" href="${esc(item.approval_url)}">Review</a>` : ""}${canSend && reviewPath && !item.sample_only && !profile.read_only && item.platform !== "youtube" ? `<a href="${esc(reviewPath)}#client-links">${icon("link")}Send to client</a>` : ""}${access.manage && ownerSignedIn ? deletePostButton(item, { brand, question: DELETE_DRAFT }) : ""}</div></details>`
      : ""
  }<span class="desk-only queue-desk-actions">${item.editable ? `<a class="btn no" href="/workspace/compose?post=${encodeURIComponent(item.id)}">Edit media</a>` : ""}${canSend && reviewPath && !item.sample_only && !profile.read_only && item.platform !== "youtube" ? `<a class="btn quiet" href="${esc(reviewPath)}#client-links">${icon("link")}Send to client</a>` : ""}${access.manage && ownerSignedIn ? deletePostButton(item, { brand, question: DELETE_DRAFT }) : ""}</span></div></div>`;
  if (!editable && !direct) return card;
  return `<form method="post" action="${esc(reviewPath)}"${editable ? ' data-editable autocomplete="off"' : ""}>${editable ? ENTER_SAVES : ""}<input type="hidden" name="from" value="queue" /><input type="hidden" name="seen_hash" value="${esc(item.content_hash || "")}" />${card}</form>`;
}

const REPLY_STATE = { approved: ["on", "Approved"], changes: ["warn", "Asked for changes"] };

/** What clients answered lately. An answer moves the draft out of the queue, so it is listed on its own. */
function clientReplies(replies, profiles) {
  if (!replies?.length) return "";
  const brands = new Map((profiles || []).map((profile) => [profile.id, profile]));
  const rows = replies.map((row) => {
    const [tone, label] = REPLY_STATE[row.state];
    const profile = brands.get(row.profile_id) || { id: row.profile_id };
    const said = [REJECT_REASONS[row.reason], row.note && `“${row.note}”`].filter(Boolean).join(" · ");
    return `<li>${brandOnNetwork(profile, row.post?.platform)}<div class="who"><strong>${esc(row.client_name || "Your client")} · ${esc(brandName(profile))}</strong>${row.post ? `<span class="text">${esc(postSummary(row.post))}</span>` : ""}${said ? `<p class="said">${esc(said)}</p>` : ""}<span class="tags"><span class="pill ${tone}">${label}</span><span class="note">${whenTag(row.decided_at)}</span></span></div>${row.review_url ? `<div class="act"><a class="btn no" href="${esc(row.review_url)}">Open draft</a></div>` : ""}</li>`;
  });
  return `<section class="panel reveal" id="client-replies"><h2>Client replies</h2><ul class="history">${rows.join("")}</ul></section>`;
}

function queueAttentionPosts(posts, { brandId = "" } = {}) {
  return (posts || []).filter((post) => !post.sample_only && post.status === "failed" && (!brandId || post.profile_id === brandId));
}

function needsAttentionSection({ posts = [], profiles = [], access = OWNER_ACCESS, env = process.env, brandId = "" } = {}) {
  const rows = queueAttentionPosts(posts, { brandId });
  if (!rows.length) return "";
  const brands = new Map((profiles || []).map((profile) => [profile.id, profile]));
  return `<section class="stack tight needs-attention" id="needs-attention" aria-labelledby="needs-attention-title">
<div class="section-head"><h2 id="needs-attention-title">Needs attention</h2><p class="note">These posts did not go out. Retry, reconnect the account, or move them back to drafts.</p></div>
<ul class="history">${rows
    .map((post) => {
      const profile = brands.get(post.profile_id) || { id: post.profile_id };
      const brand = brandName(profile);
      const network = networkName(post.platform) || post.platform || "Account";
      const recovery = recoverySummary(post, env);
      const reason = recovery?.explanation || plainReason(post) || post.error?.message || "The network did not accept this post.";
      const reconnect = `/?tab=accounts${post.profile_id ? `&brand=${encodeURIComponent(post.profile_id)}` : ""}`;
      const actions = access.manage
        ? `<div class="recovery-actions attention-actions">
<form method="post" action="/owner/posts/retry"><input type="hidden" name="post_id" value="${esc(post.id)}" /><input type="hidden" name="return" value="/owner" /><button class="btn no" type="submit" data-busy-label="Sending"><span data-label>Retry</span></button></form>
<a class="btn no" href="${esc(reconnect)}">Reconnect account</a>
<form method="post" action="/owner/posts/move-to-draft"><input type="hidden" name="post_id" value="${esc(post.id)}" /><input type="hidden" name="return" value="/owner" /><button class="btn quiet" type="submit">Move to draft</button></form>
</div>`
        : "";
      return `<li class="failed-post">${brandOnNetwork(profile, post.platform)}<div class="who"><strong>${esc(brand)} · ${esc(network)}</strong><span class="text">${esc(post.caption || post.title || post.description || post.id)}</span><p class="said"><strong>${esc(recovery?.title || "Did not publish.")}</strong> ${esc(reason)}</p>${actions}</div></li>`;
    })
    .join("")}</ul>
</section>`;
}

function sentBackBanner({ done = "", donePost = "", posts = [], profiles = [] } = {}) {
  if (done !== "sent-back") return "";
  const post = (posts || []).find((row) => row.id === donePost) || (posts || []).find((row) => needsRevision(row));
  const profile = (profiles || []).find((row) => row.id === post?.profile_id) || { id: post?.profile_id };
  const prompt = post ? rewritePromptCard(post, profile) : "";
  return `<section class="panel sent-back-banner" id="sent-back-banner" role="status">
<p class="ok">${icon("check")}Sent back to AI. Copy the rewrite prompt and paste it into your AI app.</p>
${prompt}
<p class="note"><a href="#needs-revision">Open Needs revision</a></p>
</section>`;
}

function queueCards(items, profiles, { ownerSignedIn = false, posts = [], access = OWNER_ACCESS, waiting = {}, canSend = false, env = process.env, brandFiltered = false, updatedLatestIds = [] } = {}) {
  const updatedLatest = new Set(updatedLatestIds);
  const brands = new Map((profiles || []).map((profile) => [profile.id, profile]));
  const pending = (items || []).filter((item) => item.status !== "failed");
  if (!pending?.length) {
    return `<section class="panel empty reveal" style="--i:1">
${QUEUE_EMPTY_ART}
<h2>All caught up</h2>
<p>${access.connectAi ? "Ask your AI to draft the next post. Nothing goes live until you tap Approve." : "New drafts from your team show up here for you to approve."}</p>
${access.connectAi ? `<a class="btn yes" href="/?tab=ai">Connect AI</a>` : ""}
</section>`;
  }
  const cards = pending
    .map((item, index) => {
      const profile = brands.get(item.profile_id) || { id: item.profile_id || "Brand" };
      const content =
        item.kind === "post"
          ? postQueueCard(item, profile, { ownerSignedIn, access, canSend, env, sent: waiting[item.id], scheduled: upcomingPosts({ posts, pendingItems: pending, profileId: item.profile_id, excludeId: item.id }), updatedLatest: updatedLatest.has(item.id) })
          : `<div class="post-head">${brandOnNetwork(profile, item.platform)}<div class="who"><strong>${esc(brandName(profile))}</strong><span>${esc(networkName(item.platform) || item.platform || "Account")}</span></div><span class="pill info">Account change</span></div>
<p class="caption">${esc(item.title || "")}</p>
<div class="card-foot"><ul class="facts"><li>${icon("shield")}${access.manage ? "Waiting for your review. Use Approve all to accept it." : "Only the workspace owner can accept this."}</li></ul></div>`;
      const bulk = item.kind !== "post" || item.platform !== "youtube";
      const bulkIndex = bulk ? pending.slice(0, index).filter((row) => row.kind !== "post" || row.platform !== "youtube").length : -1;
      return `<article class="queue-card item reveal" id="post-${esc(item.id)}" style="--i:${Math.min(index + 1, 8)}">
${bulk ? `<input type="hidden" form="approve-all" name="kind_${bulkIndex}" value="${esc(item.kind)}" />
<input type="hidden" form="approve-all" name="id_${bulkIndex}" value="${esc(item.id)}" />
<input type="hidden" form="approve-all" name="hash_${bulkIndex}" value="${esc(item.content_hash)}" />` : ""}
${content}
${item.kind === "post" && access.approve ? sendBackForm(item) : ""}
${item.kind === "post" && access.manage && ownerSignedIn ? deletePostForm(item.id) : ""}</article>`;
    })
    .join("");
  const bulkItems = pending.filter((item) => item.kind !== "post" || item.platform !== "youtube");
  const drafts = bulkItems.filter((item) => item.kind === "post");
  const forBrands = new Set(drafts.map((item) => item.profile_id)).size;
  const question = drafts.length ? `Publish ${drafts.length} post${drafts.length === 1 ? "" : "s"} to ${forBrands} brand${forBrands === 1 ? "" : "s"}?${drafts.some((item) => isLater(item.scheduled_at)) ? " Posts with a later time go out then." : ""}` : "Approve every change listed here?";
  const youtubeNote = pending.some((item) => item.kind === "post" && item.platform === "youtube")
    ? `<p class="note">YouTube videos need individual approval.</p>`
    : "";
  return `<section class="queue-board"><form class="section-head" id="approve-all" method="post" action="/owner/approve-all">
<input type="hidden" name="item_count" value="${bulkItems.length}" />
${brandFiltered ? "" : `<p class="note">Showing drafts for every brand. Check the brand before you ${access.approve ? "approve" : "edit"}.</p>`}
${youtubeNote}
${access.approve && bulkItems.length ? `<button class="btn no" type="submit" data-busy-label="Approving" data-confirm="${esc(question)}">${icon("check")}<span data-label>Approve all &amp; publish · <span data-approve-count>${bulkItems.length}</span></span></button>` : ""}</form>
<div class="posts${pending.length === 1 ? " single" : ""}">${cards}</div>
</section>`;
}

function savedNote(text) {
  return `<p class="ok" role="status">${icon("check")}${text}</p>`;
}

/** Everything already going out, for the brands that have something lined up. */
function brandHasCadenceConflict(cadenceQueue, profileId) {
  return Boolean(cadenceQueue?.brands?.some((row) => row.profile_id === profileId && row.conflict));
}

function respaceQueueForm(profileId, { returnTo = "/owner" } = {}) {
  return `<form method="post" action="/workspace/queue/respace"><input type="hidden" name="profile_id" value="${esc(profileId)}" /><input type="hidden" name="return" value="${esc(returnTo)}" /><button class="btn no" type="submit">Re-space Queue</button></form>`;
}

function cadenceConflictBanner(cadenceQueue, { manage = true } = {}) {
  if (!manage || !cadenceQueue?.conflict) return "";
  const names = cadenceQueue.brands.map((row) => row.brand).join(", ");
  const forms = cadenceQueue.brands.map((row) => respaceQueueForm(row.profile_id, { returnTo: "/owner" })).join("");
  return `<section class="cadence-banner" role="status" data-cadence-conflict>
<div><strong>Scheduled posts are bunched too tightly</strong><p>${esc(names)} ${cadenceQueue.brands.length === 1 ? "has" : "have"} posts closer than the brand cadence allows. Re-space the queue to open the gaps.</p></div>
<div class="cadence-banner-actions">${forms}</div>
</section>`;
}

function scheduledOverview({ profiles, posts, pendingItems, approve = false, cadenceQueue = null }) {
  const held = (profile) => (posts || []).some((post) => post.profile_id === profile.id && post.status === "on_hold" && !post.sample_only && !heldForPayment(post));
  const rows = (profiles || []).filter((profile) => held(profile) || upcomingPosts({ posts, pendingItems, profileId: profile.id }).length);
  if (!rows.length) return "";
  return `<section class="stack tight reveal" style="--i:1"><h2>Already scheduled</h2>
<div class="lineups${rows.length === 1 ? " single" : ""}">${rows
    .map((profile) => `<article class="lineup-card item"><div class="lineup-brand">${brandAvatar(profile, "lg")}<h3>${esc(brandName(profile))}</h3>${brandHasCadenceConflict(cadenceQueue, profile.id) ? respaceQueueForm(profile.id) : ""}</div>${lineup({ posts, pendingItems, profileId: profile.id, limit: 2, approve })}</article>`)
    .join("")}</div></section>`;
}

function brandNetworks(connections, profile) {
  return (connections || []).filter((row) => row.profile_id === profile.id);
}

function youtubeTrustNote(profile, connections) {
  const networks = brandNetworks(connections, profile).map((row) => row.platform);
  if (!networks.includes("youtube")) return "";
  return `<p class="note youtube-review">YouTube always requires your approval.</p>`;
}

function trustControl(profile, connections = []) {
  const review = profile.trust_mode === "review" || !profile.trust_mode;
  const name = brandName(profile);
  const networks = brandNetworks(connections, profile).map((row) => row.platform);
  const youtubeOnly = networks.length > 0 && networks.every((platform) => platform === "youtube");
  const mixedYoutube = networks.includes("youtube") && !youtubeOnly;
  const autoLabel = mixedYoutube ? "Auto-post for other networks" : "Auto-post";
  const autoConfirm = review && !youtubeOnly ? ` data-confirm="${esc(`Warning: turning on Auto-post lets your AI publish to ${name} without waiting for your click. YouTube always requires your approval.`)}"` : "";
  const autoButton = youtubeOnly
    ? `<button type="button" disabled aria-pressed="false" title="YouTube always requires your approval.">Auto-post</button>`
    : `<button type="submit" name="mode" value="auto_post" aria-pressed="${!review}"${autoConfirm}>${autoLabel}</button>`;
  return `<form class="trust" method="post" action="/owner/trust">
<input type="hidden" name="profile_id" value="${esc(profile.id)}" />
<span class="note">Posting</span>
<span class="seg" role="group" aria-label="Posting for ${esc(name)}"><button type="submit" name="mode" value="review" aria-pressed="${review || youtubeOnly}">Review</button>${autoButton}</span>
</form>${youtubeTrustNote(profile, connections)}`;
}

const MEMORY_DONE = {
  save_voice: "Voice note saved.",
  add_rule: "Rule added. Your AI reads it before the next draft.",
  remove_rule: "Rule removed.",
  pin: "Pinned. Your AI reads it before the next draft.",
  dismiss: "Dismissed. It stays hidden unless you reset learning.",
  pause: "Learning is paused.",
  resume: "Learning is back on.",
  reset: "Learned patterns were cleared.",
};

const MEDIA_LABELS = { video: "Mostly videos", image: "Mostly photos", carousel: "Mostly carousels", text: "Mostly text posts" };

/** Kept in UTC so it means the same thing everywhere. workspace.js shows it in the viewer's own time zone. */
function slotTag({ weekday, hour }) {
  return `<span data-utc-slot="${weekday}-${hour}">${WEEKDAYS[weekday]} ${hour % 12 || 12} ${hour < 12 ? "AM" : "PM"} UTC</span>`;
}

function memoryForm(profile, action, content, attrs = "") {
  return `<form method="post" action="/workspace/brand/memory"${attrs}><input type="hidden" name="profile_id" value="${esc(profile.id)}" /><input type="hidden" name="action" value="${action}" />${content}</form>`;
}

function observedRow(row) {
  const edited = row.edited_before_approve;
  const facts = [
    `About ${row.chars_p50} characters`,
    row.hashtags_p50 ? `${row.hashtags_p50} hashtag${row.hashtags_p50 === 1 ? "" : "s"}` : "No hashtags",
    row.media ? MEDIA_LABELS[row.media] : "",
    row.emoji_rate ? `Emoji in ${Math.round(row.emoji_rate * 100)}%` : "No emoji",
  ].filter(Boolean);
  return `<li>${brandTile(row.platform, 26)}<div class="who"><strong>${esc(networkName(row.platform))} <span class="note">${row.n} approved</span></strong><span class="note">${facts.join(" · ")}</span>${row.top_hashtags.length ? `<span class="note">${esc(row.top_hashtags.join(" "))}</span>` : ""}${row.slots.length ? `<span class="note">Often ${row.slots.map(slotTag).join(", ")}</span>` : ""}${edited ? `<span class="note">You edited ${edited} of ${row.n} before approving</span>` : ""}</div></li>`;
}

function learnedPanel(profile, memory) {
  const name = brandName(profile);
  const seen = memory.observed.filter((row) => row.n >= MIN_DECISIONS);
  const most = Math.max(0, ...memory.observed.map((row) => row.n));
  const full = memory.rules.length >= MAX_RULES;
  const suggestions = memory.suggestions
    .map((rule) => {
      const ruleId = `<input type="hidden" name="rule_id" value="${esc(rule.id)}" />`;
      const about = `<span class="sr-only">: ${esc(rule.text)}</span>`;
      const from = rule.kind === "avoid" ? "rejections with a reason" : "approved posts";
      return `<li class="suggestion"><div class="who"><strong>${esc(rule.text)}</strong><span class="note">Seen in ${rule.agree} of ${rule.total} ${from}</span></div><div class="actions">${memoryForm(profile, "pin", `${ruleId}<button class="no" type="submit"${full ? " disabled" : ""}>Pin${about}</button>`)}${memoryForm(profile, "dismiss", `${ruleId}<button class="quiet" type="submit">Dismiss${about}</button>`)}</div></li>`;
    })
    .join("");
  const auto = profile.trust_mode === "full_auto_post";
  return `<div class="memory-col"><h3>Learned from your decisions</h3>
${auto ? `<p class="note">Auto-post is on, so new posts for this brand are not used for learning.</p>` : ""}
${suggestions ? `<ul class="memory-list">${suggestions}</ul>` : ""}
${seen.length ? `<ul class="memory-list">${seen.map(observedRow).join("")}</ul>` : `<p class="note">Patterns appear after ${MIN_DECISIONS} approved posts on one network.${most ? ` You have ${most} so far.` : ""}</p>`}
<p class="note">PostPath counts length, hashtags, emoji, media type, time, and whether you edited the draft. It does not copy your captions.</p>
<div class="actions">${memory.paused ? memoryForm(profile, "resume", `<button class="no" type="submit">Resume learning</button>`) : memoryForm(profile, "pause", `<button class="no" type="submit">Pause learning</button>`)}${memoryForm(
    profile,
    "reset",
    `<button class="quiet danger" type="submit">Reset</button>`,
    ` data-confirm="${esc(`Clear everything PostPath learned for ${name}, including pinned suggestions? Your voice note and your own rules stay.`)}"`,
  )}</div></div>`;
}

/** What the brand sounds like, the owner's rules, and patterns from their decisions. Only this page can change any of it. */
function brandMemory(profile, memory, { open = false, done = "" } = {}) {
  if (!memory) return "";
  const rules = memory.rules
    .map((rule) => {
      const tag = rule.source === "learned" ? `<span class="pill info">Pinned</span>` : `<span class="pill ${rule.kind === "do" ? "on" : "bad"}">${rule.kind === "do" ? "Do" : "Don't"}</span>`;
      return `<li>${tag}<span class="who">${esc(rule.text)}</span>${memoryForm(profile, "remove_rule", `<input type="hidden" name="rule_id" value="${esc(rule.id)}" /><button class="icon-btn" type="submit" aria-label="Remove rule: ${esc(rule.text)}">${icon("close")}</button>`)}</li>`;
    })
    .join("");
  const waiting = memory.suggestions.length;
  const state = memory.paused ? `<span class="pill warn">Paused</span>` : waiting ? `<span class="pill info">${waiting} suggestion${waiting === 1 ? "" : "s"}</span>` : "";
  return `<details class="setup memory"${open ? ' id="brand-memory" open' : ""}><summary>${icon("ai")}Brand Memory${state}</summary>
${done ? `<p class="ok" role="status">${icon("check")}${done}</p>` : ""}
<p class="note">Your AI reads this before it drafts for ${esc(brandName(profile))}. Only you can change it.</p>
<div class="memory-grid"><div class="memory-col">
${memoryForm(profile, "save_voice", `<label>Voice note <textarea name="voice" maxlength="${VOICE_MAX_CHARS}" rows="3" placeholder="Warm, local, and short.">${esc(memory.voice)}</textarea></label><button class="no" type="submit">Save voice note</button>`, ' class="memory-form"')}
<div class="section-head"><h3>Rules</h3><span class="note">${memory.rules.length} of ${MAX_RULES}</span></div>
${rules ? `<ul class="memory-list">${rules}</ul>` : ""}
${
  memory.rules.length < MAX_RULES
    ? memoryForm(profile, "add_rule", `<label class="kind"><span class="sr-only">Rule type</span><select name="kind"><option value="do">Do</option><option value="dont">Don't</option></select></label><label class="grow"><span class="sr-only">New rule</span><input name="text" type="text" required maxlength="${RULE_MAX_CHARS}" autocomplete="off" placeholder="Mention free parking" /></label><button class="no" type="submit">Add</button>`, ' class="rule-form"')
    : `<p class="note">Remove a rule to add or pin another.</p>`
}
</div>
${learnedPanel(profile, memory)}</div></details>`;
}

function cadenceSettingsForm(profile) {
  const settings = publicCadenceSettings(profile);
  const rows = CADENCE_PLATFORMS.map((platform) => {
    const row = settings[platform];
    return `<label class="cadence-setting"><span>${esc(row.label)}</span><span>Max per day <input name="${esc(platform)}_max" type="number" min="1" max="24" value="${esc(String(row.max_per_day))}" /></span><span>Hours apart <input name="${esc(platform)}_gap" type="number" min="1" max="72" value="${esc(String(row.min_gap_hours))}" /></span></label>`;
  }).join("");
  return `<details class="setup" id="brand-cadence"><summary>${icon("calendar")}Posting cadence</summary>
<p class="note">These defaults keep each network from flooding. Change them only if this brand needs a different pace. LinkedIn prefers weekdays.</p>
<form method="post" action="/workspace/brand/cadence"><input type="hidden" name="profile_id" value="${esc(profile.id)}" />
<label>Time zone
<select name="timezone" data-timezone-select data-timezone-current="${esc(profile.timezone || "")}">
<option value="${esc(profile.timezone || "")}">${esc(profile.timezone || "Use this device's time zone")}</option>
</select>
</label>
<p class="note">Active time zone: <span data-timezone-active>${esc(profile.timezone || "this device")}</span></p>
<div class="cadence-settings">${rows}</div>
<button class="btn no" type="submit">Save cadence</button></form></details>`;
}

function brandCard(profile, { connections, posts, pendingItems, memoryOf, memoryDone }) {
  const live = liveNetworkState(brandScope(connections, profile));
  const accounts = live.connected ? `${live.connected} account${live.connected === 1 ? "" : "s"} connected` : "No accounts connected";
  const memory = memoryOf?.(profile);
  return `<section class="panel brand-card reveal" style="--i:1">
<div class="brand-row">${brandAvatar(profile, "xxl")}<div class="who"><h2>${esc(brandName(profile))}</h2><span class="note">${accounts}</span></div>${trustControl(profile, connections)}</div>
<p class="note">Review means every post needs your approval. Auto-post lets a connected assistant publish for that brand with its normal draft permission. Assistants cannot change this setting. YouTube always requires your approval.</p>
${lineup({ posts, pendingItems, profileId: profile.id })}
${memory ? results(memory.performance, posts || []) : ""}
${brandMemory(profile, memory, { open: Object.hasOwn(MEMORY_DONE, memoryDone), done: Object.hasOwn(MEMORY_DONE, memoryDone) ? MEMORY_DONE[memoryDone] : "" })}
${cadenceSettingsForm(profile)}
<details class="setup"><summary>${icon("image")}Brand logo</summary>
<form method="post" action="/workspace/brand/logo"><input type="hidden" name="profile_id" value="${esc(profile.id)}" />
<label>Link to a logo image (optional) <input name="logo_url" type="url" inputmode="url" maxlength="2000" pattern="https://.*" placeholder="https://yourbrand.com/logo.png" value="${esc(profile.logo_url || "")}" /></label>
<p class="note">Leave this empty to use the picture from your connected Page or channel.</p>
<button class="btn no" type="submit">Save logo</button></form></details>
${deleteBrand(profile, posts)}
</section>`;
}

function deleteBrand(profile, posts = []) {
  const name = brandName(profile);
  const count = posts.filter((post) => post.profile_id === profile.id).length;
  const what = `${count ? `${count} post${count === 1 ? "" : "s"}, ` : ""}its connected accounts, and everything PostPath learned about it`;
  return `<details class="setup"><summary>${icon("trash")}Delete brand</summary>
<p class="note">This removes ${esc(name)} from PostPath: ${what}. Scheduled posts will not go out. Posts that are already live stay on Facebook, Instagram, and YouTube.</p>
<form method="post" action="/workspace/brand/delete" data-confirm="${esc(`Delete ${name} and ${count ? `its ${count} post${count === 1 ? "" : "s"}` : "its settings"}? This can't be undone.`)}"><input type="hidden" name="profile_id" value="${esc(profile.id)}" /><button class="btn quiet danger" type="submit">Delete ${esc(name)}</button></form></details>`;
}

function otherBrands(profiles, selected, { connections, posts, pendingItems, memoryOf }) {
  const rest = (profiles || []).filter((profile) => profile.id !== selected?.id);
  if (!rest.length) return "";
  return `<section class="stack tight reveal" style="--i:3"><h2>Your other brands</h2><div class="grid">${rest
    .map((profile) => {
      const networks = ["facebook", "instagram", "youtube", "linkedin", "pinterest", "tiktok"].filter((platform) => networkState(brandScope(connections, profile), platform).state === "connected");
      const memory = memoryOf?.(profile);
      return `<article class="panel item brand-card"><div class="brand-row">${brandAvatar(profile, "xl")}<div class="who"><h3>${esc(brandName(profile))}</h3><span class="nets">${networks.map((platform) => brandTile(platform, 20)).join("") || '<span class="note">No accounts connected</span>'}</span></div><a class="btn quiet" href="/?tab=socials&brand=${encodeURIComponent(profile.id)}">Manage</a></div>
${trustControl(profile, connections)}
${lineup({ posts, pendingItems, profileId: profile.id, limit: 2 })}
${memory ? results(memory.performance, posts || [], { top: false }) : ""}
${brandMemory(profile, memory)}</article>`;
    })
    .join("")}</div></section>`;
}

function seatLine(tier) {
  const seats = POSTPATH_TIERS[tier].seat_limit;
  return Number.isFinite(seats) ? `${seats} seat${seats === 1 ? "" : "s"}` : "Unlimited seats";
}

const CLIENT_LINK_LINE = "Zero-login client approval links";

const TIER_CARDS = [
  { id: "free", plan: "Free", about: "For trying PostPath with one brand.", features: ["1 brand", seatLine("free"), "You approve every post", "Approval Queue and Brand Memory"] },
  { id: "starter", plan: "Starter", about: "For a business with a few brands.", features: ["Up to 3 brands", seatLine("starter"), "Scheduling", "Approval Queue and Brand Memory", "Brand Command Center for +$29/mo"] },
  { id: "growth", plan: "Growth", about: "For teams running client brands.", features: ["Up to 15 client brands", seatLine("growth"), CLIENT_LINK_LINE, "Approval Queue and Brand Memory", "Brand Command Center included"] },
  { id: "agency", plan: "Agency", about: "For agencies with many clients.", features: ["Up to 50 client brands", "Custom over 50 brands", seatLine("agency"), CLIENT_LINK_LINE, "Approval Queue and Brand Memory", "Brand Command Center included"] },
];

function planAction(tier, { plan, subscribed, recommended }) {
  const isCurrent = tier.plan === plan;
  const style = isCurrent || recommended === tier.id ? "yes" : "no";
  if (subscribed) {
    if (isCurrent) return `<a class="btn yes" href="/billing/portal">Manage billing</a>`;
    if (tier.id === "free" || plan === "Agency") return "";
    return `<a class="btn ${style}" href="/billing/portal">Switch to ${tier.plan}</a>`;
  }
  if (tier.id === "free") return isCurrent ? `<span class="held">Your current plan</span>` : "";
  if (plan === "Agency") return isCurrent ? `<span class="held">Your current plan</span>` : "";
  const verb = plan === "Free" || plan === "Trial" ? "Upgrade to" : isCurrent ? "Subscribe to" : "Switch to";
  return `<a class="btn ${recommended === tier.id ? "yes" : "no"}" href="/billing/checkout?tier=${tier.id}">${verb} ${tier.plan}</a>`;
}

function creditPillLabel(aiCredits) {
  if (!aiCredits) return "";
  if (aiCredits.plan_tier === "free" && !aiCredits.bonus_credits) {
    return aiCredits.byok_configured ? "BYOK" : "Free";
  }
  const allowance = Number(aiCredits.monthly_allowance || 0).toLocaleString("en-US");
  return `${allowance} credits`;
}

function creditPlanName(aiCredits) {
  const plan = String(aiCredits?.plan_tier || "free").toLowerCase();
  if (plan === "trial") return "Trial";
  if (plan === "starter" || plan === "pro") return "Starter";
  if (plan === "growth") return "Growth";
  // Credit snapshots store Agency as "agency" after planTierId maps scale.
  if (plan === "agency" || plan === "scale") return "Agency";
  return "Free";
}

function creditTopupButton(aiCredits) {
  if (!aiCredits?.topup) return "";
  const disclosure = `<p class="note">250 AI Credits — $15 one-time purchase. Does not renew automatically.</p>`;
  if (!aiCredits.topup.available) return "";
  return `<form method="post" action="/api/ai/credits/topup"><button class="btn no" type="submit">${esc(aiCredits.topup.label)}</button>${disclosure}</form>`;
}

function aiCreditsPanel(aiCredits, { manage = true } = {}) {
  if (!aiCredits) return "";
  const remaining = Number(aiCredits.monthly_remaining || 0);
  const allowance = Number(aiCredits.monthly_allowance || 0);
  const filled = allowance > 0 ? Math.max(0, Math.min(100, Math.round((remaining / allowance) * 100))) : 0;
  const freePlan = String(aiCredits.plan_tier || "free").toLowerCase() === "free" && allowance === 0;
  const keys = (aiCredits.byok || [])
    .map(
      (row) => `<li class="ai-key-row"><div class="who"><strong>${esc(row.provider)}</strong><span class="note">${esc(row.masked)}${row.base_url ? ` · ${esc(row.base_url)}` : ""}</span></div>
${manage ? `<form method="post" action="/api/ai/keys/${encodeURIComponent(row.provider)}/delete"><button class="btn quiet danger" type="submit">Remove</button></form>` : ""}</li>`,
    )
    .join("");
  const providers = [
    ["openai", "OpenAI"],
    ["anthropic", "Anthropic"],
    ["xai", "xAI"],
    ["google", "Google Gemini"],
    ["openrouter", "OpenRouter"],
    ["ollama", "Local Ollama"],
  ];
  const byokOpen = Boolean(aiCredits.byok_configured || (aiCredits.byok || []).length);
  return `<section class="panel reveal" id="ai-credits">
<h2>AI &amp; Credits</h2>
<div class="ai-balance">
<p class="ai-plan">${esc(creditPlanName(aiCredits))}</p>
<p class="ai-remaining"><b>${remaining.toLocaleString("en-US")}</b> / ${allowance.toLocaleString("en-US")} credits left this month</p>
<div class="ai-meter" role="progressbar" aria-valuemin="0" aria-valuemax="${allowance || 0}" aria-valuenow="${remaining}" aria-label="Monthly AI credits remaining"><span style="width:${filled}%"></span></div>
<p class="note">1 credit per post · 5 per image · resets monthly</p>
${aiCredits.bonus_credits ? `<p class="note">${Number(aiCredits.bonus_credits).toLocaleString("en-US")} bonus credits never expire.</p>` : ""}
${freePlan ? `<a class="btn yes" href="/?tab=billing">Upgrade plan</a>` : ""}
${creditTopupButton(aiCredits)}
</div>
<details class="ai-advanced"${byokOpen ? " open" : ""}>
<summary>Advanced: Use your own AI key</summary>
${manage ? `<form class="ai-key-form" method="post" action="/api/ai/keys">
<label>Provider
<select name="provider">${providers.map(([id, label]) => `<option value="${id}">${label}</option>`).join("")}</select>
</label>
<label>API key
<input name="api_key" type="password" autocomplete="off" placeholder="Paste a key. PostPath stores it encrypted." />
</label>
<label data-ai-url hidden>Ollama or custom URL
<input name="base_url" type="url" placeholder="http://127.0.0.1:11434" />
</label>
<label>Default model (optional)
<input name="default_model" type="text" maxlength="80" placeholder="gpt-4o-mini" />
</label>
<button class="btn yes" type="submit">Save key</button>
</form>
` : `<p class="note">Ask the workspace owner to add your own AI key.</p>`}
<p class="note">Your key is stored encrypted and used to send your requests to your selected provider, whose terms and charges apply. You can remove it anytime.</p>
<ul class="ai-key-list">${keys || `<li class="note">No personal AI keys saved yet.</li>`}</ul>
</details>
</section>`;
}

function billingPanel(trial, { subscribed = false, aiCredits = null } = {}) {
  const plan = planLabel(trial);
  const recommended = recommendedTier(trial);
  const cards = TIER_CARDS.map((tier, index) => {
    const isCurrent = tier.plan === plan;
    const isRecommended = recommended === tier.id;
    const flag = isCurrent ? '<span class="pill on">Current plan</span>' : isRecommended ? '<span class="pill info">Recommended</span>' : "";
    return `<article class="plan-card item reveal${isCurrent ? " current" : isRecommended ? " recommended" : ""}" style="--i:${index + 1}">
<div class="flag">${flag}</div>
<h2>${tier.plan}</h2>
<p class="price">$${POSTPATH_TIERS[tier.id].price_usd}<small>/mo</small></p>
<p class="note">${esc(tier.about)}</p>
<ul class="ticks">${tier.features.map((text) => `<li>${icon("check")}${esc(text)}</li>`).join("")}</ul>
${planAction(tier, { plan, subscribed, recommended })}
</article>`;
  }).join("");
  return `<header class="page-head reveal"><div><h1>Billing</h1><p>You are on the <strong>${esc(plan)}</strong> plan.${subscribed ? " Change your plan, card, or invoices in the billing portal." : ""}</p></div>${subscribed && !TIER_CARDS.some((tier) => tier.plan === plan) ? `<a class="btn yes" href="/billing/portal">Manage billing</a>` : ""}</header>
${aiCredits ? `<section class="panel reveal" id="billing-credits"><h2>AI Credits</h2><p>${esc(creditPillLabel(aiCredits))}</p><p class="note">Monthly hosted credits reset on ${esc(String(aiCredits.reset_at || "").slice(0, 10) || "the next billing period")}. Bonus credits never expire.</p>${creditTopupButton(aiCredits)}</section>` : ""}
<section class="plans" aria-label="Plans">${cards}</section>
<p class="note">Prices are in US dollars and billed monthly. Brand Command Center is an optional +$29/mo add-on on Starter.</p>`;
}

const ALERT_ICONS = { problems: "alert", daily_recap: "recap", approvals: "queue", published: "send" };

function settingsNav(current) {
  const link = (id, label) => `<a href="/?tab=${id}"${current === id ? ' aria-current="page"' : ""}>${label}</a>`;
  return `<nav class="seg settings-nav" aria-label="Settings">${link("settings", "Sign-in and alerts")}${link("team", "Team")}</nav>`;
}

const TEAM_DONE = {
  invited: "Invite sent. It works once and expires in 7 days.",
  canceled: "Invite canceled. Its link no longer works.",
  role: "Role changed. It applies right away.",
  removed: "Removed. They can no longer open this workspace.",
  branding: "Saved. Client approval pages use this setting right away.",
};

function roleOptions(selected) {
  return TEAM_ROLES.map((role) => `<option value="${role}"${role === selected ? " selected" : ""}>${ROLE_COPY[role].label}</option>`).join("");
}

function memberRow(member) {
  const email = esc(member.email);
  const id = `<input type="hidden" name="member_id" value="${esc(member.id)}" />`;
  return `<li><span class="mono avatar lg" aria-hidden="true">${initial(member.email)}</span><div class="who"><strong>${email}</strong><span class="tags"><span class="pill info">${esc(roleLabel(member.role))}</span>${member.paused ? `<span class="pill warn">Paused: no seat on this plan</span>` : ""}</span></div>
<div class="act"><form class="role-form" method="post" action="/team/role">${id}<label><span class="sr-only">Role for ${email}</span><select name="role">${roleOptions(member.role)}</select></label><button class="btn no" type="submit">Change<span class="sr-only"> role for ${email}</span></button></form>
<form method="post" action="/team/remove" data-confirm="${esc(`Remove ${member.email} from this workspace? They lose access right away, and any AI they connected is disconnected.`)}">${id}<button class="btn quiet danger" type="submit">Remove<span class="sr-only"> ${email}</span></button></form></div></li>`;
}

function inviteRow(invite) {
  const email = esc(invite.email);
  return `<li><span class="mono avatar lg" aria-hidden="true">${icon("mail")}</span><div class="who"><strong>${email}</strong><span class="tags"><span class="pill">${esc(roleLabel(invite.role))}</span><span class="note">Expires ${whenTag(invite.expires_at)}</span></span></div>
<div class="act"><form method="post" action="/team/invite/cancel" data-confirm="${esc(`Cancel the invite for ${invite.email}? The link in their email stops working.`)}"><input type="hidden" name="invite_id" value="${esc(invite.id)}" /><button class="btn quiet danger" type="submit">Cancel invite<span class="sr-only"> for ${email}</span></button></form></div></li>`;
}

function clientBrandingPanel({ available, hidden }) {
  const intro = "After a client approves a post, they see a small card about PostPath, at most once every 30 days in one browser. Nothing is ever added to the post itself.";
  return `<section class="panel reveal" style="--i:4" id="client-branding"><h2>Client approval pages</h2><p class="note">${intro}</p>
${
  available
    ? `<form method="post" action="/team/client-branding"><label class="alert-row item"><span class="copy"><span class="title">Hide PostPath branding</span><span class="sub">Removes the card and the PostPath logo from client pages. The web address and the privacy notice still name PostPath.</span></span><input type="checkbox" role="switch" name="hide" value="1"${hidden ? " checked" : ""} /></label>
<div class="save-bar"><button class="btn yes" type="submit" data-busy-label="Saving"><span data-label>Save</span></button></div></form>`
    : `<p>Agency workspaces can turn this branding off. <a href="/?tab=billing">See plans</a></p>`
}</section>`;
}

function teamPanel(team, { done = "", draft = null, atTopPlan = false } = {}) {
  const { used, limit } = team.seats;
  const seats = Number.isFinite(limit) ? `${used} of ${limit} seat${limit === 1 ? "" : "s"} used` : `${used} seat${used === 1 ? "" : "s"} used, unlimited on your plan`;
  const paused = team.members.filter((member) => member.paused).length;
  const full = used >= limit;
  return `<header class="page-head reveal"><div><h1>Team</h1><p>Invite people to this workspace and choose what each one can do.</p></div>${settingsNav("team")}</header>
${Object.hasOwn(TEAM_DONE, done) ? savedNote(TEAM_DONE[done]) : ""}
<section class="panel reveal" style="--i:1"><div class="section-head"><h2>People</h2><span class="pill">${seats}</span></div>
${paused ? `<p class="note">Your plan has fewer seats than people. The people who joined first keep access. Remove someone or upgrade to bring the others back.</p>` : ""}
<ul class="history team"><li><span class="mono avatar lg" aria-hidden="true">${initial(team.owner_email || "O")}</span><div class="who"><strong>${esc(team.owner_email || "Workspace owner")}</strong><span class="tags"><span class="pill on">Owner</span><span class="note">Created this workspace</span></span></div></li>${team.members.map(memberRow).join("")}</ul></section>
${team.invites.length ? `<section class="panel reveal" style="--i:2"><h2>Pending invites</h2><p class="note">Each one holds a seat until it is used, canceled, or expires.</p><ul class="history team">${team.invites.map(inviteRow).join("")}</ul></section>` : ""}
<section class="panel reveal" style="--i:3" id="invite"><h2>Invite a teammate</h2>
${
  full
    ? `<p>${limit === 1 ? "Your plan has one seat, which is yours." : `All ${limit} seats on your plan are in use.`}</p>${atTopPlan ? "" : `<p><a class="btn yes" href="/?tab=billing">See plans with more seats</a></p>`}`
    : `<form method="post" action="/team/invite"><div class="fields"><label>Work email <input name="email" type="email" required maxlength="254" autocomplete="off" placeholder="sam@company.com" value="${esc(draft?.email || "")}" /></label>
<fieldset class="choices"><legend>Role</legend>${TEAM_ROLES.map((role) => `<label class="choice"><input type="radio" name="role" value="${role}" required${role === (TEAM_ROLES.includes(draft?.role) ? draft.role : "editor") ? " checked" : ""} /><span><strong>${ROLE_COPY[role].label}</strong><span class="note">${esc(ROLE_COPY[role].detail)}</span></span></label>`).join("")}</fieldset>
<div><button class="btn yes" type="submit" data-busy-label="Sending">${icon("mail")}<span data-label>Send invite</span></button></div></div></form>`
}</section>
${team.client_branding ? clientBrandingPanel(team.client_branding) : ""}`;
}

/** Shown before joining. Opening the link never uses it up, because mail scanners open links too. */
export function teamInvitePage({ token, invite }) {
  return htmlShell(
    "Join a team · PostPath",
    `<h1>Join ${esc(plainWorkspaceName(invite.workspace))}</h1>
<p>You were invited as <strong>${esc(roleLabel(invite.role))}</strong>. ${esc(ROLE_COPY[invite.role].detail)}</p>
<p class="note">This invite is for ${esc(invite.email)}. Next time, sign in with Google or an email link using that address.</p>
<form method="post" action="/team/join"><input type="hidden" name="token" value="${esc(token)}" /><button class="btn yes big block" type="submit" data-busy-label="Joining"><span data-label>Join workspace</span></button></form>`,
    { home: "https://postpath.dev/" },
  );
}

const GOOGLE_DONE = {
  google_linked: "Google account linked. Next time, press Continue with Google.",
  google_unlinked: "Google account unlinked. You can still sign in the other ways this workspace allows.",
};

function googlePanel(google) {
  if (!google || (!google.available && !google.email)) return "";
  const status = google.email
    ? `<div class="who"><strong>Google account linked</strong><p class="note">${esc(google.email)} opens this workspace.</p></div><form method="post" action="/workspace/google/unlink" data-confirm="Unlink this Google account? Make sure you can still sign in with an email link or your PIN."><button class="btn no" type="submit" data-busy-label="Unlinking"><span data-label>Unlink</span></button></form>`
    : `<div class="who"><strong>No Google account linked</strong><p class="note">Link one to open this workspace with Continue with Google. PostPath sees only your name, email, and Google account ID. This does not connect YouTube.</p></div><a class="btn google" href="/auth/google/link">${GOOGLE_G}Link Google account</a>`;
  return `<section class="panel reveal google-link" id="google-sign-in" style="--i:5"><h2>Google sign-in</h2><div class="row">${status}</div></section>`;
}

function appearancePanel(theme = "dark") {
  return `<section class="panel reveal" id="appearance" style="--i:0"><h2>Appearance</h2><p class="note">Choose Light, Dark, or match your device. Saved in this browser.</p>${themeToggle({ current: theme, id: "settings-theme" })}</section>`;
}

const VIRAL_DONE = {
  viral_on: "Saved. Anonymized viral milestones from this workspace can count on PostPath's live chart.",
  viral_off: "Saved. This workspace is no longer counted on the live viral chart.",
};

function viralStatsPanel({ manage = true, sharePublicViralStats = false, saved = false, done = "" } = {}) {
  if (!manage) return "";
  const note = Object.hasOwn(VIRAL_DONE, done) ? VIRAL_DONE[done] : saved ? "Saved." : "";
  return `<section class="panel reveal" id="viral-stats" style="--i:2">
<h2>Live chart</h2>
<p class="note">Off by default. PostPath never shares brand names, handles, or post content. If you opt in, only anonymized performance milestones from this workspace can count on the public chart. YouTube data is never included.</p>
${note ? `<p class="ok" role="status" data-viral-saved>${icon("check")}${esc(note)}</p>` : `<p class="ok" role="status" data-viral-saved hidden>${icon("check")}Saved.</p>`}
<form method="post" action="/workspace/viral-stats" data-viral-opt-in-form>
<label class="alert-row item"><span class="glyph">${icon("settings")}</span><span class="copy"><span class="title">Share anonymized viral milestones on PostPath's live chart<span class="badge">Opt-in</span></span><span class="sub">Counts stay anonymous. Brand names, handles, and post text stay private. YouTube is excluded.</span></span><input type="checkbox" role="switch" name="share_public_viral_stats" value="1" data-viral-opt-in${sharePublicViralStats ? " checked" : ""} /></label>
<div class="save-bar"><button class="btn yes" type="submit" data-busy-label="Saving"><span data-label>Save chart setting</span></button></div>
</form>
</section>`;
}

function cadenceWorkspacePanel({ manage = true, webhookUrl = "", escalationMinutes = 60 } = {}) {
  if (!manage) return "";
  return `<section class="panel reveal" id="cadence-alerts"><h2>Queue spacing alerts</h2>
<p class="note">If a scheduled queue stays bunched, PostPath can ping a webhook and the connected AI after this wait. Leave the webhook empty to keep alerts in PostPath and MCP status only.</p>
<form method="post" action="/workspace/cadence-settings">
<label>Minutes before escalating <input name="escalation_minutes" type="number" min="1" max="1440" value="${esc(String(escalationMinutes || 60))}" /></label>
<label>Webhook URL (optional) <input name="webhook_url" type="url" inputmode="url" maxlength="2000" placeholder="https://example.com/postpath-cadence" value="${esc(webhookUrl)}" /></label>
<div class="save-bar"><button class="btn yes" type="submit">Save spacing alerts</button></div>
</form></section>`;
}

function settingsPanel(notifications, saved, { team = false, theme = "dark", aiCredits = null, manage = true, sharePublicViralStats = false, done = "", cadenceWebhookUrl = "", cadenceEscalationMinutes = 60 } = {}) {
  const title = `<header class="page-head reveal"><div><h1>Settings</h1><p>Appearance, AI credits, the live chart, and the emails this workspace sends you.</p></div>${team ? settingsNav("settings") : ""}</header>`;
  const head = (text) => `<header class="page-head reveal settings-sub"><div><h2>Email alerts</h2><p>${text}</p></div></header>`;
  const appearance = `${title}${appearancePanel(theme)}${aiCreditsPanel(aiCredits, { manage })}${viralStatsPanel({ manage, sharePublicViralStats, saved, done })}${cadenceWorkspacePanel({ manage, webhookUrl: cadenceWebhookUrl, escalationMinutes: cadenceEscalationMinutes })}`;
  if (!notifications) {
    return `${appearance}${head("Email alerts need an email address on this workspace. Sign out, then sign in with Google or an email link.")}`;
  }
  return `${appearance}${head(`We send these to <strong>${esc(notifications.email)}</strong>, whichever AI app wrote the post.`)}
<p class="lead-note">${esc(EMAIL_ALERTS_COPY)}</p>
${saved && !Object.hasOwn(VIRAL_DONE, done) ? `<p class="ok" role="status">${icon("check")}Saved.</p>` : ""}
<form method="post" action="/workspace/notifications">
<div class="alerts">
${NOTIFICATION_PREFS.map(
  ({ key, title, detail, recommended }, index) => `<label class="alert-row item reveal" style="--i:${index + 1}"><span class="glyph">${icon(ALERT_ICONS[key] || "settings")}</span><span class="copy"><span class="title">${esc(title)}<span class="badge${recommended ? " rec" : ""}">${recommended ? "Recommended" : "Opt-in"}</span></span><span class="sub">${esc(detail)}</span></span><input type="checkbox" role="switch" name="${key}" value="1"${notifications.prefs[key] ? " checked" : ""} /></label>`,
).join("\n")}
</div>
<div class="save-bar"><button class="btn yes" type="submit" data-busy-label="Saving"><span data-label>Save changes</span></button></div>
</form>`;
}

function historyRow(post, { profile, connected, paymentPaused, manage = true, approve = false, env = process.env }) {
  const brand = brandName(profile);
  const network = networkName(post.platform);
  const publishButton = (label) =>
    `<form method="post" action="/owner/publish"><input type="hidden" name="post_id" value="${esc(post.id)}" /><button class="btn no" type="submit" data-busy-label="Sending"><span data-label>${label}<span class="sr-only"> to ${esc(brand)}</span></span></button></form>`;
  const reconnect = `<a class="btn no" href="/?tab=accounts">Reconnect<span class="sr-only"> ${esc(network)}</span></a>`;
  const retry = (label) => (connected ? publishButton(label) : reconnect);
  let tone = "";
  let status = "";
  let action = "";
  let when = "";
  if (post.status === "published") {
    tone = "on";
    status = "Published";
    when = post.published_at;
    if (/^https:\/\//i.test(post.published_url || "")) action = `<a class="btn quiet" href="${esc(post.published_url)}" rel="noopener" target="_blank">View post</a>`;
  } else if (post.status === "handed_off") {
    tone = "info";
    status = post.platform === "tiktok" ? "Sent to TikTok Inbox" : `Sent to ${network} as a draft. Finish it in the ${network} app.`;
  } else if (post.status === "publishing") {
    tone = "info";
    status = "Sending now";
  } else if (post.status === "scheduled" && isLater(post.publish_retry?.next_at)) {
    tone = "warn";
    status = `${network} was busy. PostPath tries again at`;
    when = post.publish_retry.next_at;
  } else if (post.status === "scheduled") {
    tone = "info";
    const waiting = isLater(post.scheduled_at) || !post.scheduled_at;
    status = waiting ? "Scheduled" : "Sending now";
    when = waiting ? post.scheduled_at : "";
  } else if (post.status === "failed") {
    tone = "bad";
    status = "Did not publish.";
    action = recoveryCard(post, { env, manage });
  } else if (heldForPayment(post)) {
    tone = "warn";
    status = `On hold. ${plainReason(post)}`;
    action = paymentPaused ? `<a class="btn no" href="/billing/portal">Update payment</a>` : retry("Publish now");
  } else if (post.status === "on_hold") {
    tone = "warn";
    status = `On hold until ${network} is reconnected.`;
    action = retry("Publish now");
  } else if (post.status === "delivery_uncertain") {
    tone = "warn";
    status = `We could not confirm it went out. Check ${network} before sending it again.`;
    action = manage
      ? `<form method="post" action="/owner/posts/check-delivery"><input type="hidden" name="post_id" value="${esc(post.id)}" /><button class="btn no" type="submit">Check ${esc(network)}</button></form><form method="post" action="/owner/posts/retry"><input type="hidden" name="post_id" value="${esc(post.id)}" /><button class="btn quiet" type="submit">Retry send</button></form><form method="post" action="/owner/posts/move-to-draft"><input type="hidden" name="post_id" value="${esc(post.id)}" /><button class="btn quiet" type="submit">Move to Drafts</button></form>`
      : "";
  } else {
    status = "Approved, not sent yet.";
    action = retry("Publish now");
  }
  // Sending, reconnecting, and paying belong to the owner. Everyone else keeps the link to the live post.
  if (!manage && post.status !== "published") action = "";
  if (approve && post.status === "scheduled") action = `${action}${sendBackForm(post)}`;
  const live = ["published", "handed_off", "delivery_uncertain"].includes(post.status);
  const remove = manage && post.status !== "publishing"
    ? `${deletePostForm(post.id)}${deletePostButton(post, { brand, question: live ? `Remove this post from PostPath? Anything already on ${network} stays there.` : `Delete this post? It will not go out, and this can't be undone.`, label: live ? "Remove" : "Delete" })}`
    : "";
  const label = `${esc(status)}${when ? ` ${whenTag(when)}` : ""}`;
  const failed = post.status === "failed";
  return `<li class="${failed ? "failed-post" : ""}">${brandOnNetwork(profile, post.platform)}<div class="who"><strong>${esc(brand)} · ${esc(network)}</strong><span class="text">${esc(postSummary(post))}</span><span class="tags">${typePill(contentType(post))}${status.length <= 30 ? `<span class="pill ${tone}">${label}</span>` : ""}</span>${status.length > 30 ? `<span class="note">${label}</span>` : ""}${failed ? action : ""}</div>${failed ? (remove ? `<div class="act">${remove}</div>` : "") : action || remove ? `<div class="act">${action}${remove}</div>` : ""}</li>`;
}

function needsRevisionList({ posts = [], profiles = [], access = OWNER_ACCESS }) {
  const brands = new Map((profiles || []).map((profile) => [profile.id, profile]));
  const rows = (posts || []).filter((post) => !post.sample_only && needsRevision(post));
  if (!rows.length) return "";
  return `<section class="panel" id="needs-revision"><h2>Needs revision</h2><ul class="history">${rows
    .map((post) => {
      const profile = brands.get(post.profile_id) || { id: post.profile_id };
      const said = [REJECT_REASONS[post.approval?.reason], post.approval?.feedback_note || post.approval?.note].filter(Boolean).join(" · ");
      return `<li>${brandOnNetwork(profile, post.platform)}<div class="who"><strong>${esc(brandName(profile))} · ${esc(networkName(post.platform))}</strong><span class="text">${esc(postSummary(post))}</span><span class="note">Drafted by ${esc(draftedByLabel(post))}</span>${said ? `<p class="said">${esc(said)}</p>` : ""}${rewritePromptCard(post, profile)}</div><div class="act"><a class="btn no" href="/owner/review/${encodeURIComponent(post.id)}">Open draft</a></div></li>`;
    })
    .join("")}</ul></section>`;
}

function postHistory({ posts, pendingItems, profiles, connections, paymentPaused = false, manage = true, approve = false, env = process.env }) {
  const pending = new Set((pendingItems || []).map((item) => item.id));
  const rows = (posts || [])
    .filter((post) => !post.sample_only && (!pending.has(post.id) || post.status === "failed"))
    .filter((post) => post.status !== "draft" || post.approval?.status === "approved" || post.status === "failed")
    .slice(0, 15)
    .map((post) =>
      historyRow(post, {
        profile: (profiles || []).find((profile) => profile.id === post.profile_id) || { id: post.profile_id },
        connected: (connections || []).some((row) => row.profile_id === post.profile_id && row.platform === post.platform && isConnected(row)),
        paymentPaused,
        manage,
        approve,
        env,
      }),
    )
    .join("");
  return rows ? `<section class="panel" id="your-posts"><h2>Your posts</h2><ul class="history">${rows}</ul></section>` : "";
}

function developerPanel({ mcpUrl, tenantId, profiles }) {
  const url = esc(mcpUrl || "https://mcp.postpath.dev/mcp");
  return `<header class="page-head"><div><h1>Advanced / Developer</h1><p>These details are for setup help. Everyday posting does not need them.</p></div></header>
<section class="panel">
<p>PostPath link: <code>${url}</code></p>
${tenantId ? `<p>Workspace: <code>${esc(tenantId)}</code></p>` : ""}
<p>Brands: ${esc((profiles || []).map((profile) => profile.name || profile.id).join(", ") || "None yet")}</p>
<details class="manual"><summary>Advanced setup</summary>
<pre class="prompt-text">{ "mcpServers": { "postpath": { "url": "${url}" } } }</pre>
</details>
</section>`;
}

function paymentBanner({ paused, graceEndsAt }) {
  const text = paused
    ? "Publishing is paused. Nothing you approved is lost, and posts that came due are on hold in your Queue."
    : `Posts keep going out until ${whenTag(graceEndsAt)}. After that, publishing pauses until the payment goes through.`;
  return `<section class="pay-banner" role="alert" aria-label="Payment problem">${icon("alert")}<div class="who"><strong>Your last payment did not go through</strong><p>${text}</p></div><a class="btn yes" href="/billing/portal">Update payment</a></section>`;
}

export function workspacePage({
  tab = "start",
  profiles = [],
  connections = [],
  pendingItems = [],
  posts = [],
  trial = null,
  mcpUrl = "https://mcp.postpath.dev/mcp",
  tenantId = "",
  setupBlocked = false,
  upgraded = false,
  error = "",
  userEmail = "",
  notifications = null,
  subscribed = false,
  paymentDue = null,
  saved = false,
  selectedBrandId = "",
  brandLimitHit = false,
  ownerSignedIn = false,
  commandCenter = null,
  calendar = null,
  accountsHub = null,
  memoryOf = null,
  memoryDone = "",
  pendingCount = (pendingItems || []).length,
  access = OWNER_ACCESS,
  team = null,
  google = null,
  teamDone = "",
  teamDraft = null,
  clientLinks = null,
  connectedApps = null,
  done = "",
  linkedin = false,
  pinterest = false,
  tiktok = false,
  boardsOf,
  theme = "dark",
  compose = "",
  mcpConsentAt = "",
  aiCredits = null,
  env = process.env,
  sharePublicViralStats = false,
  cadenceQueue = null,
  cadenceWebhookUrl = "",
  cadenceEscalationMinutes = 60,
  respaced = "",
  weeklyGoalsHtml = "",
  donePost = "",
  updatedLatestIds = [],
  approvedAll = "",
  liveStudio = liveStudioEnabled(env),
} = {}) {
  let wanted = resolveWorkspaceTab(tab) || tab;
  if (wanted === "team" && !team) wanted = "settings";
  const appearance = normalizeTheme(theme);
  const currentTab = TABS[wanted] || wanted === "developer" || wanted === "team" || wanted === "compose" ? wanted : "start";
  const { manage } = access;
  const canCompose = Boolean(access.edit ?? manage);
  const acrossBrands = (currentTab === "command-center" && Boolean(commandCenter?.entitled)) || currentTab === "calendar" || currentTab === "accounts" || currentTab === "queue";
  const picked = selectedBrand(profiles, selectedBrandId);
  const brand = acrossBrands && picked?.id !== selectedBrandId ? null : picked;
  const brandCount = (profiles || []).length;
  const chosenBrandId = brand && brand.id === selectedBrandId ? brand.id : "";
  const live = acrossBrands && !brand ? accountTotals(connections) : liveNetworkState(brandScope(connections, brand));
  const socialsDone = live.any;
  const hasDraft = (pendingItems || []).some((item) => item.kind === "post") || (posts || []).some((post) => !post.sample_only && post.status === "draft");
  const approveDone = (posts || []).some((post) => !post.sample_only && ["approved", "scheduled", "published"].includes(post.status));
  const aiDone = socialsDone && (hasDraft || approveDone);
  const active = !profiles.length || !socialsDone ? 1 : !aiDone ? 2 : 3;
  const connectMeta = brand
    ? `<a class="btn yes big" href="/connect/start?provider=meta&brand=${encodeURIComponent(brand.id)}"${connectConfirmAttrs({ brandCount, brand, platform: "Facebook & Instagram" })}>Connect Facebook &amp; Instagram<span class="sr-only"> to ${esc(brandName(brand))}</span></a>`
    : "";

  const spotlightCard = (step, title, text, action) =>
    `<section class="spotlight reveal" style="--i:1"><p class="eyebrow">Step ${step} of 3</p><h1>${title}</h1><p>${text}</p>${action}</section>`;
  let spotlight = "";
  if (!profiles.length) {
    spotlight = spotlightCard(1, "Create your first brand", "Tell PostPath the business name this workspace is for. Then you can connect Facebook, Instagram, or YouTube.", firstBrandForm());
  } else if (!socialsDone) {
    spotlight = spotlightCard(1, "Connect your socials", `Connect Facebook, Instagram, or YouTube for <strong>${esc(brandName(brand))}</strong>. After you sign in, PostPath finds the Pages and channels you manage.`, `<div class="actions">${connectMeta}</div>`);
  } else if (!aiDone) {
    spotlight = spotlightCard(2, "Connect your AI", `Copy the PostPath link into ${AI_APP_NAMES}. Then paste the starter prompt.`, `<div class="actions"><a class="btn yes big" href="/?tab=ai">Copy Link${icon("arrow")}</a></div>`);
  } else if (!approveDone) {
    spotlight = spotlightCard(3, "Approve your first post", "Your AI drafts posts and puts them in the Approval Queue. Nothing goes live until you tap Approve.", `<div class="actions"><a class="btn glow big" href="/owner">Open Approval Queue${icon("arrow")}</a></div>`);
  }

  let body = "";
  if (currentTab === "command-center") {
    body = commandCenter?.body || "";
  } else if (currentTab === "calendar") {
    body = calendar?.body || "";
  } else if (currentTab === "accounts") {
    body = `${accountsSocialsSwitch("accounts", chosenBrandId)}${accountsHub?.body || ""}`;
  } else if (currentTab === "socials") {
    body = `${accountsSocialsSwitch("socials", chosenBrandId)}<header class="page-head reveal"><div><h1>Socials</h1><p>${brand ? `Accounts that <strong>${esc(brandName(brand))}</strong> posts to.` : "Create a brand first. Then connect the accounts it posts to."}</p></div>${brand ? addBrandButton() : ""}</header>
${done === "brand" ? savedNote("Brand deleted.") : ""}
${brand ? brandCard(brand, { connections, posts, pendingItems, memoryOf, memoryDone }) : ""}
<section class="stack reveal" style="--i:2">${brand ? socialCards(connections, { setupBlocked, brand, brandCount, linkedin, pinterest, tiktok, boardsOf }) : `<div class="panel empty-action"><h2>Create your first brand</h2><p>Then you can connect the accounts it posts to.</p>${firstBrandForm()}</div>`}</section>
${otherBrands(profiles, brand, { connections, posts, pendingItems, memoryOf })}`;
  } else if (currentTab === "ai") {
    body = aiPanel(mcpUrl, { apps: connectedApps, done, manage: access.manage, mcpConsentAt });
  } else if (currentTab === "compose") {
    body = compose;
  } else if (currentTab === "queue") {
    const queueItems = (chosenBrandId ? pendingItems.filter((item) => item.profile_id === chosenBrandId) : pendingItems).filter((item) => item.status !== "failed");
    body = `<header class="page-head reveal"><div><h1>Pending approvals</h1><p>${access.approve ? "Your AI drafts posts and puts them here. Nothing goes live until you tap Approve." : "Edit drafts and their times here. An Owner or Approver decides what goes live."}</p></div>${canCompose ? `<a class="btn yes desk-only" href="/workspace/compose">${icon("plus")}New Post</a>` : ""}</header>
${sentBackBanner({ done, donePost, posts, profiles })}
${error ? `<p class="error" role="alert">${esc(error)}</p>` : ""}
${saved ? savedNote(access.approve ? "Saved. The draft is still waiting for your approval." : "Saved. The draft is waiting for approval.") : ""}
${approvedAll ? savedNote(approvedAll) : ""}
${done === "post" ? savedNote("Post deleted.") : ""}
${respaced ? savedNote(`Re-spaced ${esc(respaced)} queued post${respaced === "1" ? "" : "s"}.`) : ""}
${chosenBrandId ? `<p class="note">Showing drafts for ${esc(brandName(brand))}. <a href="/owner">Show every brand</a></p>` : ""}
${weeklyGoalsHtml || weeklyGoalsCardHtml(computeWeeklyGoals({ profiles, connections, posts, profile_id: chosenBrandId }), { esc, brandId: chosenBrandId })}
${needsAttentionSection({ posts, profiles, access, env, brandId: chosenBrandId })}
${queueCards(queueItems, profiles, { ownerSignedIn, posts, access, waiting: clientLinks?.waiting, canSend: Boolean(clientLinks?.included), env, brandFiltered: Boolean(chosenBrandId), updatedLatestIds })}
${scheduledOverview({ profiles, posts, pendingItems: queueItems, approve: access.approve, cadenceQueue })}
${needsRevisionList({ posts, profiles, access })}
${clientReplies(clientLinks?.replies, profiles)}
${postHistory({ posts, pendingItems, profiles, connections, paymentPaused: Boolean(paymentDue?.paused), manage: access.manage, approve: access.approve, env })}
${!access.manage ? "" : `<details class="setup"><summary>${icon("tune")}Setup</summary><p>Connect Facebook, Instagram, or YouTube, then approve posts here. Assistants cannot approve posts, turn on Auto-post, or publish without you. To change a brand's Posting setting, open its card in Socials.</p><p><a class="btn no" href="/?tab=socials">Connect socials</a></p></details>`}`;
  } else if (currentTab === "billing") {
    body = billingPanel(trial, { subscribed, aiCredits });
  } else if (currentTab === "settings") {
    body = `${Object.hasOwn(GOOGLE_DONE, done) ? savedNote(GOOGLE_DONE[done]) : ""}${settingsPanel(notifications, saved, { team: Boolean(team), theme: appearance, aiCredits, manage, sharePublicViralStats, done, cadenceWebhookUrl, cadenceEscalationMinutes })}${googlePanel(google)}`;
  } else if (currentTab === "team") {
    body = teamPanel(team, { done: teamDone, draft: teamDraft, atTopPlan: planLabel(trial) === "Agency" });
  } else if (currentTab === "developer") {
    body = developerPanel({ mcpUrl, tenantId, profiles });
  } else if (currentTab === "guide") {
    body = `<header class="page-head reveal"><div><h1>How to use PostPath</h1><p>Ask AI to write a post. You tap Approve. Facebook, Instagram, and YouTube are live today.</p></div><a class="btn no" href="https://postpath.dev/guide">Open the public guide</a></header>
${guideBlocks({ networks: networksNote({ linkedin, pinterest, tiktok }) })}`;
  } else {
    body = `${spotlight
      ? `${progressBar({ socialsDone, aiDone, approveDone, active })}
${spotlight}`
      : `<header class="page-head reveal"><div><h1>You're all set</h1><p>Your accounts and your AI are connected. New drafts wait for you in the Approval Queue.</p></div><a class="btn yes" href="/owner">Open Approval Queue${icon("arrow")}</a></header>`}
${profiles.length ? `<section class="stack reveal" style="--i:2"><div class="section-head"><h2>Accounts for ${esc(brandName(brand))}</h2>${addBrandButton()}</div>${socialCards(connections, { setupBlocked, brand, brandCount, linkedin, pinterest, tiktok, boardsOf })}</section>` : ""}
${guideBlocks({ networks: profiles.length ? "" : networksNote({ linkedin, pinterest, tiktok }) })}`;
  }

  const showSettings = Boolean(userEmail || notifications || team);
  const label = currentTab === "team" ? "Team" : currentTab === "compose" ? "New Post" : TABS[currentTab]?.[1] || "Developer details";
  const brandBar = phoneBrandBar({ profiles, selected: brand, tab: currentTab, allBrands: acrossBrands, manage });
  const pageBody = withPhoneBrandBar(body, brandBar);
  return htmlShell(
    `${label} · PostPath workspace`,
    `<a class="skip" href="#main">Skip to content</a>
<header class="shell"><div class="shell-in"><div class="top">${brandLockup("/")}<span class="desk-only">${brandSwitcher({ profiles, selected: brand, tab: currentTab, allBrands: acrossBrands, manage })}</span>${manage && profiles.length ? statusLink(live, chosenBrandId) : ""}<span class="spacer"></span><div class="top-actions">${canCompose && profiles.length ? `<a class="btn yes compose-launch" href="/workspace/compose${chosenBrandId ? `?brand=${encodeURIComponent(chosenBrandId)}` : ""}"><span class="desk-only">${icon("plus")}New Post</span><span class="phone-only">${icon("plus")}Post</span></a>` : ""}${planCreditPill({ trial, aiCredits, manage, access })}${accountMenu({ userEmail: access.member ? access.email : userEmail, showSettings, showTeam: Boolean(team), access, theme: appearance, tab: currentTab, brandId: chosenBrandId })}</div></div>
${workspaceNav(currentTab, { access, pendingCount, brandId: chosenBrandId, commandCenter: Boolean(commandCenter?.entitled), liveStudio })}</div></header>
${phoneNav(currentTab, { access, pendingCount, brandId: chosenBrandId, commandCenter: Boolean(commandCenter?.entitled), showSettings, showTeam: Boolean(team), theme: appearance, userEmail: access.member ? access.email : userEmail, aiCredits, trial, liveStudio })}
<main class="wrap" id="main"><div class="stack">
${paymentDue && manage ? paymentBanner(paymentDue) : ""}
${cadenceConflictBanner(cadenceQueue, { manage })}
${upgraded && manage ? `<section class="panel"><div class="mark-ok">${icon("check")}</div><h1>You're upgraded</h1><p>Your plan is ready. Continue setup to connect socials and approve your first post.</p><a class="btn yes" href="/">Continue setup</a></section>` : ""}
${error && currentTab !== "queue" ? `<p class="error" role="alert">${esc(error)}</p>` : ""}
${pageBody}
</div>
<footer class="quiet-foot"><span>PostPath</span></footer></main>
${manage ? addBrandDialog({ profiles, trial, subscribed, brandLimitHit }) : ""}`,
    { wide: true, theme: appearance },
  );
}

const pinSignInForm = (safeNext) => `<form method="post" action="/workspace/session">
<input type="hidden" name="next" value="${esc(safeNext)}" />
<div class="fields"><label>Workspace id <input name="tenant_id" placeholder="owner" autocomplete="off" /></label>
<label>PIN <input type="password" name="pin" required autocomplete="off" /></label>
<button class="btn no big block" type="submit">Open workspace</button></div>
</form>`;

const sandboxSignInForm = () => `<form method="post" action="/sandbox"><div class="fields">
<label>Sandbox token <input type="password" name="sandbox_token" required autocomplete="off" /></label>
<button class="btn no big block" type="submit">Open reviewer sandbox</button>
</div></form>`;

function emailSignIn({ safeNext, mailEnabled, googleEnabled }) {
  if (!mailEnabled) {
    return `<p class="note">Email sign-in is not available on this server yet. ${googleEnabled ? "Use Continue with Google, or contact" : "Contact"} support at evan@1ststep.ai.</p>`;
  }
  return `<form method="post" action="/auth/email">
<input type="hidden" name="next" value="${esc(safeNext)}" />
<label class="confirm-row"><input type="checkbox" name="agree_terms" value="1" required /><span>${esc(SIGN_IN_AGREEMENT)}</span></label>
<div class="fields"><label>Email <input name="email" type="email" autocomplete="email" placeholder="you@company.com" required /></label>
<button class="btn ${googleEnabled ? "no" : "yes"} big block" type="submit" data-busy-label="Sending">${icon("mail")}<span data-label>Email me a sign-in link</span></button></div>
</form>
<p class="note">We’ll email a one-time link. It works for 15 minutes, and there is no password to remember.</p>`;
}

export function workspaceSignInPage({
  next = "/workspace",
  error = "",
  allowPublicSignup = false,
  googleEnabled = false,
  mailEnabled = false,
  sandboxEnabled = false,
} = {}) {
  const safeNext = workspaceReturnPath(next);
  const google = googleEnabled
    ? `<p class="note">${esc(SIGN_IN_AGREEMENT)} <a href="https://postpath.dev/terms">Terms</a> · <a href="https://postpath.dev/privacy">Privacy</a></p>
<a class="btn google" href="/auth/google?next=${encodeURIComponent(safeNext)}">${GOOGLE_G}Continue with Google</a>
<div class="divider">or use your email</div>`
    : `<p class="note">${esc(SIGN_IN_AGREEMENT)} <a href="https://postpath.dev/terms">Terms</a> · <a href="https://postpath.dev/privacy">Privacy</a></p>`;
  const signup = allowPublicSignup ? "New here? Signing in creates your free workspace. No card needed." : SIGNUP_CLOSED_COPY;
  return htmlShell(
    "Sign in to PostPath",
    `<main class="auth"><div class="theme-bar">${themeToggle({ current: "dark", id: "signin-theme" })}</div><div class="hero-card reveal"><div class="hero-in">
<section class="auth-form">
${brandLockup("https://postpath.dev/", { className: "auth-brand", byline: false })}
<h1>Sign in to PostPath</h1>
<p>Connect your AI assistant to Facebook, Instagram, and TikTok. Prepare YouTube videos in your PostPath workspace. Nothing posts without your tap.</p>
${error ? `<p class="error" role="alert">${esc(error)}</p>` : ""}
${google}
${emailSignIn({ safeNext, mailEnabled, googleEnabled })}
<p class="note">${signup}</p>
<details class="manual"><summary>${sandboxEnabled ? "Have a workspace PIN or sandbox token?" : "Have a workspace PIN?"}</summary>
${pinSignInForm(safeNext)}
${sandboxEnabled ? `<div class="divider">or</div>\n${sandboxSignInForm()}` : ""}
</details>
<p class="note auth-links"><a href="/guide">Beginner guide</a><a href="https://postpath.dev/privacy">Privacy</a><a href="https://postpath.dev/terms">Terms</a></p>
</section>
<section class="story">${brandLockup("https://postpath.dev/", { className: "large", byline: false })}
<div><p class="line">Ask AI to write a post.<br>You tap Approve.</p>
<ol><li><span class="num" aria-hidden="true">1</span>Sign in to your workspace</li><li><span class="num" aria-hidden="true">2</span>Connect Facebook, Instagram, or YouTube</li><li><span class="num" aria-hidden="true">3</span>Copy one prompt into your AI and approve the draft</li></ol></div>
${mcpStrip()}
</section>
</div></div></main>`,
    { wide: true },
  );
}

export function sandboxSignInPage({ error = "" } = {}) {
  return htmlShell(
    "Reviewer sandbox",
    `<h1>Reviewer sandbox</h1>
<p>This isolated workspace is only for Meta and Google reviewers.</p>
${error ? `<p class="error" role="alert">${esc(error)}</p>` : ""}
${sandboxSignInForm()}`,
    { home: "https://postpath.dev/" },
  );
}

export function legacyPinSignInPage({ next = "/workspace", error = "" } = {}) {
  const safeNext = workspaceReturnPath(next);
  return htmlShell(
    "Legacy workspace sign-in",
    `<h1>Legacy workspace sign-in</h1>
<p>Use this only if you still have a workspace PIN from an earlier PostPath invite. Once you sign in with an email link, the PIN stops working.</p>
${error ? `<p class="error" role="alert">${esc(error)}</p>` : ""}
${pinSignInForm(safeNext)}`,
    { home: "https://postpath.dev/" },
  );
}

export function magicLinkSentPage({ mailEnabled = false, googleEnabled = false } = {}) {
  const detail = mailEnabled
    ? "If that email can sign in, a one-time link is on the way. It expires in 15 minutes."
    : `Email delivery is not configured, so no message was sent. ${googleEnabled ? "Use Continue with Google, or contact" : "Contact"} support at evan@1ststep.ai.`;
  return htmlShell(
    "Check your email",
    `<h1>Check your email</h1><p>${esc(detail)}</p><p><a class="btn yes big block" href="/workspace">Back to sign in</a></p>`,
    { home: "https://postpath.dev/" },
  );
}

/** Opening the link shows this and nothing more, because mail scanners open links too. Only the button uses it up. */
export function magicLinkConfirmPage({ token, email }) {
  return htmlShell(
    "Finish signing in · PostPath",
    `<h1>Finish signing in</h1>
<p>You are signing in to PostPath as <strong>${esc(email)}</strong>.</p>
<p class="note">${esc(SIGN_IN_AGREEMENT)} <a href="https://postpath.dev/terms">Terms</a> · <a href="https://postpath.dev/privacy">Privacy</a></p>
<form method="post" action="/auth/email/callback"><input type="hidden" name="token" value="${esc(token)}" /><label class="confirm-row"><input type="checkbox" name="agree_terms" value="1" required /><span>${esc(SIGN_IN_AGREEMENT)}</span></label><button class="btn yes big block" type="submit" data-busy-label="Signing in"><span data-label>Continue</span></button></form>
<p class="note">Not you? Close this page. Nobody is signed in until you press Continue.</p>`,
    { home: "https://postpath.dev/" },
  );
}

function ownerGateFields({ pinRequired, ownerSignedIn, needsOwnerConfirm }) {
  if (ownerSignedIn) return "";
  if (pinRequired) return `<label>Owner PIN <input type="password" name="owner_pin" required /></label>`;
  if (needsOwnerConfirm) {
    return `<label class="confirm-row"><input type="checkbox" name="owner_confirm" value="1" required /> This is me, on my own browser</label>`;
  }
  return "";
}

export function consentPage(consent, client, { pinRequired = false, sessionAuthenticated = false } = {}) {
  const hiddenScopes = (consent.requested_scopes || [])
    .map((scope) => `<input type="hidden" name="scope" value="${esc(scope)}" />`)
    .join("");
  let redirectHost = "";
  try {
    redirectHost = new URL(consent.redirect_uri).host;
  } catch {
    redirectHost = "";
  }
  return htmlShell(
    "Connect your AI to PostPath",
    `<h1>Connect your AI</h1>
<p><strong>${esc(client.client_name || "Your AI app")}</strong> wants to connect to PostPath.</p>
<p>It can draft posts and save them for you. It cannot publish anything until you tap Approve.</p>
<p>${esc(mcpDataSharingCopy(client.client_name || "Your AI app"))}</p>
<p class="note">After you decide, PostPath will return to <strong>${esc(redirectHost || "the app you started from")}</strong>.</p>
<form method="post" action="/oauth/authorize/decision">
<input type="hidden" name="consent_id" value="${esc(consent.id)}" />
${hiddenScopes}
<div class="fields">${sessionAuthenticated ? `<p class="note">This browser is signed in to PostPath. Approve this connection to continue.</p>` : pinRequired ? `<label>Owner PIN <input type="password" name="owner_pin" required /></label>` : `<p class="note">Approving lets the assistant draft. Publishing still waits for your approval unless you later turn on Auto-post for a brand.</p>`}
<label class="confirm-row"><input type="checkbox" name="data_sharing_consent" value="1" required /><span>I agree to share this workspace data with this AI app.</span></label>
<div class="actions"><button class="yes big" name="decision" value="approve">Approve</button><button class="no big" name="decision" value="deny"${sessionAuthenticated ? "" : " formnovalidate"}>Cancel</button></div></div>
</form>`,
  );
}

export function ownerSignInPage({ pinRequired = false, next = "/", csrf = "", error = "" } = {}) {
  const safeNext = safeOwnerReturnPath(next);
  return htmlShell(
    "Owner sign-in",
    `<h1>Confirm it's you</h1>
<p>This step stays in your browser. Your AI cannot approve posts or change who can publish.</p>
${error ? `<p class="error" role="alert">${esc(error)}</p>` : ""}
<form method="post" action="/owner/session">
<input type="hidden" name="next" value="${esc(safeNext)}" />
<input type="hidden" name="csrf" value="${esc(csrf)}" />
<div class="fields">${ownerGateFields({ pinRequired, needsOwnerConfirm: true })}
<button class="yes big" type="submit">Continue</button></div>
</form>`,
  );
}

export function ownerInboxPage({ profiles = [], items = [], ownerSignedIn = false, error = "", connections = [], trial = null, mcpUrl = "", tenantId = "" } = {}) {
  return workspacePage({ tab: "queue", profiles, pendingItems: items, ownerSignedIn, connections, trial, mcpUrl, tenantId, error });
}

function approvalRemovedCard(post) {
  if (!post.approval_removed) return "";
  const diffs = (post.approval_diff || [])
    .map((row) => `<p>${esc(row.field)}: ${esc(row.from)} → ${esc(row.to)}</p>`)
    .join("");
  return `<section class="panel changed"><h2>This draft changed after you approved it</h2><p>${esc(post.approval_diff_summary || "A field changed after approval.")}</p>${diffs}<form method="post" action="/posts/${esc(post.id)}/restore"><button class="no" type="submit">Restore approved version</button></form></section>`;
}

/** Radio buttons, so Reject works the same with or without one. workspace.js lets a second tap clear the choice. */
export function rejectReasons(question = "Why send it back?", { note = true } = {}) {
  return `<fieldset class="chips"><legend>${question} <span>Optional</span></legend>${Object.entries(REJECT_REASONS)
    .map(([value, label]) => `<label class="chip"><input type="radio" name="reason" value="${value}" />${label}</label>`)
    .join("")}</fieldset>${
    note
      ? `<label class="feedback-note">Tell your AI what to change <span>Optional</span>
<textarea name="note" maxlength="${FEEDBACK_NOTE_MAX}" rows="3" placeholder="Tell your AI what to change (optional)"></textarea></label>`
      : ""
  }`;
}

export function sendBackForm(post, { returnTo = "" } = {}) {
  return `<details class="send-back"><summary>Send back to AI</summary>
<form method="post" action="/owner/posts/send-back">
<input type="hidden" name="post_id" value="${esc(post.id)}" />
${returnTo ? `<input type="hidden" name="return" value="${esc(returnTo)}" />` : ""}
${rejectReasons()}
<button class="no" type="submit" data-busy-label="Sending back"><span data-label>Send back to AI</span></button>
</form></details>`;
}

function rewritePromptCard(post, profile) {
  const id = `rewrite-${post.id}`;
  return `<div class="rewrite-prompt"><p class="prompt-text" id="${esc(id)}">${esc(rewritePrompt(post, profile))}</p>${copyButton(id, "Copy rewrite prompt", "no")}</div>`;
}

const LINK_STATES = {
  open: ["info", "Waiting"],
  approved: ["on", "Approved"],
  changes: ["warn", "Asked for changes"],
  revoked: ["", "Turned off"],
  expired: ["", "Expired"],
  changed: ["", "Post changed"],
};

/** A client can only answer the version on screen, so this sits outside the edit form and never sends unsaved edits. */
function clientLinkSection(panel, post, name) {
  if (!panel) return "";
  const rows = panel.links.map((link) => {
    const [tone, label] = LINK_STATES[link.state];
    const said = [REJECT_REASONS[link.reason], link.note && `“${link.note}”`].filter(Boolean).join(" · ");
    const when = link.decided_at ? `Answered ${whenTag(link.decided_at)}` : link.state === "open" ? `Works until ${whenTag(link.expires_at)}` : `Created ${whenTag(link.created_at)}`;
    return `<li><div class="who"><strong>${esc(link.client_name || "Client link")}</strong>${said ? `<p class="said">${esc(said)}</p>` : ""}<span class="tags"><span class="pill ${tone}">${label}</span><span class="note">${when}</span></span></div>${
      link.state === "open"
        ? `<div class="act"><form method="post" action="/owner/client-link/revoke" data-confirm="Turn off this link? Your client will no longer be able to open the post."><input type="hidden" name="link_id" value="${esc(link.id)}" /><button class="btn quiet danger" type="submit">Revoke<span class="sr-only"> link for ${esc(link.client_name || "your client")}</span></button></form></div>`
        : ""
    }</li>`;
  });
  const list = rows.length ? `<ul class="history">${rows.join("")}</ul>` : "";
  if (panel.youtube) {
    return `<section class="panel reveal" id="client-links" style="--i:3"><h2>Send to a client</h2><p class="note">YouTube videos must be approved in a signed-in PostPath workspace.</p>${list}</section>`;
  }
  if (!panel.included) {
    return `<section class="panel reveal" id="client-links" style="--i:3"><h2>Send to a client</h2><p class="note">On Growth and Agency, a client can approve this post from a private link, with no PostPath account. <a href="/?tab=billing">See plans</a></p>${list}</section>`;
  }
  if (!panel.waiting && !rows.length) return "";
  return `<section class="panel reveal" id="client-links" style="--i:3"><h2>Send to a client</h2>
${
  panel.waiting
    ? `<p class="note">Your client sees this one post for ${esc(name)} and nothing else. They can approve it or ask for changes without a PostPath account. If they approve, it is ${isLater(post.scheduled_at) ? "scheduled" : "published"} without another step from you.</p>
<form class="client-form" method="post" action="/owner/client-link"><input type="hidden" name="post_id" value="${esc(post.id)}" /><input type="hidden" name="version" value="${esc(panel.version)}" />
<label>Client name <span class="note">Optional</span><input name="client_name" type="text" maxlength="${CLIENT_NAME_MAX}" autocomplete="off" placeholder="Dana" /></label>
<label>Link works for <select name="days">${CLIENT_LINK_DAYS.map((days) => `<option value="${days}"${days === DEFAULT_CLIENT_LINK_DAYS ? " selected" : ""}>${days} day${days === 1 ? "" : "s"}</option>`).join("")}</select></label>
<button class="btn yes" type="submit" data-busy-label="Creating">${icon("link")}<span data-label>Create client link</span></button></form>
<p class="note">Saving an edit to the post turns off its links.</p>`
    : ""
}${list}</section>`;
}

/** The only time the full link is shown. PostPath keeps a fingerprint of it, not the link. */
export function clientLinkReadyPage({ url, link, brandName: name, backHref }) {
  return htmlShell(
    "Client link ready · PostPath",
    `<div class="mark-ok">${icon("check")}</div><h1>Client link ready</h1>
<p>Send this to ${esc(link.client_name || "your client")}. It opens one ${esc(name)} post and works until ${whenTag(link.expires_at)}.</p>
<div class="copy-row"><code id="client-link">${esc(url)}</code>${copyButton("client-link", "Copy link")}</div>
<p class="note">Copy it now. For safety, PostPath does not show it again. Anyone who has the link can answer, so send it only to your client.</p>
<p><a class="btn no big block" href="${esc(backHref)}#client-links">Back to the post</a></p>`,
  );
}

export function approvalPage({
  access = OWNER_ACCESS,
  clientLinks = null,
  post,
  item,
  pinRequired,
  token,
  error,
  ownerSignedIn = false,
  needsOwnerConfirm = false,
  profiles = [],
  posts = [],
  pendingItems = [],
  returnTo = "",
  saved = false,
  draft = null,
  invalid = "",
  newerText = null,
  tiktok = null,
  updated = false,
}) {
  const profile = (profiles || []).find((row) => row.id === post.profile_id) || { id: post.profile_id };
  const name = brandName(profile);
  const later = isLater(item.scheduled_at);
  const youtube = item.platform === "youtube";
  const action = item.sample_only
    ? "Approve practice post"
    : youtube
      ? `${later ? "Approve &amp; schedule" : "Approve &amp; publish"}<span class="sr-only"> to ${esc(name)}</span>`
      : `Approve ${item.changed ? "again " : ""}&amp; ${later ? "schedule" : "publish"}<span class="sr-only"> to ${esc(name)}</span>`;
  const removable = access.manage && ownerSignedIn;
  const editing = item.editable ? { draft, invalid, approve: access.approve } : null;
  const query = returnTo ? `?return=${encodeURIComponent(returnTo)}` : "";
  const path = `/approve/${encodeURIComponent(token)}${query}`;
  return htmlShell(
    "Review this post · PostPath",
    `<header class="shell"><div class="shell-in narrow"><div class="top bare">${brandLockup("/")}<span class="spacer"></span><a class="btn quiet" href="${esc(returnTo || "/owner")}">${icon("back")}${returnTo?.includes("tab=calendar") ? "Back to Calendar" : returnTo ? "Back to Command Center" : "Back to Queue"}</a></div></div></header>
<main class="wrap narrow"><div class="stack">
<h1 class="reveal">Review this post</h1>
${error ? `<p class="error" role="alert">${esc(error)}</p>` : ""}
${updated && !error ? savedNote("Updated to latest version — meets your criteria and ready to approve") : ""}
${saved && !error ? savedNote(access.approve ? "Saved. Approve it when you are ready." : "Saved. The draft is waiting for approval.") : ""}
${newerText === null ? "" : `<details class="setup"><summary>${icon("text")}See the version that is saved now</summary><p class="saved-text">${esc(newerText)}</p></details>`}
${needsRevision(post) ? `<section class="panel"><h2>Sent back to AI</h2><p>Drafted by ${esc(draftedByLabel(post))}.</p>${rewritePromptCard(post, profile)}</section>` : ""}
${access.approve ? approvalRemovedCard(post) : ""}
<form method="post" action="${path}"${editing ? ` data-editable autocomplete="off"${draft ? ' class="editing" data-unsaved' : ""}` : ""}>${editing ? ENTER_SAVES : ""}
<div class="review">
<article class="queue-card item reveal" style="--i:1">${postPreview(item, profile, editing)}</article>
<section class="panel decide reveal" style="--i:2">
${editing ? timeEditor(item, editing) : scheduleRow(item, access)}
${reviewFacts(item, profile)}
${evergreenReviewToggle(item, post, path)}
${access.approve && !item.sample_only ? tiktokPublishControls(tiktok, draft) : ""}
${ownerGateFields({ pinRequired, ownerSignedIn, needsOwnerConfirm })}
${!access.approve ? `<p class="settled">You can edit this draft. An Owner or Approver decides if it goes live.</p>` : `<div class="fields settled">
<button class="glow big" name="decision" value="approve" data-busy-label="${item.sample_only ? "Approving" : later ? "Scheduling" : "Publishing"}">${icon("check")}<span data-label>${action}</span></button>
<div class="reject"><button class="no big" name="decision" value="reject">Send back to AI</button>
${item.sample_only ? "" : rejectReasons()}</div>
</div>`}
<p class="note">${youtube ? "YouTube always requires your approval. " : ""}${editing ? "Fix the words or the time here, or ask your AI for bigger changes." : youtube ? "Need changes? Edit the draft in your PostPath workspace." : "Need changes? Ask your AI to edit the draft."} Any edit asks for a new approval.</p>
${removable ? `<div>${deletePostButton(post, { brand: name, question: DELETE_DRAFT, label: "Delete draft" })}</div>` : ""}
<div class="lineup-side"><h2>Coming up for ${esc(name)}</h2>${lineup({ posts, pendingItems, profileId: post.profile_id, excludeId: post.id })}</div>
</section>
</div>
${editing ? editActions({ approve: access.approve, discardHref: path, name, className: "dock" }) : ""}
</form>
${removable ? deletePostForm(post.id, returnTo) : ""}
${clientLinkSection(clientLinks, post, name)}</div></main>`,
    { wide: true },
  );
}

function boardPicker({ name, boards, board_id }, index) {
  if (!boards.length) return `<p class="note">No boards yet. Create one on Pinterest, then refresh the boards under Socials.</p>`;
  const chosen = boards.some((board) => board.id === board_id) ? board_id : boards.length === 1 ? boards[0].id : "";
  return `<label class="board">Default board <select name="board_id_${index}" data-board aria-label="Default board for ${esc(name)}">${boardOptions(boards, chosen)}</select></label>`;
}

export function connectPage({ discovery, profiles, pinRequired, ownerSignedIn = false, needsOwnerConfirm = false, setupMessage = "", linkedin = false, pinterest = false, tiktok = false }) {
  if (setupMessage) {
    return messagePage({
      title: "Connect socials",
      heading: "Connections are not ready yet",
      body: setupMessage,
      actionHref: "/",
      actionLabel: "Back to PostPath",
    });
  }
  const accounts = discovery?.accounts || [];
  const everyBrand = [{ id: "unassigned", name: "Unassigned" }, ...(profiles || [])];
  const rows = accounts
    .map((account, index) => {
      // A LinkedIn or Pinterest login belongs to the brand it was started for. The server refuses any other.
      const only = ONE_BRAND_LOGINS[account.platform] ? account.connected_profile_id || discovery.profile_id : "";
      const choices = only ? everyBrand.filter((row) => row.id === "unassigned" || row.id === only) : everyBrand;
      const suggested = account.suggested_profile_id || "unassigned";
      const idField = account.channel_id
        ? `<input type="hidden" name="channel_id_${index}" value="${esc(account.channel_id)}" />`
        : account.person_urn
          ? `<input type="hidden" name="person_urn_${index}" value="${esc(account.person_urn)}" />`
          : account.pinterest_user_id
            ? `<input type="hidden" name="pinterest_user_id_${index}" value="${esc(account.pinterest_user_id)}" />`
            : account.open_id
              ? `<input type="hidden" name="open_id_${index}" value="${esc(account.open_id)}" />`
              : `<input type="hidden" name="page_id_${index}" value="${esc(account.page_id || "")}" />`;
      const platform = account.platform || (account.channel_id ? "youtube" : "facebook");
      const accountKey = account.account_id || account.page_id || account.channel_id || "";
      const rowKey = `${account.name} ${platform} ${accountKey}`;
      const connectedTo = account.connected_profile_id;
      const connectedName = (profiles || []).find((row) => row.id === connectedTo)?.name || connectedTo;
      const options = [choices.find((row) => row.id === suggested) || { id: suggested }, ...choices.filter((row) => row.id !== suggested)]
        .map((row, position) => `<option value="${esc(row.id)}"${position === 0 ? " selected" : ""}>${esc(row.name || row.id)}</option>`)
        .join("");
      return `<tr data-account-row="${esc(rowKey)}">
<td><span class="acct">${brandTile(platform, 34)}${esc(account.name)}</span>${connectedTo ? `
<span class="pill on">Already connected to ${esc(connectedName)}</span>` : ""}
<input type="hidden" name="platform_${index}" value="${esc(platform)}" />
<input type="hidden" name="instagram_id_${index}" value="${esc(account.instagram_id || "")}" />
${platform === "facebook" ? `<input type="hidden" name="facebook_${index}" value="1" />` : ""}
${platform === "instagram" ? `<input type="hidden" name="instagram_${index}" value="1" />` : ""}
${idField}</td>
<td>${esc(networkName(platform) || platform)}</td>
<td><select name="profile_id_${index}" aria-label="Brand for ${esc(account.name)}">${options}</select>${account.boards ? boardPicker(account, index) : ""}</td>
<td><input type="checkbox" name="pick_${index}" value="1"${connectedTo ? "" : " checked"} aria-label="Include ${esc(account.name)}" /></td>
</tr>`;
    })
    .join("");
  const unresolved = discovery?.unresolved ? `<p>Some accounts changed. Review the new or missing accounts below.</p>` : "";
  const linkedinStart = `<a class="btn yes" href="/connect/${esc(discovery?.id)}/start?provider=linkedin">Connect LinkedIn (Personal Profile)</a>`;
  const pinterestStart = `<a class="btn yes" href="/connect/${esc(discovery?.id)}/start?provider=pinterest">Connect Pinterest</a>`;
  const tiktokStart = `<a class="btn yes" href="/connect/${esc(discovery?.id)}/start?provider=tiktok">Connect TikTok</a>`;
  const start =
    discovery?.status === "discovered" || discovery?.status === "linked"
      ? `${unresolved}<section class="panel"><label>Search accounts <input id="account-filter" type="search" /></label>
<form method="post" action="/connect/${esc(discovery.id)}/link"${(profiles || []).length > 1 ? ` data-confirm="${esc("Check that each account is matched to the right brand before saving.")}"` : ""}>
<div class="table-wrap"><table>
<thead><tr><th>Account</th><th>Platform</th><th>Brand</th><th>Include</th></tr></thead>
<tbody data-connect-id="${esc(discovery.id)}"${discovery.status === "linked" ? " data-saved" : ""}>${rows || `<tr><td colspan="4">No accounts were found.</td></tr>`}</tbody>
</table></div>
<div class="fields">${ownerGateFields({ pinRequired, ownerSignedIn, needsOwnerConfirm })}
<div class="actions"><button class="yes" type="submit">Save accounts</button>
<button class="no" type="button" id="accept-matches">Accept all matches</button></div></div></form></section>
<script src="/connect.js"></script>`
      : discovery?.network === "linkedin"
        ? `<section class="panel"><p>${linkedin ? "Sign in to LinkedIn as the person who should post for this brand. Company Pages are not supported." : "LinkedIn is not set up on this PostPath server yet."}</p>
${linkedin ? `<div class="actions">${linkedinStart}</div>` : ""}</section>`
        : discovery?.network === "pinterest"
        ? `<section class="panel"><p>${pinterest ? "Sign in to the Pinterest account this brand should pin from." : "Pinterest is not set up on this PostPath server yet."}</p>
${pinterest ? `<div class="actions">${pinterestStart}</div>` : ""}</section>`
        : discovery?.network === "tiktok"
        ? `<section class="panel"><p>${tiktok ? "Sign in to the TikTok account this brand should post from." : "TikTok is not set up on this PostPath server yet."}</p>
${tiktok ? `<div class="actions">${tiktokStart}</div>` : ""}</section>`
        : `<section class="panel"><p>Connect Facebook, Instagram, or YouTube. One login lists every Page, Instagram account, or YouTube channel you can manage.</p>
<div class="actions"><a class="btn yes" href="/connect/${esc(discovery.id)}/start?provider=meta">Connect Facebook &amp; Instagram</a>
<a class="btn yes" href="/connect/${esc(discovery.id)}/start?provider=youtube">Connect YouTube</a>${linkedin ? `\n${linkedinStart}` : ""}${pinterest ? `\n${pinterestStart}` : ""}${tiktok ? `\n${tiktokStart}` : ""}</div></section>
<p class="note">${esc(networksNote({ linkedin, pinterest, tiktok }))}</p>`;
  return htmlShell(
    "Connect socials",
    `<main class="wrap"><div class="simple-top">${brandLockup("/")}<a class="btn no" href="/">Back to workspace</a></div><div class="stack"><header class="page-head"><div><h1>Connect your socials</h1><p>Match each account to the brand that should post to it.</p></div></header>${start}</div></main>`,
    { wide: true },
  );
}

export function billingSuccessPage() {
  return messagePage({
    title: "You're upgraded",
    heading: "You're upgraded",
    body: "Your plan is ready. Continue setup to connect Facebook, Instagram, or YouTube and approve your first post.",
    actionHref: "/",
    actionLabel: "Continue setup",
    tone: "success",
  });
}

/** Shown until Stripe confirms the payment. The page reloads itself while `waiting`. */
export function billingConfirmingPage({ waiting = true } = {}) {
  return waiting
    ? messagePage({
        title: "Confirming payment",
        heading: "Confirming payment…",
        body: "This usually takes a few seconds. The page updates by itself, so you can leave it open.",
        actionHref: "/?tab=billing",
        actionLabel: "Go to Billing",
      })
    : messagePage({
        title: "Still confirming payment",
        heading: "Your payment is taking longer to confirm",
        body: "Stripe has not confirmed it yet. Some bank payments take a few days. Your workspace updates by itself once it clears, so please don't pay again.",
        actionHref: "/?tab=billing",
        actionLabel: "Check Billing",
        extra: `<p class="note">Questions? Email <a href="mailto:evan@1ststep.ai">evan@1ststep.ai</a>.</p>`,
      });
}

export function checkoutConsentPage({ tierId, bcc = false } = {}) {
  const founding = tierId === "founding";
  const title = founding ? "Founding Spot terms" : "Confirm your plan";
  const body = founding
    ? `<h1>Done-For-You Founding Spot</h1>
<p>This is a one-time $250 setup. Evan connects up to 3 of your brands and writes your Founder Brief.</p>
<ul>
<li>You must own or manage the accounts and complete each network’s own sign-in. PostPath never asks for social passwords.</li>
<li>Using all 3 brands afterward requires Starter ($29/mo) or higher.</li>
<li>Full refund before setup starts. Non-refundable once onboarding begins.</li>
</ul>
<form method="post" action="/billing/checkout">
<input type="hidden" name="tier" value="founding" />
<label class="confirm-row"><input type="checkbox" name="founding_terms" value="1" required /><span>I agree to the Founding Spot deliverables, client OAuth dependencies, and refund cutoff. <a href="https://postpath.dev/terms#founding-spot">Read the terms</a></span></label>
<button class="btn yes big" type="submit">Continue to payment</button>
</form>`
    : `<h1>Confirm your paid plan</h1>
<p>Paid plans and the Brand Command Center add-on renew automatically every month and charge your saved payment method until you cancel.</p>
<p>Billed monthly until you cancel anytime in Billing → Manage billing.</p>
<p>Canceling stops future renewals, and the plan stays active until the end of the current paid billing period.</p>
<form method="post" action="/billing/checkout">
<input type="hidden" name="tier" value="${esc(tierId)}" />
${bcc ? `<input type="hidden" name="bcc" value="1" />` : ""}
<label class="confirm-row"><input type="checkbox" name="renewal_consent" value="1" required /><span>I understand this plan renews automatically until I cancel, and I can cancel in Billing.</span></label>
<button class="btn yes big" type="submit">Continue to payment</button>
</form>`;
  return htmlShell(`${title} · PostPath`, body);
}

export function foundingThankYouPage() {
  const subject = encodeURIComponent("My PostPath Founding Spot");
  const step = (number, title, text) => `<li><span class="num" aria-hidden="true">${number}</span><div><h3>${title}</h3><p class="note">${text}</p></div></li>`;
  return htmlShell(
    "Your Founding Spot is booked · PostPath",
    `${TONE_MARK.success}<h1>Your Founding Spot is booked</h1>
<p>Thank you. Your one-time $250 payment went through. Here is what happens next.</p>
<ol class="next-steps">
${step(1, "Tell Evan about your brands", "Email the names of up to 3 brands you want to set up, and which accounts each one uses.")}
${step(2, "Connect the accounts together", "You sign in to Facebook, Instagram, or YouTube yourself. PostPath never asks for your social passwords.")}
${step(3, "Get your Founder Brief", "Evan writes it once your brands are connected.")}
</ol>
<p><a class="btn yes big block" href="mailto:evan@1ststep.ai?subject=${subject}">Email evan@1ststep.ai</a></p>
<p><a class="btn no big block" href="/">Open my workspace</a></p>
<p class="note">This is a one-time setup service with no monthly plan. Full refund before setup starts. Non-refundable once onboarding begins. <a href="https://postpath.dev/terms#founding-spot">Read the terms</a></p>`,
  );
}

/** `mayReopen` is true while the last spots are only held by other people's open payment pages. */
export function foundingSoldOutPage({ mayReopen = false } = {}) {
  return messagePage({
    title: mayReopen ? "The last Founding Spots are on hold" : "Founding Spots are sold out",
    heading: mayReopen ? "The last Founding Spots are on hold" : "Founding Spots are sold out",
    body: mayReopen
      ? "Someone is paying for the last one right now. If they don't finish, it opens again within about 40 minutes. You were not charged."
      : "All 10 have been bought. You were not charged. You can still set PostPath up yourself in a few minutes.",
    actionHref: "/",
    actionLabel: "Back to workspace",
    extra: `<p class="note">Every plan is listed under <a href="/?tab=billing">Billing</a>.</p>`,
  });
}

export function billingCancelPage() {
  return messagePage({
    title: "Checkout canceled",
    heading: "Checkout canceled",
    body: "No charge was made. You can keep using PostPath and upgrade later.",
    actionHref: "/",
    actionLabel: "Back to workspace",
  });
}

export function billingUnavailablePage({ message = "" } = {}) {
  return messagePage({
    title: "Checkout is not open yet",
    heading: "Checkout is not open yet",
    body: message || "Paid checkout is not open on this server yet. You can keep setting up your workspace.",
    actionHref: "/",
    actionLabel: "Continue setup",
  });
}
