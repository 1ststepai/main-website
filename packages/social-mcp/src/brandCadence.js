/**
 * Per-brand, per-platform posting cadence: daily caps, minimum gaps, slotting, and queue conflicts.
 * Defaults work out of the box. Brand settings can tighten or loosen them.
 */
import { DEFAULT_TIMEZONE } from "./qualityScorer.js";
import { weeklyCoveredCount, weeklyTargetFor, weekWindow } from "./weeklyGoals.js";

const HOUR_MS = 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;

export const CADENCE_PLATFORMS = Object.freeze([
  "instagram",
  "facebook",
  "linkedin",
  "youtube",
  "tiktok",
  "pinterest",
  "x",
]);

export const DEFAULT_PLATFORM_CADENCE = Object.freeze({
  instagram: { max_per_day: 2, min_gap_hours: 6, weekdays_preferred: false, label: "Instagram" },
  facebook: { max_per_day: 2, min_gap_hours: 6, weekdays_preferred: false, label: "Facebook" },
  linkedin: { max_per_day: 1, min_gap_hours: 18, weekdays_preferred: true, label: "LinkedIn" },
  youtube: { max_per_day: 1, min_gap_hours: 18, weekdays_preferred: false, label: "YouTube" },
  tiktok: { max_per_day: 2, min_gap_hours: 4, weekdays_preferred: false, label: "TikTok" },
  pinterest: { max_per_day: 4, min_gap_hours: 2, weekdays_preferred: false, label: "Pinterest" },
  x: { max_per_day: 4, min_gap_hours: 2, weekdays_preferred: false, label: "X" },
});

const FALLBACK_CADENCE = Object.freeze({ max_per_day: 2, min_gap_hours: 4, weekdays_preferred: false, label: "this network" });
const QUEUE_STATUSES = new Set(["scheduled", "publishing"]);
const OCCUPYING_STATUSES = new Set(["scheduled", "publishing", "draft", "published", "handed_off"]);

export const DEFAULT_ESCALATION_MINUTES = 60;

function clampInt(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, Math.round(number)));
}

export function brandTimeZone(profile = {}) {
  return profile.timezone || DEFAULT_TIMEZONE;
}

export function brandCadenceRules(profile = {}, platform = "") {
  const defaults = DEFAULT_PLATFORM_CADENCE[platform] || { ...FALLBACK_CADENCE, label: platform || FALLBACK_CADENCE.label };
  const override = profile?.cadence?.[platform] || {};
  return {
    platform,
    label: defaults.label,
    max_per_day: clampInt(override.max_per_day, 1, 24, defaults.max_per_day),
    min_gap_hours: clampInt(override.min_gap_hours, 1, 72, defaults.min_gap_hours),
    weekdays_preferred: override.weekdays_preferred == null ? defaults.weekdays_preferred : Boolean(override.weekdays_preferred),
  };
}

export function publicCadenceSettings(profile = {}) {
  return Object.fromEntries(CADENCE_PLATFORMS.map((platform) => [platform, brandCadenceRules(profile, platform)]));
}

export function normalizeCadencePatch(input = {}) {
  const next = {};
  for (const platform of CADENCE_PLATFORMS) {
    const row = input[platform];
    if (!row || typeof row !== "object") continue;
    const current = DEFAULT_PLATFORM_CADENCE[platform];
    next[platform] = {
      max_per_day: clampInt(row.max_per_day, 1, 24, current.max_per_day),
      min_gap_hours: clampInt(row.min_gap_hours, 1, 72, current.min_gap_hours),
      weekdays_preferred: row.weekdays_preferred == null ? current.weekdays_preferred : Boolean(row.weekdays_preferred),
      ...(row.weekly == null ? {} : { weekly: clampInt(row.weekly, 1, 50, current.max_per_day * 7) }),
    };
  }
  return next;
}

export function zonedDayKey(ms, timeZone) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: timeZone || DEFAULT_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(ms));
}

export function zonedWeekday(ms, timeZone) {
  const weekday = new Intl.DateTimeFormat("en-US", { timeZone: timeZone || DEFAULT_TIMEZONE, weekday: "short" }).format(new Date(ms));
  return { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }[weekday] ?? 0;
}

function stampOf(post) {
  if (post?.status === "published" || post?.status === "handed_off") {
    return Date.parse(post.published_at || post.scheduled_at || "") || 0;
  }
  return Date.parse(post?.scheduled_at || "") || 0;
}

export function occupiesCadenceSlot(post) {
  if (!post || post.sample_only) return false;
  if (!OCCUPYING_STATUSES.has(post.status)) return false;
  return Boolean(stampOf(post));
}

export function cadenceSiblings(posts, { profileId, platform, excludeId = "" } = {}) {
  return (posts || []).filter(
    (post) => post.profile_id === profileId && post.platform === platform && post.id !== excludeId && occupiesCadenceSlot(post),
  );
}

