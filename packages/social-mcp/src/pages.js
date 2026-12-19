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
`;

export function htmlShell(title, body) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)}</title><style>${STYLE}</style></head><body><main>${body}</main></body></html>`;
}

export function consentPage(consent, client, { pinRequired = false } = {}) {
  const boxes = (consent.requested_scopes || [])
    .map((scope) => `<label class="card"><input type="checkbox" name="scope" value="${esc(scope)}" checked /> ${esc(scope)}</label>`)
    .join("");
  return htmlShell(
    "Approve PostPath access",
    `<h1>Approve this connection</h1>
<p><strong>${esc(client.client_name)}</strong> is asking to use PostPath.</p>
<form method="post" action="/oauth/authorize/decision">
<input type="hidden" name="consent_id" value="${esc(consent.id)}" />
${pinRequired ? `<label>Owner PIN <input type="password" name="owner_pin" required /></label>` : `<p>No owner PIN is configured. Approving this connection does not publish posts.</p>`}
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

export function approvalPage({ post, connections, pinRequired, token, error, ownerSignedIn = false, needsOwnerConfirm = false }) {
  const media = Array.isArray(post.media) && post.media.length ? post.media.join(", ") : post.media_path || post.media_url || "None";
  const accounts = (connections || []).map((row) => `${row.platform}: ${row.account_label || "connected"}`).join("<br>") || "No connected account for this brand yet.";
  return htmlShell(
    "Approve post",
    `<h1>Review this post</h1>
${error ? `<p>${esc(error)}</p>` : ""}
<div class="card"><strong>Brand</strong><p>${esc(post.profile_id)} · ${esc(post.platform)}</p></div>
<div class="card"><strong>Caption</strong><p>${esc(post.caption || post.description || post.title || "")}</p></div>
<div class="card"><strong>Media</strong><p>${esc(media)}</p>${post.media_url ? `<p><a href="${esc(post.media_url)}">${esc(post.media_url)}</a></p>` : ""}</div>
<div class="card"><strong>Target accounts</strong><p>${accounts}</p></div>
<div class="card"><strong>Schedule</strong><p>${esc(post.scheduled_at || "Publish after approval")}</p></div>
<form method="post" action="/approve/${encodeURIComponent(token)}">
${ownerSignedIn ? `<p>This browser is signed in as the PostPath owner.</p>` : pinRequired ? ownerGateFields({ pinRequired, ownerSignedIn, needsOwnerConfirm }) : needsOwnerConfirm ? ownerGateFields({ pinRequired, ownerSignedIn, needsOwnerConfirm }) : `<p>No owner PIN is configured. Confirm below as the owner.</p>`}
<p>
<button class="yes" name="decision" value="approve">Approve</button>
<button class="no" name="decision" value="reject">Reject</button>
</p>
</form>
<p>Need changes? Edit the draft in chat, then request a new approval link. Any edit voids this approval.</p>`,
  );
}

export function connectPage({ discovery, profiles, pinRequired, ownerSignedIn = false, needsOwnerConfirm = false }) {
  const accounts = discovery?.accounts || [];
  const profileOptions = (profiles || [])
    .map((profile) => `<option value="${esc(profile.id)}">${esc(profile.name || profile.id)}</option>`)
    .join("");
  const rows = accounts
    .map((account, index) => {
      const ig = account.instagram_id
        ? `<label><input type="checkbox" name="instagram_${index}" value="1" checked /> Instagram ${esc(account.instagram_username ? `@${account.instagram_username}` : account.instagram_id)}</label>`
        : "";
      const idField = account.page_id
        ? `<input type="hidden" name="page_id_${index}" value="${esc(account.page_id)}" />`
        : `<input type="hidden" name="channel_id_${index}" value="${esc(account.channel_id)}" />`;
      return `<div class="card">
${idField}
<label><input type="checkbox" name="pick_${index}" value="1" checked /> ${esc(account.name)}</label>
${account.page_id ? `<label><input type="checkbox" name="facebook_${index}" value="1" checked /> Facebook Page</label>${ig}` : ""}
<label>Brand <select name="profile_id_${index}"><option value="${esc(account.suggested_profile_id || "")}">${esc(account.suggested_profile_id || "new brand")}</option>${profileOptions}</select></label>
</div>`;
    })
    .join("");
  const start = discovery?.status === "discovered"
    ? `<form method="post" action="/connect/${esc(discovery.id)}/link">${rows || "<p>No accounts were discovered.</p>"}
${ownerGateFields({ pinRequired, ownerSignedIn, needsOwnerConfirm })}
<p><button class="yes" type="submit">Link selected</button></p></form>`
    : `<p>Connect a network. One login lists every Page, Instagram account, or YouTube channel you can manage.</p>
<p><a class="btn yes" href="/connect/${esc(discovery.id)}/start?provider=meta">Connect Meta</a>
<a class="btn yes" href="/connect/${esc(discovery.id)}/start?provider=youtube">Connect YouTube</a></p>`;
  return htmlShell("Connect socials", `<h1>Connect your socials</h1>${start}`);
}

export { esc };
