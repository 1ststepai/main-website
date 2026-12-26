/**
 * Visual Content Calendar: SQLite-only reads of scheduled, pending, and recent posts.
 * Best-time windows come from stored analytics / Brand Memory — never fabricated, never YouTube-derived.
 */
import { awaitsApproval } from "./approval.js";
import { isTikTokInboxHandoff } from "./tiktokInbox.js";
import { MIN_DECISIONS } from "./brandMemory.js";
import { postThumbnailPath } from "./postThumbnail.js";
import { WEEKDAYS, contentType, hasTitle } from "./postView.js";

export const CALENDAR_PATH = "/?tab=calendar";
export const CALENDAR_PLATFORMS = Object.freeze(["facebook", "instagram", "youtube", "linkedin", "pinterest", "tiktok"]);
/** Networks that may show a learned best-time window. YouTube never gets derived scoring. */
export const BEST_TIME_PLATFORMS = Object.freeze(["facebook", "instagram", "linkedin", "pinterest"]);
export const OPEN_GAP_DAYS = 3;
export const MONTH_CHIP_LIMIT = 3;
export const WEEK_CHIP_LIMIT = 8;
const RECENT_PUBLISHED_MS = 30 * 24 * 60 * 60 * 1000;
const EXCERPT_CHARS = 72;
const MONTH_RE = /^(\d{4})-(\d{2})$/;
const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

const pad = (n) => String(n).padStart(2, "0");

/** UTC calendar day key YYYY-MM-DD from an instant. */
export function utcDayKey(ms) {
  const at = new Date(ms);
  if (Number.isNaN(at.getTime())) return "";
  return `${at.getUTCFullYear()}-${pad(at.getUTCMonth() + 1)}-${pad(at.getUTCDate())}`;
}

function currentUtcMonth(now) {
  const at = new Date(now);
  return { year: at.getUTCFullYear(), month: at.getUTCMonth() + 1 };
}

export function parseMonth(value, now = Date.now()) {
  const match = MONTH_RE.exec(String(value || ""));
  if (!match) return currentUtcMonth(now);
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (month < 1 || month > 12 || year < 1970 || year > 2100) return currentUtcMonth(now);
  return { year, month };
}

export function parseWeekStart(value, now = Date.now()) {
  const match = DAY_RE.exec(String(value || ""));
  const at = match ? Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) : Date.UTC(...utcParts(now));
  if (!Number.isFinite(at)) return utcDayKey(now);
  // Week view starts on Monday (ISO), matching the desk's Monday-first week strip.
  const day = new Date(at).getUTCDay();
  const mondayOffset = day === 0 ? -6 : 1 - day;
  return utcDayKey(at + mondayOffset * 86_400_000);
}

function utcParts(ms) {
  const at = new Date(ms);
  return [at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()];
}

export function monthKey({ year, month }) {
  return `${year}-${pad(month)}`;
}

export function shiftMonth({ year, month }, delta) {
  const at = new Date(Date.UTC(year, month - 1 + delta, 1));
  return { year: at.getUTCFullYear(), month: at.getUTCMonth() + 1 };
}

export function shiftWeek(weekStart, deltaDays) {
  const [y, m, d] = weekStart.split("-").map(Number);
  return utcDayKey(Date.UTC(y, m - 1, d + deltaDays));
}

/** Days that fill a month grid (Sun–Sat rows), including leading/trailing days from adjacent months. */
export function monthGridDays({ year, month }) {
  const first = Date.UTC(year, month - 1, 1);
  const startOffset = new Date(first).getUTCDay(); // Sunday = 0
  const start = first - startOffset * 86_400_000;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const cells = Math.ceil((startOffset + daysInMonth) / 7) * 7;
  return Array.from({ length: cells }, (_, index) => {
    const ms = start + index * 86_400_000;
    const key = utcDayKey(ms);
    const at = new Date(ms);
    return {
      key,
      ms,
      inMonth: at.getUTCMonth() + 1 === month && at.getUTCFullYear() === year,
      weekday: at.getUTCDay(),
      day: at.getUTCDate(),
    };
  });
}

export function weekGridDays(weekStart) {
  const [y, m, d] = weekStart.split("-").map(Number);
  const start = Date.UTC(y, m - 1, d);
  return Array.from({ length: 7 }, (_, index) => {
    const ms = start + index * 86_400_000;
    const at = new Date(ms);
    return {
      key: utcDayKey(ms),
      ms,
      inMonth: true,
      weekday: at.getUTCDay(),
      day: at.getUTCDate(),
    };
  });
}

