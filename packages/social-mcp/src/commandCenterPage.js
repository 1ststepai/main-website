/**
 * The Command Center tab, or the upgrade preview. What needs attention and what is coming up come from the same
 * brief the MCP tool returns. The numbers come from the portfolio.
 */
import { METRIC_NETWORKS } from "./analytics.js";
import { POSTPATH_TIERS } from "./billing.js";
import { COMMAND_CENTER_PATH } from "./commandCenter.js";
import { brandTile, icon } from "./icons.js";
import { networkName } from "./notifications.js";
import { brandAvatar, brandOnNetwork, copyButton, esc, resultFigures, shortNumber, typePill, whenTag } from "./pages.js";
import { recoveryCard } from "./recoveryView.js";
import { RANGES, parseRange } from "./portfolio.js";

const COLORS = 8;
const TOP_ATTENTION = 3;
/** Enough to work through. Past this, the Approval Queue is the better list. */
const ALL_ATTENTION = 50;
const LISTED_CHANNELS = 4;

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

const REFRESHED = {
  started: ["ok", "Reading the latest numbers now. Reload this page in a minute to see them."],
  wait: ["ok", "Numbers were refreshed in the last 10 minutes. Try again a little later."],
};

const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;

/** Every choice on the page lives in its address, so links, drill-downs, and returns from other pages keep it. */
export function commandCenterHref({ brandId = "", days = 7, range = "30d", sort = "attention", all = false } = {}) {
  return [
    COMMAND_CENTER_PATH,
    brandId && `brand=${encodeURIComponent(brandId)}`,
    `range=${parseRange(range)}`,
    days === 14 && "days=14",
    sort === "name" && "sort=name",
    all && "attention=all",
  ].filter(Boolean).join("&");
}

export function commandCenterState(params, brandId = "") {
  return {
    brandId,
    days: params.get("days") === "14" ? 14 : 7,
    range: parseRange(params.get("range")),
    sort: params.get("sort") === "name" ? "name" : "attention",
    all: params.get("attention") === "all",
  };
}

const segment = (label, links) =>
  `<nav class="seg" aria-label="${label}">${links.map(({ href, text, name, on }) => `<a href="${esc(href)}"${name ? ` aria-label="${name}"` : ""}${on ? ' aria-current="true"' : ""}>${text}</a>`).join("")}</nav>`;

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
  failed_post: "Didn't send",
  delivery_uncertain: "Could not confirm",
  approval_needed: "Needs approval",
  schedule_collision: "Posts too close",
  silent_brand: "No posts lately",
};

function attentionRow(row, index, context) {
  const { profiles, postsById, env, manage, returnTo } = context;
  const profile = profiles.get(row.profile_id);
  const failedPost = row.kind === "failed_post" ? postsById?.get(row.post_id || row.id) : null;
  const recovery = failedPost ? recoveryCard(failedPost, { env, manage, returnTo, compact: true }) : "";
  return `<li>${row.platform ? brandOnNetwork(profile, row.platform) : brandAvatar(profile, "xl")}
<div class="who"><p class="tags"><span class="pill ${TONES[row.kind]}">${KIND_LABELS[row.kind]}</span><span class="brand-tag">${esc(row.brand)}</span></p>
${recovery ? "" : `<h3>${esc(row.title)}</h3>`}
${row.excerpt ? `<p class="text">${esc(row.excerpt)}</p>` : ""}
${recovery ? recovery : `<p class="note">${row.due_at ? `<strong>${whenTag(row.due_at)}.</strong> ` : ""}${esc(row.detail)}</p>`}</div>
<div class="act">${recovery ? "" : attentionAction(row, index, context)}</div></li>`;
}

