/**
 * Post metrics: how published Facebook, Instagram, and YouTube posts did.
 *
 * Only counts, allowlisted formats, and times are stored. Comments, captions, names, and provider error
 * text are never requested or are dropped here, so nothing a stranger writes can reach an AI session.
 *
 * Numbers are never combined across networks. YouTube's developer policies do not allow it, and a Page
 * reaction and a video view are not the same thing. For the same reason YouTube gets plain averages and
 * most-viewed videos, without a combined engagement number or a learned format or time.
 */
import { isMetaAuthFailure, isYouTubeAuthFailure, metaErrorFields } from "./accountHealth.js";
import { destinationMatches } from "./approval.js";
import { WEEKDAYS, contentType } from "./postView.js";
import { META_GRAPH } from "./publish/meta.js";
import { isMetaRateCode } from "./publish/providerError.js";
import { ensureAccess } from "./publish/youtube.js";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const YOUTUBE_VIDEOS = "https://www.googleapis.com/youtube/v3/videos";

export const METRIC_NETWORKS = ["facebook", "instagram", "youtube"];
export const REFRESH_HOURS = 6;
export const WINDOW_DAYS = 90;
const FRESH_MS = REFRESH_HOURS * HOUR;
/** A new post has nothing to count yet, and reading it now would use up its first six hours. */
const FIRST_LOOK_MS = HOUR;
/** After a week the numbers move slowly, so the background refresh checks once a day. */
const SETTLES_MS = 7 * DAY;
/** YouTube wants stored numbers confirmed at least every 30 days. The same limit applies to every network. */
const KEEP_MS = 30 * DAY;
const PAUSE_MS = HOUR;
const MAX_PAUSE_MS = DAY;
const TIMEOUT_MS = 10_000;
/** The most one run reads. Meta needs a call or two per post. YouTube answers 50 videos in one call. */
const MAX_META_POSTS = 25;
const MAX_VIDEOS = 50;
/** Publishing shares the same Meta allowance, so reading stops well before it runs out. */
const USAGE_LIMIT = 80;
const MIN_COMPARED = 5;
const MIN_GROUP = 2;
const MAX_WINNERS = 3;

const COUNTS = ["views", "reach", "likes", "comments", "shares", "saves"];
const FORMATS = { video: "video", short: "short", photo: "image", carousel: "carousel", text: "text" };
const YOUTUBE_RATE_REASONS = new Set(["quotaExceeded", "dailyLimitExceeded", "rateLimitExceeded", "userRateLimitExceeded"]);

export const METRIC_NOTES = Object.freeze({
  ok: "Up to date.",
  partial: "Likes and comments are up to date. Views are not available for this account yet.",
  missing_permission: "This account has not granted permission to read post stats.",
  rate_limited: "The network asked PostPath to slow down. Stats resume on their own.",
  needs_reconnect: "Reconnect this account to update its stats.",
  unavailable: "The network did not answer. PostPath will try again later.",
});

export function createPostMetricsTables(sqlite) {
  const counts = COUNTS.map((name) => `${name} INTEGER CHECK (${name} >= 0)`).join(", ");
  sqlite.exec(`CREATE TABLE IF NOT EXISTS post_metrics (
    profile_id TEXT NOT NULL,
    post_id TEXT NOT NULL,
    platform TEXT NOT NULL CHECK (platform IN ('facebook', 'instagram', 'youtube')),
    format TEXT CHECK (format IN ('video', 'short', 'image', 'carousel', 'text')),
    published_at INTEGER NOT NULL,
    ${counts},
    measured_at INTEGER,
    attempted_at INTEGER NOT NULL,
    PRIMARY KEY (profile_id, post_id)
  )`);
  sqlite.exec(`CREATE TABLE IF NOT EXISTS post_metrics_networks (
    profile_id TEXT NOT NULL,
    platform TEXT NOT NULL,
    account_id TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN (${Object.keys(METRIC_NOTES).map((name) => `'${name}'`).join(", ")})),
    paused_until INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (profile_id, platform)
  )`);
}

