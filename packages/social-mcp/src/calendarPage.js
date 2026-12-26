/**
 * Calendar tab HTML. Days are keyed in UTC; workspace.js rewrites times (and can regroup) into the viewer's zone.
 */
import {
  CALENDAR_PLATFORMS,
  MONTH_CHIP_LIMIT,
  WEEK_CHIP_LIMIT,
  calendarHref,
  monthKey,
  shiftMonth,
  shiftWeek,
} from "./calendar.js";
import { icon } from "./icons.js";
import { TIKTOK_INBOX_LABEL } from "./tiktokInbox.js";
import { networkName } from "./notifications.js";
import { WEEKDAYS } from "./postView.js";
import { copyButton, esc, sendBackForm, typePill } from "./pages.js";

const COLORS = 8;
const STATUS = {
  scheduled: ["on", "Scheduled"],
  pending: ["warn", "Needs review"],
  published: ["", "Published"],
  inbox_handoff: ["info", TIKTOK_INBOX_LABEL],
  held: ["bad", "Failed / held"],
};

const PLATFORM_SHORT = {
  facebook: "FB",
  instagram: "IG",
  youtube: "YT",
  linkedin: "LI",
  pinterest: "Pin",
  tiktok: "TT",
};

const PLATFORM_LABELS = {
  all: "All platforms",
  facebook: "Facebook",
  instagram: "Instagram",
  youtube: "YouTube",
  linkedin: "LinkedIn",
  pinterest: "Pinterest",
  tiktok: "TikTok",
};

const segment = (label, links) =>
  `<nav class="seg" aria-label="${label}">${links
    .map(({ href, text, on }) => `<a href="${esc(href)}"${on ? ' aria-current="true"' : ""}>${text}</a>`)
    .join("")}</nav>`;

function hrefOf(state, patch = {}) {
  return calendarHref({
    view: patch.view ?? state.view,
    brandId: patch.brandId ?? state.brandId,
    platform: patch.platform ?? state.platform,
    month: patch.month ?? state.month,
    week: patch.week ?? state.week,
  });
}

function statusPill(status) {
  const [tone, label] = STATUS[status] || STATUS.scheduled;
  return `<span class="pill ${tone}">${label}</span>`;
}

function withReturn(href, returnTo) {
  const sep = href.includes("?") ? "&" : "?";
  return `${href}${sep}return=${encodeURIComponent(returnTo)}`;
}

function approvePath(url) {
  try {
    const { pathname } = new URL(url, "https://postpath.invalid");
    return pathname.startsWith("/approve/") ? pathname : "";
  } catch {
    return "";
  }
}

function compactUtc(ms) {
  const at = new Date(ms);
  const hour24 = at.getUTCHours();
  const minute = at.getUTCMinutes();
  const suffix = hour24 >= 12 ? "p" : "a";
  const hour = ((hour24 + 11) % 12) + 1;
  return minute ? `${hour}:${String(minute).padStart(2, "0")}${suffix}` : `${hour}${suffix}`;
}

function densityOf(count) {
  if (count <= 0) return "0";
  if (count === 1) return "1";
  if (count <= 3) return "2";
  return "3";
}

function draftPrompt({ day, brand, hour, platform }) {
  const when = hour == null ? day : `${day} around ${String(hour).padStart(2, "0")}:00 UTC`;
  const net = platform ? ` on ${networkName(platform)}` : "";
  const who = brand ? ` for ${brand}` : "";
  return `Draft a post${who}${net} scheduled for ${when} and save it to PostPath for my approval.`;
}

function postChip(row, { profiles, colors, returnTo }) {
  const profile = profiles.get(row.profile_id) || { id: row.profile_id, name: row.profile_id };
  const color = colors.get(row.profile_id) ?? 0;
  const href = row.external ? row.href : withReturn(row.href, returnTo);
  const attrs = row.external ? ' target="_blank" rel="noopener noreferrer"' : "";
  const net = PLATFORM_SHORT[row.platform] || String(row.platform || "").slice(0, 2).toUpperCase();
  return `<a class="cal-chip bc-${color} is-${esc(row.status)}" href="${esc(href)}"${attrs} data-cal-open="${esc(row.id)}" data-day="${esc(row.day)}" data-utc="${esc(row.iso)}" data-brand="${esc(row.profile_id)}">
<span class="cal-net">${esc(net)}</span>
<span class="cal-dot" aria-hidden="true"></span>
<time datetime="${esc(row.iso)}" data-utc="${esc(row.iso)}" data-compact-time>${esc(compactUtc(row.at))}</time>
<span class="cal-chip-text">${esc(row.excerpt)}</span>
</a>`;
}

