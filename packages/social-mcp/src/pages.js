import { NOTIFICATION_PREFS, networkName, plainReason } from "./notifications.js";
import { safeOwnerReturnPath, workspaceReturnPath } from "./ownerAuth.js";

export function esc(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export const STARTER_SETUP_PROMPT =
  "Connect to my PostPath account at https://mcp.postpath.dev/mcp. Once connected, check which brands and social accounts (Facebook, Instagram, or YouTube) are linked, ask me what I want to share today, and save 1 draft post to PostPath for my approval. Never publish without my approval.";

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
    text: "Give me a quick PostPath status recap: which brands and Facebook, Instagram, or YouTube accounts are connected, and what is waiting for my approval.",
  },
];

export const LIVE_NETWORKS_NOTE = "Facebook, Instagram, and YouTube are live today.";
export const ROADMAP_NOTE = "More platforms (LinkedIn, X, TikTok, Pinterest, and more) are coming soon.";

const STYLE = `
:root{--midnight:#07080D;--panel:#10182B;--panel-2:#151E33;--line:rgba(148,163,184,.18);--text:#F8FAFC;--muted:#94A3B8;--electric:#3B82F6;--ok:#34D399;--cloud:#F8FAFC}
*{box-sizing:border-box}
html,body{margin:0;min-height:100%}
body{min-height:100vh;background:#07080D;color:var(--text);font:16px/1.55 Inter,"Segoe UI",sans-serif}
.bg{position:fixed;inset:0;background:radial-gradient(ellipse 80% 55% at 15% -10%,rgba(59,130,246,.22),transparent 55%),radial-gradient(ellipse 60% 45% at 90% 10%,rgba(139,92,246,.14),transparent 50%),linear-gradient(165deg,#10182B 0%,#07080D 48%,#0b1220 100%);pointer-events:none}
.wrap{position:relative;z-index:1;width:min(1120px,calc(100% - 2rem));margin:0 auto;padding:1.25rem 0 3.5rem}
.top{display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap;padding:10px 0 18px}
.brand{display:flex;align-items:center;gap:10px;color:var(--text);text-decoration:none;font-weight:700}
.brand img{width:32px;height:32px;border-radius:8px}
.brand span{color:#93c5fd;font-weight:600}
.brand-copy{display:flex;flex-direction:column;line-height:1.1}
.brand-copy em{color:#94a3b8;font-style:normal;font-size:.75rem;font-weight:500}
.plan{display:inline-flex;align-items:center;padding:4px 10px;border-radius:999px;border:1px solid var(--line);color:#dbeafe;font-size:.78rem;font-weight:600;letter-spacing:.02em}
.nav{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
.nav form,.nav form button{margin:0}
.nav a,.nav button{color:#cbd5e1;text-decoration:none;background:transparent;border:0;font:inherit;padding:8px 10px;border-radius:10px;cursor:pointer}
.nav a[aria-current=page],.nav a:hover,.nav button:hover{background:rgba(59,130,246,.14);color:#fff}
.signout{color:#94a3b8}
.account{color:#94a3b8;font-size:.85rem;padding-left:8px;overflow-wrap:anywhere}
.history li{margin:0 0 14px}
.history form{display:inline}
.check-row{display:flex;gap:10px;align-items:center;min-height:44px;margin:0}
main.card, .panel, .spotlight, .connect-card, .queue-card, .prompt-card{border:1px solid var(--line);border-radius:18px;background:rgba(16,24,43,.92);box-shadow:0 18px 50px rgba(0,0,0,.28)}
main.card{position:relative;z-index:1;max-width:520px;margin:8vh auto;padding:32px 28px}
.hero-copy{max-width:40rem}
h1{font-size:clamp(1.6rem,3vw,2.15rem);margin:0 0 8px;letter-spacing:-.03em;line-height:1.15}
h2{font-size:1.15rem;margin:0 0 8px}
p,li,label{color:#cbd5e1}
a{color:#93c5fd}
.lede{font-size:1.05rem;margin:0 0 18px}
label{display:block;margin:12px 0 6px;font-size:.92rem}
input[type=email],input[type=password],input[type=text],input[type=search],select,textarea{width:100%;margin-top:6px;padding:12px 12px;border-radius:12px;border:1px solid var(--line);background:#0b1220;color:var(--text)}
button,.btn{font:inherit;border-radius:12px;padding:12px 16px;border:0;cursor:pointer;margin:8px 8px 0 0;display:inline-flex;align-items:center;justify-content:center;text-decoration:none;min-height:44px}
.yes,.btn.yes,.btn.primary{background:#3b82f6;color:#eff6ff;font-weight:700}
.no,.btn.no,.btn.ghost{background:transparent;color:#f8fafc;border:1px solid rgba(148,163,184,.4)}
.btn.big{width:100%;max-width:360px;font-size:1.02rem}
.google{width:100%;background:#fff;color:#111827;font-weight:700;margin:8px 0 0;border-radius:12px}
.stack{display:grid;gap:10px;margin-top:8px}
.note{color:var(--muted);font-size:.92rem}
.error{color:#fecaca}
.ok{color:#bbf7d0}
.divider{display:flex;align-items:center;gap:10px;margin:18px 0 8px;color:var(--muted);font-size:.85rem}
.divider:before,.divider:after{content:"";flex:1;height:1px;background:var(--line)}
.steps{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin:18px 0}
.step{padding:12px;border-radius:14px;border:1px solid var(--line);background:rgba(15,23,42,.7)}
.step.done{border-color:rgba(52,211,153,.35)}
.step.active{border-color:rgba(59,130,246,.7);box-shadow:0 0 0 1px rgba(59,130,246,.25)}
.step strong{display:block;color:#fff}
.step span{color:var(--muted);font-size:.88rem}
.check{color:var(--ok);font-weight:700;margin-right:6px}
.spotlight,.panel,.prompt-card{padding:22px;margin:14px 0}
.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}
.connect-card,.queue-card{padding:18px}
.pill{display:inline-flex;align-items:center;padding:4px 10px;border-radius:999px;font-size:.78rem;font-weight:700}
.pill.on{background:rgba(52,211,153,.16);color:#6ee7b7}
.pill.off{background:rgba(148,163,184,.14);color:#cbd5e1}
.tabs{display:flex;flex-wrap:wrap;gap:8px;margin:8px 0 14px}
.tabs button{margin:0;background:transparent;border:1px solid var(--line);color:#cbd5e1}
.tabs button[aria-selected=true]{background:#3b82f6;color:#fff;border-color:#3b82f6}
.copy-row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.copy-row code,.prompt-text{flex:1 1 14rem;min-width:0;padding:12px;border-radius:12px;background:#0b1220;border:1px solid var(--line);color:#dbeafe;white-space:pre-wrap;word-break:break-word}
details.setup,details.manual{margin-top:16px;border-top:1px solid var(--line);padding-top:12px}
details summary{cursor:pointer;color:#93c5fd}
.trust{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:0 0 14px}
.trust form{display:flex;gap:6px;align-items:center;flex-wrap:wrap}
.brand-switch{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 14px}
.brand-switch a{display:inline-flex;align-items:center;min-height:44px;padding:8px 12px;border-radius:999px;border:1px solid var(--line);color:#dbeafe;text-decoration:none}
.brand-switch a[aria-current=page]{background:#3b82f6;color:#fff;border-color:#3b82f6}
.brand-badge{display:inline-flex;align-items:center;padding:4px 10px;border-radius:999px;background:rgba(59,130,246,.18);color:#dbeafe;font-weight:700}
.quiet-foot{margin-top:28px;padding-top:12px;border-top:1px solid var(--line);color:var(--muted);font-size:.85rem}
.quiet-foot a{color:#94a3b8}
.install-steps{margin:8px 0 14px;padding-left:1.2rem}
.install-steps li{margin:0 0 8px}
.queue-actions{display:flex;flex-wrap:wrap;gap:8px}
.thumb{width:100%;max-height:180px;object-fit:cover;border-radius:12px;margin:8px 0}
table{width:100%;border-collapse:collapse;margin:12px 0}
th,td{border-bottom:1px solid var(--line);padding:8px;text-align:left;vertical-align:top}
.welcome-steps{display:grid;gap:10px;margin:18px 0}
.welcome-steps div{padding:12px 14px;border:1px solid var(--line);border-radius:14px;background:rgba(15,23,42,.65)}
@media (max-width:800px){
  .steps,.grid{grid-template-columns:1fr}
  .top{align-items:flex-start}
  .nav{width:100%}
  .nav a,.nav button{padding:8px 8px;font-size:.92rem}
  main.card{margin:4vh auto;padding:24px 18px}
  .btn.big{max-width:none}
  .steps{grid-template-columns:1fr}
}
`;

