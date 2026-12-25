/** The Command Center tab: three bands built from the same brief the MCP tool returns, or the upgrade preview. */
import { POSTPATH_TIERS } from "./billing.js";
import { COMMAND_CENTER_PATH } from "./commandCenter.js";
import { brandTile, icon } from "./icons.js";
import { networkName } from "./notifications.js";
import { NO_STATS_YET, brandAvatar, brandOnNetwork, copyButton, esc, figureLine, typePill, whenTag } from "./pages.js";

const COLORS = 8;

const HEALTH = {
  connected: ["on", "connected"],
  needs_reconnect: ["warn", "needs reconnect"],
  not_connected: ["", "not connected"],
};

const STATUS_PILLS = {
  scheduled: '<span class="pill on">Scheduled</span>',
  needs_approval: '<span class="pill warn">Needs approval</span>',
  on_hold: '<span class="pill bad">On hold</span>',
  draft: '<span class="pill">Draft</span>',
};

const REVIEWED = {
  scheduled: ["ok", "Approved. It goes out at the scheduled time."],
  sending: ["ok", "Approved. It is being sent now."],
  unchanged: ["ok", "That post was already sent. Nothing changed."],
  practice: ["ok", "Practice post approved. Nothing was sent anywhere."],
  rejected: ["ok", "Rejected. Nothing was published."],
  payment_due: ["error", "Approved, but publishing is paused until you update your payment in Billing.", "Approved, but publishing is paused for this workspace. Ask its owner."],
  not_connected: ["error", "Approved, but the account is not connected. Connect it, then try again.", "Approved, but the account is not connected. Ask the workspace owner to connect it."],
};

const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;

export function commandCenterHref({ brandId = "", days = 7 } = {}) {
  return `${COMMAND_CENTER_PATH}${brandId ? `&brand=${encodeURIComponent(brandId)}` : ""}${days === 14 ? "&days=14" : ""}`;
}

/** The brief carries full addresses for the AI. The desk stays on whichever host it was opened on. */
function localHref(url, returnTo) {
  const { pathname, search, hash } = new URL(url);
  if (!pathname.startsWith("/owner/review/")) return `${pathname}${search}${hash}`;
  return `${pathname}?return=${encodeURIComponent(returnTo)}`;
}

function attentionAction(row, index, { returnTo, manage }) {
  const style = index === 0 ? "yes" : "no";
  const { action } = row;
  // Someone who only approves can open a draft. Accounts, retries, and AI prompts are the owner's.
  const opensDraft = !["prompt", "retry"].includes(action.type) && /^\/(?:owner|approve)(?:\/|$)/.test(new URL(action.url).pathname);
  if (!manage && !opensDraft) return `<span class="note">Ask the workspace owner</span>`;
  const about = `<span class="sr-only"> for ${esc(row.brand)}</span>`;
  if (action.type === "prompt") {
    return `<span id="cc-prompt-${index}" hidden>${esc(action.prompt)}</span>${copyButton(`cc-prompt-${index}`, action.label, style)}`;
  }
  if (action.type === "retry") {
    return `<form method="post" action="/owner/publish"><input type="hidden" name="post_id" value="${esc(action.post_id)}" /><input type="hidden" name="return" value="${esc(returnTo)}" /><button class="btn ${style}" type="submit" data-busy-label="Sending">${icon("refresh")}<span data-label>${esc(action.label)}</span>${about}</button></form>`;
  }
  return `<a class="btn ${style}" href="${esc(localHref(action.url, returnTo))}">${esc(action.label)}${about}</a>`;
}

const TONES = { reconnect_needed: "warn", failed_post: "bad", delivery_uncertain: "warn", approval_needed: "info", schedule_collision: "warn", silent_brand: "" };
const KIND_LABELS = {
  reconnect_needed: "Reconnect",
  failed_post: "Not sent",
  delivery_uncertain: "Unconfirmed",
  approval_needed: "Approval",
  schedule_collision: "Too close",
  silent_brand: "Quiet",
};