function gapMs(rules) {
  return rules.min_gap_hours * HOUR_MS;
}

function collidesGap(at, others, rules) {
  const gap = gapMs(rules);
  return others.some((post) => Math.abs(at - stampOf(post)) < gap);
}

function dayCount(at, others, timeZone) {
  const day = zonedDayKey(at, timeZone);
  return others.filter((post) => zonedDayKey(stampOf(post), timeZone) === day).length;
}

function weekendBlocked(at, rules, timeZone, allowWeekend) {
  if (allowWeekend || !rules.weekdays_preferred) return false;
  const weekday = zonedWeekday(at, timeZone);
  return weekday === 0 || weekday === 6;
}

export function slotIsOpen({ at, others, rules, timeZone, allowWeekend = false }) {
  if (!Number.isFinite(at)) return false;
  if (weekendBlocked(at, rules, timeZone, allowWeekend)) return false;
  if (collidesGap(at, others, rules)) return false;
  return dayCount(at, others, timeZone) < rules.max_per_day;
}

export function cadenceBlockReason({ at, others, rules, timeZone, allowWeekend = false }) {
  if (weekendBlocked(at, rules, timeZone, allowWeekend)) {
    return `${rules.label} prefers weekdays. Pick a weekday, or schedule anyway.`;
  }
  if (collidesGap(at, others, rules)) {
    return `${rules.label} posts on this brand need at least ${rules.min_gap_hours} hours between them.`;
  }
  if (dayCount(at, others, timeZone) >= rules.max_per_day) {
    return `${rules.label} is already at ${rules.max_per_day} post${rules.max_per_day === 1 ? "" : "s"} that day for this brand.`;
  }
  return "";
}

function weekFill({ posts, profile, platform, at, timeZone, excludeId }) {
  const target = weeklyTargetFor(platform, profile);
  const count = weeklyCoveredCount({
    posts,
    profileId: profile.id,
    platform,
    at,
    timeZone,
    excludeId,
  });
  return { target, count, full: count >= target };
}

function rolloverCopy({ kind, rules, count, target }) {
  if (kind === "next_week") {
    return `This week's ${rules.label} goal (${count}/${target}) is already hit — scheduled for next Monday`;
  }
  if (kind === "next_day") {
    return `Today's ${rules.label} daily goal (${rules.max_per_day}/${rules.max_per_day}) is already hit — scheduled for the next open day`;
  }
  return null;
}

/**
 * Next open cadence slot, rolling past a full day or a full Mon–Sun week.
 * Returns ISO time plus structured rollover metadata.
 */
export function findOpenCadenceSlot({
  posts = [],
  profile = {},
  platform,
  from = Date.now(),
  excludeId = "",
  now = Date.now(),
  allowWeekend = false,
} = {}) {
  const rules = brandCadenceRules(profile, platform);
  const timeZone = brandTimeZone(profile);
  const others = cadenceSiblings(posts, { profileId: profile.id, platform, excludeId });
  const start = Math.max(from, now);
  const startDay = zonedDayKey(start, timeZone);
  let cursor = start;
  let weeklyRolled = false;
  let weeklyCount = 0;
  let weeklyTarget = weeklyTargetFor(platform, profile);

  const openHere = (at) => {
    if (!slotIsOpen({ at, others, rules, timeZone, allowWeekend })) return false;
    return !weekFill({ posts, profile, platform, at, timeZone, excludeId }).full;
  };

  const finish = (at) => {
    const scheduled_at = new Date(at).toISOString();
    let rolled_over = null;
    if (weeklyRolled) rolled_over = "next_week";
    else if (zonedDayKey(at, timeZone) !== startDay) rolled_over = "next_day";
    return {
      scheduled_at,
      rolled_over,
      rollover_reason: rolloverCopy({ kind: rolled_over, rules, count: weeklyCount, target: weeklyTarget }),
    };
  };

  for (let hop = 0; hop < 16; hop += 1) {
    const fill = weekFill({ posts, profile, platform, at: cursor, timeZone, excludeId });
    weeklyTarget = fill.target;
    if (fill.full) {
      weeklyRolled = true;
      weeklyCount = fill.count;
      cursor = weekWindow(cursor, timeZone).end;
      continue;
    }
    const weekEnd = weekWindow(cursor, timeZone).end;
    if (openHere(cursor)) return finish(cursor);
    for (let step = 0; step < 24 * 7 * 4; step += 1) {
      cursor += 15 * MINUTE_MS;
      if (cursor >= weekEnd) break;
      if (openHere(cursor)) return finish(cursor);
    }
    cursor = weekEnd;
  }
  const fallback = Math.max(from, now) + gapMs(rules);
  return finish(fallback);
}

export function nextOpenCadenceSlot(input = {}) {
  return findOpenCadenceSlot(input).scheduled_at;
}

