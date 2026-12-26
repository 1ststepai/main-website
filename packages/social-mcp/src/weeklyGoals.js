/**
 * Weekly posting goals for the owner queue and connected AI agents.
 * The week is Monday 00:00 through Sunday 23:59 in the workspace time zone.
 */
import { brandTimeZone, zonedDayKey, zonedWeekday } from "./brandCadence.js";
import { icon } from "./icons.js";
import { networkName } from "./notifications.js";
import { DEFAULT_TIMEZONE } from "./qualityScorer.js";
import { isLivePublished, isTikTokInboxHandoff } from "./tiktokInbox.js";

const DAY_MS = 24 * 60 * 60 * 1000;

export const WEEKLY_GOAL_DEFAULTS = Object.freeze({
  instagram: 7,
  facebook: 7,
  youtube: 3,
  linkedin: 5,
  pinterest: 10,
  x: 14,
  tiktok: 5,
});

const FALLBACK_WEEKLY_TARGET = 3;

function clampWeekly(value, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(50, Math.max(1, Math.round(number)));
}

export function weeklyTargetFor(platform, profile = {}) {
  const fallback = WEEKLY_GOAL_DEFAULTS[platform] || FALLBACK_WEEKLY_TARGET;
  const override = profile?.cadence?.[platform];
  if (override && typeof override === "object" && override.weekly != null) {
    return clampWeekly(override.weekly, fallback);
  }
  if (typeof override === "number") return clampWeekly(override, fallback);
  return fallback;
}

function partMap(ms, timeZone) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timeZone || DEFAULT_TIMEZONE,
    weekday: "short",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(ms));
  return Object.fromEntries(parts.filter((part) => part.type !== "literal").map((part) => [part.type, part.value]));
}

function offsetMs(ms, timeZone) {
  const parts = partMap(ms, timeZone);
  const asUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour) % 24,
    Number(parts.minute),
    Number(parts.second),
  );
  return asUtc - ms;
}

/** Convert a civil local time in `timeZone` to a UTC timestamp. */
export function zonedLocalToUtc({ year, month, day, hour = 0, minute = 0, second = 0 }, timeZone) {
  const utcGuess = Date.UTC(year, month - 1, day, hour, minute, second);
  const first = utcGuess - offsetMs(utcGuess, timeZone);
  const secondPass = utcGuess - offsetMs(first, timeZone);
  return secondPass;
}

function addLocalDays(dayKey, days) {
  const [year, month, day] = String(dayKey).split("-").map(Number);
  const next = new Date(Date.UTC(year, month - 1, day + days));
  return {
    year: next.getUTCFullYear(),
    month: next.getUTCMonth() + 1,
    day: next.getUTCDate(),
    key: next.toISOString().slice(0, 10),
  };
}

export function weekWindow(now = Date.now(), timeZone = DEFAULT_TIMEZONE) {
  const zone = timeZone || DEFAULT_TIMEZONE;
  const weekday = zonedWeekday(now, zone);
  const daysFromMonday = weekday === 0 ? 6 : weekday - 1;
  const monday = addLocalDays(zonedDayKey(now, zone), -daysFromMonday);
  const nextMonday = addLocalDays(monday.key, 7);
  const start = zonedLocalToUtc({ ...monday, hour: 0, minute: 0, second: 0 }, zone);
  const end = zonedLocalToUtc({ ...nextMonday, hour: 0, minute: 0, second: 0 }, zone);
  return {
    timeZone: zone,
    start,
    end,
    start_iso: new Date(start).toISOString(),
    end_iso: new Date(end - 1).toISOString(),
    week_start: monday.key,
    week_end: addLocalDays(monday.key, 6).key,
  };
}

export function workspaceTimeZone(profiles = [], profileId = "") {
  if (profileId) {
    const profile = (profiles || []).find((row) => row.id === profileId);
    if (profile) return brandTimeZone(profile);
  }
  const named = (profiles || []).find((row) => row.timezone);
  return named ? brandTimeZone(named) : DEFAULT_TIMEZONE;
}