function attentionBand(brief, context) {
  const { state } = context;
  const total = brief.attention.length;
  const rows = brief.attention.slice(0, state.all ? ALL_ATTENTION : TOP_ATTENTION);
  const list = rows.length
    ? `<ol class="attention panel">${rows.map((row, index) => attentionRow(row, index, context)).join("")}</ol>`
    : `<div class="panel all-clear"><div class="mark-ok">${icon("check")}</div><div><h3>All clear</h3><p class="note">Accounts are connected, nothing failed, and no post is waiting for you.</p></div></div>`;
  const more =
    total <= TOP_ATTENTION
      ? total ? `<span class="note">${plural(total, "item")}</span>` : ""
      : `<a class="more" href="${esc(commandCenterHref({ ...state, all: !state.all }))}#cc-attention">${state.all ? `Show top ${TOP_ATTENTION}` : `View all ${total}`}</a>`;
  return `<section class="stack tight reveal" style="--i:3" aria-labelledby="cc-attention"><div class="section-head"><h2 id="cc-attention">Needs attention</h2>${more}</div>
${list}${total > rows.length && state.all ? `<p class="note">The first ${rows.length} of ${total}. <a href="/owner">Open the Approval Queue</a> for the rest.</p>` : ""}</section>`;
}

const number = (value) => `<b title="${value.toLocaleString("en-US")}">${shortNumber.format(value)}</b>`;
/** The number, or the plain reason there is none. Never a zero nobody measured. */
const shownFigure = ({ value, note }) => (value === null ? `<span class="none">${esc(note)}</span>` : `${number(value)}${note ? `<small>${esc(note)}</small>` : ""}`);
const followerWord = (platform, value) => `${platform === "youtube" ? "subscriber" : "follower"}${value === 1 ? "" : "s"}`;
const ACCOUNT_COVERAGE = /^\d+ of \d+ accounts$/;
/** Overview cards stay scannable: a missing count is an em dash, and the reason stays on the title. */
const missingMark = (note) => `<span class="none" title="${esc(note || "Not available")}">—<span class="sr-only">${esc(note || "Not available")}</span></span>`;
const cardFigure = ({ value, note }) => (value === null ? missingMark(note) : number(value));

function cardFooter(card) {
  const coverage = [];
  for (const row of [card.followers, card.views, card.likes, card.comments]) {
    if (row?.note && ACCOUNT_COVERAGE.test(row.note) && !coverage.includes(row.note)) coverage.push(row.note);
  }
  const parts = [...(card.notes || []), ...coverage].filter(Boolean);
  return parts.length ? `<p class="note net-card-foot">${parts.map((note) => esc(note)).join(" · ")}</p>` : "";
}

function networkCard(card) {
  const name = networkName(card.platform);
  const head = `<p class="net">${brandTile(card.platform, 26)}<strong>${esc(name)}</strong>${card.posts ? `<span class="note">${plural(card.posts, "post")}</span>` : ""}</p>`;
  const notes = card.notes.map((note) => `<p class="note">${esc(note)}</p>`).join("");
  if (card.channels) {
    const rest = card.channels.length - LISTED_CHANNELS;
    const count = ({ value, note }, word) => (value === null ? missingMark(note) : `${number(value)} ${word}${value === 1 ? "" : "s"}`);
    return `<li class="net-card item">${head}<ul class="by-channel">${card.channels
      .slice(0, LISTED_CHANNELS)
      .map(({ brand, followers, views }) => `<li><strong>${esc(brand)}</strong><span>${count(followers, "subscriber")}${views.value === null ? "" : ` · ${count(views, "view")}`}</span></li>`)
      .join("")}</ul>${rest > 0 ? `<p class="note">${plural(rest, "more channel")} under Your brands</p>` : ""}${notes}<p class="note">YouTube does not allow adding channels together.</p></li>`;
  }
  // One reason is enough when it is the reason for everything on the card.
  if (!card.followers || (!card.posts && card.followers.value === null && card.notes.includes(card.followers.note))) return `<li class="net-card item quiet">${head}${notes}</li>`;
  const counts = [["Views", card.views], ["Likes", card.likes], ["Comments", card.comments]];
  const followerNote = card.followers.note && !ACCOUNT_COVERAGE.test(card.followers.note) ? `<small>${esc(card.followers.note)}</small>` : "";
  return `<li class="net-card item">${head}
<p class="big-figure">${card.followers.value === null ? missingMark(card.followers.note) : `${number(card.followers.value)} <span>${followerWord(card.platform, card.followers.value)}</span>${followerNote}`}</p>
<dl>${counts.map(([label, row]) => `<div><dt>${label}</dt><dd>${cardFigure(row)}</dd></div>`).join("")}</dl>${cardFooter(card)}</li>`;
}

