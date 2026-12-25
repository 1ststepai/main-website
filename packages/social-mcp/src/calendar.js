/**
 * Visual Content Calendar: SQLite-only reads of scheduled, pending, and recent posts.
 * Best-time windows come from stored analytics / Brand Memory — never fabricated, never YouTube-derived.
 */
import { awaitsApproval } from "./approval.js";
import { MIN_DECISIONS } from "./brandMemory.js";
import { WEEKDAYS, contentType, hasTitle } from "./postView.js";

export const CALENDAR_PATH = "/?tab=calendar";
export const CALENDAR_PLATFORMS = Object.freeze(["facebook", "instagram", "youtube", "linkedin", "pinterest"]);
/** Networks that may show a learned best-time window. YouTube never gets derived scoring. */
export const BEST_TIME_PLATFORMS = Object.freeze(["facebook", "instagram", "linkedin", "pinterest"]);
export const OPEN_GAP_DAYS = 3;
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

export function parseMonth(value, now = Date.now()) {
  const match = String(value || "").match(MONTH_RE);
  if (!match) {
    const at = new Date(now);
    return { year: at.getUTCFullYear(), month: at.getUTCMonth() + 1 };
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (month < 1 || month > 12 || year < 1970 || year > 2100) {
    const at = new Date(now);
    return { year: at.getUTCFullYear(), month: at.getUTCMonth() + 1 };
  }
  return { year, month };
}

export function parseWeekStart(value, now = Date.now()) {
  const match = String(value || "").match(DAY_RE);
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
  const view = params.get("view") === "week" ? "week" : "month";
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
  const parts = [CALENDAR_PATH, view === "week" ? "view=week" : "", brandId && `brand=${encodeURIComponent(brandId)}`, platform !== "all" && `platform=${platform}`];
  if (view === "week") parts.push(`week=${week || ""}`);
  else if (month) parts.push(`month=${monthKey(month)}`);
  return parts.filter(Boolean).join("&");
}

function clip(text) {
  const flat = String(text || "").replace(/\s+/g, " ").trim();
  return flat.length > EXCERPT_CHARS ? `${flat.slice(0, EXCERPT_CHARS - 1).trimEnd()}…` : flat;
}

function excerptOf(post) {
  return clip((hasTitle(post.platform) && post.title) || post.caption || post.title || post.description || "Untitled post");
}

function postInstant(post, now) {
  if (post.status === "published" || post.status === "handed_off") {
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
        at,
        day: utcDayKey(at),
        iso: new Date(at).toISOString(),
        needs_approval: awaitsApproval(post),
        href:
          awaitsApproval(post) || post.status === "draft"
            ? `/owner/review/${encodeURIComponent(post.id)}`
            : post.status === "published" && /^https:\/\//i.test(post.published_url || "")
              ? post.published_url
              : `/owner#post-${encodeURIComponent(post.id)}`,
        external: post.status === "published" && /^https:\/\//i.test(post.published_url || ""),
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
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
    const performance = performanceOf(brand.id);
    for (const network of performance?.networks || []) {
      if (!BEST_TIME_PLATFORMS.includes(network.platform)) continue;
      const slot = network.best_slot;
      if (!slot || slot.weekday == null || slot.hour == null) continue;
      windows.push({
        profile_id: brand.id,
        brand: brand.name || brand.id,
        platform: network.platform,
        weekday: slot.weekday,
        hour: slot.hour,
        source: "performance",
        label: `${WEEKDAYS[slot.weekday]} ${String(slot.hour).padStart(2, "0")}:00 UTC`,
      });
    }
    const memory = memoryOf(brand.id);
    for (const row of memory?.observed || []) {
      if (!BEST_TIME_PLATFORMS.includes(row.platform) || (row.n || 0) < MIN_DECISIONS) continue;
      for (const slot of row.slots || []) {
        if (slot.weekday == null || slot.hour == null) continue;
        const duplicate = windows.some(
          (window) => window.profile_id === brand.id && window.platform === row.platform && window.weekday === slot.weekday && window.hour === slot.hour,
        );
        if (duplicate) continue;
        windows.push({
          profile_id: brand.id,
          brand: brand.name || brand.id,
          platform: row.platform,
          weekday: slot.weekday,
          hour: slot.hour,
          source: "memory",
          label: `${WEEKDAYS[slot.weekday]} ${String(slot.hour).padStart(2, "0")}:00 UTC`,
        });
      }
    }
  }
  return windows;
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

  const scheduledDays = new Set();
  for (const [day, rows] of postsByDay) {
    if (rows.some((row) => row.status === "scheduled" || row.status === "pending" || row.status === "published")) scheduledDays.add(day);
  }

  // Last scheduled day at or before today, per brand (across the posts we already collected).
  const lastByBrand = new Map(scoped.map((brand) => [brand.id, null]));
  for (const rows of postsByDay.values()) {
    for (const row of rows) {
      if (!lastByBrand.has(row.profile_id)) continue;
      if (!["scheduled", "published", "pending"].includes(row.status)) continue;
      if (row.day > today) continue;
      const prev = lastByBrand.get(row.profile_id);
      if (!prev || row.day > prev) lastByBrand.set(row.profile_id, row.day);
    }
  }

  const nudges = new Map();
  for (const day of days) {
    if (day.key < today) continue;
    if (scheduledDays.has(day.key)) continue;
    const weekday = day.weekday;
    const hints = [];

    for (const brand of scoped) {
      const windows = bestTimes.filter((window) => window.profile_id === brand.id && window.weekday === weekday);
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
      // Open slot only after real activity: a brand with nothing ever scheduled stays quiet, not flooded with nudges.
      if (last && !windows.length) {
        const gap = Math.floor((day.ms - Date.parse(`${last}T00:00:00.000Z`)) / 86_400_000);
        if (gap > gapDays) {
          hints.push({
            kind: "open",
            profile_id: brand.id,
            brand: brand.name || brand.id,
            platform: "",
            hour: null,
            label: "Open slot",
            source: "gap",
          });
        }
      }
    }

    if (hints.length) nudges.set(day.key, hints);
  }
  return nudges;
}

/** Visible range bounds for collecting posts (month grid or week). */
export function rangeForView(state) {
  if (state.view === "week") {
    const days = weekGridDays(state.week);
    return { days, rangeStart: days[0].ms - RECENT_PUBLISHED_MS, rangeEnd: days[6].ms + 86_400_000 - 1 };
  }
  const days = monthGridDays(state.month);
  return { days, rangeStart: days[0].ms - RECENT_PUBLISHED_MS, rangeEnd: days.at(-1).ms + 86_400_000 - 1 };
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
  return { state, brands, days, items, postsByDay, bestTimes, nudges };
}