export function parseCalendarState(params, { now = Date.now(), brandIds = [] } = {}) {
  const asked = String(params.get("view") || "");
  const view = asked === "week" || asked === "agenda" ? asked : "month";
  const brand = String(params.get("brand") || "");
  const brandId = brandIds.includes(brand) ? brand : "";
  const platformRaw = String(params.get("platform") || "all").toLowerCase();
  const platform = CALENDAR_PLATFORMS.includes(platformRaw) ? platformRaw : "all";
  const month = parseMonth(params.get("month"), now);
  // Week defaults to the week that contains "now", not the first of the month.
  const week = parseWeekStart(params.get("week") || utcDayKey(now), now);
  return { view, brandId, platform, month, week, now };
}

export function calendarHref({ view = "month", brandId = "", platform = "all", month, week } = {}) {
  const parts = [
    CALENDAR_PATH,
    view === "week" ? "view=week" : "",
    view === "agenda" ? "view=agenda" : "",
    brandId && `brand=${encodeURIComponent(brandId)}`,
    platform !== "all" && `platform=${platform}`,
  ];
  if (view === "week") parts.push(`week=${week || ""}`);
  else if (month) parts.push(`month=${monthKey(month)}`);
  return parts.filter(Boolean).join("&");
}

function clip(text) {
  const flat = String(text || "").replace(/\s+/g, " ").trim();
  return flat.length > EXCERPT_CHARS ? `${flat.slice(0, EXCERPT_CHARS - 1).trimEnd()}…` : flat;
}

function excerptOf(post) {
  return clip(fullTextOf(post));
}

function fullTextOf(post) {
  return String((hasTitle(post.platform) && post.title) || post.caption || post.title || post.description || "Untitled post").replace(/\s+/g, " ").trim();
}

function postInstant(post, now) {
  if (post.status === "published" || post.status === "handed_off" || isTikTokInboxHandoff(post)) {
    const sent = Date.parse(post.published_at || post.updated_at || "");
    return Number.isFinite(sent) ? sent : null;
  }
  const scheduled = Date.parse(post.scheduled_at || "");
  if (Number.isFinite(scheduled)) return scheduled;
  // Pending drafts without a time sit on "today" only when they still need approval.
  if (awaitsApproval(post) && post.status === "draft") return now;
  return null;
}

function calendarStatus(post) {
  if (awaitsApproval(post)) return "pending";
  if (isTikTokInboxHandoff(post)) return "inbox_handoff";
  if (post.status === "published" || post.status === "handed_off") return "published";
  if (post.status === "failed" || post.status === "on_hold" || post.status === "delivery_uncertain") return "held";
  if (post.status === "scheduled" || post.status === "publishing") return "scheduled";
  if (post.status === "draft") return "pending";
  return "scheduled";
}

/**
 * Posts that belong on the calendar for the visible window.
 * Multi-tenant isolation is the caller's job: pass only this workspace's posts.
 */