function agendaRow(row, { profiles, colors, returnTo }) {
  const profile = profiles.get(row.profile_id) || { id: row.profile_id, name: row.profile_id };
  const color = colors.get(row.profile_id) ?? 0;
  const href = row.external ? row.href : withReturn(row.href, returnTo);
  const attrs = row.external ? ' target="_blank" rel="noopener noreferrer"' : "";
  const net = PLATFORM_SHORT[row.platform] || String(row.platform || "").slice(0, 2).toUpperCase();
  return `<a class="cal-agenda-row bc-${color} is-${esc(row.status)}" href="${esc(href)}"${attrs} data-cal-open="${esc(row.id)}" data-day="${esc(row.day)}" data-utc="${esc(row.iso)}">
<time datetime="${esc(row.iso)}" data-utc="${esc(row.iso)}" data-compact-time>${esc(compactUtc(row.at))}</time>
<span class="cal-net">${esc(net)}</span>
<span class="cal-dot" aria-hidden="true"></span>
<span class="cal-agenda-brand">${esc(profile.name || profile.id)}</span>
<span class="cal-chip-text">${esc(row.excerpt)}</span>
${statusPill(row.status)}
</a>`;
}

function nudgeBlock(hint, dayKey, index) {
  const id = `cal-nudge-${dayKey}-${index}`;
  const prompt = draftPrompt({ day: dayKey, brand: hint.brand, hour: hint.hour, platform: hint.platform });
  const best = hint.kind === "best";
  const title = best ? "Best window" : "Open slot";
  const detail = best ? bestWindowDetail(hint) : `${esc(hint.brand)} · nothing scheduled for over 3 days`;
  const action = best ? "Schedule in slot" : "Draft for this day";
  return `<div class="cal-nudge ${hint.kind}" data-day="${esc(dayKey)}">
<p class="cal-nudge-head">${icon(best ? "clock" : "calendar")}<strong>${title}</strong></p>
<p class="note">${detail}</p>
<p class="sr-only" id="${id}">${esc(prompt)}</p>
<div class="cal-nudge-actions">${copyButton(id, action, "quiet")}
<a class="btn quiet" href="/?tab=ai">Open Connect AI</a></div>
</div>`;
}

function bestWindowDetail(hint) {
  const network = hint.platform ? ` · ${esc(networkName(hint.platform))}` : "";
  const slot = `${Number(hint.weekday)}-${Number(hint.hour)}`;
  return `${esc(hint.brand)}${network} · <span data-utc-slot="${slot}">${esc(hint.label)}</span>`;
}

function dayCell(day, { postsByDay, nudges, profiles, colors, returnTo, today, chipLimit, view }) {
  const posts = postsByDay.get(day.key) || [];
  const hints = nudges.get(day.key) || [];
  const classes = ["cal-day", !day.inMonth && "is-out", day.key === today && "is-today", posts.length && "has-posts"].filter(Boolean).join(" ");
  const label = new Date(day.ms).toLocaleString("en-US", { timeZone: "UTC", weekday: "long", month: "long", day: "numeric", year: "numeric" });
  const extra = Math.max(0, posts.length - chipLimit);
  const moreHref = `#day-${day.key}`;
  const count = posts.length ? `<span class="cal-count" data-day-count>${posts.length}</span>` : "";
  const more = extra
    ? `<a class="cal-more" href="${esc(moreHref)}" data-cal-day="${esc(day.key)}">+${extra} more</a>`
    : "";
  const hintMark = !posts.length && hints.length ? `<span class="cal-hint" title="${hints[0].kind === "best" ? "Best window" : "Open slot"}"></span>` : "";
  return `<section class="${classes}" data-day="${esc(day.key)}" data-density="${densityOf(posts.length)}" aria-label="${esc(label)}">
<header class="cal-day-head"><button class="cal-day-open" type="button" data-cal-day="${esc(day.key)}"><span class="num">${day.day}</span></button>${count}<span class="sr-only">${WEEKDAYS[day.weekday]}</span></header>
<div class="cal-day-body" data-chip-limit="${chipLimit}">${posts.map((row) => postChip(row, { profiles, colors, returnTo })).join("")}${more}${hintMark}</div>
</section>`;
}