function inWindow(stamp, window) {
  return Number.isFinite(stamp) && stamp >= window.start && stamp < window.end;
}

function publishedStamp(post) {
  return Date.parse(post.published_at || post.updated_at || post.scheduled_at || "") || 0;
}

function isPublishedThisWeek(post, window) {
  if (!post || post.sample_only) return false;
  if (isTikTokInboxHandoff(post)) return false;
  if (post.status === "handed_off") return false;
  if (!isLivePublished(post) && post.status !== "published") return false;
  return inWindow(publishedStamp(post), window);
}

function isScheduledThisWeek(post, window) {
  if (!post || post.sample_only) return false;
  if (isTikTokInboxHandoff(post) || post.status === "handed_off") return false;
  if (!["scheduled", "publishing", "approved"].includes(post.status)) return false;
  const at = Date.parse(post.scheduled_at || "");
  return inWindow(at, window);
}

/** Live published + approved/scheduled posts that fill a brand+platform weekly goal. */
export function countsTowardWeeklyGoal(post, window) {
  return isPublishedThisWeek(post, window) || isScheduledThisWeek(post, window);
}

export function weeklyCoveredCount({
  posts = [],
  profileId,
  platform,
  at = Date.now(),
  timeZone = DEFAULT_TIMEZONE,
  excludeId = "",
} = {}) {
  const window = weekWindow(at, timeZone);
  return (posts || []).filter(
    (post) =>
      post.profile_id === profileId &&
      post.platform === platform &&
      post.id !== excludeId &&
      countsTowardWeeklyGoal(post, window),
  ).length;
}

export const WEEKLY_GOAL_RULE =
  "Rule: once a platform hits its daily or weekly goal, extra approved posts automatically roll into the next open day or next week.";

function goalStatus(remaining, covered) {
  if (remaining === 0) return "hit";
  if (covered > 0) return "on_track";
  return "missing";
}

function connectedPlatforms(connections, profileId) {
  return (connections || [])
    .filter((row) => row.profile_id === profileId && (!row.status || row.status === "connected"))
    .map((row) => row.platform);
}

function activePlatforms({ profile, connections, posts, window, skipYoutube }) {
  const platforms = new Set(connectedPlatforms(connections, profile.id));
  for (const post of posts || []) {
    if (post.profile_id !== profile.id || post.sample_only || !post.platform) continue;
    if (isPublishedThisWeek(post, window) || isScheduledThisWeek(post, window)) platforms.add(post.platform);
  }
  for (const platform of Object.keys(profile.cadence || {})) platforms.add(platform);
  if (skipYoutube) platforms.delete("youtube");
  return [...platforms].filter(Boolean).sort((left, right) => left.localeCompare(right));
}

export function computeWeeklyGoals({
  profiles = [],
  connections = [],
  posts = [],
  now = Date.now(),
  timeZone = "",
  profile_id = "",
  skip_youtube = false,
} = {}) {
  const scoped = (profiles || []).filter((profile) => !profile_id || profile.id === profile_id);
  const zone = timeZone || workspaceTimeZone(profiles, profile_id);
  const window = weekWindow(now, zone);
  const goals = [];
  for (const profile of scoped) {
    for (const platform of activePlatforms({ profile, connections, posts, window, skipYoutube: skip_youtube })) {
      const weekly_target = weeklyTargetFor(platform, profile);
      const rows = (posts || []).filter((post) => post.profile_id === profile.id && post.platform === platform);
      const published_count = rows.filter((post) => isPublishedThisWeek(post, window)).length;
      const scheduled_count = rows.filter((post) => isScheduledThisWeek(post, window)).length;
      const covered_count = published_count + scheduled_count;
      const remaining_count = Math.max(0, weekly_target - covered_count);
      goals.push({
        profile_id: profile.id,
        brand: profile.name || profile.id,
        platform,
        weekly_target,
        published_count,
        scheduled_count,
        covered_count,
        remaining_count,
        status: goalStatus(remaining_count, covered_count),
      });
    }
  }
  const hit = goals.filter((row) => row.status === "hit").length;
  const remaining_posts = goals.reduce((sum, row) => sum + row.remaining_count, 0);
  return {
    generated_at: new Date(now).toISOString(),
    time_zone: zone,
    week_start: window.week_start,
    week_end: window.week_end,
    start_iso: window.start_iso,
    end_iso: window.end_iso,
    goals,
    summary: {
      platform_goals: goals.length,
      hit,
      remaining_posts,
      all_hit: goals.length > 0 && hit === goals.length,
    },
  };
}