function networkStrip(portfolio, { filtered }) {
  const { published, days, networks } = portfolio;
  const brands = portfolio.brands.size;
  return `<section class="reveal" style="--i:2" aria-label="Last ${days} days by network"><ul class="net-strip">
<li class="net-card item total"><p class="net">${icon("chart")}<strong>Published</strong></p><p class="big-figure">${number(published)} <span>post${published === 1 ? "" : "s"}</span></p><p class="note">In the last ${days} days${filtered || brands < 2 ? "" : `, across ${brands} brands`}. Counts are to date.</p></li>
${networks.map((card) => networkCard(card)).join("\n")}</ul></section>`;
}

function connectedIcons(brand) {
  const live = brand.channels.filter((row) => row.status !== "not_connected");
  if (!live.length) return `<span class="brand-nets note">No accounts connected</span>`;
  return `<ul class="brand-nets">${live
    .map(({ platform, status }) => {
      const [tone, words] = HEALTH[status] || HEALTH.not_connected;
      const about = `${networkName(platform)} ${words}`;
      return `<li title="${esc(about)}"><span class="on-net">${brandTile(platform, 22)}<span class="dot ${tone}"></span></span><span class="sr-only">${esc(about)}</span></li>`;
    })
    .join("")}</ul>`;
}

function publishedCount(portfolio, brandId) {
  return (portfolio.brands.get(brandId) || []).reduce((total, row) => total + row.posts, 0);
}

function nextPostTime(value) {
  if (!value) return "None";
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return "None";
  const part = (options) => at.toLocaleString("en-US", { timeZone: "UTC", ...options });
  const year = at.getUTCFullYear() === new Date().getUTCFullYear() ? {} : { year: "numeric" };
  return `<time datetime="${at.toISOString()}" data-local-time data-next-post>${part({ month: "short", day: "numeric", ...year })}, ${part({ hour: "numeric", minute: "2-digit" })} UTC</time>`;
}

function metricTile(value, label, { html = false } = {}) {
  return `<div class="brand-metric"><b>${html ? value : esc(String(value))}</b><span>${esc(label)}</span></div>`;
}

function brandFocus(brand, items) {
  if (items.some((row) => row.kind === "reconnect_needed") || brand.channels.some((row) => row.status === "needs_reconnect")) return "reconnect";
  if (items.some((row) => row.kind === "failed_post" || row.kind === "delivery_uncertain")) return "failed";
  if ((brand.draft_pending_count || 0) + (brand.account_change_count || 0) > 0) return "approval";
  if (brand.next_scheduled_at) return "on_track";
  if (brand.silent) return "quiet";
  return "on_track";
}

function brandStatus(brand, items) {
  const focus = brandFocus(brand, items);
  if (focus === "reconnect" || focus === "failed") return { tone: "warn", label: "Needs attention" };
  if (focus === "approval") return { tone: "info", label: "Waiting on approval" };
  if (focus === "quiet") return { tone: "", label: "No posts lately" };
  return { tone: "on", label: "On track" };
}