function miniStrip(days, { postsByDay, today }) {
  return `<div class="cal-mini" aria-label="Month overview">${days
    .map((day) => {
      const count = (postsByDay.get(day.key) || []).length;
      const classes = ["cal-mini-day", !day.inMonth && "is-out", day.key === today && "is-today", count && "has-posts"].filter(Boolean).join(" ");
      return `<a class="${classes}" href="#day-${esc(day.key)}" data-cal-day="${esc(day.key)}" data-density="${densityOf(count)}"><span>${day.day}</span>${count ? `<b>${count}</b>` : ""}</a>`;
    })
    .join("")}</div>`;
}

function filters({ state, brands, platforms = CALENDAR_PLATFORMS }) {
  const viewLinks = [
    { href: hrefOf(state, { view: "agenda" }), text: "Agenda", on: state.view === "agenda" },
    { href: hrefOf(state, { view: "week" }), text: "Week", on: state.view === "week" },
    { href: hrefOf(state, { view: "month" }), text: "Month", on: state.view === "month" },
  ];
  const brandOptions = [
    `<option value=""${!state.brandId ? " selected" : ""}>All brands</option>`,
    ...brands.map((brand) => `<option value="${esc(brand.id)}"${state.brandId === brand.id ? " selected" : ""}>${esc(brand.name)}</option>`),
  ].join("");
  const platformOptions = ["all", ...platforms]
    .map((id) => `<option value="${esc(id)}"${state.platform === id ? " selected" : ""}>${esc(PLATFORM_LABELS[id])}</option>`)
    .join("");
  return `<div class="cal-tools">
${segment("Calendar view", viewLinks)}
<form class="cal-filters" method="get" action="/">
<input type="hidden" name="tab" value="calendar" />
<input type="hidden" name="view" value="${esc(state.view)}" />
${state.view === "week" ? `<input type="hidden" name="week" value="${esc(state.week)}" />` : `<input type="hidden" name="month" value="${esc(monthKey(state.month))}" />`}
<label class="cal-filter">Brand
<select name="brand" aria-label="Filter by brand" data-auto-submit>${brandOptions}</select></label>
<label class="cal-filter">Platform
<select name="platform" aria-label="Filter by platform" data-auto-submit>${platformOptions}</select></label>
<noscript><button class="btn quiet" type="submit">Apply</button></noscript>
</form>
</div>`;
}

const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

function navTitle(state) {
  if (state.view === "week") {
    const [y, m, d] = state.week.split("-").map(Number);
    const start = new Date(Date.UTC(y, m - 1, d));
    const end = new Date(Date.UTC(y, m - 1, d + 6));
    const left = `${MONTHS_SHORT[start.getUTCMonth()]} ${start.getUTCDate()}`;
    let right = `${MONTHS_SHORT[end.getUTCMonth()]} ${end.getUTCDate()}, ${end.getUTCFullYear()}`;
    if (start.getUTCMonth() === end.getUTCMonth()) right = `${end.getUTCDate()}, ${end.getUTCFullYear()}`;
    return `${left} – ${right}`;
  }
  return `${MONTHS_LONG[state.month.month - 1]} ${state.month.year}`;
}

