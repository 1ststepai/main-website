/**
 * Public, anonymized PostPath usage totals.
 *
 * Counts come from real workspace SQLite files. Viral milestones use Facebook and Instagram
 * post_metrics only, and only from workspaces that turned on share_public_viral_stats.
 * YouTube numbers are never read here: Google's YouTube API Services policy III.E.4
 * prohibits aggregating YouTube data across channels or users.
 */
import { OWNER_TENANT_ID } from "./tenants.js";
import { isTikTokInboxHandoff } from "./tiktokInbox.js";

export const LIVE_STATS_PATH = "/api/public/live-stats";
export const LIVE_STATS_TTL_MS = 60_000;
export const VIRAL_VIEWS = 10_000;
export const VIRAL_MULTIPLE = 10;
export const VIRAL_BASELINE_MIN_POSTS = 3;
export const VIRAL_CRITERIA =
  "Posts from opted-in workspaces reaching 10,000+ views or 10x their channel's usual views, excluding YouTube";

const AUTOMATED = new Set(["published", "handed_off"]);
const SITE_ORIGINS = new Set(["https://postpath.dev", "https://www.postpath.dev"]);
const DAY_MS = 24 * 60 * 60 * 1000;

export function liveStatsCorsHeaders(req) {
  const origin = String(req?.headers?.origin || "");
  return {
    vary: "Origin",
    ...(allowedLiveStatsOrigin(origin)
      ? { "access-control-allow-origin": origin, "access-control-allow-methods": "GET, OPTIONS" }
      : {}),
  };
}

export function allowedLiveStatsOrigin(origin) {
  if (SITE_ORIGINS.has(origin)) return true;
  try {
    const url = new URL(origin);
    return url.protocol === "http:" && (url.hostname === "localhost" || url.hostname === "127.0.0.1");
  } catch {
    return false;
  }
}

export function utcDay(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

export function lastThirtyDays(nowMs) {
  const end = Date.parse(`${utcDay(nowMs)}T00:00:00.000Z`);
  return Array.from({ length: 30 }, (_, index) => utcDay(end - (29 - index) * DAY_MS));
}

function publishedStamp(post) {
  const stamp = Date.parse(post?.published_at || post?.updated_at || "");
  return Number.isFinite(stamp) ? stamp : null;
}

function automatedPost(post) {
  return Boolean(post) && !post.sample_only && AUTOMATED.has(post.status) && !isTikTokInboxHandoff(post);
}

function metricReach(row) {
  const views = Number.isFinite(row?.views) ? row.views : null;
  const reach = Number.isFinite(row?.reach) ? row.reach : null;
  if (views == null && reach == null) return null;
  return Math.max(views ?? 0, reach ?? 0);
}

/** A Facebook or Instagram post is viral at 10,000 views/reach, or 10x that channel's usual views. */
export function isViralMilestone(row, channelRows) {
  if (!row || row.platform === "youtube") return false;
  const score = metricReach(row);
  if (score == null) return false;
  if ((row.views ?? 0) >= VIRAL_VIEWS || (row.reach ?? 0) >= VIRAL_VIEWS) return true;
  const others = (channelRows || []).filter((item) => item.post_id !== row.post_id && Number.isFinite(item.views));
  if (others.length < VIRAL_BASELINE_MIN_POSTS) return false;
  const baseline = others.reduce((sum, item) => sum + item.views, 0) / others.length;
  return baseline > 0 && Number.isFinite(row.views) && row.views >= VIRAL_MULTIPLE * baseline;
}

function emptySeries(nowMs) {
  return lastThirtyDays(nowMs).map((date) => ({ date, count: 0 }));
}

function readWorkspaceSlice(engine, nowMs) {
  const days = lastThirtyDays(nowMs);
  const dayIndex = new Map(days.map((date, index) => [date, index]));
  const series = emptySeries(nowMs);
  let totalPostsAutomated = 0;
  let postsLast30Days = 0;
  const optedIn = Boolean(engine?.store?.workspaceSettings?.sharePublicViralStats?.());

  for (const post of engine.store.listPosts()) {
    if (!automatedPost(post)) continue;
    totalPostsAutomated += 1;
    const stamp = publishedStamp(post);
    if (stamp == null) continue;
    const date = utcDay(stamp);
    const index = dayIndex.get(date);
    if (index == null) continue;
    series[index].count += 1;
    postsLast30Days += 1;
  }

  let viralPostsCount = 0;
  if (optedIn) {
    const rows = engine.store.sqlite
      .prepare("SELECT profile_id, post_id, platform, views, reach FROM post_metrics WHERE platform IN ('facebook', 'instagram')")
      .all();
    const byChannel = new Map();
    for (const row of rows) {
      const key = `${row.profile_id}:${row.platform}`;
      byChannel.set(key, [...(byChannel.get(key) || []), row]);
    }
    for (const channelRows of byChannel.values()) {
      for (const row of channelRows) {
        if (isViralMilestone(row, channelRows)) viralPostsCount += 1;
      }
    }
  }

  return { totalPostsAutomated, postsLast30Days, series, viralPostsCount, optedIn };
}

export async function collectLiveStats({ runtime, now = () => Date.now() } = {}) {
  const nowMs = now();
  const tenants = runtime?.enabled
    ? runtime.tenants.listTenants().filter((tenant) => tenant && !tenant.sandbox)
    : [{ id: OWNER_TENANT_ID, sandbox: false }];

  const totals = {
    totalPostsAutomated: 0,
    postsLast30Days: 0,
    dailySeries: emptySeries(nowMs),
    viralPostsCount: 0,
    optedInWorkspacesCount: 0,
  };

  for (const tenant of tenants) {
    const slice = await runtime.withBackgroundEngine(tenant.id, (engine) => readWorkspaceSlice(engine, nowMs));
    totals.totalPostsAutomated += slice.totalPostsAutomated;
    totals.postsLast30Days += slice.postsLast30Days;
    totals.viralPostsCount += slice.viralPostsCount;
    if (slice.optedIn) totals.optedInWorkspacesCount += 1;
    slice.series.forEach((row, index) => {
      totals.dailySeries[index].count += row.count;
    });
  }

  return {
    totalPostsAutomated: totals.totalPostsAutomated,
    postsLast30Days: totals.postsLast30Days,
    dailySeries: totals.dailySeries,
    viralPostsCount: totals.viralPostsCount,
    optedInWorkspacesCount: totals.optedInWorkspacesCount,
    updatedAt: new Date(nowMs).toISOString(),
    viralCriteria: VIRAL_CRITERIA,
  };
}

export function createLiveStats({ runtime, now = () => Date.now() } = {}) {
  let cached = null;
  let expires = 0;
  let pending = null;

  async function refresh() {
    cached = await collectLiveStats({ runtime, now });
    expires = now() + LIVE_STATS_TTL_MS;
    return cached;
  }

  async function read() {
    if (cached && now() < expires) return cached;
    pending ||= refresh().finally(() => {
      pending = null;
    });
    return pending;
  }

  function resetCache() {
    cached = null;
    expires = 0;
  }

  return { read, resetCache, corsHeaders: liveStatsCorsHeaders };
}

/** Keys the public payload is allowed to contain. Tests use this to catch accidental leaks. */
export const LIVE_STATS_KEYS = Object.freeze([
  "dailySeries",
  "optedInWorkspacesCount",
  "postsLast30Days",
  "totalPostsAutomated",
  "updatedAt",
  "viralCriteria",
  "viralPostsCount",
]);