function attentionRow(row, index, context) {
  const { profiles } = context;
  const profile = profiles.get(row.profile_id);
  return `<li>${row.platform ? brandOnNetwork(profile, row.platform) : brandAvatar(profile, "xl")}
<div class="who"><p class="tags"><span class="pill ${TONES[row.kind]}">${KIND_LABELS[row.kind]}</span><span class="brand-tag">${esc(row.brand)}</span></p>
<h3>${esc(row.title)}</h3>
${row.excerpt ? `<p class="text">${esc(row.excerpt)}</p>` : ""}
<p class="note">${row.due_at ? `<strong>${whenTag(row.due_at)}.</strong> ` : ""}${esc(row.detail)}</p></div>
<div class="act">${attentionAction(row, index, context)}</div></li>`;
}

function attentionBand(brief, context) {
  const more = brief.attention_total - brief.attention.length;
  const list = brief.attention.length
    ? `<ol class="attention panel">${brief.attention.map((row, index) => attentionRow(row, index, context)).join("")}</ol>`
    : `<div class="panel all-clear"><div class="mark-ok">${icon("check")}</div><div><h3>All clear</h3><p class="note">Accounts are connected, nothing failed, and no post is waiting for you.</p></div></div>`;
  return `<section class="stack tight reveal" style="--i:1" aria-labelledby="cc-attention"><div class="section-head"><h2 id="cc-attention">What needs attention today</h2>${brief.attention_total ? `<span class="note">${more > 0 ? `Top ${brief.attention.length} of ${brief.attention_total}` : plural(brief.attention_total, "item")}</span>` : ""}</div>
${list}</section>`;
}

function healthDots(brand) {
  return `<ul class="health">${brand.channels
    .map(({ platform, status }) => {
      const [tone, words] = HEALTH[status];
      const label = `${networkName(platform)} ${words}`;
      return `<li class="${status}" title="${esc(label)}">${brandTile(platform, 26)}<span class="dot ${tone}"></span><span class="sr-only">${esc(label)}</span></li>`;
    })
    .join("")}</ul>`;
}

function resultsBlock(performance) {
  const rows = Object.entries(performance?.networks || {}).map(
    ([platform, row]) => `<li>${brandTile(platform, 20)}<span class="sr-only">${esc(networkName(platform))}: </span><span>${figureLine({ views: row.avg_views, likes: row.avg_likes, comments: row.avg_comments })}</span></li>`,
  );
  return `<div class="tile-results">${rows.length ? `<p class="note">Average per post</p><ul>${rows.join("")}</ul>` : `<p class="note">${icon("chart")}${NO_STATS_YET}</p>`}</div>`;
}

function portfolioCard(brand, { profiles, colors, days, filtered }) {
  const mix = brand.content_mix.map((row) => typePill({ id: row.type, label: row.label }, ` <b>${row.count}</b>`)).join("");
  const name = filtered ? esc(brand.name) : `<a class="cover" href="${esc(commandCenterHref({ brandId: brand.profile_id, days }))}">${esc(brand.name)}</a>`;
  return `<article class="brand-tile item bc-${colors.get(brand.profile_id)}">
<div class="brand-row">${brandAvatar(profiles.get(brand.profile_id), "xxl")}<div class="who"><h3>${name}</h3><span class="pill ${brand.trust === "Review" ? "" : "info"}">${icon("shield")}${brand.trust}</span></div>${healthDots(brand)}</div>
<div class="mix">${mix || '<span class="note">No posts yet</span>'}</div>
${resultsBlock(brand.performance)}
<dl><div><dt>Waiting for you</dt><dd>${brand.pending_count}</dd></div><div><dt>Next post</dt><dd>${brand.next_scheduled_at ? whenTag(brand.next_scheduled_at) : "Nothing scheduled"}</dd></div></dl>
</article>`;
}

function portfolioBand(brief, context) {
  return `<section class="stack tight reveal" style="--i:2" aria-labelledby="cc-brands"><div class="section-head"><h2 id="cc-brands">${brief.profile_id ? "Brand" : "Your brands"}</h2>${brief.profile_id ? "" : `<span class="note">Choose a brand to filter this page</span>`}</div>
<div class="portfolio${brief.brands.length === 1 ? " single" : ""}">${brief.brands.map((brand) => portfolioCard(brand, context)).join("")}</div></section>`;
}