/** YouTube sends counts as strings. Anything that is not a plain count is dropped. */
function toCount(value) {
  const number = typeof value === "string" && /^\d{1,15}$/.test(value) ? Number(value) : value;
  return Number.isSafeInteger(number) && number >= 0 ? number : null;
}

const sum = (values) => values.reduce((total, value) => total + value, 0);
const mean = (values) => (values.length ? Math.round((sum(values) / values.length) * 10) / 10 : null);
const known = (rows, key) => rows.map((row) => row[key]).filter((value) => value !== null);
const engagement = (row) => sum(["likes", "comments", "shares", "saves"].map((key) => row[key] || 0));

/** What "did well" means on each network. */
const scoreOf = (platform) => (platform === "youtube" ? (row) => row.views || 0 : engagement);

function groupBy(rows, key) {
  const groups = new Map();
  for (const row of rows) groups.set(key(row), [...(groups.get(key(row)) || []), row]);
  return groups;
}

/** The group that beats this network's own average by the most, once there is enough to compare. */
function bestGroup(rows, key, score) {
  if (rows.length < MIN_COMPARED) return null;
  const average = sum(rows.map(score)) / rows.length;
  const [best] = [...groupBy(rows, key)]
    .filter(([name, group]) => name !== null && group.length >= MIN_GROUP)
    .map(([name, group]) => ({ name, score: sum(group.map(score)) / group.length }))
    .sort((a, b) => b.score - a.score || (a.name < b.name ? -1 : 1));
  return best && best.score > average ? best.name : null;
}

function networkSummary(platform, rows) {
  const score = scoreOf(platform);
  // Posts keep collecting likes for a while, so one measured on its first day would lose every comparison.
  const settled = rows.filter((row) => row.measured_at - row.published_at >= DAY);
  const average = settled.length ? sum(settled.map(score)) / settled.length : 0;
  const learns = platform !== "youtube";
  const slot = learns
    ? bestGroup(settled, (row) => `${new Date(row.published_at).getUTCDay()}-${new Date(row.published_at).getUTCHours()}`, score)
    : null;
  const [weekday, hour] = slot ? slot.split("-").map(Number) : [];
  return {
    platform,
    n: rows.length,
    ...Object.fromEntries(COUNTS.map((key) => [key, mean(known(rows, key))])),
    engagement: learns ? mean(rows.map(engagement)) : null,
    best_format: learns ? bestGroup(settled, (row) => row.format, score) : null,
    best_slot: slot ? { weekday, hour } : null,
    winners: settled
      .filter((row) => score(row) > average)
      .sort((a, b) => score(b) - score(a) || (a.post_id < b.post_id ? -1 : 1))
      .slice(0, MAX_WINNERS),
  };
}

function compact(entries) {
  return Object.fromEntries(Object.entries(entries).filter(([, value]) => value !== null && value !== undefined));
}

/** What a connected AI reads: numbers, allowlisted words, and PostPath's own post ids. */
export function performanceBrief(summary) {
  if (!summary) return null;
  return {
    days: WINDOW_DAYS,
    networks: Object.fromEntries(
      summary.networks.map((row) => [
        row.platform,
        compact({
          n: row.n,
          avg_engagement: row.engagement,
          avg_views: row.views,
          avg_likes: row.likes,
          avg_comments: row.comments,
          top_format: row.best_format,
          best_time_utc: row.best_slot && `${WEEKDAYS[row.best_slot.weekday]} ${String(row.best_slot.hour).padStart(2, "0")}:00`,
        }),
      ]),
    ),
    top_winners: summary.winners.map((row) => compact({ post_id: row.post_id, platform: row.platform, format: row.format, ...Object.fromEntries(COUNTS.map((key) => [key, row[key]])) })),
  };
}