function brandNextStep(brand, items, { manage, approve, filtered, state }) {
  const focus = brandFocus(brand, items);
  const first = (kind) => items.find((row) => (Array.isArray(kind) ? kind.includes(row.kind) : row.kind === kind));
  if (focus === "reconnect") {
    const row = first("reconnect_needed");
    return {
      summary: row?.detail || "An account needs you to sign in again.",
      href: manage && row?.action?.url ? localHref(row.action.url, commandCenterHref(state)) : "",
      label: "Reconnect account",
    };
  }
  if (focus === "failed") {
    const row = first(["failed_post", "delivery_uncertain"]);
    const reviewable = row?.action?.url && /^\/(?:owner|approve)(?:\/|$)/.test(new URL(row.action.url, "https://postpath.local").pathname);
    return {
      summary: row?.title || "A post did not publish.",
      href: (manage || (approve && reviewable)) && row?.action?.url ? localHref(row.action.url, commandCenterHref(state)) : "",
      label: "View failed post",
    };
  }
  if (focus === "approval") {
    const drafts = brand.draft_pending_count || 0;
    const changes = brand.account_change_count || 0;
    if (drafts) {
      return {
        summary: drafts === 1 ? "1 draft is waiting for your approval." : `${drafts} drafts are waiting for your approval.`,
        href: approve || manage ? `/owner?brand=${encodeURIComponent(brand.profile_id)}` : "",
        label: drafts === 1 ? "Review 1 draft" : `Review ${drafts} drafts`,
      };
    }
    return {
      summary: changes === 1 ? "1 account change is waiting for review." : `${changes} account changes are waiting for review.`,
      href: manage ? `/owner?brand=${encodeURIComponent(brand.profile_id)}` : "",
      label: changes === 1 ? "Review account change" : "Review account changes",
    };
  }
  if (focus === "quiet") {
    return {
      summary: "Nothing is scheduled for the next 7 days.",
      href: `/?tab=calendar&brand=${encodeURIComponent(brand.profile_id)}`,
      label: "Open Calendar",
    };
  }
  if (!filtered) {
    return {
      summary: brand.next_scheduled_at ? "This brand is on track." : "This brand is on track.",
      href: commandCenterHref({ ...state, brandId: brand.profile_id, all: false }),
      label: "Open brand",
    };
  }
  return {
    summary: "This brand is on track.",
    href: `/?tab=calendar&brand=${encodeURIComponent(brand.profile_id)}`,
    label: "Open Calendar",
  };
}

function overviewStrip(brief, brands) {
  const score = brief.avg_quality_score;
  const cards = [
    [brands.length, "Total Brands"],
    [brief.waiting_approval ?? brands.reduce((total, brand) => total + brand.pending_count, 0), "Waiting Approval"],
    [brief.scheduled_this_week ?? brands.reduce((total, brand) => total + (brand.scheduled_week_count || 0), 0), "Scheduled This Week"],
    [score === null || score === undefined ? "—" : score, "Avg Quality Score"],
  ];
  return `<section class="cc-overview reveal" style="--i:1" aria-label="Workspace summary">${cards
    .map(([value, label]) => `<article class="cc-stat item"><b>${esc(String(value))}</b><span>${esc(label)}</span></article>`)
    .join("")}</section>`;
}

const COLUMNS = [["views", "Views"], ["likes", "Likes"], ["comments", "Comments"], ["shares", "Shares"]];

function networkTableRow(row) {
  const { platform, followers, average_interactions: average } = row;
  const cell = (label, content) => `<td data-label="${label}">${content}</td>`;
  const reason = row.views.note;
  const same = COLUMNS.filter(([key]) => !(platform === "youtube" && key === "shares")).every(([key]) => row[key].value === null && row[key].note === reason);
  const notes = row.notes.filter((note) => note !== followers.note && !(same && note === reason));
  const channelViews = row.channel_views ?? null;
  return `<tr><th scope="row"><span class="net">${brandTile(platform, 26)}<strong>${esc(networkName(platform))}</strong></span>${notes.map((note) => `<small>${esc(note)}</small>`).join("")}</th>
${cell(platform === "youtube" ? "Subscribers" : "Followers", `${shownFigure(followers)}${platform === "youtube" && followers.value !== null ? `<small>${followerWord(platform, followers.value)}</small>` : ""}${channelViews === null ? "" : `<small>${shortNumber.format(channelViews)} channel views, all time</small>`}`)}
${cell("Posts", number(row.posts))}
${
  same
    ? `<td class="why" colspan="${COLUMNS.length + 1}">${reason === followers.note ? "" : esc(reason)}</td>`
    : `${COLUMNS.map(([key, label]) => cell(label, shownFigure(row[key]))).join("")}${cell("Avg. interactions", average ? (average.value === null ? shownFigure(average) : `<b>${average.value.toLocaleString("en-US")}</b><small>per post</small>`) : `<span class="none">Not allowed by YouTube</span>`)}`
}</tr>`;
}