function queuePosts(posts, profileId) {
  return (posts || []).filter(
    (post) =>
      post.profile_id === profileId &&
      !post.sample_only &&
      QUEUE_STATUSES.has(post.status) &&
      post.scheduled_at &&
      Number.isFinite(Date.parse(post.scheduled_at)),
  );
}

export function detectBrandQueueConflicts({ posts = [], profile = {}, now = Date.now() } = {}) {
  const timeZone = brandTimeZone(profile);
  const queued = queuePosts(posts, profile.id);
  const byPlatform = new Map();
  for (const post of queued) {
    if (!byPlatform.has(post.platform)) byPlatform.set(post.platform, []);
    byPlatform.get(post.platform).push(post);
  }
  const conflicts = [];
  for (const [platform, rows] of byPlatform) {
    const rules = brandCadenceRules(profile, platform);
    const sorted = [...rows].sort((a, b) => Date.parse(a.scheduled_at) - Date.parse(b.scheduled_at) || String(a.id).localeCompare(String(b.id)));
    const reasons = new Set();
    const ids = new Set();
    const byDay = new Map();
    for (const post of sorted) {
      const at = Date.parse(post.scheduled_at);
      const day = zonedDayKey(at, timeZone);
      if (!byDay.has(day)) byDay.set(day, []);
      byDay.get(day).push(post);
    }
    for (const dayRows of byDay.values()) {
      if (dayRows.length > rules.max_per_day) {
        reasons.add("daily_cap");
        for (const post of dayRows) ids.add(post.id);
      }
    }
    for (let index = 1; index < sorted.length; index += 1) {
      const prev = Date.parse(sorted[index - 1].scheduled_at);
      const at = Date.parse(sorted[index].scheduled_at);
      if (prev === at) {
        reasons.add("identical_timestamps");
        ids.add(sorted[index - 1].id);
        ids.add(sorted[index].id);
      } else if (at - prev < gapMs(rules)) {
        reasons.add("min_gap");
        ids.add(sorted[index - 1].id);
        ids.add(sorted[index].id);
      }
    }
    if (!reasons.size) continue;
    conflicts.push({
      profile_id: profile.id,
      brand: profile.name || profile.id,
      platform,
      reasons: [...reasons],
      post_ids: [...ids],
      max_per_day: rules.max_per_day,
      min_gap_hours: rules.min_gap_hours,
    });
  }
  return {
    profile_id: profile.id,
    brand: profile.name || profile.id,
    conflict: conflicts.length > 0,
    conflicts,
    conflict_detected_at: profile.cadence_conflict?.detected_at || null,
    generated_at: new Date(now).toISOString(),
  };
}

export function workspaceQueueConflicts({ profiles = [], posts = [], now = Date.now() } = {}) {
  const brands = (profiles || []).map((profile) => detectBrandQueueConflicts({ posts, profile, now }));
  return {
    conflict: brands.some((row) => row.conflict),
    brands: brands.filter((row) => row.conflict),
    generated_at: new Date(now).toISOString(),
  };
}

export function conflictFingerprint(report) {
  return (report?.conflicts || [])
    .map((row) => `${row.platform}:${row.post_ids.slice().sort().join(",")}:${row.reasons.slice().sort().join(",")}`)
    .sort()
    .join("|");
}

export function planBrandRespace({ posts = [], profile = {}, now = Date.now() } = {}) {
  const queued = queuePosts(posts, profile.id).sort(
    (a, b) => Date.parse(a.scheduled_at) - Date.parse(b.scheduled_at) || String(a.created_at || "").localeCompare(String(b.created_at || "")) || String(a.id).localeCompare(String(b.id)),
  );
  const occupied = (posts || []).filter((post) => post.profile_id === profile.id && occupiesCadenceSlot(post) && !QUEUE_STATUSES.has(post.status));
  const planned = [];
  const working = [...occupied];
  for (const post of queued) {
    const slot = findOpenCadenceSlot({
      posts: working,
      profile,
      platform: post.platform,
      from: Math.max(now, Date.parse(post.scheduled_at) || now),
      excludeId: post.id,
      now,
    });
    planned.push({
      post_id: post.id,
      platform: post.platform,
      from: post.scheduled_at,
      to: slot.scheduled_at,
      changed: post.scheduled_at !== slot.scheduled_at,
      rolled_over: slot.rolled_over,
      rollover_reason: slot.rollover_reason,
    });
    working.push({ ...post, scheduled_at: slot.scheduled_at, status: "scheduled" });
  }
  return planned;
}

export function escalationDue({ detectedAt, escalatedAt, now = Date.now(), minutes = DEFAULT_ESCALATION_MINUTES } = {}) {
  if (!detectedAt || escalatedAt) return false;
  const started = Date.parse(detectedAt);
  if (!Number.isFinite(started)) return false;
  return now - started >= Math.max(1, Number(minutes) || DEFAULT_ESCALATION_MINUTES) * MINUTE_MS;
}