function brandLockup(href = "https://postpath.dev/") {
  return `<a class="brand" href="${esc(href)}"><img src="/assets/postpath-mark.svg" width="32" height="32" alt="" /><span class="brand-copy"><strong>Post<span>Path</span></strong><em>by 1stStep.ai</em></span></a>`;
}

export function htmlShell(title, body, { wide = false } = {}) {
  const main = wide ? `<div class="wrap">${body}</div>` : `<main class="card">${body}</main>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)}</title><link rel="icon" href="/assets/postpath-mark.svg" type="image/svg+xml"><style>${STYLE}</style></head><body><div class="bg" aria-hidden="true"></div>${main}</body></html>`;
}

function callbackShell(title, body) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)}</title><style>${STYLE}</style></head><body><div class="bg" aria-hidden="true"></div><main class="card"><p class="brand"><strong>Post<span>Path</span></strong></p>${body}</main></body></html>`;
}

export function messagePage({ title, heading, body, actionHref = "/", actionLabel = "Back to PostPath", extra = "" } = {}) {
  return htmlShell(
    title || heading || "PostPath",
    `${brandLockup("/")}
<h1>${esc(heading || title || "PostPath")}</h1>
<p>${esc(body || "")}</p>
${extra}
<p><a class="btn yes big" href="${esc(actionHref)}">${esc(actionLabel)}</a></p>`,
  );
}

export function oauthResultPage({ ok = true, heading, body } = {}) {
  return callbackShell(
    heading || (ok ? "Connected" : "Connection problem"),
    `<h1>${esc(heading || (ok ? "Connected" : "Connection problem"))}</h1>
<p>${esc(body || "")}</p>
<p><a class="btn yes big" href="/">Continue to Workspace</a></p>`,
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

function connectionFor(connections, platform) {
  return (connections || []).find((row) => row.platform === platform && (!row.status || row.status === "connected"));
}

function liveNetworkState(connections) {
  const facebook = connectionFor(connections, "facebook");
  const instagram = connectionFor(connections, "instagram");
  const youtube = connectionFor(connections, "youtube");
  return {
    facebook,
    instagram,
    youtube,
    metaConnected: Boolean(facebook || instagram),
    youtubeConnected: Boolean(youtube),
    any: Boolean(facebook || instagram || youtube),
  };
}

function promptCard(id, label, text) {
  return `<article class="prompt-card">
<strong>${esc(label)}</strong>
<p class="prompt-text" id="${esc(id)}">${esc(text)}</p>
<p><button type="button" class="btn yes copy-btn" data-copy-target="${esc(id)}">Copy</button></p>
</article>`;
}

function guideBlocks() {
  return `<section class="panel" id="guide">
<h2>Beginner guide</h2>
<p>Three short steps. You do not need any technical setup.</p>
<div class="welcome-steps">
<div><strong>1. Sign in and connect Facebook, Instagram, or YouTube.</strong><p class="note">Use the Connect buttons. PostPath never asks for your social passwords.</p></div>
<div><strong>2. Paste one link into your AI app.</strong><p class="note">Copy the PostPath link, open Connectors in Grok Bot, Claude, Cursor, or ChatGPT, and paste it. Sign in with the same Google account or email you used here.</p></div>
<div><strong>3. Paste this prompt into your AI and approve your first post.</strong><p class="note">Your AI writes a draft. Nothing goes live until you tap Approve.</p></div>
</div>
${promptCard("starter-prompt", "Starter Setup Prompt", STARTER_SETUP_PROMPT)}
<div class="grid">
${EVERYDAY_PROMPTS.map((row) => promptCard(`prompt-${row.id}`, row.label, row.text)).join("")}
</div>
<p class="note">${esc(LIVE_NETWORKS_NOTE)} ${esc(ROADMAP_NOTE)}</p>
</section>`;
}

export function beginnerGuidePage({ signedIn = false } = {}) {
  return htmlShell(
    "PostPath beginner guide",
    `${brandLockup(signedIn ? "/" : "https://postpath.dev/")}