function brandDetails(brand, { portfolio, manage }) {
  const rows = portfolio.brands.get(brand.profile_id) || [];
  const mix = brand.content_mix.map((row) => typePill({ id: row.type, label: row.label }, ` <b>${row.count}</b>`)).join("");
  const table = rows.length
    ? `<div class="net-table"><table><caption class="sr-only">${esc(brand.name)}, posts published in the last ${portfolio.days} days, counts to date</caption><thead><tr><th scope="col">Network</th><th scope="col">Followers</th><th scope="col">Posts</th>${COLUMNS.map(([, label]) => `<th scope="col">${label}</th>`).join("")}<th scope="col">Avg. interactions</th></tr></thead><tbody>${rows.map(networkTableRow).join("")}</tbody></table></div>`
    : `<p class="note">No accounts connected yet.${manage ? ` <a href="/?tab=socials&amp;brand=${encodeURIComponent(brand.profile_id)}">Connect one in Socials</a>` : ""}</p>`;
  return `${table}${mix ? `<div class="mix">${mix}</div>` : ""}`;
}

function brandCard(brand, context, items) {
  const { profiles, colors, portfolio, manage, approve, filtered, state } = context;
  const status = brandStatus(brand, items);
  const next = brandNextStep(brand, items, { manage, approve, filtered, state });
  const published = publishedCount(portfolio, brand.profile_id);
  const score = brand.avg_quality_score;
  const brandHref = commandCenterHref({ ...state, brandId: brand.profile_id, all: false });
  return `<article class="brand-card item bc-${colors.get(brand.profile_id)}">
<header class="brand-card-top">${brandAvatar(profiles.get(brand.profile_id), "xl")}<div class="brand-card-id"><h3><a href="${esc(brandHref)}">${esc(brand.name)}</a></h3>${connectedIcons(brand)}</div><span class="pill ${status.tone}">${esc(status.label)}</span></header>
<div class="brand-metrics">${metricTile(brand.queued_count ?? brand.pending_count, "Queued")}${metricTile(score === null || score === undefined ? "—" : score, "Avg Score")}${metricTile(published, `Published (${portfolio.days}d)`)}${metricTile(nextPostTime(brand.next_scheduled_at), "Next Post", { html: true })}</div>
<footer class="brand-card-foot"><p>${esc(next.summary)}</p>${next.href ? `<a class="btn yes" href="${esc(next.href)}">${esc(next.label)}<span class="sr-only"> for ${esc(brand.name)}</span></a>` : `<span class="note">Ask the workspace owner</span>`}</footer>
</article>`;
}

function brandsBand(brief, context) {
  const { colors, state, portfolio } = context;
  if (context.filtered) {
    const items = brief.attention.filter((row) => row.profile_id === brief.profile_id);
    return `<section class="stack tight reveal" style="--i:4" aria-labelledby="cc-brands"><div class="section-head"><h2 id="cc-brands">By network</h2><span class="note">Posts from the last ${portfolio.days} days, counts to date</span></div>
${brandCard(brief.brands[0], context, items)}
<div class="brand-line item open bc-${colors.get(brief.profile_id)}"><div class="drawer">${brandDetails(brief.brands[0], context)}</div></div></section>`;
  }
  // The brief ranks attention, so a brand's first item says how urgent it is.
  const items = new Map(brief.brands.map((brand) => [brand.profile_id, []]));
  const urgency = new Map();
  brief.attention.forEach((row, index) => {
    items.get(row.profile_id).push(row);
    if (!urgency.has(row.profile_id)) urgency.set(row.profile_id, index);
  });
  const rank = (brand) => urgency.get(brand.profile_id) ?? Infinity;
  const byName = (a, b) => a.name.localeCompare(b.name);
  const brands = [...brief.brands].sort((a, b) => (state.sort === "attention" && rank(a) !== rank(b) ? rank(a) - rank(b) : byName(a, b)));
  const sort = (value, text) => ({ href: `${commandCenterHref({ ...state, sort: value })}#cc-brands`, text, on: state.sort === value });
  return `<section class="stack tight reveal" style="--i:4" aria-labelledby="cc-brands"><div class="section-head"><h2 id="cc-brands">Your brands</h2>${brands.length > 1 ? segment("Sort brands", [sort("attention", "Needs attention"), sort("name", "Name")]) : ""}</div>
<div class="brand-cards">${brands.map((brand) => brandCard(brand, context, items.get(brand.profile_id))).join("\n")}</div></section>`;
}

const TYPE_GLYPHS = { video: "video", short: "short", photo: "image", carousel: "layers", link: "link", media: "image" };

