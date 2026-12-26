/**
 * Calendar tab HTML. Days are keyed in UTC; workspace.js rewrites times (and can regroup) into the viewer's zone.
 */
import {
  CALENDAR_PLATFORMS,
  calendarHref,
  monthKey,
  shiftMonth,
  shiftWeek,
} from "./calendar.js";
import { icon } from "./icons.js";
import { networkName } from "./notifications.js";
import { WEEKDAYS } from "./postView.js";
import { brandOnNetwork, copyButton, esc, typePill } from "./pages.js";

const COLORS = 8;
const STATUS = {
  scheduled: ['on', "Scheduled"],
  pending: ["warn", "Pending approval"],
  published: ["", "Published"],
  held: ["bad", "Failed / held"],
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

function draftPrompt({ day, brand, hour, platform }) {
  const when = hour == null ? day : `${day} around ${String(hour).padStart(2, "0")}:00 UTC`;
  const net = platform ? ` on ${networkName(platform)}` : "";
  const who = brand ? ` for ${brand}` : "";
  return `Draft a post${who}${net} scheduled for ${when} and save it to PostPath for my approval.`;
}

function postChip(row, { profiles, colors, returnTo }) {
  const profile = profiles.get(row.profile_id) || { id: row.profile_id, name: row.profile_id };
  const color = colors.get(row.profile_id) ?? 0;
  const time = `<time datetime="${esc(row.iso)}" data-utc="${esc(row.iso)}" data-local-time>${esc(
    new Date(row.at).toLocaleString("en-US", { timeZone: "UTC", hour: "numeric", minute: "2-digit" }),
  )} UTC</time>`;
  const href = row.external ? row.href : withReturn(row.href, returnTo);
  const attrs = row.external ? ' target="_blank" rel="noopener noreferrer"' : "";
  return `<a class="cal-post bc-${color}" href="${esc(href)}"${attrs} data-day="${esc(row.day)}" data-utc="${esc(row.iso)}">
<span class="cal-bar" aria-hidden="true"></span>
<span class="cal-meta">${brandOnNetwork(profile, row.platform, "lg")}${time}</span>
<span class="cal-copy"><strong>${esc(profile.name || profile.id)}</strong><span class="text">${esc(row.excerpt)}</span></span>
<span class="tags">${typePill({ id: row.type_id, label: row.type_label })}${statusPill(row.status)}</span>
</a>`;
}

function nudgeChip(hint, dayKey, index) {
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

function dayCell(day, { postsByDay, nudges, profiles, colors, returnTo, today }) {
  const posts = postsByDay.get(day.key) || [];
  const hints = (nudges.get(day.key) || []).slice(0, 2);
  const classes = ["cal-day", !day.inMonth && "is-out", day.key === today && "is-today"].filter(Boolean).join(" ");
  const label = new Date(day.ms).toLocaleString("en-US", { timeZone: "UTC", weekday: "long", month: "long", day: "numeric", year: "numeric" });
  return `<section class="${classes}" data-day="${esc(day.key)}" aria-label="${esc(label)}">
<header class="cal-day-head"><span class="num">${day.day}</span><span class="sr-only">${WEEKDAYS[day.weekday]}</span></header>
<div class="cal-day-body">${posts.map((row) => postChip(row, { profiles, colors, returnTo })).join("")}${hints.map((hint, index) => nudgeChip(hint, day.key, index)).join("")}</div>
</section>`;
}

function filters({ state, brands, platforms = CALENDAR_PLATFORMS }) {
  const viewLinks = [
    { href: hrefOf(state, { view: "month" }), text: "Month", on: state.view === "month" },
    { href: hrefOf(state, { view: "week" }), text: "Week", on: state.view === "week" },
  ];
  const brandOptions = [
    `<option value=""${!state.brandId ? " selected" : ""}>All brands</option>`,
    ...brands.map((brand) => `<option value="${esc(brand.id)}"${state.brandId === brand.id ? " selected" : ""}>${esc(brand.name)}</option>`),
  ].join("");
  const platformOptions = ["all", ...platforms]
    .map((id) => `<option value="${esc(id)}"${state.platform === id ? " selected" : ""}>${esc(PLATFORM_LABELS[id])}</option>`)
    .join("");
  // GET form keeps CSP clean: no inline handlers; changing a select submits.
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

function learnedNoteCopy(bestTimes) {
  if (!bestTimes.length) {
    return `<p class="note">No learned best-time windows yet. They appear after enough Facebook or Instagram posts have real measured results, or from Brand Memory approval times. YouTube never gets a derived score.</p>`;
  }
  const fromResults = bestTimes.some((row) => row.source === "performance");
  const fromMemory = bestTimes.some((row) => row.source === "memory");
  let source = "approval times";
  if (fromResults && fromMemory) source = "post results and Brand Memory";
  else if (fromResults) source = "post results";
  return `<p class="note">Best windows use stored ${source}. YouTube never gets a derived best-time score.</p>`;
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

function agendaList({ items, profiles, colors, returnTo }) {
  if (!items.length) return "";
  let day = "";
  const rows = items
    .map((row) => {
      const name = new Date(row.at).toLocaleString("en-US", { timeZone: "UTC", weekday: "long", month: "short", day: "numeric" });
      const head = name === day ? "" : `<li class="day" data-day-head="${esc(row.day)}">${name}</li>`;
      day = name;
      return `${head}<li class="slot bc-${colors.get(row.profile_id) ?? 0}">${postChip(row, { profiles, colors, returnTo })}</li>`;
    })
    .join("");
  return `<ol class="agenda panel cal-agenda" data-agenda data-cal-agenda>${rows}</ol>`;
}

/** Full calendar tab body. */
export function calendarBody({ model, profiles = [], access = { manage: true }, platforms = CALENDAR_PLATFORMS }) {
  const { state, brands, days, items, postsByDay, nudges, bestTimes } = model;
  const profileMap = new Map(profiles.map((profile) => [profile.id, profile]));
  for (const brand of brands) if (!profileMap.has(brand.id)) profileMap.set(brand.id, brand);
  const colors = new Map(brands.map((brand, index) => [brand.id, index % COLORS]));
  const returnTo = hrefOf(state);
  const today = new Date(state.now).toISOString().slice(0, 10);
  const nav = periodNav(state, state.now);
  const title = navTitle(state);
  const weekdays = state.view === "week" ? ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] : ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const context = { postsByDay, nudges, profiles: profileMap, colors, returnTo, today };
  const learnedNote = learnedNoteCopy(bestTimes);
  const mobileBody = items.length
    ? agendaList({ items, profiles: profileMap, colors, returnTo })
    : `<div class="panel all-clear"><div><h3>No posts in this ${esc(state.view)}</h3><p class="note">Switch brands or platforms, or draft the next post from Connect AI.</p></div></div>`;

  return `<header class="page-head cal-head reveal"><div><h1>Calendar</h1><p>Scheduled, pending, and recently published posts across your brands. <span data-zone>Times convert to your time zone</span>.</p></div>
${filters({ state, brands, platforms })}</header>
<div class="cal-nav reveal" style="--i:1">
<a class="btn quiet" href="${esc(nav.prev)}" aria-label="Previous">${icon("back")}</a>
<h2>${esc(title)}</h2>
<a class="btn quiet" href="${esc(nav.next)}" aria-label="Next">${icon("arrow")}</a>
<a class="btn no" href="${esc(nav.today)}">Today</a>
</div>
${learnedNote}
${emptyState({ brands, manage: access.manage, items })}
<div class="cal-desktop reveal" style="--i:2" data-cal-grid data-view="${esc(state.view)}">
<div class="cal-weekdays" aria-hidden="true">${weekdays.map((day) => `<span>${day}</span>`).join("")}</div>
<div class="cal-grid cal-${esc(state.view)}">${days.map((day) => dayCell(day, context)).join("")}</div>
</div>
<section class="cal-mobile stack tight reveal" style="--i:2" aria-label="Agenda">
<div class="section-head"><h2>Agenda</h2><span class="note" data-zone>Times are in UTC</span></div>
${mobileBody}
</section>`;
}
