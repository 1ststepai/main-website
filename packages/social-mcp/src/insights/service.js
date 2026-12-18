// Read-only analytics with a local snapshot cache, and best-time-to-post analysis.
import { mcpError } from "../errors.js";
import { PLATFORMS } from "../home.js";
import { analyticsAdapter, dateRange, RECONNECT_HINT } from "./adapters.js";
import { assertTimezone, DEFAULT_TIMEZONE, WEEKDAY_NAMES, zonedParts } from "./tz.js";

export const ANALYTICS_TTL_MS = 30 * 60 * 1000;
const SNAPSHOT_CAP = 300;
export const MIN_MEASURED_POSTS = 5;

function requireProfile(store, profileId) {
  const id = String(profileId || "").trim();
  const profile = id ? store.getProfile(id) : null;
  if (!profile) throw mcpError("unknown_profile", "Unknown profile. Call upsert_profile first.", 404);
  return profile;
}

function requirePlatform(platform) {
  const p = String(platform || "").trim().toLowerCase();
  if (!PLATFORMS.includes(p)) throw mcpError("invalid_platform", "platform must be one of: " + PLATFORMS.join(", "), 400);
  return p;
}

function cacheKey(kind, profileId, platform, params) {
  return [kind, profileId, platform, JSON.stringify(params)].join("|");
}

function readCache(store) {
  const section = store.readSection("analyticsCache");
  return section.snapshots && typeof section.snapshots === "object" ? section.snapshots : {};
}

function writeCache(store, key, entry) {
  store.updateSection("analyticsCache", (data) => {
    data.snapshots = data.snapshots && typeof data.snapshots === "object" ? data.snapshots : {};
    data.snapshots[key] = entry;
    const keys = Object.keys(data.snapshots);
    if (keys.length > SNAPSHOT_CAP) {
      keys
        .sort((a, b) => String(data.snapshots[a].fetched_at).localeCompare(String(data.snapshots[b].fetched_at)))
        .slice(0, keys.length - SNAPSHOT_CAP)
        .forEach((k) => delete data.snapshots[k]);
    }
    return true;
  });
}