const utc = (value, options) => new Date(value).toLocaleString("en-US", { timeZone: "UTC", ...options });
const dayName = (value) => utc(value, { weekday: "long", month: "short", day: "numeric" });

function agendaRow(row, { profiles, colors, returnTo }) {
  return `<li class="slot bc-${colors.get(row.profile_id)}"><time datetime="${row.scheduled_at}" data-utc="${row.scheduled_at}">${utc(row.scheduled_at, { hour: "numeric", minute: "2-digit" })}</time>
${brandOnNetwork(profiles.get(row.profile_id), row.platform)}
<div class="who"><strong>${esc(row.brand)}<span class="sr-only"> on ${esc(networkName(row.platform))}</span></strong><span class="text">${esc(row.excerpt)}</span></div>
<span class="tags">${typePill({ id: row.type, label: row.content_type })}${STATUS_PILLS[row.status]}</span>
${row.review_url ? `<a class="btn quiet" href="${esc(localHref(row.review_url, returnTo))}">Review<span class="sr-only"> ${esc(row.brand)} post</span></a>` : ""}</li>`;
}

function agendaBand(brief, context) {
  let day = "";
  const rows = brief.upcoming
    .map((row) => {
      const name = dayName(row.scheduled_at);
      const head = name === day ? "" : `<li class="day">${name}</li>`;
      day = name;
      return head + agendaRow(row, context);
    })
    .join("");
  const more = brief.upcoming_total - brief.upcoming.length;
  const range = (days) => `<a href="${esc(commandCenterHref({ brandId: brief.profile_id, days }))}"${brief.days === days ? ' aria-current="true"' : ""}>${days} days</a>`;
  const target = brief.profile_id ? brief.brands[0].name : "my brands";
  return `<section class="stack tight reveal" style="--i:3" aria-labelledby="cc-agenda"><div class="section-head"><div><h2 id="cc-agenda">Coming up</h2>${rows ? `<p class="note" data-zone>Times are in UTC</p>` : ""}</div><nav class="seg" aria-label="Agenda length">${range(7)}${range(14)}</nav></div>
${
  rows
    ? `<ol class="agenda panel" data-agenda>${rows}</ol>${more > 0 ? `<p class="note">${plural(more, "more post")} in this window. <a href="/owner">Open the Approval Queue</a></p>` : ""}`
    : !context.manage
      ? `<div class="panel all-clear"><div><h3>Nothing in the next ${brief.days} days</h3><p class="note">Approved posts show up here once they have a time.</p></div></div>`
      : `<div class="panel all-clear"><div><h3>Nothing in the next ${brief.days} days</h3><p class="note" id="cc-plan">Plan the next ${brief.days} days in PostPath for ${esc(target)}. Suggest a date and time for each post and save them as drafts for my approval.</p></div>${copyButton("cc-plan", "Copy AI prompt", "no")}</div>`
}</section>`;
}

export function commandCenterBody({ brief, brands, reviewed = "", access: { manage } = { manage: true } }) {
  const profiles = new Map(brands.map((brand) => [brand.id, brand]));
  const colors = new Map(brands.map((brand, index) => [brand.id, index % COLORS]));
  const filtered = Boolean(brief.profile_id);
  const returnTo = commandCenterHref({ brandId: brief.profile_id, days: brief.days });
  const context = { profiles, colors, returnTo, days: brief.days, filtered, manage };
  const [tone, ownerMessage, memberMessage] = REVIEWED[reviewed] || [];
  const message = manage ? ownerMessage : memberMessage || ownerMessage;
  const head = filtered
    ? `<h1>${esc(brief.brands[0].name)}</h1></div><a class="btn no" href="${commandCenterHref({ days: brief.days })}">${icon("back")}All brands</a>`
    : `<h1>Command Center</h1><p>${plural(brands.length, "brand")}, one place to see what needs you and what goes out next.</p></div>`;
  return `<header class="page-head reveal"><div>${head}</header>
${message ? `<p class="${tone}" role="status">${icon(tone === "ok" ? "check" : "alert")}${message}</p>` : ""}
${
  brands.length
    ? `${attentionBand(brief, context)}
${portfolioBand(brief, context)}
${agendaBand(brief, context)}`
    : `<section class="panel"><h2>Create your first brand</h2><p>Your brands, approvals, and schedule show up here once you add one.</p>${manage ? `<a class="btn yes" href="/?tab=start">Create a brand</a>` : ""}</section>`
}`;
}