function periodNav(state, now = Date.now()) {
  const at = new Date(now);
  const thisMonth = { year: at.getUTCFullYear(), month: at.getUTCMonth() + 1 };
  const thisWeek = `${thisMonth.year}-${String(thisMonth.month).padStart(2, "0")}-${String(at.getUTCDate()).padStart(2, "0")}`;
  if (state.view === "week") {
    return {
      prev: hrefOf(state, { week: shiftWeek(state.week, -7) }),
      next: hrefOf(state, { week: shiftWeek(state.week, 7) }),
      today: hrefOf(state, { week: thisWeek }),
    };
  }
  return {
    prev: hrefOf(state, { month: shiftMonth(state.month, -1) }),
    next: hrefOf(state, { month: shiftMonth(state.month, 1) }),
    today: hrefOf(state, { month: thisMonth }),
  };
}

function volumeStrip({ volume, state, colors }) {
  if (!volume) return "";
  const pills = (volume.byBrand || [])
    .map((brand, index) => {
      const on = state.brandId === brand.id;
      const href = hrefOf(state, { brandId: on ? "" : brand.id });
      return `<a class="cal-brand-pill bc-${colors.get(brand.id) ?? index % COLORS}" href="${esc(href)}"${on ? ' aria-current="true"' : ""}><i aria-hidden="true"></i>${esc(brand.name)} <b>${brand.count}</b></a>`;
    })
    .join("");
  return `<section class="cal-volume" aria-label="Scheduled volume">
<div class="cal-volume-stats">
<p><b>${volume.scheduled}</b><span>Total scheduled</span></p>
<p><b>${volume.pending}</b><span>Needs review</span></p>
<p><b>${volume.published}</b><span>Published</span></p>
<p><b>${esc(volume.coverage)}</b><span>${volume.empty} empty day${volume.empty === 1 ? "" : "s"}</span></p>
</div>
${pills ? `<div class="cal-brand-pills" aria-label="Posts by brand">${pills}</div>` : ""}
</section>`;
}

function learnedNoteCopy(bestTimes) {
  if (!bestTimes.length) {
    return `<p class="note cal-learn">No learned best-time windows yet. They appear after enough Facebook or Instagram posts have real measured results, or from Brand Memory approval times. YouTube never gets a derived score.</p>`;
  }
  const fromResults = bestTimes.some((row) => row.source === "performance");
  const fromMemory = bestTimes.some((row) => row.source === "memory");
  let source = "approval times";
  if (fromResults && fromMemory) source = "post results and Brand Memory";
  else if (fromResults) source = "post results";
  return `<p class="note cal-learn">Best windows use stored ${source}. YouTube never gets a derived best-time score.</p>`;
}

function emptyState({ brands, manage, items }) {
  if (!brands.length) {
    const create = manage ? `<a class="btn yes" href="/?tab=start">Create a brand</a>` : "";
    return `<div class="panel all-clear"><div><h3>Create a brand to plan posts</h3><p class="note">Your calendar fills in once you have brands and drafts.</p></div>${create}</div>`;
  }
  if (!items.length) {
    return `<div class="panel all-clear"><div><h3>Nothing on the calendar yet</h3><p class="note">Scheduled posts, drafts waiting for approval, and recent publishes show up here. Best windows appear after enough posts have real stats — never invented scores.</p></div>
<a class="btn no" href="/owner">Open Approval Queue</a></div>`;
  }
  return "";
}

function periodItems(items, days, view) {
  if (view === "week") {
    const keys = new Set(days.map((day) => day.key));
    return items.filter((row) => keys.has(row.day));
  }
  const keys = new Set(days.filter((day) => day.inMonth).map((day) => day.key));
  return items.filter((row) => keys.has(row.day));
}

function agendaList({ items, days, view, profiles, colors, returnTo }) {
  const rows = periodItems(items, days, view);
  if (!rows.length) return "";
  const counts = new Map();
  for (const row of rows) counts.set(row.day, (counts.get(row.day) || 0) + 1);
  let day = "";
  const html = rows
    .map((row) => {
      const name = new Date(row.at).toLocaleString("en-US", { timeZone: "UTC", weekday: "long", month: "short", day: "numeric" });
      const head =
        row.day === day
          ? ""
          : `<li class="day" id="day-${esc(row.day)}" data-day-head="${esc(row.day)}"><span>${name}</span><b>${counts.get(row.day)}</b></li>`;
      day = row.day;
      return `${head}<li class="slot">${agendaRow(row, { profiles, colors, returnTo })}</li>`;
    })
    .join("");
  return `<ol class="agenda cal-agenda" data-agenda data-cal-agenda>${html}</ol>`;
}

