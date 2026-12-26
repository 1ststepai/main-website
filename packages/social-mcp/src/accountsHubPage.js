/**
 * Accounts Hub tab HTML. Filters stay in the address so a reload keeps the same view.
 */
import { accountsHref, verifySummaryBanner } from "./accountsHub.js";
import { brandTile, icon } from "./icons.js";
import { brandAvatar, esc, whenTag } from "./pages.js";

const STATUS = {
  connected: ["on", "Connected"],
  needs_reconnect: ["warn", "Needs reconnect"],
  not_connected: ["", "Not connected"],
};

function hrefOf(state, patch = {}) {
  return accountsHref({
    brandId: patch.brandId ?? state.brandId,
    platform: patch.platform ?? state.platform,
    attention: patch.attention ?? state.attention,
  });
}

function pillLink(href, text, on) {
  return `<a class="hub-pill" href="${esc(href)}"${on ? ' aria-current="true"' : ""}>${text}</a>`;
}

function statusPill(status) {
  const [tone, label] = STATUS[status] || STATUS.not_connected;
  return `<span class="pill ${tone}">${tone ? `<span class="dot ${tone}"></span>` : ""}${label}</span>`;
}

function healthBar(model, { manage, csrf }) {
  const { connected, needs_reconnect: broken, not_connected: missing } = model.health;
  const next = model.next;
  const soon = (model.rows || []).some((row) => row.token_expiring);
  const tone = broken || soon ? "warn" : missing && next.kind !== "ok" ? "" : "on";
  const verify = manage
    ? `<form method="post" action="/owner/accounts/verify-all"><input type="hidden" name="csrf" value="${esc(csrf)}" /><button class="btn no" type="submit">Verify all connections</button></form>`
    : "";
  return `<section class="hub-health panel reveal" style="--i:1" aria-labelledby="hub-health-title">
<div class="hub-health-copy">
<p class="eyebrow" id="hub-health-title">Channel health</p>
<ul class="hub-stats">
<li><b>${connected}</b><span>Connected</span></li>
<li><b>${broken}</b><span>Need reconnect</span></li>
<li><b>${missing}</b><span>Not connected</span></li>
</ul>
<p class="note">${esc(next.text)}</p>
</div>
<div class="hub-health-act">${verify}<a class="btn ${broken || next.kind === "connect" || next.kind === "create_brand" ? "yes" : "no"}" href="${esc(next.href)}">${esc(next.label)}${icon("arrow")}</a></div>
<span class="sr-only">${tone === "warn" ? "Some channels need a reconnect." : ""}</span>
</section>`;
}

function filters(model) {
  const { state, brands } = model;
  const brandPills = [
    pillLink(hrefOf(state, { brandId: "" }), "All brands", !state.brandId),
    ...brands.map((brand) => pillLink(hrefOf(state, { brandId: brand.id }), esc(brand.name), state.brandId === brand.id)),
  ].join("");
  const labels = {
    facebook: "Facebook",
    instagram: "Instagram",
    youtube: "YouTube",
    linkedin: "LinkedIn",
    tiktok: "TikTok",
    pinterest: "Pinterest",
  };
  const platforms = [
    pillLink(hrefOf(state, { platform: "all" }), "All platforms", state.platform === "all"),
    ...model.platforms.map((platform) => pillLink(hrefOf(state, { platform }), `${brandTile(platform, 18)}${labels[platform]}`, state.platform === platform)),
  ].join("");
  return `<div class="hub-filters reveal" style="--i:2">
<nav class="hub-pills" aria-label="Filter by brand">${brandPills}</nav>
<nav class="hub-pills" aria-label="Filter by platform">${platforms}</nav>
<nav class="hub-pills" aria-label="Filter by status">${pillLink(hrefOf(state, { attention: false }), "All statuses", !state.attention)}${pillLink(hrefOf(state, { attention: true }), "Needs attention", state.attention)}</nav>
</div>`;
}

function disconnectForm(row, returnTo) {
  const pair = row.platform === "facebook" ? "Facebook and Instagram" : row.platform_label;
  const confirm = `Disconnect ${pair} from ${row.brand_name}? Live posts already published stay up. New posts to ${pair} will stop until you connect again.`;
  return `<form method="post" action="/workspace/disconnect" data-confirm="${esc(confirm)}">
<input type="hidden" name="profile_id" value="${esc(row.profile_id)}" />
<input type="hidden" name="platform" value="${esc(row.platform)}" />
<input type="hidden" name="return" value="${esc(returnTo)}" />
<button class="btn quiet danger" type="submit">Disconnect<span class="sr-only"> ${esc(row.platform_label)} from ${esc(row.brand_name)}</span></button>
</form>`;
}