<p class="plan">${signedIn ? "Signed in" : "Quick start"}</p>
<h1>How to use PostPath</h1>
<p class="lede">Ask AI to write a post. You tap Approve. Facebook, Instagram, and YouTube are live today.</p>
${guideBlocks()}
<p><a class="btn yes" href="${signedIn ? "/" : "https://mcp.postpath.dev/workspace"}">${signedIn ? "Back to workspace" : "Sign in to PostPath"}</a>
<a class="btn no" href="https://postpath.dev/guide">Open the public guide</a></p>
<script src="/workspace.js"></script>`,
    { wide: true },
  );
}

function formatWhen(value) {
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return "";
  return `${at.toLocaleString("en-US", { timeZone: "UTC", dateStyle: "medium", timeStyle: "short" })} UTC`;
}

function workspaceNav(tab, { userEmail = "", showSettings = false } = {}) {
  const items = [
    ["start", "/", "Get Started"],
    ["socials", "/?tab=socials", "Socials"],
    ["ai", "/?tab=ai", "Connect AI"],
    ["queue", "/owner", "Approval Queue"],
    ["billing", "/?tab=billing", "Billing"],
    ...(showSettings ? [["settings", "/?tab=settings", "Email alerts"]] : []),
  ];
  return `<nav class="nav" aria-label="Workspace">
${items.map(([id, href, label]) => `<a href="${href}"${tab === id ? ' aria-current="page"' : ""}>${label}</a>`).join("")}
<a href="/guide">Guide</a>
${userEmail ? `<span class="account" title="Signed in as">${esc(userEmail)}</span>` : ""}
<form method="post" action="/workspace/logout" style="display:inline"><button class="signout" type="submit">Sign out</button></form>
</nav>`;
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
    return `<li class="step ${state}"><strong>${step.done ? '<span class="check">✓</span>' : `${step.id}. `}${esc(step.title)}</strong><span>${step.done ? "Done" : active === step.id ? "You are here" : "Next"}</span></li>`;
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

function upgradeHref(trial) {
  const plan = String(trial?.plan || "free").toLowerCase();
  if (plan === "scale") return "/?tab=billing";
  if (plan === "agency" || plan === "growth") return "/billing/checkout?tier=agency";
  if (plan === "pro" || plan === "starter" || plan === "trial") return "/billing/checkout?tier=growth";
  return "/billing/checkout?tier=starter";
}

function brandSwitcher(profiles, selected) {
  if (!profiles?.length) return "";
  return `<nav class="brand-switch" aria-label="Brands">
${profiles
  .map((profile) => {
    const current = selected?.id === profile.id;
    return `<a href="/?tab=socials&brand=${encodeURIComponent(profile.id)}"${current ? ' aria-current="page"' : ""}>${esc(brandName(profile))}</a>`;
  })
  .join("")}
</nav>`;
}

function addBrandPanel({ profiles, trial, subscribed = false, brandLimitHit = false } = {}) {
  const count = (profiles || []).length;
  const limit = brandLimit(trial);
  const atCap = count >= limit;
  if (!count) {
    return `<form method="post" action="/workspace/brand">
<label>What's your brand or business name? <input name="name" type="text" autocomplete="organization" required maxlength="80" placeholder="Northside Coffee" /></label>
<label>Short description or voice note (optional) <textarea name="voice" maxlength="280" rows="3" placeholder="Warm, local, and short."></textarea></label>
<p><button class="btn yes big" type="submit">Create Brand</button></p>
</form>`;
  }
  if (atCap || brandLimitHit) {
    const canUpgrade = planLabel(trial) !== "Agency";
    return `<div class="panel" id="add-brand">
<p>This workspace is using ${count} of ${limit} brand${limit === 1 ? "" : "s"} on the ${esc(planLabel(trial))} plan.</p>
${canUpgrade ? `<p><a class="btn yes" href="${esc(upgradeHref(trial))}">Upgrade to add another brand</a></p>` : `<p class="note">Agency is the highest plan. Manage billing if you need a custom brand count.</p>`}
${subscribed && canUpgrade ? `<p><a class="btn no" href="/billing/portal">Manage billing</a></p>` : ""}
</div>`;
  }
  return `<details class="setup" id="add-brand">
<summary>+ Add brand</summary>
<form method="post" action="/workspace/brand">
<label>Brand or business name <input name="name" type="text" autocomplete="organization" required maxlength="80" placeholder="Harbor Fitness" /></label>
<label>Short description or voice note (optional) <textarea name="voice" maxlength="280" rows="3" placeholder="Friendly coach, plain language."></textarea></label>
<p><button class="btn yes" type="submit">Add brand</button></p>
</form>
</details>`;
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
<p><button class="btn no" type="submit">Disconnect ${esc(label)}</button></p>
</form>`;
}

function socialCards(connections, { setupBlocked = false, brand = null, brandCount = 1 } = {}) {
  const scoped = brand ? (connections || []).filter((row) => !row.profile_id || row.profile_id === brand.id) : connections;
  const state = liveNetworkState(scoped);
  const name = brandName(brand);
  const brandQuery = brand?.id ? `&brand=${encodeURIComponent(brand.id)}` : "";
  const metaStatus = state.metaConnected ? "Connected" : "Not connected";
  const ytStatus = state.youtubeConnected ? "Connected" : "Not connected";
  const metaDetail = [state.facebook?.account_label && `Facebook: ${state.facebook.account_label}`, state.instagram?.account_label && `Instagram: ${state.instagram.account_label}`]
    .filter(Boolean)
    .join(" · ");
  const metaAction = state.metaConnected ? "Reconnect Facebook &amp; Instagram" : "Connect Facebook &amp; Instagram";
  const ytAction = state.youtubeConnected ? "Reconnect YouTube" : "Connect YouTube";
  return `<div class="grid">
<article class="connect-card">
<div class="pill ${state.metaConnected ? "on" : "off"}">${metaStatus}</div>
<h2>Facebook &amp; Instagram</h2>
<p><span class="brand-badge">${esc(name)}</span></p>
<p>${esc(metaDetail || `Connect the Facebook Page and Instagram account for ${name}.`)}</p>
<p><a class="btn yes" href="/connect/start?provider=meta${brandQuery}"${connectConfirmAttrs({ brandCount, brand, platform: "Facebook & Instagram" })}>${metaAction} to ${esc(name)}</a></p>
${state.metaConnected && brand ? disconnectForm({ brand, platform: "facebook", label: "Facebook & Instagram" }) : ""}
</article>
<article class="connect-card">
<div class="pill ${state.youtubeConnected ? "on" : "off"}">${ytStatus}</div>
<h2>YouTube</h2>
<p><span class="brand-badge">${esc(name)}</span></p>
<p>${esc(state.youtube?.account_label || `Connect the YouTube channel for ${name}.`)}</p>
<p><a class="btn yes" href="/connect/start?provider=youtube${brandQuery}"${connectConfirmAttrs({ brandCount, brand, platform: "YouTube" })}>${ytAction} to ${esc(name)}</a></p>
${state.youtubeConnected && brand ? disconnectForm({ brand, platform: "youtube", label: "YouTube" }) : ""}
</article>
</div>
<p class="note">${esc(LIVE_NETWORKS_NOTE)} ${esc(ROADMAP_NOTE)}</p>
${setupBlocked ? `<p class="error">PostPath isn't finished setting up connections yet. Try again later.</p>` : ""}`;
}