export function collectCalendarPosts({ posts = [], brandId = "", platform = "all", rangeStart, rangeEnd, now = Date.now() } = {}) {
  const start = rangeStart ?? now - RECENT_PUBLISHED_MS;
  const end = rangeEnd ?? now + 62 * 86_400_000;
  return posts
    .filter((post) => !post.sample_only)
    .filter((post) => !brandId || post.profile_id === brandId)
    .filter((post) => platform === "all" || post.platform === platform)
    .map((post) => {
      const at = postInstant(post, now);
      if (at === null || at < start || at > end) return null;
      const type = contentType(post);
      const status = calendarStatus(post);
      return {
        id: post.id,
        profile_id: post.profile_id,
        platform: post.platform,
        status,
        type_id: type.id,
        type_label: type.label,
        excerpt: excerptOf(post),
        caption: fullTextOf(post),
        preview: postThumbnailPath(post),
        at,
        day: utcDayKey(at),
        iso: new Date(at).toISOString(),
        needs_approval: awaitsApproval(post),
        href: postHref(post),
        external: isPublishedUrl(post),
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
}

function isPublishedUrl(post) {
  return post.status === "published" && /^https:\/\//i.test(post.published_url || "");
}

function postHref(post) {
  if (awaitsApproval(post) || post.status === "draft" || post.status === "scheduled") return `/owner/review/${encodeURIComponent(post.id)}`;
  if (isPublishedUrl(post)) return post.published_url;
  return `/owner#post-${encodeURIComponent(post.id)}`;
}

export function bucketPostsByDay(posts) {
  const days = new Map();
  for (const post of posts) {
    if (!days.has(post.day)) days.set(post.day, []);
    days.get(post.day).push(post);
  }
  return days;
}

/**
 * Learned best-time windows from analytics (engagement) and Brand Memory (approval times).
 * YouTube is excluded: no derived YouTube scoring or learned YouTube best time.
 */
export function learnedBestTimes({ brands = [], performanceOf = () => null, memoryOf = () => null } = {}) {
  const windows = [];
  for (const brand of brands) {
    addPerformanceWindows(windows, brand, performanceOf(brand.id));
    addMemoryWindows(windows, brand, memoryOf(brand.id));
  }
  return windows;
}

function addWindow(windows, brand, platform, slot, source) {
  if (slot?.weekday == null || slot?.hour == null) return;
  const duplicate = windows.some(
    (window) => window.profile_id === brand.id && window.platform === platform && window.weekday === slot.weekday && window.hour === slot.hour,
  );
  if (duplicate) return;
  windows.push({
    profile_id: brand.id,
    brand: brand.name || brand.id,
    platform,
    weekday: slot.weekday,
    hour: slot.hour,
    source,
    label: `${WEEKDAYS[slot.weekday]} ${String(slot.hour).padStart(2, "0")}:00 UTC`,
  });
}

function addPerformanceWindows(windows, brand, performance) {
  for (const network of performance?.networks || []) {
    if (!BEST_TIME_PLATFORMS.includes(network.platform)) continue;
    addWindow(windows, brand, network.platform, network.best_slot, "performance");
  }
}

function addMemoryWindows(windows, brand, memory) {
  for (const row of memory?.observed || []) {
    if (!BEST_TIME_PLATFORMS.includes(row.platform) || (row.n || 0) < MIN_DECISIONS) continue;
    for (const slot of row.slots || []) addWindow(windows, brand, row.platform, slot, "memory");
  }
}

/**
 * Upcoming empty days with a best-window hint or an open-slot nudge after a >3 day gap.
 * Only marks days that have no posts yet for the filtered brands.
 */
export function openSlotNudges({
  days = [],
  postsByDay = new Map(),
  bestTimes = [],
  brands = [],
  brandId = "",
  now = Date.now(),
  gapDays = OPEN_GAP_DAYS,
} = {}) {
  const today = utcDayKey(now);
  const scoped = brandId ? brands.filter((brand) => brand.id === brandId) : brands;
  if (!scoped.length) return new Map();

  const occupiedDays = daysWithPosts(postsByDay);
  const lastByBrand = lastActivityByBrand(postsByDay, scoped, today);
  const opened = new Set();

  const nudges = new Map();
  for (const day of days) {
    if (day.key < today || occupiedDays.has(day.key)) continue;
    const hints = hintsForDay(day, scoped, bestTimes, lastByBrand, gapDays, opened);
    if (hints.length) nudges.set(day.key, hints);
  }
  return nudges;
}

function daysWithPosts(postsByDay) {
  const occupied = new Set();
  for (const [day, rows] of postsByDay) {
    if (rows.some((row) => row.status === "scheduled" || row.status === "pending" || row.status === "published" || row.status === "inbox_handoff")) occupied.add(day);
  }
  return occupied;
}

function lastActivityByBrand(postsByDay, brands, today) {
  const lastByBrand = new Map(brands.map((brand) => [brand.id, null]));
  for (const rows of postsByDay.values()) {
    for (const row of rows) rememberActivity(lastByBrand, row, today);
  }
  return lastByBrand;
}

function rememberActivity(lastByBrand, row, today) {
  if (!lastByBrand.has(row.profile_id)) return;
  if (!["scheduled", "published", "pending", "inbox_handoff"].includes(row.status)) return;
  if (row.day > today) return;
  const prev = lastByBrand.get(row.profile_id);
  if (!prev || row.day > prev) lastByBrand.set(row.profile_id, row.day);
}

function hintsForDay(day, brands, bestTimes, lastByBrand, gapDays, opened) {
  const hints = [];
  for (const brand of brands) {
    const windows = bestTimes.filter((window) => window.profile_id === brand.id && window.weekday === day.weekday);
    for (const window of windows) {
      hints.push({
        kind: "best",
        profile_id: brand.id,
        brand: brand.name || brand.id,
        platform: window.platform,
        weekday: window.weekday,
        hour: window.hour,
        label: window.label,
        source: window.source,
      });
    }
    const last = lastByBrand.get(brand.id);
    // One open-slot nudge per brand: the first empty day after a real gap, not every later empty day.
    if (last && !windows.length && !opened.has(brand.id)) {
      const gap = Math.floor((day.ms - Date.parse(`${last}T00:00:00.000Z`)) / 86_400_000);
      if (gap > gapDays) {
        opened.add(brand.id);
        hints.push({
          kind: "open",
          profile_id: brand.id,
          brand: brand.name || brand.id,
          platform: "",
          weekday: day.weekday,
          hour: null,
          label: "Open slot",
          source: "gap",
        });
      }
    }
  }
  return hints;
}

/** Visible range bounds for collecting posts (month grid, week, or agenda month). */
export function rangeForView(state) {
  if (state.view === "week") {
    const days = weekGridDays(state.week);
    return { days, rangeStart: days[0].ms - RECENT_PUBLISHED_MS, rangeEnd: days[6].ms + 86_400_000 - 1 };
  }
  const days = monthGridDays(state.month);
  return { days, rangeStart: days[0].ms - RECENT_PUBLISHED_MS, rangeEnd: days.at(-1).ms + 86_400_000 - 1 };
}

/** Days that belong to the active period: the ISO week, or the in-month cells of a month/agenda. */
export function periodDays(state, days = []) {
  if (state.view === "week") return days;
  return days.filter((day) => day.inMonth);
}

/** Totals for the visible period. Counts only real collected posts — never invented volume. */
export function volumeSummary({ items = [], days = [], brands = [] } = {}) {
  const keys = new Set(days.map((day) => day.key));
  const scoped = items.filter((row) => keys.has(row.day));
  const covered = new Set(scoped.map((row) => row.day)).size;
  const empty = days.filter((day) => !scoped.some((row) => row.day === day.key)).length;
  return {
    total: scoped.length,
    scheduled: scoped.filter((row) => row.status === "scheduled").length,
    pending: scoped.filter((row) => row.status === "pending").length,
    published: scoped.filter((row) => row.status === "published").length,
    held: scoped.filter((row) => row.status === "held").length,
    covered,
    empty,
    days: days.length,
    coverage: `${scoped.length} post${scoped.length === 1 ? "" : "s"} across ${covered} day${covered === 1 ? "" : "s"}`,
    byBrand: brands.map((brand) => ({
      id: brand.id,
      name: brand.name || brand.id,
      count: scoped.filter((row) => row.profile_id === brand.id).length,
    })),
  };
}

/**
 * Full calendar model for one workspace request. Callers pass already-scoped tenant data.
 */
export function buildCalendarModel({
  profiles = [],
  posts = [],
  params,
  now = Date.now(),
  performanceOf = () => null,
  memoryOf = () => null,
} = {}) {
  const brands = profiles.map((profile) => ({ id: profile.id, name: profile.name || profile.id, logo_path: profile.logo_path || "" }));
  const state = parseCalendarState(params instanceof URLSearchParams ? params : new URLSearchParams(params || ""), {
    now,
    brandIds: brands.map((brand) => brand.id),
  });
  const { days, rangeStart, rangeEnd } = rangeForView(state);
  const items = collectCalendarPosts({
    posts,
    brandId: state.brandId,
    platform: state.platform,
    rangeStart,
    rangeEnd,
    now,
  });
  const postsByDay = bucketPostsByDay(items);
  const bestTimes = learnedBestTimes({
    brands: state.brandId ? brands.filter((brand) => brand.id === state.brandId) : brands,
    performanceOf,
    memoryOf,
  });
  const nudges = openSlotNudges({
    days,
    postsByDay,
    bestTimes,
    brands,
    brandId: state.brandId,
    now,
  });
  const volume = volumeSummary({ items, days: periodDays(state, days), brands });
  return { state, brands, days, items, postsByDay, bestTimes, nudges, volume };
}