export function createPostMetrics({ sqlite, now = () => Date.now() }) {
  const columns = ["profile_id", "post_id", "platform", "format", "published_at", ...COUNTS, "measured_at", "attempted_at"];
  const updated = columns.slice(2).map((name) => `${name} = excluded.${name}`).join(", ");

  function save(post, counts) {
    const at = now();
    const row = {
      profile_id: post.profile_id,
      post_id: post.id,
      platform: post.platform,
      format: FORMATS[contentType(post).id] || null,
      published_at: Date.parse(post.published_at),
      ...Object.fromEntries(COUNTS.map((key) => [key, toCount(counts?.[key])])),
      measured_at: counts ? at : null,
      attempted_at: at,
    };
    sqlite
      .prepare(`INSERT INTO post_metrics(${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")}) ON CONFLICT(profile_id, post_id) DO UPDATE SET ${updated}`)
      .run(...columns.map((name) => row[name]));
  }

  /** Notes a failed try and keeps the numbers, so one broken post goes to the back of the line. */
  function touch(post) {
    const row = find(post.profile_id, post.id);
    if (row) sqlite.prepare("UPDATE post_metrics SET attempted_at = ? WHERE profile_id = ? AND post_id = ?").run(now(), post.profile_id, post.id);
    else save(post, null);
  }

  const find = (profileId, postId) => sqlite.prepare("SELECT * FROM post_metrics WHERE profile_id = ? AND post_id = ?").get(profileId, postId) || null;

  const network = (profileId, platform) => sqlite.prepare("SELECT * FROM post_metrics_networks WHERE profile_id = ? AND platform = ?").get(profileId, platform) || null;

  function saveNetwork(profileId, platform, { accountId, status, pausedUntil = 0 }) {
    sqlite
      .prepare(
        `INSERT INTO post_metrics_networks(profile_id, platform, account_id, status, paused_until) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(profile_id, platform) DO UPDATE SET account_id = excluded.account_id, status = excluded.status, paused_until = excluded.paused_until`,
      )
      .run(profileId, platform, accountId, status, pausedUntil);
  }

  /** Disconnecting an account removes what PostPath read from it. */
  function clear(profileId, platform) {
    for (const table of ["post_metrics", "post_metrics_networks"]) {
      sqlite.prepare(`DELETE FROM ${table} WHERE profile_id = ? AND platform = ?`).run(profileId, platform);
    }
  }

  function forgetPost(postId) {
    sqlite.prepare("DELETE FROM post_metrics WHERE post_id = ?").run(postId);
  }

  function forgetBrand(profileId) {
    for (const table of ["post_metrics", "post_metrics_networks"]) sqlite.prepare(`DELETE FROM ${table} WHERE profile_id = ?`).run(profileId);
  }

  function prune() {
    sqlite.prepare("DELETE FROM post_metrics WHERE COALESCE(measured_at, attempted_at) < ?").run(now() - KEEP_MS);
  }

  /** Averages and best posts for one brand, or null when nothing has been measured. */
  function summary(profileId) {
    const rows = sqlite
      .prepare("SELECT * FROM post_metrics WHERE profile_id = ? AND measured_at >= ? AND published_at >= ? ORDER BY post_id")
      .all(profileId, now() - KEEP_MS, now() - WINDOW_DAYS * DAY);
    const groups = groupBy(rows, (row) => row.platform);
    const networks = METRIC_NETWORKS.filter((platform) => groups.has(platform)).map((platform) => networkSummary(platform, groups.get(platform)));
    if (!networks.length) return null;
    // Each network's best post first, then the seconds. Networks are not ranked against each other.
    const winners = Array.from({ length: MAX_WINNERS }, (_, place) => networks.map((row) => row.winners[place]).filter(Boolean)).flat();
    return {
      measured_at: Math.max(...rows.map((row) => row.measured_at)),
      networks: networks.map(({ winners: _winners, ...row }) => row),
      winners: winners.slice(0, MAX_WINNERS),
    };
  }

  return { save, touch, find, network, saveNetwork, clear, forgetPost, forgetBrand, prune, summary };
}

function metaProblem({ status, payload }) {
  const { code, subcode } = metaErrorFields(payload);
  if (status === 429 || isMetaRateCode(code)) return "rate_limited";
  if (code === 3 || code === 10 || (code >= 200 && code < 300)) return "missing_permission";
  if (isMetaAuthFailure({ payload, status })) return "needs_reconnect";
  if (code === 100) return subcode === 33 ? "gone" : "unsupported";
  return status === 404 ? "gone" : "unavailable";
}

