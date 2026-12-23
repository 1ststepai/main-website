function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
}

const STYLE = `
body{margin:0;background:#0b1020;color:#f8fafc;font:16px/1.45 Inter,system-ui,sans-serif}
main{max-width:640px;margin:6vh auto;padding:28px;border:1px solid rgba(148,163,184,.2);border-radius:18px;background:rgba(31,41,55,.82)}
h1{font-size:1.5rem;margin:0 0 8px} p,li,label{color:#cbd5e1} a{color:#93c5fd}
button,.btn{font:inherit;border-radius:999px;padding:10px 16px;border:0;cursor:pointer;margin-right:8px}
.yes{background:#3b82f6;color:#eff6ff;font-weight:700} .no{background:transparent;color:#f8fafc;border:1px solid rgba(148,163,184,.4)}
.card{border:1px solid rgba(148,163,184,.2);border-radius:12px;padding:12px;margin:10px 0}
img,video{max-width:100%;border-radius:12px}
.trust{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:0 0 14px}
.trust form{display:flex;gap:6px;align-items:center}
details.setup{margin-top:22px;border-top:1px solid rgba(148,163,184,.2);padding-top:12px}
details.setup summary{cursor:pointer;color:#93c5fd}
`;

export function htmlShell(title, body) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)}</title><style>${STYLE}</style></head><body><main>${body}</main></body></html>`;
}

export function consentPage(consent, client, { pinRequired = false } = {}) {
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
  return htmlShell(
    "Approve PostPath access",
    `<h1>Approve this connection</h1>
<p><strong>${esc(client.client_name)}</strong> is asking to use PostPath.</p>
<form method="post" action="/oauth/authorize/decision">
<input type="hidden" name="consent_id" value="${esc(consent.id)}" />
${pinRequired ? `<label>Owner PIN <input type="password" name="owner_pin" required /></label>` : `<p>No owner PIN is configured. Approving this connection lets the assistant draft. Publishing follows each brand's Review or Auto-post setting on the owner page.</p>`}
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
  return htmlShell(
    "Owner sign-in",
    `<h1>Owner sign-in</h1>
<p>Confirm you are the PostPath owner on this browser. Assistants cannot complete this step or use an MCP access token here.</p>
${error ? `<p>${esc(error)}</p>` : ""}
<form method="post" action="/owner/session">
<input type="hidden" name="next" value="${esc(next)}" />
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
<p>Connect networks from a connect link, then approve posts here. Assistants cannot approve, raise trust, or publish without the owner.</p>
<p>Need a new connection? Ask the assistant for a connect link, or open the PostPath desk on this machine.</p>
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
  if(ownerSignedIn)return htmlShell("Needs Review", `<link rel="stylesheet" href="/ownerReview.css"><h1>Needs Review</h1><p>Pending approvals across your brands.</p><p>One inbox for every brand. Review exact copy, account, media, visibility and time. This screen never sends or enables Auto-post.</p><nav><a href="/owner/sources">Import your content</a> - <a href="/owner/get-started">Quick setup / AI</a> - <a href="/#scheduled-title">Upcoming</a></nav><p><button id="try-review-sample" type="button" disabled>Try a sample - no account needed</button></p><div id="review-inbox"></div><details><summary>Advanced account setup and trust</summary>${trustControls(profiles, {pinRequired,ownerSignedIn,needsOwnerConfirm})}<h2>Account changes - separate from content approval</h2>${approveAllForm(items.filter(item => item.kind === "account_action"), "").replace(">Approve all<", ">Approve all listed account changes<")}${setupDrawer()}</details><script type="module" src="/ownerReview.js"></script>`);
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
<p><a href="/#scheduled-title">View scheduled content calendar</a></p>
${error ? `<p>${esc(error)}</p>` : ""}
${approveAllForm(items, gate) || inboxItemsHtml(items)}
${setupDrawer()}`,
  );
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
  const accounts = (connections || []).map((row) => `${row.platform}: ${row.account_label || "connected"}`).join("<br>") || "No connected account for this brand yet.";
  const others = (pendingItems || []).filter((item) => !(item.kind === "post" && item.id === post.id));
  return htmlShell(
    "Approve post",
    `${trustControls(profiles, { pinRequired, ownerSignedIn, needsOwnerConfirm })}
<h1>Review this post</h1>
${error ? `<p>${esc(error)}</p>` : ""}
<div class="card"><strong>Brand</strong><p>${esc(post.profile_id)} · ${esc(post.platform)}</p></div>
${post.operation==="facebook_feed"?`<p>Page Feed TEXT/LINK / exact Page ${esc(post.expected_page_id)} / link ${esc(post.link_url||"none")}</p>`:""}<div class="card"><strong>Caption</strong><p>${esc(post.caption || post.description || post.title || "")}</p></div>
<div class="card"><strong>Media</strong><p>${esc(media)}</p>${(post.media || []).map((id, i) => post.media_checksums?.[i] ? `<p>SHA-256: ${esc(post.media_checksums[i])}</p><video controls preload="metadata" src="/media/assets/${encodeURIComponent(id)}" aria-label="Review attached clip"></video>` : "").join("")}${post.media_url ? `<p><a href="${esc(post.media_url)}">${esc(post.media_url)}</a></p>` : ""}</div>
<div class="card"><strong>Target accounts</strong><p>${accounts}</p></div>
<div class="card"><strong>Privacy</strong><p>${esc(privacyStatus || post.privacy_status || "public")}</p></div>
<div class="card"><strong>Schedule</strong><p>${esc(post.scheduled_at || "Publish after approval")}</p></div>
<form method="post" action="/approve/${encodeURIComponent(token)}">
<label>Schedule (ISO date/time with timezone; optional)<input name="scheduled_at" value="${esc(post.scheduled_at || "")}" placeholder="2030-05-07T10:30:00-04:00" /></label>
<p>Use an explicit timezone offset or Z (UTC). Approval applies to the saved time shown here.</p>
${ownerSignedIn ? `<p>This browser is signed in as the PostPath owner.</p>` : pinRequired ? ownerGateFields({ pinRequired, ownerSignedIn, needsOwnerConfirm }) : needsOwnerConfirm ? ownerGateFields({ pinRequired, ownerSignedIn, needsOwnerConfirm }) : `<p>No owner PIN is configured. Confirm below as the owner.</p>`}
<p>
<button class="yes" name="decision" value="approve">Approve</button>
<button class="no" name="decision" value="reject">Reject</button>
</p>
</form>
<p>Need changes? Edit the draft in chat, then request a new approval link. Any edit voids this approval.</p>
<h2>Pending approvals</h2>
${approveAllForm(pendingItems, ownerSignedIn ? "" : ownerGateFields({ pinRequired, ownerSignedIn, needsOwnerConfirm })) || inboxItemsHtml(others)}
${setupDrawer()}`,
  );
}