export function createInsights({ store, env = process.env, fetchImpl = fetch, now = () => Date.now(), getConfig = () => ({}) }) {
  async function query(kind, input = {}) {
    const profile = requireProfile(store, input.profile_id);
    const platform = requirePlatform(input.platform);
    const range = dateRange({ start_date: input.start_date, end_date: input.end_date, now: now() });
    const limit = input.limit === undefined ? undefined : Math.max(1, Math.min(50, Number(input.limit) || 25));
    const content_type = input.content_type ? String(input.content_type).slice(0, 40) : undefined;
    const params = kind === "posts" ? { ...range, limit: limit || 25, content_type: content_type || null } : { ...range };
    const key = cacheKey(kind, profile.id, platform, params);
    const base = { profile_id: profile.id, platform, kind, ...range };

    const cached = readCache(store)[key];
    const fresh = cached && now() - Date.parse(cached.fetched_at) < ANALYTICS_TTL_MS;
    if (cached && fresh && input.refresh !== true) {
      return { ...base, ...cached.result, fetched_at: cached.fetched_at, cached: true };
    }

    const adapter = analyticsAdapter(platform);
    const connection = store.getConnection(profile.id, platform);
    let result;
    if (!adapter.implemented) {
      result = await adapter[kind === "posts" ? "posts" : "account"]({});
      if (!connection) result = { ...result, connected: false };
    } else if (!connection) {
      result = { status: "not_connected", platform, message: platform + " is not connected for " + (profile.name || profile.id) + ". " + RECONNECT_HINT };
    } else {
      const secrets = store.readSecrets(profile.id, platform);
      if (!secrets) {
        result = { status: "not_connected", platform, message: platform + " secrets are missing. " + RECONNECT_HINT };
      } else {
        try {
          result = await adapter[kind === "posts" ? "posts" : "account"]({
            connection,
            secrets,
            range,
            limit,
            content_type,
            config: getConfig(),
            fetchImpl,
            now: now(),
            onSecrets: (next) => store.updateSecrets(profile.id, platform, next),
          });
        } catch (error) {
          result = { status: "api_error", platform, message: String(error?.message || "Request failed.").replace(/Bearer\s+\S+/gi, "Bearer [redacted]").slice(0, 300) };
        }
      }
    }

    if (result.status === "missing_scopes" && !result.missing_scopes) {
      result.missing_scopes = adapter.required_scopes?.[kind === "posts" ? "posts" : "account"] || [];
      result.reconnect = RECONNECT_HINT;
    }
    if (["not_connected", "needs_reconnect"].includes(result.status)) result.reconnect = RECONNECT_HINT;

    if (result.status !== "ok") {
      // Serve the last good snapshot (clearly marked stale) when a refresh fails for a transient reason.
      if (cached && ["rate_limited", "api_error"].includes(result.status)) {
        return { ...base, ...cached.result, fetched_at: cached.fetched_at, cached: true, stale: true, refresh_error: result };
      }
      return { ...base, ...result, cached: false };
    }

    const fetched_at = new Date(now()).toISOString();
    writeCache(store, key, { fetched_at, result, profile_id: profile.id, platform, kind });
    if (kind === "posts") storePosts(store, profile.id, platform, result.posts || [], fetched_at);
    return { ...base, ...result, fetched_at, cached: false };
  }

  function storePosts(storeRef, profileId, platform, posts, fetched_at) {
    storeRef.updateSection("analyticsCache", (data) => {
      data.posts = data.posts && typeof data.posts === "object" ? data.posts : {};
      const bucket = data.posts[profileId + ":" + platform] || {};
      for (const post of posts) {
        if (!post?.id) continue;
        bucket[post.id] = { ...post, fetched_at };
      }
      data.posts[profileId + ":" + platform] = bucket;
      return true;
    });
  }

  function storedPosts(profileId, platform) {
    const section = store.readSection("analyticsCache");
    const bucket = section.posts?.[profileId + ":" + platform] || {};
    return Object.values(bucket);
  }

  async function getBestTime(input = {}) {
    const profile = requireProfile(store, input.profile_id);
    const platform = requirePlatform(input.platform);
    const timezone = assertTimezone(input.timezone);
    const top = Math.max(1, Math.min(20, Number(input.limit) || 5));
    let posts = storedPosts(profile.id, platform);
    let fetchNote = null;
    if ((posts.length < MIN_MEASURED_POSTS || input.refresh === true) && analyticsAdapter(platform).implemented) {
      const lookbackStart = new Date(now() - 180 * 86400000).toISOString().slice(0, 10);
      const fetched = await query("posts", { profile_id: profile.id, platform, start_date: lookbackStart, limit: 50, refresh: input.refresh === true });
      if (fetched.status !== "ok") fetchNote = { status: fetched.status, message: fetched.message || null, missing_scopes: fetched.missing_scopes };
      posts = storedPosts(profile.id, platform);
    }
    const lookbackDays = Number(input.lookback_days) > 0 ? Number(input.lookback_days) : 365;
    const cutoff = now() - lookbackDays * 86400000;
    const usable = posts.filter((p) => p.published_at && Date.parse(p.published_at) >= cutoff && engagementOf(p.metrics) !== null);

    const base = { profile_id: profile.id, platform, timezone, posts_with_metrics: usable.length, ...(fetchNote ? { data_note: fetchNote } : {}) };
    if (usable.length < MIN_MEASURED_POSTS) {
      return {
        ...base,
        source: "fallback",
        confidence: "low",
        note:
          "Only " + usable.length + " past " + platform + " post(s) with metrics were found (need at least " + MIN_MEASURED_POSTS + "). These windows are generic defaults, not measured from this account.",
        windows: FALLBACK_WINDOWS.slice(0, top).map((w, i) => ({
          rank: i + 1,
          day_of_week: WEEKDAY_NAMES[w.day],
          weekday: w.day,
          hour: w.hour,
          label: WEEKDAY_NAMES[w.day] + " " + hourLabel(w.hour),
          score: null,
          sample_count: 0,
          confidence: "low",
          source: "fallback",
        })),
      };
    }

    const buckets = new Map();
    const scores = usable.map((p) => engagementOf(p.metrics));
    const mean = scores.reduce((a, b) => a + b, 0) / scores.length || 1;
    usable.forEach((post, i) => {
      const parts = zonedParts(post.published_at, timezone);
      const key = parts.weekday + "-" + parts.hour;
      const bucket = buckets.get(key) || { weekday: parts.weekday, hour: parts.hour, values: [] };
      bucket.values.push(scores[i] / mean);
      buckets.set(key, bucket);
    });
    const ranked = [...buckets.values()]
      .map((b) => {
        const avg = b.values.reduce((a, v) => a + v, 0) / b.values.length;
        // Shrink toward 1.0 for small samples so one lucky post does not dominate.
        const shrunk = (avg * b.values.length + 1 * 2) / (b.values.length + 2);
        return { ...b, score: Math.round(shrunk * 100) / 100, sample_count: b.values.length };
      })
      .sort((a, b) => b.score - a.score || b.sample_count - a.sample_count || a.weekday - b.weekday || a.hour - b.hour)
      .slice(0, top)
      .map((b, i) => ({
        rank: i + 1,
        day_of_week: WEEKDAY_NAMES[b.weekday],
        weekday: b.weekday,
        hour: b.hour,
        label: WEEKDAY_NAMES[b.weekday] + " " + hourLabel(b.hour),
        score: b.score,
        sample_count: b.sample_count,
        confidence: usable.length >= 30 && b.sample_count >= 4 ? "high" : usable.length >= 12 && b.sample_count >= 2 ? "medium" : "low",
        source: "measured",
      }));
    const overall = usable.length >= 30 ? "high" : usable.length >= 12 ? "medium" : "low";
    return { ...base, source: "measured", confidence: overall, windows: ranked };
  }

  return {
    getAnalytics: (input) => query("account", input),
    getPostMetrics: (input) => query("posts", input),
    getBestTime,
  };
}

export function engagementOf(metrics) {
  if (!metrics || typeof metrics !== "object") return null;
  const pick = (...keys) => {
    for (const k of keys) if (metrics[k] !== null && metrics[k] !== undefined && Number.isFinite(Number(metrics[k]))) return Number(metrics[k]);
    return null;
  };
  const reach = pick("views", "impressions", "reach");
  const interactions =
    (pick("likes", "reactions") || 0) + (pick("comments") || 0) * 2 + (pick("shares") || 0) * 3 + (pick("saves") || 0) * 2;
  if (reach === null && interactions === 0) {
    const any = Object.values(metrics).some((v) => v !== null && v !== undefined);
    return any ? 0 : null;
  }
  return (reach || 0) + interactions;
}

function hourLabel(hour) {
  const h = hour % 12 === 0 ? 12 : hour % 12;
  return h + (hour < 12 ? " AM" : " PM");
}

// Generic, clearly-labeled defaults. Not measured from any account.
export const FALLBACK_WINDOWS = [
  { day: 2, hour: 18 },
  { day: 3, hour: 12 },
  { day: 4, hour: 18 },
  { day: 6, hour: 10 },
  { day: 1, hour: 12 },
  { day: 5, hour: 17 },
  { day: 0, hour: 19 },
];

export { DEFAULT_TIMEZONE };