function detailCard(row, { profiles, colors, returnTo, actions, access }) {
  const profile = profiles.get(row.profile_id) || { id: row.profile_id, name: row.profile_id };
  const color = colors.get(row.profile_id) ?? 0;
  const action = actions[row.id] || {};
  const review = row.external ? row.href : withReturn(row.href, returnTo);
  const approve = action.approve_path ? `${action.approve_path}?return=${encodeURIComponent(returnTo)}` : "";
  const media = row.preview
    ? `<div class="cal-detail-media"><img src="${esc(row.preview)}" alt="" data-optional /></div>`
    : "";
  const approveBtn =
    access.approve && row.needs_approval && approve
      ? `<form method="post" action="${esc(approve)}"><button class="btn glow" type="submit" name="decision" value="approve">Approve</button></form>`
      : "";
  const reviewLabel = row.needs_approval ? "Review / send back" : row.status === "scheduled" ? "Open post" : "View";
  const sendBack = access.approve && (row.status === "scheduled" || row.needs_approval) ? sendBackForm({ id: row.id }, { returnTo }) : "";
  const reviewBtn = row.external
    ? `<a class="btn no" href="${esc(row.href)}" target="_blank" rel="noopener noreferrer">View live</a>`
    : `<a class="btn no" href="${esc(review)}">${reviewLabel}</a>`;
  const del =
    access.manage && action.can_delete
      ? `<form method="post" action="/owner/post/delete"><input type="hidden" name="post_id" value="${esc(row.id)}" /><input type="hidden" name="return" value="${esc(returnTo)}" /><button class="btn quiet danger" type="submit" data-confirm="Delete this post? This can't be undone.">Delete</button></form>`
      : "";
  return `<article class="cal-detail bc-${color}" id="cal-detail-${esc(row.id)}" hidden data-cal-detail="${esc(row.id)}">
<p class="cal-detail-kicker"><span class="cal-net">${esc(PLATFORM_SHORT[row.platform] || row.platform)}</span>${statusPill(row.status)}</p>
<h3>${esc(profile.name || profile.id)}</h3>
<p class="note">${esc(networkName(row.platform) || row.platform)} · <time datetime="${esc(row.iso)}" data-utc="${esc(row.iso)}" data-local-time>${esc(new Date(row.at).toLocaleString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }))} UTC</time></p>
${media}
<p class="cal-detail-caption">${esc(row.caption || row.excerpt)}</p>
<p class="tags">${typePill({ id: row.type_id, label: row.type_label })}</p>
<div class="cal-detail-actions">${approveBtn}${reviewBtn}${sendBack}${del}</div>
</article>`;
}

function dayPanels({ days, postsByDay, nudges, profiles, colors, returnTo }) {
  return days
    .map((day) => {
      const posts = postsByDay.get(day.key) || [];
      const hints = nudges.get(day.key) || [];
      if (!posts.length && !hints.length) return "";
      const label = new Date(day.ms).toLocaleString("en-US", { timeZone: "UTC", weekday: "long", month: "long", day: "numeric" });
      return `<div class="cal-day-panel" id="cal-day-panel-${esc(day.key)}" hidden data-cal-day-panel="${esc(day.key)}">
<p class="cal-detail-kicker">${esc(label)} · ${posts.length} post${posts.length === 1 ? "" : "s"}</p>
<div class="cal-day-panel-list">${posts.map((row) => agendaRow(row, { profiles, colors, returnTo })).join("")}</div>
${hints.map((hint, index) => nudgeBlock(hint, day.key, index)).join("")}
</div>`;
    })
    .join("");
}

function drawerShell() {
  return `<dialog class="cal-drawer" id="cal-drawer" aria-labelledby="cal-drawer-title">
<div class="cal-drawer-in">
<header class="dialog-head"><h2 id="cal-drawer-title">Post</h2><button class="icon-btn" type="button" data-close-dialog aria-label="Close">${icon("close")}</button></header>
<div class="cal-drawer-body" data-cal-drawer-body></div>
</div>
</dialog>`;
}