function aiPanel(mcpUrl) {
  const url = mcpUrl || "https://mcp.postpath.dev/mcp";
  const signIn = "Sign in with the same Google account or email you used here. No API keys needed.";
  return `<section class="panel" id="connect-ai">
<h2>Connect your AI assistant</h2>
<p>Pick the app you already use. Copy the PostPath link, paste it in that app, then copy the starter prompt.</p>
<div class="copy-row"><code id="mcp-url">${esc(url)}</code><button type="button" class="btn yes copy-btn" data-copy-target="mcp-url">Copy Link</button></div>
<p><button type="button" class="btn yes copy-btn" data-copy-target="starter-prompt-ai">Copy Starter Prompt</button></p>
<p class="prompt-text" id="starter-prompt-ai">${esc(STARTER_SETUP_PROMPT)}</p>
<div class="tabs" role="tablist">
<button type="button" data-client-tab="grok" aria-selected="true">Grok Bot</button>
<button type="button" data-client-tab="claude" aria-selected="false">Claude</button>
<button type="button" data-client-tab="chatgpt" aria-selected="false">ChatGPT</button>
<button type="button" data-client-tab="cursor" aria-selected="false">Cursor</button>
</div>
<div data-client-panel="grok"><ol class="install-steps"><li>Open Grok Bot and go to Connectors.</li><li>Paste the PostPath link you copied.</li><li>${esc(signIn)}</li></ol></div>
<div data-client-panel="claude" hidden><ol class="install-steps"><li>Open Claude and go to Connectors.</li><li>Paste the PostPath link you copied.</li><li>${esc(signIn)}</li></ol></div>
<div data-client-panel="chatgpt" hidden><ol class="install-steps"><li>Open ChatGPT and go to Connectors.</li><li>Paste the PostPath link you copied.</li><li>${esc(signIn)}</li></ol></div>
<div data-client-panel="cursor" hidden><ol class="install-steps"><li>Open Cursor and go to Connectors.</li><li>Paste the PostPath link you copied.</li><li>${esc(signIn)}</li></ol></div>
<details class="manual"><summary>Need manual JSON or CLI setup?</summary>
<p class="note">Most people only need the copy buttons. If your AI asks for a config file, paste this:</p>
<pre class="prompt-text" id="mcp-json">{ "mcpServers": { "postpath": { "url": "${esc(url)}" } } }</pre>
<p><button type="button" class="btn no copy-btn" data-copy-target="mcp-json">Copy JSON</button></p>
</details>
</section>`;
}

function queueCards(items, profiles) {
  const names = new Map((profiles || []).map((profile) => [profile.id, profile.name || profile.id]));
  if (!items?.length) {
    return `<div class="panel">
<p>Your AI drafts posts and puts them here. Nothing goes live until you click Approve.</p>
${promptCard("starter-prompt-queue", "Copy starter prompt", "Draft a short post for my brand and save it to PostPath for my approval")}
</div>`;
  }
  const cards = items
    .map((item, index) => {
      const brand = names.get(item.profile_id) || item.profile_id || "Brand";
      const approveHref = item.approval_url || "/owner";
      const platform = networkName(item.platform) || item.platform || "Post";
      return `<article class="queue-card">
<input type="hidden" name="kind_${index}" value="${esc(item.kind)}" />
<input type="hidden" name="id_${index}" value="${esc(item.id)}" />
<input type="hidden" name="hash_${index}" value="${esc(item.content_hash)}" />
<p><span class="brand-badge">${esc(brand)}</span> <span class="pill off">${esc(platform)}</span></p>
<p>${esc(item.title || "")}</p>
${item.kind === "post" ? `<div class="queue-actions"><a class="btn yes" href="${esc(approveHref)}">Review &amp; approve for ${esc(brand)}</a></div>` : `<p class="note">Account change waiting for your review.</p><p><a class="btn yes" href="/owner">Review</a></p>`}
</article>`;
    })
    .join("");
  return `<p>Your AI drafts posts and puts them here. Nothing goes live until you click Approve.</p>
<form method="post" action="/owner/approve-all">
<input type="hidden" name="item_count" value="${items.length}" />
<div class="grid">${cards}</div>
<p><button class="btn no" type="submit">Approve all &amp; publish</button></p>
<p class="note">Each card names the brand. Check the brand before you approve.</p>
</form>`;
}

function trustControls(profiles) {
  const rows = (profiles || [])
    .map((profile) => {
      const mode = profile.trust_mode === "review" || !profile.trust_mode ? "review" : "auto_post";
      const name = brandName(profile);
      const autoConfirm =
        mode === "auto_post"
          ? ""
          : ` data-confirm="${esc(`Warning: turning on Auto-post lets your AI publish to ${name} without waiting for your click.`)}"`;
      return `<form method="post" action="/owner/trust">
<input type="hidden" name="profile_id" value="${esc(profile.id)}" />
<span>${esc(name)}</span>
<button class="${mode === "review" ? "yes" : "no"}" name="mode" value="review">Review</button>
<button class="${mode === "auto_post" ? "yes" : "no"}" name="mode" value="auto_post"${autoConfirm}>Auto-post</button>
</form>`;
    })
    .join("");
  return rows
    ? `<div class="trust"><strong>Trust</strong>${rows}</div><p class="note">Auto-post lets a connected assistant publish for that brand with its normal draft permission. Review still needs your approval on this page. Assistants cannot change this setting.</p>`
    : "";
}