export function weeklyGoalsFromEngine(engine, { profile_id = "", skip_youtube = false, now } = {}) {
  const store = engine.store;
  return computeWeeklyGoals({
    profiles: store.listProfiles(),
    connections: store.listConnections(),
    posts: store.listPosts(),
    now: now ?? (typeof engine.now === "function" ? engine.now() : Date.now()),
    profile_id,
    skip_youtube,
  });
}

export function weeklyGoalsSummaryLine(report) {
  const goals = report?.goals || [];
  if (!goals.length) return "";
  if (report.summary?.all_hit) return "All weekly goals hit!";
  const hit = report.summary?.hit ?? goals.filter((row) => row.status === "hit").length;
  const left = report.summary?.remaining_posts ?? goals.reduce((sum, row) => sum + row.remaining_count, 0);
  const goalWord = goals.length === 1 ? "platform goal" : "platform goals";
  const postWord = left === 1 ? "post" : "posts";
  return `This week: ${hit} of ${goals.length} ${goalWord} hit · ${left} ${postWord} left to fill the week`;
}

function pillCopy(row, { showBrand }) {
  const name = networkName(row.platform) || row.platform;
  const prefix = showBrand ? `${row.brand} · ${name}` : name;
  if (row.status === "hit") return `${prefix}: ${row.covered_count}/${row.weekly_target} · Goal hit`;
  const more = row.remaining_count === 1 ? "1 more needed" : `${row.remaining_count} more needed`;
  return `${prefix}: ${row.covered_count}/${row.weekly_target} · ${more}`;
}

export function weeklyGoalsCardHtml(report, { esc, brandId = "" } = {}) {
  const goals = (report?.goals || []).filter((row) => !brandId || row.profile_id === brandId);
  if (!goals.length) return "";
  const scoped = {
    ...report,
    goals,
    summary: {
      platform_goals: goals.length,
      hit: goals.filter((row) => row.status === "hit").length,
      remaining_posts: goals.reduce((sum, row) => sum + row.remaining_count, 0),
      all_hit: goals.every((row) => row.status === "hit"),
    },
  };
  const showBrand = !brandId && new Set(goals.map((row) => row.profile_id)).size > 1;
  const summary = weeklyGoalsSummaryLine(scoped);
  const pills = goals
    .map((row) => {
      const hit = row.status === "hit";
      const pct = row.weekly_target > 0 ? Math.min(100, Math.round((row.covered_count / row.weekly_target) * 100)) : 0;
      const label = pillCopy(row, { showBrand });
      return `<li class="weekly-goal-pill ${hit ? "hit" : "need"}" data-weekly-goal="${esc(row.profile_id)}:${esc(row.platform)}">
<span class="weekly-goal-mark" aria-hidden="true">${hit ? icon("check") : ""}</span>
<span class="weekly-goal-copy">${esc(label)}</span>
<span class="weekly-goal-bar" aria-hidden="true"><span style="width:${pct}%"></span></span>
</li>`;
    })
    .join("");
  return `<details class="weekly-goals reveal" data-weekly-goals open>
<summary><strong>This week's goals</strong><span>${esc(summary)}</span></summary>
<p class="weekly-goals-rule">${esc(WEEKLY_GOAL_RULE)}</p>
<ul class="weekly-goals-pills">${pills}</ul>
</details>`;
}