export function connectPage({ discovery, profiles, pinRequired, ownerSignedIn = false, needsOwnerConfirm = false, pageCsrf="" }) {
  const pageOnly=discovery?.consent_intent==='facebook_page';
  const accounts = discovery?.accounts || [];
  const profileOptions = (profiles || [])
    .map((profile) => `<option value="${esc(profile.id)}">${esc(profile.name || profile.id)}</option>`)
    .join("");
  const rows = accounts
    .map((account, index) => {
      const ig = !pageOnly && account.instagram_id
        ? `<label><input type="checkbox" name="instagram_${index}" value="1" checked /> Instagram ${esc(account.instagram_username ? `@${account.instagram_username}` : account.instagram_id)}</label>`
        : "";
      const idField = account.page_id
        ? `<input type="hidden" name="page_id_${index}" value="${esc(account.page_id)}" />`
        : `<input type="hidden" name="channel_id_${index}" value="${esc(account.channel_id)}" />`;
      return `<div class="card">
${idField}
${pageOnly?`<label><input type="radio" name="selected_page" value="${index}" required /> ${esc(account.name)} / Page ${esc(account.page_id)}</label><input type="hidden" name="profile_id_${index}" value="${esc(discovery.profile_id)}" />`:`<label><input type="checkbox" name="pick_${index}" value="1" checked /> ${esc(account.name)}</label>`}
${account.page_id ? `<label><input type="checkbox" name="facebook_${index}" value="1" checked /> Facebook Page</label>${ig}` : ""}
${pageOnly?`<p>Exact brand: ${esc(discovery.profile_id)}</p>`:`<label>Brand <select name="profile_id_${index}"><option value="${esc(account.suggested_profile_id || "")}">${esc(account.suggested_profile_id || "new brand")}</option>${profileOptions}</select></label>`}
</div>`;
    })
    .join("");
  const start = discovery?.status === "discovered"
    ? `<form method="post" action="/connect/${esc(discovery.id)}/link">${rows || "<p>No accounts were discovered.</p>"}
${ownerGateFields({ pinRequired, ownerSignedIn, needsOwnerConfirm })}
<p><button class="yes" type="submit">Link selected</button></p></form>`
    : `<p>Choose a connection flow and review its permissions before sign-in.</p>
<form method="post" action="/connect/${esc(discovery.id)}/start"><input type="hidden" name="provider" value="meta_page" /><input type="hidden" name="csrf" value="${esc(pageCsrf)}" /><p>Facebook Page only for brand ${esc(discovery.profile_id||'choose a brand first')}: pages_show_list, pages_read_engagement, pages_manage_posts. No Instagram or business_management. Select the exact owned Page after sign-in. No publishing.</p>${ownerGateFields({pinRequired,ownerSignedIn,needsOwnerConfirm})}<button class="yes" type="submit">Continue to Facebook Page consent</button></form>
${discovery.network==='facebook'?'':`<details><summary>Other networks and legacy combined Meta access</summary><p><a href="/connect/${esc(discovery.id)}/start?provider=meta">Legacy Instagram + Facebook (also requests business_management)</a></p><a href="/connect/${esc(discovery.id)}/start?provider=youtube">Connect YouTube</a></details>`}`;
  return htmlShell("Connect socials", `<h1>Connect your socials</h1>${start}`);
}

export { esc };