function topPostRow(post, { profiles, brandNames }) {
  const figures = resultFigures(post).map(({ label, value }) => `<b>${value}</b> ${label}`);
  if (post.shares !== null) figures.push(`<b>${shortNumber.format(post.shares)}</b> share${post.shares === 1 ? "" : "s"}`);
  const text = esc(post.excerpt);
  return `<li><span class="thumb">${icon(TYPE_GLYPHS[post.type] || "text")}${post.thumbnail ? `<img src="${esc(post.thumbnail)}" alt="" loading="lazy" data-optional />` : ""}</span>
<div class="who"><p class="tags">${brandAvatar(profiles.get(post.profile_id), "lg")}<span class="brand-tag">${esc(brandNames.get(post.profile_id))}</span></p>
<p class="text">${text}</p><p class="figures">${figures.map((figure) => `<span>${figure}</span>`).join(" · ")}</p>${post.url ? `<a href="${esc(post.url)}" target="_blank" rel="noopener noreferrer">View post<span class="sr-only"> on ${esc(networkName(post.platform))}: ${text}</span>${icon("external")}</a>` : ""}</div></li>`;
}

function topPostsBand({ top, days }, context) {
  const body = top.length
    ? `<div class="top-posts">${top
        .map(({ platform, posts }) => `<section class="panel"><h3 class="net">${brandTile(platform, 26)}${esc(networkName(platform))}<span class="note">by ${platform === "youtube" ? "views" : "interactions"}</span></h3><ol>${posts.map((post) => topPostRow(post, context)).join("")}</ol></section>`)
        .join("")}</div>`
    : `<div class="panel all-clear"><div><h3>No measured posts in the last ${days} days</h3><p class="note">The best posts on each network show up here once their numbers are in.</p></div></div>`;
  return `<section class="stack tight reveal" style="--i:5" aria-labelledby="cc-top"><div class="section-head"><h2 id="cc-top">Top posts</h2>${top.length > 1 ? `<span class="note">Ranked within each network</span>` : ""}</div>
${body}</section>`;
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
  const span = (days) => ({ href: `${commandCenterHref({ ...context.state, days })}#cc-agenda`, text: `${days} days`, on: brief.days === days });
  const target = brief.profile_id ? brief.brands[0].name : "my brands";
  return `<section class="stack tight reveal" style="--i:6" aria-labelledby="cc-agenda"><div class="section-head"><div><h2 id="cc-agenda">Coming up</h2>${rows ? `<p class="note" data-zone>Times are in UTC</p>` : ""}</div>${segment("Agenda length", [span(7), span(14)])}</div>
${
  rows
    ? `<ol class="agenda panel" data-agenda>${rows}</ol>${more > 0 ? `<p class="note">${plural(more, "more post")} in this window. <a href="/owner">Open the Approval Queue</a></p>` : ""}`
    : !context.manage
      ? `<div class="panel all-clear"><div><h3>Nothing in the next ${brief.days} days</h3><p class="note">Approved posts show up here once they have a time.</p></div></div>`
      : `<div class="panel all-clear"><div><h3>Nothing in the next ${brief.days} days</h3><p class="note" id="cc-plan">Plan the next ${brief.days} days in PostPath for ${esc(target)}. Suggest a date and time for each post and save them as drafts for my approval.</p></div>${copyButton("cc-plan", "Copy AI prompt", "no")}</div>`
}</section>`;
}

function portfolioHasNumbers(portfolio) {
  if (!portfolio) return false;
  if (portfolio.measured_at || portfolio.published > 0) return true;
  return (portfolio.networks || []).some((card) =>
    [card.followers, card.views, card.likes, card.comments].some((figure) => figure && figure.value !== null && figure.value !== undefined) ||
    (card.channels || []).some((channel) => channel.followers?.value != null || channel.views?.value != null),
  );
}