/** Full calendar tab body. */
export function calendarBody({
  model,
  profiles = [],
  access = { manage: true, approve: true },
  platforms = CALENDAR_PLATFORMS,
  actions = {},
  cadenceHtml = "",
  respaceHtml = "",
}) {
  const { state, brands, days, items, postsByDay, nudges, bestTimes, volume } = model;
  const profileMap = new Map(profiles.map((profile) => [profile.id, profile]));
  for (const brand of brands) if (!profileMap.has(brand.id)) profileMap.set(brand.id, brand);
  const colors = new Map(brands.map((brand, index) => [brand.id, index % COLORS]));
  const returnTo = hrefOf(state);
  const today = new Date(state.now).toISOString().slice(0, 10);
  const nav = periodNav(state, state.now);
  const title = navTitle(state);
  const weekdays = state.view === "week" ? ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] : ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const chipLimit = state.view === "week" ? WEEK_CHIP_LIMIT : MONTH_CHIP_LIMIT;
  const context = { postsByDay, nudges, profiles: profileMap, colors, returnTo, today, chipLimit, view: state.view };
  const learnedNote = learnedNoteCopy(bestTimes);
  const agendaItems = periodItems(items, days, state.view);
  const agenda = agendaItems.length
    ? agendaList({ items: agendaItems, days, view: state.view, profiles: profileMap, colors, returnTo })
    : `<div class="panel all-clear"><div><h3>No posts in this ${esc(state.view)}</h3><p class="note">Switch brands or platforms, or draft the next post from Connect AI.</p></div></div>`;
  const showGrid = state.view !== "agenda";
  const details = items.map((row) => detailCard(row, { profiles: profileMap, colors, returnTo, actions, access })).join("");

  const agendaView = `<section class="cal-agenda-view reveal" style="--i:2" aria-label="Agenda">${agenda}</section>`;
  const gridView = `<div class="cal-desktop reveal" style="--i:2" data-cal-grid data-view="${esc(state.view)}">
<div class="cal-weekdays" aria-hidden="true">${weekdays.map((day) => `<span>${day}</span>`).join("")}</div>
<div class="cal-grid cal-${esc(state.view)}">${days.map((day) => dayCell(day, context)).join("")}</div>
</div>
<section class="cal-mobile stack tight reveal" style="--i:2" aria-label="Agenda">
${miniStrip(days, { postsByDay, today })}
<div class="section-head"><h2>Agenda</h2><span class="note" data-zone>Times are in UTC</span></div>
${agenda}
</section>`;
  return `<div class="cal-app" data-cal-app data-view="${esc(state.view)}">
<header class="page-head cal-head reveal"><div><h1>Calendar</h1><p>See how far content is scheduled across your brands. <span data-zone>Times convert to your time zone</span>.</p></div>
${access.edit === false ? "" : `<a class="btn yes desk-only" href="/workspace/compose${state.brandId ? `?brand=${encodeURIComponent(state.brandId)}` : ""}">${icon("plus")}New Post</a>`}
${filters({ state, brands, platforms })}</header>
${showGrid ? "" : agendaView}
${respaceHtml}
${cadenceHtml}
${volumeStrip({ volume, state, colors })}
<div class="cal-nav reveal" style="--i:1">
<a class="btn quiet" href="${esc(nav.prev)}" aria-label="Previous">${icon("back")}</a>
<h2>${esc(title)}</h2>
<a class="btn quiet" href="${esc(nav.next)}" aria-label="Next">${icon("arrow")}</a>
<a class="btn no" href="${esc(nav.today)}">Today</a>
</div>
${learnedNote}
${emptyState({ brands, manage: access.manage, items })}
${showGrid ? gridView : ""}
<div class="cal-store" hidden>${details}${dayPanels({ days, postsByDay, nudges, profiles: profileMap, colors, returnTo })}</div>
${drawerShell()}
</div>`;
}