function youtubeProblem({ status, payload }) {
  const reason = String(payload?.error?.errors?.[0]?.reason || "");
  if (status === 429 || YOUTUBE_RATE_REASONS.has(reason)) return "rate_limited";
  if (isYouTubeAuthFailure({ payload, status })) return "needs_reconnect";
  return status === 403 ? "missing_permission" : "unavailable";
}

function retryAfterMs(headers, now) {
  const value = headers?.get?.("retry-after");
  if (!value) return 0;
  const wait = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - now;
  return Number.isFinite(wait) ? wait : 0;
}

/** How much of Meta's hourly allowance is used, from the headers it sends with every answer. */
function usedPercent(headers) {
  const text = ["x-app-usage", "x-business-use-case-usage"].map((name) => headers?.get?.(name) || "").join(" ");
  return Math.max(0, ...[...text.matchAll(/"(?:call_count|total_cputime|total_time)":\s*(\d+)/g)].map((match) => Number(match[1])));
}

/**
 * One GET. The token goes in a header so it cannot end up in a logged address, and a failure comes back as
 * one word from a fixed list. The provider's own wording stops here.
 */
async function read(url, { token, problemOf, fetchImpl, signal, now }) {
  try {
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    const response = await fetchImpl(url, {
      headers: { authorization: `Bearer ${token}`, accept: "application/json" },
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    let payload = null;
    try {
      payload = JSON.parse(await response.text());
    } catch {
      // Handled below: an answer that is not JSON is a failed read.
    }
    const failed = !response.ok || !payload || payload.error;
    const wait = Math.min(MAX_PAUSE_MS, Math.max(PAUSE_MS, retryAfterMs(response.headers, now())));
    return {
      problem: failed ? problemOf({ status: response.status, payload }) : null,
      payload: failed ? null : payload,
      wait,
      nearLimit: usedPercent(response.headers) >= USAGE_LIMIT,
    };
  } catch {
    return { problem: "unavailable", payload: null, wait: PAUSE_MS, nearLimit: false };
  }
}

const graphUrl = (path, params) => `${META_GRAPH}/${path}?${new URLSearchParams(params)}`;
const total = (edge) => `${edge}.limit(0).summary(total_count)`;
const totalOf = (payload, edge) => payload?.[edge]?.summary?.total_count;

function insightValues(payload) {
  const rows = Array.isArray(payload?.data) ? payload.data : [];
  return Object.fromEntries(rows.map((row) => [String(row?.name), row?.values?.[0]?.value]));
}

/** What to ask for, and where the answers go. Facebook names differ between a post, a video, and a photo. */
function metaPlan(post) {
  const id = post.platform_post_id;
  if (post.platform === "instagram") {
    return {
      fields: ["like_count,comments_count"],
      counts: (payload) => ({ likes: payload.like_count, comments: payload.comments_count }),
      insights: { path: `${id}/insights`, metrics: { views: "views", reach: "reach", saves: "saved", shares: "shares" } },
    };
  }
  if (id.includes("_")) {
    return {
      // Counting comments can need a permission that counting reactions does not.
      fields: [`${total("reactions")},${total("comments")},shares`, `${total("reactions")},shares`],
      counts: (payload) => ({ likes: totalOf(payload, "reactions"), comments: totalOf(payload, "comments"), shares: payload.shares?.count ?? 0 }),
      insights: { path: `${id}/insights`, metrics: { views: "post_media_view", reach: "post_total_media_view_unique" } },
    };
  }
  return {
    fields: [`${total("likes")},${total("comments")}`, total("likes")],
    counts: (payload) => ({ likes: totalOf(payload, "likes"), comments: totalOf(payload, "comments") }),
    insights: contentType(post).id === "video" ? { path: `${id}/video_insights`, metrics: { views: "total_video_views" } } : null,
  };
}

const STOPS = new Set(["rate_limited", "needs_reconnect", "missing_permission", "unavailable"]);

async function refreshMeta({ posts, secrets, get, record, previous, touch }) {
  const token = secrets?.page_access_token;
  if (!token) return { status: "needs_reconnect" };
  const ask = (path, params) => get(graphUrl(path, params), { token, problemOf: metaProblem });
  let readInsights = true;
  let views = false;
  for (const post of posts) {
    const plan = metaPlan(post);
    let basic;
    for (const fields of plan.fields) {
      basic = await ask(post.platform_post_id, { fields });
      if (basic.problem !== "missing_permission") break;
    }
    if (["missing_permission", "unavailable"].includes(basic.problem)) touch(post);
    if (STOPS.has(basic.problem)) return { status: basic.problem, wait: basic.wait };
    if (basic.problem) {
      if (!record(post, null)) return null;
      continue;
    }
    const counts = plan.counts(basic.payload);
    let extra = null;
    if (plan.insights && readInsights && !basic.nearLimit) {
      extra = await ask(plan.insights.path, { metric: Object.values(plan.insights.metrics).join(",") });
      const values = insightValues(extra.payload);
      for (const [key, metric] of Object.entries(plan.insights.metrics)) counts[key] = values[metric] ?? counts[key];
      views ||= toCount(counts.views) !== null;
      // Facebook answers with an empty list, not an error, when the permission is missing.
      readInsights = extra.problem !== "missing_permission" && !(post.platform === "facebook" && !extra.problem && !Object.keys(values).length);
    }
    // A short outage should not erase views that were already known.
    if (extra?.problem === "rate_limited" || extra?.problem === "unavailable" || basic.nearLimit) {
      const before = previous(post);
      for (const key of ["views", "reach", "saves", "shares"]) counts[key] ??= before?.[key];
    }
    if (!record(post, counts)) return null;
    if (basic.nearLimit || extra?.nearLimit) return { status: "rate_limited", wait: PAUSE_MS };
    if (["rate_limited", "needs_reconnect", "unavailable"].includes(extra?.problem)) return { status: extra.problem, wait: extra.wait };
  }
  return { status: views ? "ok" : "partial" };
}

async function refreshYouTube({ posts, secrets, oauth, get, record, fetchImpl, now, signal }) {
  let token;
  try {
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    const bounded = (url, init) => fetchImpl(url, { ...init, signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
    // The new token is used once and not saved, so a refresh can never overwrite a sign-in that happens meanwhile.
    token = (await ensureAccess({ secrets: secrets || {}, oauth, fetchImpl: bounded, now: now() })).access_token;
  } catch (error) {
    const signIn = error?.code === "youtube_not_connected" || (error?.auth_invalid && isYouTubeAuthFailure({ payload: error.payload }));
    return { status: signIn ? "needs_reconnect" : "unavailable" };
  }
  const ids = posts.map((post) => post.platform_post_id).join(",");
  const answer = await get(`${YOUTUBE_VIDEOS}?${new URLSearchParams({ part: "statistics", id: ids, maxResults: "50" })}`, { token, problemOf: youtubeProblem });
  if (answer.problem) return { status: answer.problem, wait: answer.wait };
  const found = new Map((Array.isArray(answer.payload.items) ? answer.payload.items : []).map((item) => [item?.id, item?.statistics || {}]));
  for (const post of posts) {
    const stats = found.get(post.platform_post_id);
    // A video that is gone from YouTube loses its stored numbers too.
    if (!record(post, stats ? { views: stats.viewCount, likes: stats.likeCount, comments: stats.commentCount } : null)) return null;
  }
  return { status: "ok" };
}

const accountIdOf = (connection) => String({ facebook: connection.page_id, instagram: connection.instagram_id, youtube: connection.channel_id }[connection.platform] || connection.account_id || "");
const PLATFORM_ID = /^[A-Za-z0-9_-]{1,80}$/;

/**
 * Reads the posts that are due, oldest numbers first. It never throws for a network problem, never changes a
 * connection or a post, and stops on a network at the first sign that the network wants it to.
 */
export async function refreshPostMetrics({ store, oauth, fetchImpl = fetch, now = () => Date.now(), profileId = null, background = false, signal }) {
  const metrics = store.postMetrics;
  metrics.prune();
  const connections = new Map();
  for (const connection of store.listConnections(profileId || undefined)) {
    if (!METRIC_NETWORKS.includes(connection.platform)) continue;
    const { profile_id, platform } = connection;
    const before = metrics.network(profile_id, platform);
    if (before && before.account_id !== accountIdOf(connection)) metrics.clear(profile_id, platform);
    connections.set(`${profile_id}:${platform}`, connection);
  }

  const paused = (post) => {
    const state = metrics.network(post.profile_id, post.platform);
    // Someone asking right after they reconnect should not have to wait. A rate limit still holds.
    return Boolean(state) && state.paused_until > now() && (background || state.status === "rate_limited");
  };
  const age = (post) => now() - Date.parse(post.published_at);
  const candidates = store
    .listPosts({ profileId: profileId || undefined, status: "published" })
    .filter((post) => !post.sample_only && PLATFORM_ID.test(post.platform_post_id || "") && age(post) <= WINDOW_DAYS * DAY && (!background || age(post) >= FIRST_LOOK_MS))
    .filter((post) => {
      const connection = connections.get(`${post.profile_id}:${post.platform}`);
      return connection && destinationMatches(post, connection);
    })
    .map((post) => ({ post, last: metrics.find(post.profile_id, post.id)?.attempted_at ?? 0 }));
  const due = candidates
    .filter(({ post, last }) => now() - last >= (background && age(post) > SETTLES_MS ? DAY : FRESH_MS))
    .filter(({ post }) => !paused(post))
    .sort((a, b) => a.last - b.last || Date.parse(b.post.published_at) - Date.parse(a.post.published_at))
    .map(({ post }) => post);
  const meta = due.filter((post) => post.platform !== "youtube").slice(0, MAX_META_POSTS);
  const videos = due.filter((post) => post.platform === "youtube").slice(0, MAX_VIDEOS);
  const batches = groupBy([...meta, ...videos], (post) => `${post.profile_id}:${post.platform}`);

  let refreshed = 0;
  for (const [key, posts] of batches) {
    if (signal?.aborted) break;
    const connection = connections.get(key);
    const { profile_id, platform } = connection;
    const accountId = accountIdOf(connection);
    const sameAccount = () => {
      const current = store.getConnection(profile_id, platform);
      return Boolean(current) && accountIdOf(current) === accountId;
    };
    let secrets = null;
    try {
      secrets = store.readSecrets(profile_id, platform);
    } catch {
      // Unreadable sign-in: reported below as needing a reconnect.
    }
    const refresh = platform === "youtube" ? refreshYouTube : refreshMeta;
    const signedOut = connection.status && connection.status !== "connected";
    const outcome = signedOut ? { status: "needs_reconnect" } : await refresh({
      posts,
      secrets,
      oauth,
      fetchImpl,
      now,
      signal,
      get: (url, options) => read(url, { ...options, fetchImpl, signal, now }),
      previous: (post) => metrics.find(post.profile_id, post.id),
      touch: (post) => {
        if (!signal?.aborted && sameAccount()) metrics.touch(post);
      },
      // The owner may disconnect while an answer is on its way. Nothing is stored after that.
      record: (post, counts) => {
        if (signal?.aborted || !sameAccount()) return false;
        metrics.save(post, counts);
        if (counts) refreshed += 1;
        return true;
      },
    });
    if (!outcome || signal?.aborted || !sameAccount()) continue;
    const working = outcome.status === "ok" || outcome.status === "partial";
    metrics.saveNetwork(profile_id, platform, { accountId, status: outcome.status, pausedUntil: working ? 0 : now() + (outcome.wait || PAUSE_MS) });
  }

  const waiting = candidates.filter(({ post }) => now() - (metrics.find(post.profile_id, post.id)?.attempted_at ?? 0) >= FRESH_MS).length;
  return {
    refreshed,
    waiting,
    networks: [...connections.values()]
      .map(({ profile_id, platform }) => ({ profile_id, platform, status: metrics.network(profile_id, platform)?.status }))
      .filter((row) => row.status)
      .map((row) => ({ ...row, note: METRIC_NOTES[row.status] })),
  };
}