function upgradeOffer({ plan, status, subscribed, addonUnpaid }) {
  const starter = POSTPATH_TIERS.starter.price_usd;
  const addon = POSTPATH_TIERS.brand_command_center.price_usd;
  const growth = POSTPATH_TIERS.growth.price_usd;
  if (addonUnpaid || (subscribed && status === "past_due")) {
    return {
      note: "Your last payment did not go through, so Command Center is paused.",
      primary: ["/billing/portal", "Update payment"],
    };
  }
  if (plan === "pro" || plan === "starter") {
    return {
      note: `Add it to Starter for $${addon}/mo. Growth includes it for $${growth}/mo with up to 15 brands.`,
      primary: ["/billing/checkout?tier=brand_command_center", `Add Command Center · $${addon}/mo`],
      secondary: [subscribed ? "/billing/portal" : "/billing/checkout?tier=growth", "Switch to Growth"],
    };
  }
  return {
    note: `Starter plus Command Center is $${starter + addon}/mo for up to 3 brands. Growth includes it for $${growth}/mo with up to 15.`,
    primary: ["/billing/checkout?tier=starter&bcc=1", `Get Starter + Command Center · $${starter + addon}/mo`],
    secondary: ["/billing/checkout?tier=growth", `Get Growth · $${growth}/mo`],
  };
}

const EXAMPLE = [
  ["Harbor Fitness", "instagram", "Reconnect Instagram", "3 posts waiting until you sign in again.", "warn", "Reconnect"],
  ["Northside Coffee", "facebook", "Approve Facebook post", "Goes out tomorrow at 9:00 AM.", "info", "Approval"],
  ["Lakeview Dental", "youtube", "Nothing published or scheduled", "No posts in 7 days.", "", "Quiet"],
];

export function commandCenterPreview(offer) {
  const { note, primary, secondary } = upgradeOffer(offer);
  return `<section class="cc-offer reveal"><div class="pitch"><p class="eyebrow">Brand Command Center</p>
<h1>Run every brand from one screen</h1>
<p>See what needs you first, how each brand is doing, and everything going out next. Your AI reads the same list, so you can ask it what to do today.</p>
<ul class="ticks"><li>${icon("check")}Reconnects, failed posts, and approvals ranked by urgency</li><li>${icon("check")}Every brand's accounts, content mix, and next post</li><li>${icon("check")}A 7 or 14 day schedule across all brands</li><li>${icon("check")}One brief your AI can read and act on</li></ul>
<div class="actions"><a class="btn glow big" href="${esc(primary[0])}">${esc(primary[1])}</a>${secondary ? `<a class="btn no big" href="${esc(secondary[0])}">${esc(secondary[1])}</a>` : ""}</div>
<p class="note">${esc(note)}${primary[0].startsWith("/billing/checkout") ? ` <a href="/?tab=billing">Compare plans</a>` : ""}</p></div>
<figure class="cc-example"><figcaption>Example with made-up brands</figcaption>
<ol class="attention panel">${EXAMPLE.map(([name, platform, title, detail, tone, label]) => `<li>${brandOnNetwork({ name }, platform)}<div class="who"><p class="tags"><span class="pill ${tone}">${label}</span><span class="brand-tag">${name}</span></p><h3>${title}</h3><p class="note">${detail}</p></div></li>`).join("")}</ol>
<div class="cc-week" aria-hidden="true">${["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((day, index) => `<div><span>${day}</span>${[[0, 3], [1], [0, 5], [3], [1, 5], [], [0]][index].map((color) => `<i class="bc-${color}"></i>`).join("")}</div>`).join("")}</div></figure></section>`;
}