function billingPanel(trial, { subscribed = false } = {}) {
  const plan = planLabel(trial);
  const onAgency = plan === "Agency";
  const actions = onAgency
    ? subscribed
      ? `<a class="btn yes" href="/billing/portal">Manage billing</a>`
      : `<p class="note">You are on the Agency plan.</p>`
    : subscribed
      ? `<a class="btn yes" href="/billing/portal">Manage billing</a>`
      : `<a class="btn yes" href="/billing/checkout?tier=starter">Upgrade to Starter</a>
<a class="btn no" href="/billing/checkout?tier=growth">Upgrade to Growth</a>
<a class="btn no" href="/billing/checkout?tier=agency">Upgrade to Agency</a>`;
  return `<section class="panel">
<h2>Billing</h2>
<p>You are on the <strong>${esc(plan)}</strong> plan.</p>
<p class="note">Free is $0. Starter is $29/mo. Growth is $89/mo. Agency is $199/mo. Brand Command Center is an optional +$29/mo add-on.</p>
<p>
${actions}
</p>
</section>`;
}

function settingsPanel(notifications, saved) {
  if (!notifications) {
    return `<section class="panel"><h1>Email alerts</h1><p>Email alerts need an email address on this workspace. Sign out, then sign in with Google or an email link.</p></section>`;
  }
  return `<section class="panel">
<h1>Email alerts</h1>
<p>We send these to <strong>${esc(notifications.email)}</strong>, whichever AI app wrote the post.</p>
${saved ? `<p class="ok" role="status">Saved.</p>` : ""}
<form method="post" action="/workspace/notifications">
${NOTIFICATION_PREFS.map(({ key, label }) => `<label class="check-row"><input type="checkbox" name="${key}" value="1"${notifications.prefs[key] ? " checked" : ""} /> ${esc(label)}</label>`).join("")}
<p><button class="btn yes" type="submit">Save</button></p>
</form>
</section>`;
}