function pageHead({ brief, brands, portfolio, state, filtered, returnTo, manage }) {
  const title = filtered ? brief.brands[0].name : "Command Center";
  if (!brands.length) return `<header class="page-head reveal"><div><h1>${title}</h1><p>One place to see how every brand is doing, what needs you, and what goes out next.</p></div></header>`;
  const measurable = brief.brands.some((brand) => brand.channels.some(({ platform, status }) => METRIC_NETWORKS.includes(platform) && status !== "not_connected"));
  const numbersShown = portfolioHasNumbers(portfolio);
  const updated = portfolio.measured_at
    ? `Numbers updated ${whenTag(portfolio.measured_at)}`
    : numbersShown
      ? "Published counts are shown below."
      : measurable
        ? "Numbers have not been read yet"
        : "";
  const range = Object.entries(RANGES).map(([value, days]) => ({ href: commandCenterHref({ ...state, range: value }), text: value, name: `Last ${days} days`, on: state.range === value }));
  return `<header class="page-head cc-head reveal"><div>${filtered ? `<a class="more" href="${esc(commandCenterHref({ ...state, brandId: "", all: false }))}">${icon("back")}All brands</a>` : ""}<h1>${esc(title)}</h1><p>${filtered ? "" : `${plural(brands.length, "brand")}. `}${updated}</p></div>
<div class="cc-tools">${segment("Posts published in", range)}${manage && measurable ? `<form method="post" action="/owner/metrics/refresh"><input type="hidden" name="return" value="${esc(returnTo)}" /><button class="btn no" type="submit" data-busy-label="Refreshing">${icon("refresh")}<span data-label>Refresh</span></button></form>` : ""}</div></header>`;
}

export function commandCenterBody({ brief, portfolio, brands, state, reviewed = "", refreshed = "", posts = [], env = process.env, access: { manage, approve = manage } = { manage: true, approve: true } }) {
  const profiles = new Map(brands.map((brand) => [brand.id, brand]));
  const colors = new Map(brands.map((brand, index) => [brand.id, index % COLORS]));
  const brandNames = new Map(brands.map((brand) => [brand.id, brand.name]));
  const filtered = Boolean(brief.profile_id);
  const returnTo = commandCenterHref(state);
  const postsById = new Map((posts || []).map((post) => [post.id, post]));
  const context = { profiles, colors, brandNames, returnTo, state, portfolio, filtered, manage, approve, postsById, env };
  const [tone, ownerMessage, memberMessage] = REVIEWED[reviewed] || (manage && REFRESHED[refreshed]) || [];
  const message = manage ? ownerMessage : memberMessage || ownerMessage;
  return `${pageHead({ brief, brands, ...context })}
${message ? `<p class="${tone}" role="status">${icon(tone === "ok" ? "check" : "alert")}${message}</p>` : ""}
${
  brands.length
    ? `${overviewStrip(brief, brief.brands)}
${networkStrip(portfolio, context)}
${attentionBand(brief, context)}
${brandsBand(brief, context)}
${topPostsBand(portfolio, context)}
${agendaBand(brief, context)}`
    : `<section class="panel empty-action"><h1>Create your first brand</h1><p>Add a brand to see approvals, accounts, and the schedule in one place.</p>${manage ? `<a class="btn yes" href="/?tab=start">Create your first brand</a>` : ""}<p class="note"><a href="/?tab=billing">See plans</a></p></section>`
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
<ul class="ticks"><li>${icon("check")}Reconnects, failed posts, and approvals ranked by urgency</li><li>${icon("check")}Followers, views, likes, and comments for every brand, by network</li><li>${icon("check")}A 7 or 14 day schedule across all brands</li><li>${icon("check")}One brief your AI can read and act on</li></ul>
<div class="actions"><a class="btn glow big" href="${esc(primary[0])}">${esc(primary[1])}</a></div>
<p class="note">${esc(note)} <a href="/?tab=billing">See plans</a></p></div>
<figure class="cc-example"><figcaption>Example with made-up brands</figcaption>
<ol class="attention panel">${EXAMPLE.map(([name, platform, title, detail, tone, label]) => `<li>${brandOnNetwork({ name }, platform)}<div class="who"><p class="tags"><span class="pill ${tone}">${label}</span><span class="brand-tag">${name}</span></p><h3>${title}</h3><p class="note">${detail}</p></div></li>`).join("")}</ol>
<div class="cc-week" aria-hidden="true">${["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((day, index) => `<div><span>${day}</span>${[[0, 3], [1], [0, 5], [3], [1, 5], [], [0]][index].map((color) => `<i class="bc-${color}"></i>`).join("")}</div>`).join("")}</div></figure></section>`;
}