function accountActions(row, { manage, returnTo, brandCount }) {
  if (!manage) return "";
  const confirm =
    brandCount > 1 && row.can_connect
      ? ` data-confirm="${esc(`You're about to connect ${row.platform_label} to ${row.brand_name}. Is ${row.brand_name} the right brand?`)}"`
      : "";
  if (row.can_reconnect) {
    return `<div class="hub-act"><a class="btn yes" href="${esc(row.reconnect_href)}">Reconnect<span class="sr-only"> ${esc(row.platform_label)} for ${esc(row.brand_name)}</span></a>${disconnectForm(row, returnTo)}</div>`;
  }
  if (row.can_connect) {
    return `<div class="hub-act"><a class="btn yes" href="${esc(row.connect_href)}"${confirm}>Connect<span class="sr-only"> ${esc(row.platform_label)} for ${esc(row.brand_name)}</span></a></div>`;
  }
  if (row.can_disconnect) {
    return `<div class="hub-act">${row.status === "needs_reconnect" && !row.available ? `<span class="note">This channel is off on this server.</span>` : ""}${disconnectForm(row, returnTo)}</div>`;
  }
  if (!row.available) return `<div class="hub-act"><span class="note">Not set up on this server</span></div>`;
  return "";
}

function channelFace(row) {
  const letter = row.initial || "?";
  const brandLogo = row.logo_path || "";
  const channel = row.avatar_path || "";
  const src = channel || brandLogo;
  if (!src) return `<span class="hub-avatar mono avatar" aria-hidden="true">${esc(letter)}</span>`;
  const fallback = channel && brandLogo && brandLogo !== channel ? brandLogo : "";
  return `<span class="hub-avatar mono avatar logo" aria-hidden="true"><img src="${esc(src)}" alt="" data-avatar data-avatar-fallback="${esc(fallback)}" data-avatar-initial="${esc(letter)}" /></span>`;
}

function accountRow(row, context) {
  const brand = { id: row.profile_id, name: row.brand_name, logo_path: row.logo_path };
  const when = row.updated_at ? whenTag(row.updated_at) : "";
  const stamp = row.status === "not_connected" ? "No account linked yet" : row.freshness || (when ? `Updated ${when}` : "Connected");
  const handle = row.handle ? `<span class="hub-handle">${esc(row.handle)}</span>` : "";
  const warning = row.status === "connected" && row.last_verify_warning ? `<span class="note">${esc(row.last_verify_warning)}</span>` : "";
  const reason = row.status === "needs_reconnect"
    ? ""
    : row.status_reason || row.expiry_warning
      ? `<span class="note">${esc(row.status_reason || row.expiry_warning)}</span>`
      : warning;
  return `<article class="hub-row item">
<div class="hub-who">
${channelFace(row)}
${brandTile(row.platform, 28)}
<div class="who">
<strong>${esc(row.display_name)}</strong>
${handle}
<span class="note">${esc(row.platform_label)}</span>
${reason}
</div>
</div>
<div class="hub-brand">${brandAvatar(brand)}<span>${esc(row.brand_name)}</span></div>
${statusPill(row.status)}
<p class="hub-when note">${esc(stamp)}</p>
${accountActions(row, context)}
</article>`;
}

function emptyState(model, manage) {
  if (!model.brands.length) {
    return `<div class="panel all-clear"><div><h3>Create a brand to see accounts</h3><p class="note">The Accounts Hub lists every channel for every brand in this workspace.</p></div>${manage ? `<a class="btn yes" href="/?tab=start">Create a brand</a>` : ""}</div>`;
  }
  if (!model.rows.length) {
    return `<div class="panel all-clear"><div><h3>No channels match these filters</h3><p class="note">Clear a filter to see the rest of this workspace.</p></div><a class="btn no" href="${esc(accountsHref())}">Show all accounts</a></div>`;
  }
  return "";
}

export function accountsHubBody({ model, manage = true, csrf = "", verifyBanner = "" } = {}) {
  const brandCount = model.brands.length;
  const returnTo = model.href;
  const context = { manage, returnTo, brandCount };
  const expiring = (model.rows || []).filter((row) => row.token_expiring && row.status === "connected");
  const expiryBanner = expiring.length
    ? `<section class="cadence-banner" role="status"><div><strong>A login expires soon</strong><p>${esc(expiring[0].expiry_warning || "Reconnect the account so scheduled posts keep going out.")}</p></div><div class="cadence-banner-actions">${manage && expiring[0].reconnect_href ? `<a class="btn yes" href="${esc(expiring[0].reconnect_href)}">Reconnect</a>` : ""}</div></section>`
    : "";
  const summary = verifyBanner
    ? `<section class="cadence-banner" role="status"><div><strong>${esc(verifyBanner)}</strong><p>PostPath pinged each connected account without posting.</p></div></section>`
    : "";
  if (!model.brands.length) {
    return `<header class="page-head reveal"><div><h1>Accounts</h1><p>See every channel for every brand in this workspace.</p></div></header>
${emptyState(model, manage)}`;
  }
  const list = model.rows.length
    ? `<div class="hub-list reveal" style="--i:3">${model.rows.map((row) => accountRow(row, context)).join("")}</div>`
    : emptyState(model, manage);
  return `<header class="page-head reveal"><div><h1>Accounts</h1><p>See every channel for every brand in this workspace. Connect, reconnect, or disconnect from this list.</p></div></header>
${summary}
${expiryBanner}
${healthBar(model, { manage, csrf })}
${filters(model)}
${list}`;
}

export { verifySummaryBanner };