function historyRow(post, { brand, connected }) {
  const network = networkName(post.platform);
  const publishButton = (label) =>
    `<form method="post" action="/owner/publish"><input type="hidden" name="post_id" value="${esc(post.id)}" /><button class="btn yes" type="submit">${label} to ${esc(brand)}</button></form>`;
  const reconnect = `<a class="btn yes" href="/?tab=socials">Reconnect ${esc(network)}</a>`;
  const retry = (label) => (connected ? publishButton(label) : reconnect);
  let status = "";
  let action = "";
  if (post.status === "published") {
    status = "Published";
    if (/^https:\/\//i.test(post.published_url || "")) action = `<a href="${esc(post.published_url)}" rel="noopener" target="_blank">View post</a>`;
  } else if (post.status === "handed_off") {
    status = `Sent to ${network} as a draft. Finish it in the ${network} app.`;
  } else if (post.status === "publishing") {
    status = "Sending now";
  } else if (post.status === "scheduled") {
    status = post.scheduled_at && Date.parse(post.scheduled_at) <= Date.now() ? "Sending now" : `Scheduled for ${formatWhen(post.scheduled_at)}`;
  } else if (post.status === "failed") {
    status = `Did not publish. ${plainReason(post)}`;
    action = retry("Try again");
  } else if (post.status === "on_hold") {
    status = `On hold until ${network} is reconnected.`;
    action = retry("Publish now");
  } else if (post.status === "delivery_uncertain") {
    status = `We could not confirm it went out. Check ${network} before sending it again.`;
  } else {
    status = "Approved, not sent yet.";
    action = retry("Publish now");
  }
  return `<li><strong>${esc(brand)} · ${esc(network)}</strong><br>${esc(post.caption || post.title || post.description || "")}<br><span class="note">${esc(status)}</span> ${action}</li>`;
}

function postHistory({ posts, pendingItems, profiles, connections }) {
  const pending = new Set((pendingItems || []).map((item) => item.id));
  const rows = (posts || [])
    .filter((post) => !post.sample_only && !pending.has(post.id))
    .filter((post) => post.status !== "draft" || post.approval?.status === "approved")
    .slice(0, 15)
    .map((post) =>
      historyRow(post, {
        brand: (profiles || []).find((profile) => profile.id === post.profile_id)?.name || post.profile_id,
        connected: (connections || []).some(
          (row) => row.profile_id === post.profile_id && row.platform === post.platform && (!row.status || row.status === "connected"),
        ),
      }),
    )
    .join("");
  return rows ? `<section class="panel"><h2>Your posts</h2><ul class="history">${rows}</ul></section>` : "";
}

function developerPanel({ mcpUrl, tenantId, profiles }) {
  return `<details class="setup" open>
<summary>Advanced / Developer</summary>
<p class="note">These details are for setup help. Everyday posting does not need them.</p>
<p>PostPath link: <code>${esc(mcpUrl || "https://mcp.postpath.dev/mcp")}</code></p>
${tenantId ? `<p>Workspace: <code>${esc(tenantId)}</code></p>` : ""}
<p>Brands: ${esc((profiles || []).map((profile) => profile.name || profile.id).join(", ") || "None yet")}</p>
<details class="manual"><summary>Need manual JSON or CLI setup?</summary>
<pre class="prompt-text">{ "mcpServers": { "postpath": { "url": "${esc(mcpUrl || "https://mcp.postpath.dev/mcp")}" } } }</pre>
</details>
</details>`;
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
  saved = false,
  selectedBrandId = "",
  brandLimitHit = false,
} = {}) {
  const brand = selectedBrand(profiles, selectedBrandId);
  const brandCount = (profiles || []).length;
  const live = liveNetworkState(brand ? (connections || []).filter((row) => !row.profile_id || row.profile_id === brand.id) : connections);
  const socialsDone = live.any;
  const hasDraft = (pendingItems || []).some((item) => item.kind === "post") || (posts || []).some((post) => !post.sample_only && post.status === "draft");
  const approveDone = (posts || []).some((post) => !post.sample_only && ["approved", "scheduled", "published"].includes(post.status));
  const aiDone = socialsDone && (hasDraft || approveDone);
  const active = !profiles.length || !socialsDone ? 1 : !aiDone ? 2 : 3;
  const currentTab = ["start", "socials", "ai", "queue", "billing", "developer", "guide", "settings"].includes(tab) ? tab : "start";
  const connectMeta = brand
    ? `<a class="btn yes big" href="/connect/start?provider=meta&brand=${encodeURIComponent(brand.id)}"${connectConfirmAttrs({ brandCount, brand, platform: "Facebook & Instagram" })}>Connect Facebook &amp; Instagram to ${esc(brandName(brand))}</a>`
    : `<a class="btn yes big" href="/connect/start?provider=meta">Connect Facebook &amp; Instagram</a>`;

  let spotlight = "";
  if (!profiles.length) {
    spotlight = `<section class="spotlight"><p class="note">Step 1 of 3</p><h2>Create your first brand</h2><p>Tell PostPath the business name this workspace is for. Then you can connect Facebook, Instagram, or YouTube.</p>${addBrandPanel({ profiles, trial, subscribed })}</section>`;
  } else if (!socialsDone) {
    spotlight = `<section class="spotlight"><p class="note">Step 1 of 3</p><h2>Connect your socials</h2><p>Connect Facebook, Instagram, or YouTube for <strong>${esc(brandName(brand))}</strong>. After you sign in, PostPath finds the Pages and channels you manage.</p><p>${connectMeta}</p></section>`;
  } else if (!aiDone) {
    spotlight = `<section class="spotlight"><p class="note">Step 2 of 3</p><h2>Connect your AI</h2><p>Copy the PostPath link into Grok Bot, Claude, Cursor, or ChatGPT. Then paste the starter prompt.</p><p><a class="btn yes big" href="/?tab=ai">Copy Link</a></p></section>`;
  } else {
    spotlight = `<section class="spotlight"><p class="note">Step 3 of 3</p><h2>Approve your first post</h2><p>Your AI drafts posts and puts them in the Approval Queue. Nothing goes live until you click Approve.</p><p><a class="btn yes big" href="/owner">Open Approval Queue</a></p></section>`;
  }

  let body = "";
  if (currentTab === "socials") {
    body = `<section class="panel"><h1>Socials</h1><p>Connect the accounts this brand posts to.</p>${brandSwitcher(profiles, brand)}${brand ? `<p>Current brand: <span class="brand-badge">${esc(brandName(brand))}</span></p>` : ""}${addBrandPanel({ profiles, trial, subscribed, brandLimitHit })}${brand ? socialCards(connections, { setupBlocked, brand, brandCount }) : ""}</section>`;
  } else if (currentTab === "ai") {
    body = aiPanel(mcpUrl);
  } else if (currentTab === "queue") {
    body = `<section class="panel"><h1>Pending approvals</h1>${error ? `<p class="error">${esc(error)}</p>` : ""}${trustControls(profiles)}${queueCards(pendingItems, profiles)}<details class="setup"><summary>Setup</summary><p>Connect Facebook, Instagram, or YouTube, then approve posts here. Assistants cannot approve, raise trust, or publish without you.</p><p><a class="btn yes" href="/?tab=socials">Connect socials</a></p></details></section>${postHistory({ posts, pendingItems, profiles, connections })}`;
  } else if (currentTab === "billing") {
    body = billingPanel(trial, { subscribed });
  } else if (currentTab === "settings") {
    body = settingsPanel(notifications, saved);
  } else if (currentTab === "developer") {
    body = developerPanel({ mcpUrl, tenantId, profiles });
  } else if (currentTab === "guide") {
    body = guideBlocks();
  } else {
    body = `${progressBar({ socialsDone, aiDone, approveDone, active })}
${spotlight}
${profiles.length ? socialCards(connections, { setupBlocked, brand, brandCount }) : ""}
${profiles.length ? addBrandPanel({ profiles, trial, subscribed, brandLimitHit }) : ""}
${guideBlocks()}`;
  }

  return htmlShell(
    "PostPath workspace",
    `<header class="top">${brandLockup("/")}<span class="plan">${esc(planLabel(trial))}</span>${workspaceNav(currentTab, { userEmail, showSettings: Boolean(userEmail || notifications) })}</header>
${upgraded ? `<section class="panel"><h1>You're upgraded</h1><p>Your plan is ready. Continue setup to connect socials and approve your first post.</p><p><a class="btn yes" href="/">Continue setup</a></p></section>` : ""}
${error && currentTab !== "queue" ? `<p class="error">${esc(error)}</p>` : ""}
${body}
<p class="quiet-foot"><a href="/?tab=developer">Developer details</a></p>
<script src="/workspace.js"></script>`,
    { wide: true },
  );
}

export function workspaceSignInPage({
  next = "/workspace",
  error = "",
  allowPublicSignup = false,
  googleEnabled = false,
  mailEnabled = false,
} = {}) {
  const safeNext = workspaceReturnPath(next);
  const google = googleEnabled
    ? `<a class="btn google" href="/auth/google?next=${encodeURIComponent(safeNext)}">Continue with Google</a>`
    : `<p class="note">Google sign-in is not configured on this server yet.</p>`;
  const mailHelp = mailEnabled
    ? `<p class="note">We’ll email a one-time sign-in link. It expires in 15 minutes.</p>`
    : `<p class="note">Email sign-in is not available on this server yet. Use Continue with Google, or ask the operator to configure mail delivery.</p>`;
  const waitlist = allowPublicSignup
    ? `<p class="note">New accounts are created automatically after you verify your email.</p>`
    : `<p class="note">Public signups open soon — join the waitlist at <a href="https://postpath.dev/#waitlist">postpath.dev</a>.</p>`;
  return htmlShell(
    "Sign in to PostPath",
    `${brandLockup()}
<h1>Sign in to PostPath</h1>
<p>Ask AI to write a post. You tap Approve. Facebook, Instagram, and YouTube are live today.</p>
<div class="welcome-steps">
<div><strong>1. Sign in</strong><p class="note">Use the same Google account or email you will use in your AI app.</p></div>
<div><strong>2. Connect Facebook, Instagram, or YouTube</strong></div>
<div><strong>3. Copy one prompt into your AI and approve the draft</strong></div>
</div>
${error ? `<p class="error">${esc(error)}</p>` : ""}
<div class="stack">${google}</div>
<div class="divider">or email</div>
<form method="post" action="/auth/email">
<input type="hidden" name="next" value="${esc(safeNext)}" />
<label>Email <input name="email" type="email" autocomplete="email" required /></label>
<p><button class="yes" type="submit">Email me a sign-in link</button></p>
</form>
${mailHelp}
${waitlist}
<p class="note"><a href="/guide">Read the beginner guide</a></p>`,
  );
}

export function sandboxSignInPage({ error = "" } = {}) {
  return htmlShell(
    "Reviewer sandbox",
    `${brandLockup()}
<h1>Reviewer sandbox</h1>
<p>This isolated workspace is only for Meta and Google reviewers.</p>
${error ? `<p class="error">${esc(error)}</p>` : ""}
<form method="post" action="/sandbox">
<label>Sandbox token <input type="password" name="sandbox_token" required autocomplete="off" /></label>
<p><button class="yes" type="submit">Open reviewer sandbox</button></p>
</form>`,
  );
}

export function legacyPinSignInPage({ next = "/workspace", error = "" } = {}) {
  const safeNext = workspaceReturnPath(next);
  return htmlShell(
    "Legacy workspace sign-in",
    `${brandLockup()}
<h1>Legacy workspace sign-in</h1>
<p>Use this only if you still have a workspace PIN from an earlier PostPath invite.</p>
${error ? `<p class="error">${esc(error)}</p>` : ""}
<form method="post" action="/workspace/session">
<input type="hidden" name="next" value="${esc(safeNext)}" />
<label>Workspace id <input name="tenant_id" placeholder="owner" /></label>
<label>PIN <input type="password" name="pin" required /></label>
<p><button class="yes" type="submit">Open workspace</button></p>
</form>`,
  );
}

export function magicLinkSentPage({ mailEnabled = false } = {}) {
  const detail = mailEnabled
    ? "If that email can sign in, a one-time link is on the way. It expires in 15 minutes."
    : "Email delivery is not configured, so no message was sent. Use Continue with Google, or ask the operator to configure mail delivery.";
  return htmlShell(
    "Check your email",
    `${brandLockup()}<h1>Check your email</h1><p>${esc(detail)}</p><p><a class="btn yes" href="/workspace">Back to sign in</a></p>`,
  );
}

function ownerGateFields({ pinRequired, ownerSignedIn, needsOwnerConfirm }) {
  if (ownerSignedIn) return "";
  if (pinRequired) return `<label>Owner PIN <input type="password" name="owner_pin" required /></label>`;
  if (needsOwnerConfirm) {
    return `<label class="card"><input type="checkbox" name="owner_confirm" value="1" required /> I am the PostPath owner on this browser</label>`;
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
    `${brandLockup("/")}
<h1>Connect your AI</h1>
<p><strong>${esc(client.client_name || "Your AI app")}</strong> wants to connect to PostPath.</p>
<p>It can draft posts and save them for you. It cannot publish anything until you tap Approve.</p>
<p class="note">After you decide, PostPath will return to <strong>${esc(redirectHost || "the app you started from")}</strong>.</p>
<form method="post" action="/oauth/authorize/decision">
<input type="hidden" name="consent_id" value="${esc(consent.id)}" />
${hiddenScopes}
${sessionAuthenticated ? `<p>This browser is signed in to PostPath. Approve this connection to continue.</p>` : pinRequired ? `<label>Owner PIN <input type="password" name="owner_pin" required /></label>` : `<p>Approving lets the assistant draft. Publishing still waits for your approval unless you later turn on Auto-post for a brand.</p>`}
<p><button class="yes big" name="decision" value="approve">Approve</button><button class="no big" name="decision" value="deny">Cancel</button></p>
</form>`,
  );
}

export function ownerSignInPage({ pinRequired = false, next = "/", csrf = "", error = "" } = {}) {
  const safeNext = safeOwnerReturnPath(next);
  return htmlShell(
    "Owner sign-in",
    `${brandLockup("/")}
<h1>Confirm it's you</h1>
<p>This step stays in your browser. Your AI cannot approve posts or change who can publish.</p>
${error ? `<p class="error">${esc(error)}</p>` : ""}
<form method="post" action="/owner/session">
<input type="hidden" name="next" value="${esc(safeNext)}" />
<input type="hidden" name="csrf" value="${esc(csrf)}" />
${pinRequired ? `<label>Owner PIN <input type="password" name="owner_pin" required /></label>` : `<label><input type="checkbox" name="owner_confirm" value="1" required /> I am the PostPath owner on this browser</label>`}
<p><button class="yes" type="submit">Continue</button></p>
</form>`,
  );
}

export function ownerInboxPage({
  profiles = [],
  items = [],
  pinRequired = false,
  ownerSignedIn = false,
  needsOwnerConfirm = false,
  error = "",
  connections = [],
  trial = null,
  mcpUrl = "",
  tenantId = "",
} = {}) {
  void pinRequired;
  void ownerSignedIn;
  void needsOwnerConfirm;
  return workspacePage({
    tab: "queue",
    profiles,
    items,
    pendingItems: items,
    connections,
    trial,
    mcpUrl,
    tenantId,
    error,
  });
}

function approvalRemovedCard(post, token) {
  if (!post.approval_removed) return "";
  const diffs = (post.approval_diff || [])
    .map((row) => `<p>${esc(row.field)}: ${esc(row.from)} → ${esc(row.to)}</p>`)
    .join("");
  return `<div class="panel"><strong>This draft changed after you approved it</strong><p>${esc(post.approval_diff_summary || "A field changed after approval.")}</p>${diffs}<form method="post" action="/approve/${encodeURIComponent(token)}"><button class="yes" name="decision" value="approve">Approve again</button></form><form method="post" action="/posts/${esc(post.id)}/restore"><button class="no" type="submit">Restore approved version</button></form></div>`;
}

export function approvalPage({
  post,
  connections,
  pinRequired,
  token,
  error,
  ownerSignedIn = false,
  needsOwnerConfirm = false,
  profiles = [],
  pendingItems = [],
  privacyStatus = "",
  previews = [],
  publishingOn = true,
}) {
  const brand = (profiles || []).find((profile) => profile.id === post.profile_id);
  const later = Boolean(post.scheduled_at) && Date.parse(post.scheduled_at) > Date.now();
  const media = previews
    .map((item) =>
      item.type === "video"
        ? `<video class="thumb" src="${esc(item.url)}" controls preload="metadata"></video>`
        : item.type === "image"
          ? `<img class="thumb" src="${esc(item.url)}" alt="Image attached to this post" />`
          : `<p><a href="${esc(item.url)}" rel="noopener" target="_blank">Open the attached image or video</a></p>`,
    )
    .join("");
  const accounts = (connections || []).map((row) => `${esc(row.account_label || row.platform)}`).join(", ") || "No connected account for this brand yet.";
  return htmlShell(
    "Approve post",
    `${brandLockup("/")}
${trustControls(profiles)}
<p><a href="/owner">Back to Queue</a></p>
<h1>Review this post</h1>
<p>Nothing goes live until you tap Approve.</p>
${error ? `<p class="error">${esc(error)}</p>` : ""}
<div class="panel">
<p><span class="pill off">${esc(brand?.name || post.profile_id)}</span> <span class="pill off">${esc(networkName(post.platform))}</span></p>
<p>${esc(post.caption || post.description || post.title || "")}</p>
${media}
<p>Publish this post to <strong>${esc(brand?.name || post.profile_id)}</strong> on <strong>${esc(networkName(post.platform))}${accounts !== "No connected account for this brand yet." ? ` / ${accounts}` : ""}</strong>.</p>
<p class="note">Accounts: ${accounts}</p>
${post.platform === "youtube" ? `<p class="note">YouTube visibility: ${esc(privacyStatus || post.privacy_status || "private")}</p>` : ""}
<p class="note">${esc(later ? `Scheduled for ${formatWhen(post.scheduled_at)}` : "Goes out right after you approve")}</p>
${publishingOn || post.sample_only ? "" : `<p class="note">Publishing is currently off for ${esc(brand?.name || post.profile_id)}. Approving turns it on.</p>`}
</div>
${approvalRemovedCard(post, token)}
${post.sample_only ? `<p>Practice post. Approving still won't publish.</p>` : ""}
<form method="post" action="/approve/${encodeURIComponent(token)}">
${ownerSignedIn ? `<p>This browser is signed in as the PostPath owner.</p>` : pinRequired ? ownerGateFields({ pinRequired, ownerSignedIn, needsOwnerConfirm }) : needsOwnerConfirm ? ownerGateFields({ pinRequired, ownerSignedIn, needsOwnerConfirm }) : `<p>Confirm below as the owner.</p>`}
<p>
<button class="yes big" name="decision" value="approve">${post.sample_only ? "Approve (still won't publish)" : later ? `Approve &amp; Schedule to ${esc(brand?.name || post.profile_id)}` : `Approve &amp; Publish to ${esc(brand?.name || post.profile_id)}`}</button>
<button class="no big" name="decision" value="reject">Reject</button>
</p>
</form>
<p class="note">Need changes? Ask your AI to edit the draft, then review it again. Any edit asks for a new approval.</p>
<p><a class="btn no" href="/owner">Back to Queue</a></p>
<script src="/workspace.js"></script>`,
    { wide: true },
  );
}

export function connectPage({ discovery, profiles, pinRequired, ownerSignedIn = false, needsOwnerConfirm = false, setupMessage = "" }) {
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
  const profileOptions = [`<option value="unassigned">Unassigned</option>`]
    .concat((profiles || []).map((profile) => `<option value="${esc(profile.id)}">${esc(profile.name || profile.id)}</option>`))
    .join("");
  const rows = accounts
    .map((account, index) => {
      const suggested = account.suggested_profile_id || "unassigned";
      const idField = account.channel_id
        ? `<input type="hidden" name="channel_id_${index}" value="${esc(account.channel_id)}" />`
        : `<input type="hidden" name="page_id_${index}" value="${esc(account.page_id || "")}" />`;
      const platform = account.platform || (account.channel_id ? "youtube" : "facebook");
      const accountKey = account.account_id || account.page_id || account.channel_id || "";
      const rowKey = `${account.name} ${platform} ${accountKey}`;
      return `<tr data-account-row="${esc(rowKey)}">
<td>${account.avatar ? `<img src="${esc(account.avatar)}" alt="" width="32" height="32" />` : ""} ${esc(account.name)}</td>
<td>${esc(platform === "facebook" ? "Facebook" : platform === "instagram" ? "Instagram" : platform === "youtube" ? "YouTube" : platform)}</td>
<td><select name="profile_id_${index}"><option value="${esc(suggested)}" selected>${esc(suggested === "unassigned" ? "Unassigned" : suggested)}</option>${profileOptions}</select></td>
<td><input type="checkbox" name="pick_${index}" value="1" checked /></td>
<input type="hidden" name="platform_${index}" value="${esc(platform)}" />
<input type="hidden" name="instagram_id_${index}" value="${esc(account.instagram_id || "")}" />
${platform === "facebook" ? `<input type="hidden" name="facebook_${index}" value="1" />` : ""}
${platform === "instagram" ? `<input type="hidden" name="instagram_${index}" value="1" />` : ""}
${idField}
</tr>`;
    })
    .join("");
  const unresolved = discovery?.unresolved ? `<p>Some accounts changed. Review the new or missing accounts below.</p>` : "";
  const start =
    discovery?.status === "discovered" || discovery?.status === "linked"
      ? `${unresolved}<p><label>Search accounts <input id="account-filter" type="search" /></label></p>
<form method="post" action="/connect/${esc(discovery.id)}/link"${(profiles || []).length > 1 ? ` data-confirm="${esc("Check that each account is mapped to the right brand before saving.")}"` : ""}>
<table>
<thead><tr><th>Account</th><th>Platform</th><th>Brand</th><th>Include</th></tr></thead>
<tbody>${rows || `<tr><td colspan="4">No accounts were found.</td></tr>`}</tbody>
</table>
${ownerGateFields({ pinRequired, ownerSignedIn, needsOwnerConfirm })}
<p><button class="no" type="button" id="accept-matches">Accept all matches</button>
<button class="yes" type="submit">Save mapping</button></p></form>
<script src="/connect.js"></script>`
      : `<p>Connect Facebook, Instagram, or YouTube. One login lists every Page, Instagram account, or YouTube channel you can manage.</p>
<p><a class="btn yes" href="/connect/${esc(discovery.id)}/start?provider=meta">Connect Facebook &amp; Instagram</a>
<a class="btn yes" href="/connect/${esc(discovery.id)}/start?provider=youtube">Connect YouTube</a></p>
<p class="note">${esc(LIVE_NETWORKS_NOTE)} ${esc(ROADMAP_NOTE)}</p>`;
  return htmlShell("Connect socials", `${brandLockup("/")}<h1>Connect your socials</h1>${start}<p><a href="/">Back to workspace</a></p><script src="/workspace.js"></script>`, { wide: true });
}

export function billingSuccessPage() {
  return messagePage({
    title: "You're upgraded",
    heading: "You're upgraded",
    body: "Your plan is ready. Continue setup to connect Facebook, Instagram, or YouTube and approve your first post.",
    actionHref: "/",
    actionLabel: "Continue setup",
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
