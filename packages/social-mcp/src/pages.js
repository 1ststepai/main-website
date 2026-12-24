import { safeOwnerReturnPath, workspaceReturnPath } from "./ownerAuth.js";

function esc(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

const STYLE = `
:root{--midnight:#07080D;--panel:#10182B;--line:rgba(148,163,184,.18);--text:#F8FAFC;--muted:#94A3B8;--electric:#3B82F6;--cloud:#F8FAFC}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;background:#07080D;color:var(--text);font:16px/1.5 Inter,"Segoe UI",sans-serif}
.bg{position:fixed;inset:0;background:radial-gradient(ellipse 80% 55% at 15% -10%,rgba(59,130,246,.28),transparent 55%),radial-gradient(ellipse 60% 45% at 90% 10%,rgba(139,92,246,.18),transparent 50%),linear-gradient(165deg,#10182B 0%,#07080D 48%,#0b1220 100%);pointer-events:none}
main{position:relative;z-index:1;max-width:440px;margin:8vh auto;padding:32px 28px;border:1px solid var(--line);border-radius:18px;background:rgba(16,24,43,.92);box-shadow:0 24px 80px rgba(0,0,0,.38)}
.brand{display:flex;align-items:center;gap:10px;margin:0 0 18px;color:var(--text);text-decoration:none;font-weight:700}
.brand img{width:32px;height:32px;border-radius:8px}
.brand span{color:#93c5fd;font-weight:600}
h1{font-size:1.55rem;margin:0 0 8px;letter-spacing:-.02em} h2{font-size:1.05rem;margin:22px 0 8px}
p,li,label{color:#cbd5e1} a{color:#93c5fd}
label{display:block;margin:12px 0 6px;font-size:.92rem}
input[type=email],input[type=password],input[type=text],input[type=search],select{width:100%;margin-top:6px;padding:11px 12px;border-radius:12px;border:1px solid var(--line);background:#0b1220;color:var(--text)}
button,.btn{font:inherit;border-radius:999px;padding:11px 16px;border:0;cursor:pointer;margin:8px 8px 0 0;display:inline-flex;align-items:center;justify-content:center;text-decoration:none}
.yes,.btn.yes{background:#3b82f6;color:#eff6ff;font-weight:700} .no,.btn.no{background:transparent;color:#f8fafc;border:1px solid rgba(148,163,184,.4)}
.google{width:100%;background:#fff;color:#111827;font-weight:700;margin:8px 0 0}
.stack{display:grid;gap:10px;margin-top:8px}
.card{border:1px solid var(--line);border-radius:12px;padding:12px;margin:10px 0}
img,video{max-width:100%;border-radius:12px}
.trust{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:0 0 14px}
.trust form{display:flex;gap:6px;align-items:center}
details.setup{margin-top:22px;border-top:1px solid var(--line);padding-top:12px}
details.setup summary{cursor:pointer;color:#93c5fd}
.note{color:var(--muted);font-size:.92rem}
.error{color:#fecaca}
.divider{display:flex;align-items:center;gap:10px;margin:18px 0 8px;color:var(--muted);font-size:.85rem}
.divider:before,.divider:after{content:"";flex:1;height:1px;background:var(--line)}
`;

export function htmlShell(title, body) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)}</title><link rel="icon" href="/assets/postpath-mark.svg" type="image/svg+xml"><style>${STYLE}</style></head><body><div class="bg" aria-hidden="true"></div><main>${body}</main></body></html>`;
}

function brandLockup() {
  return `<a class="brand" href="https://postpath.dev/"><img src="/assets/postpath-mark.svg" width="32" height="32" alt="" /><strong>Post<span>Path</span></strong></a>`;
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
<p>Connect your socials, then let Claude, ChatGPT, Cursor, or Grok draft posts for you to approve.</p>
${error ? `<p class="error">${esc(error)}</p>` : ""}
<div class="stack">${google}</div>
<div class="divider">or email</div>
<form method="post" action="/auth/email">
<input type="hidden" name="next" value="${esc(safeNext)}" />
<label>Email <input name="email" type="email" autocomplete="email" required /></label>
<p><button class="yes" type="submit">Email me a sign-in link</button></p>
</form>
${mailHelp}
${waitlist}`,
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
    `${brandLockup()}<h1>Check your email</h1><p>${esc(detail)}</p><p><a href="/workspace">Back to sign in</a></p>`,
  );
}

export function consentPage(consent, client, { pinRequired = false, sessionAuthenticated = false } = {}) {
  const boxes = (consent.requested_scopes || [])
    .map((scope) => {
      const checked = scope !== "queue:approve" && scope !== "owner" ? " checked" : "";
      const note =
        scope === "queue:approve"
          ? " Optional. Auto-post is turned on from the owner page, and Review drafts still need owner approval."
          : "";
      return `<label class="card"><input type="checkbox" name="scope" value="${esc(scope)}"${checked} /> ${esc(scope)}${esc(note)}</label>`;
    })
    .join("");
  let redirectHost = "";
  try {
    redirectHost = new URL(consent.redirect_uri).host;
  } catch {
    redirectHost = "";
  }
  return htmlShell(
    "Approve PostPath access",
    `<h1>Approve this connection</h1>
<p><strong>${esc(client.client_name)}</strong> is asking to use PostPath.</p>
<p>After you decide, PostPath will return to <strong>${esc(redirectHost || "the registered app")}</strong>.</p>
<form method="post" action="/oauth/authorize/decision">
<input type="hidden" name="consent_id" value="${esc(consent.id)}" />
${sessionAuthenticated ? `<p>This browser is signed in to PostPath. Approve to connect this assistant.</p>` : pinRequired ? `<label>Owner PIN <input type="password" name="owner_pin" required /></label>` : `<p>No owner PIN is configured. Approving this connection lets the assistant draft. Publishing follows each brand's Review or Auto-post setting on the owner page.</p>`}
${boxes}
<p><button class="yes" name="decision" value="approve">Allow</button><button class="no" name="decision" value="deny">Deny</button></p>
</form>`,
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

export function ownerSignInPage({ pinRequired = false, next = "/", csrf = "", error = "" } = {}) {
  const safeNext = safeOwnerReturnPath(next);
  return htmlShell(
    "Owner sign-in",
    `<h1>Owner sign-in</h1>
<p>Confirm you are the PostPath owner on this browser. Assistants cannot complete this step or use an MCP access token here.</p>
${error ? `<p>${esc(error)}</p>` : ""}
<form method="post" action="/owner/session">
<input type="hidden" name="next" value="${esc(safeNext)}" />
<input type="hidden" name="csrf" value="${esc(csrf)}" />
${pinRequired ? `<label>Owner PIN <input type="password" name="owner_pin" required /></label>` : `<label class="card"><input type="checkbox" name="owner_confirm" value="1" required /> I am the PostPath owner on this browser</label>`}
<p><button class="yes" type="submit">Continue as owner</button></p>
</form>`,
  );
}

function trustControls(profiles, { pinRequired, ownerSignedIn, needsOwnerConfirm }) {
  const rows = (profiles || [])
    .map((profile) => {
      const mode = profile.trust_mode === "review" ? "review" : "auto_post";
      return `<form method="post" action="/owner/trust">
<input type="hidden" name="profile_id" value="${esc(profile.id)}" />
<span>${esc(profile.name || profile.id)}</span>
<button class="${mode === "review" ? "yes" : "no"}" name="mode" value="review">Review</button>
<button class="${mode === "auto_post" ? "yes" : "no"}" name="mode" value="auto_post">Auto-post</button>
${ownerGateFields({ pinRequired, ownerSignedIn, needsOwnerConfirm })}
</form>`;
    })
    .join("");
  return rows
    ? `<div class="trust"><strong>Trust</strong>${rows}</div><p>Auto-post lets a connected assistant publish for that brand with its normal draft permission. Review still needs your approval on this page. Assistants cannot change this setting.</p>`
    : "";
}

function inboxItemsHtml(items) {
  if (!items?.length) return `<p>No pending approvals.</p>`;
  return items
    .map((item, index) => {
      const label = item.kind === "account_action" ? "Account action" : "Post";
      return `<div class="card">
<input type="hidden" name="kind_${index}" value="${esc(item.kind)}" />
<input type="hidden" name="id_${index}" value="${esc(item.id)}" />
<input type="hidden" name="hash_${index}" value="${esc(item.content_hash)}" />
<strong>${esc(label)}</strong>
<p>${esc(item.profile_id)} · ${esc(item.platform || "")}</p>
<p>${esc(item.title || "")}</p>
${item.approval_url ? `<p><a href="${esc(item.approval_url)}">Open approval card</a></p>` : ""}
</div>`;
    })
    .join("");
}

function approveAllForm(items, gate) {
  if (!items?.length) return "";
  return `<form method="post" action="/owner/approve-all">
<input type="hidden" name="item_count" value="${items.length}" />
${inboxItemsHtml(items)}
${gate}
<p><button class="yes" type="submit">Approve all</button></p>
</form>`;
}

function setupDrawer() {
  return `<details class="setup"><summary>Setup</summary>
<p>Connect Meta or YouTube from the PostPath desk, then approve posts here. Assistants cannot approve, raise trust, or publish without you.</p>
<p><a class="btn yes" href="/">Open desk to connect socials</a></p>
</details>`;
}

export function ownerInboxPage({
  profiles = [],
  items = [],
  pinRequired = false,
  ownerSignedIn = false,
  needsOwnerConfirm = false,
  error = "",
} = {}) {
  const gate = ownerSignedIn
    ? ""
    : pinRequired
      ? ownerGateFields({ pinRequired, ownerSignedIn, needsOwnerConfirm })
      : needsOwnerConfirm
        ? ownerGateFields({ pinRequired, ownerSignedIn, needsOwnerConfirm })
        : "";
  return htmlShell(
    "Pending approvals",
    `${trustControls(profiles, { pinRequired, ownerSignedIn, needsOwnerConfirm })}
<h1>Pending approvals</h1>
${error ? `<p>${esc(error)}</p>` : ""}
${approveAllForm(items, gate) || inboxItemsHtml(items)}
${setupDrawer()}`,
  );
}

function approvalRemovedCard(post, token) {
  if (!post.approval_removed) return "";
  const diffs = (post.approval_diff || [])
    .map((row) => `<p>${esc(row.field)}: ${esc(row.from)} → ${esc(row.to)}</p>`)
    .join("");
  return `<div class="card"><strong>Approval removed: edited after approval</strong><p>${esc(post.approval_diff_summary || "A field changed after approval.")}</p>${diffs}<form method="post" action="/approve/${encodeURIComponent(token)}"><button class="yes" name="decision" value="approve">Re-approve</button></form><form method="post" action="/posts/${esc(post.id)}/restore"><button class="no" type="submit">Restore approved version</button></form></div>`;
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
}) {
  const media = Array.isArray(post.media) && post.media.length ? post.media.join(", ") : post.media_path || post.media_url || "None";
  const accounts = (connections || []).map((row) => `${esc(row.platform)}: ${esc(row.account_label || "connected")}`).join("<br>") || "No connected account for this brand yet.";
  const others = (pendingItems || []).filter((item) => !(item.kind === "post" && item.id === post.id));
  return htmlShell(
    "Approve post",
    `${trustControls(profiles, { pinRequired, ownerSignedIn, needsOwnerConfirm })}
<h1>Review this post</h1>
${error ? `<p>${esc(error)}</p>` : ""}
<div class="card"><strong>Brand</strong><p>${esc(post.profile_id)} · ${esc(post.platform)}</p></div>
<div class="card"><strong>Caption</strong><p>${esc(post.caption || post.description || post.title || "")}</p></div>
<div class="card"><strong>Media</strong><p>${esc(media)}</p>${post.media_url ? `<p><a href="${esc(post.media_url)}">${esc(post.media_url)}</a></p>` : ""}</div>
<div class="card"><strong>Target accounts</strong><p>${accounts}</p></div>
<div class="card"><strong>Privacy</strong><p>${esc(post.platform === "youtube" ? privacyStatus || post.privacy_status || "private" : "Public")}</p></div>
${approvalRemovedCard(post, token)}
${post.sample_only ? `<p>Practice post. Approving still won't publish.</p>` : ""}
<div class="card"><strong>Schedule</strong><p>${esc(post.scheduled_at || "Publish after approval")}</p></div>
<form method="post" action="/approve/${encodeURIComponent(token)}">
${ownerSignedIn ? `<p>This browser is signed in as the PostPath owner.</p>` : pinRequired ? ownerGateFields({ pinRequired, ownerSignedIn, needsOwnerConfirm }) : needsOwnerConfirm ? ownerGateFields({ pinRequired, ownerSignedIn, needsOwnerConfirm }) : `<p>No owner PIN is configured. Confirm below as the owner.</p>`}
<p>
<button class="yes" name="decision" value="approve">${post.sample_only ? "Approve (still won't publish)" : "Approve"}</button>
<button class="no" name="decision" value="reject">Reject</button>
</p>
</form>
<p>Need changes? Edit the draft in chat, then request a new approval link. Any edit voids this approval.</p>
<h2>Pending approvals</h2>
${approveAllForm(pendingItems, ownerSignedIn ? "" : ownerGateFields({ pinRequired, ownerSignedIn, needsOwnerConfirm })) || inboxItemsHtml(others)}
${setupDrawer()}`,
  );
}

export function connectPage({ discovery, profiles, pinRequired, ownerSignedIn = false, needsOwnerConfirm = false, setupMessage = "" }) {
  if (setupMessage) {
    return htmlShell("Connect socials", `<h1>Connect your socials</h1><p>${esc(setupMessage)}</p>`);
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
<td>${esc(platform)}</td>
<td>${esc(account.account_id || account.page_id || account.instagram_id || account.channel_id || "")}</td>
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
  const unresolved = discovery?.unresolved
    ? `<p>Some accounts changed. Review the new or missing accounts below.</p>`
    : "";
  const start = discovery?.status === "discovered" || discovery?.status === "linked"
    ? `${unresolved}<p><label>Search accounts <input id="account-filter" type="search" /></label></p>
<form method="post" action="/connect/${esc(discovery.id)}/link">
<table>
<thead><tr><th>Account</th><th>Platform</th><th>Account id</th><th>Brand</th><th>Include</th></tr></thead>
<tbody>${rows || `<tr><td colspan="5">No accounts were discovered.</td></tr>`}</tbody>
</table>
${ownerGateFields({ pinRequired, ownerSignedIn, needsOwnerConfirm })}
<p><button class="no" type="button" id="accept-matches">Accept all matches</button>
<button class="yes" type="submit">Save mapping</button></p></form>
<script src="/connect.js"></script>`
    : `<p>Connect a network. One login lists every Page, Instagram account, or YouTube channel you can manage.</p>
<p><a class="btn yes" href="/connect/${esc(discovery.id)}/start?provider=meta">Connect Meta</a>
<a class="btn yes" href="/connect/${esc(discovery.id)}/start?provider=youtube">Connect YouTube</a></p>
<p><a class="btn no" href="/reconnect/meta">Reconnect Meta</a>
<a class="btn no" href="/reconnect/youtube">Reconnect Google</a></p>`;
  return htmlShell("Connect socials", `<h1>Connect your socials</h1>${start}`);
}

export { esc };
