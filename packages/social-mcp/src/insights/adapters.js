// Read-only analytics adapters over official platform APIs.
// Tokens are only ever sent in Authorization headers and never included in results or errors.
import { mcpError } from "../errors.js";
import { ensureAccess } from "../publish/youtube.js";

const META_GRAPH = "https://graph.facebook.com/v22.0";
const YT_DATA = "https://www.googleapis.com/youtube/v3";
const YT_ANALYTICS = "https://youtubeanalytics.googleapis.com/v2/reports";

export const RECONNECT_HINT = "Reconnect this account from the PostPath desk (Connections).";

function num(value) {
  if (value === undefined || value === null || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function isoDate(value, fallback) {
  const raw = String(value || "").trim();
  if (!raw) return fallback;
  const ms = Date.parse(raw.length === 10 ? raw + "T00:00:00Z" : raw);
  if (!Number.isFinite(ms)) throw mcpError("invalid_date", "Dates must be ISO-8601, such as 2026-12-01.", 400);
  return new Date(ms).toISOString().slice(0, 10);
}

export function dateRange({ start_date, end_date, now = Date.now() }) {
  const end = isoDate(end_date, new Date(now).toISOString().slice(0, 10));
  const start = isoDate(start_date, new Date(Date.parse(end + "T00:00:00Z") - 27 * 86400000).toISOString().slice(0, 10));
  if (start > end) throw mcpError("invalid_date", "start_date must be on or before end_date.", 400);
  return { start_date: start, end_date: end };
}

function inRange(timestamp, range) {
  if (!timestamp) return true;
  const day = String(timestamp).slice(0, 10);
  return day >= range.start_date && day <= range.end_date;
}

async function readJson(response) {
  try {
    return await response.json();
  } catch {
    return {};
  }
}

function scrub(text) {
  return String(text || "")
    .replace(/(access_token|page_access_token|refresh_token)=[^&\s"]+/gi, "$1=[redacted]")
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]")
    .slice(0, 300);
}

/** Structured, non-throwing failure results. */
export function problem(status, extra = {}) {
  return { status, ...extra };
}

function classifyMetaError(payload, httpStatus, platform, label) {
  const err = payload?.error || {};
  const code = Number(err.code);
  const message = scrub(err.message || "HTTP " + httpStatus);
  if (code === 190 || httpStatus === 401) {
    return problem("needs_reconnect", { platform, message: label + " sign-in is no longer valid. " + RECONNECT_HINT });
  }
  if (code === 10 || (code >= 200 && code <= 299) || /permission|scope/i.test(message)) {
    return problem("missing_scopes", { platform, message: label + " refused the request for missing permissions: " + message });
  }
  if (code === 4 || code === 17 || code === 32 || code === 613 || httpStatus === 429) {
    return problem("rate_limited", { platform, message: label + " rate limit reached. Try again later; cached data is used when available." });
  }
  return problem("api_error", { platform, message: label + " API error: " + message });
}

function classifyGoogleError(payload, httpStatus, label) {
  const err = payload?.error || {};
  const reason = err?.errors?.[0]?.reason || err?.status || "";
  const message = scrub(typeof err === "string" ? err : err.message || "HTTP " + httpStatus);
  if (httpStatus === 401 || /invalid_grant|UNAUTHENTICATED/i.test(String(reason))) {
    return problem("needs_reconnect", { platform: "youtube", message: label + " sign-in expired. " + RECONNECT_HINT });
  }
  if (/insufficientPermissions|ACCESS_TOKEN_SCOPE_INSUFFICIENT|forbidden/i.test(String(reason)) || (httpStatus === 403 && /scope|permission/i.test(message))) {
    return problem("missing_scopes", { platform: "youtube", message: label + " refused the request for missing permissions: " + message });
  }
  if (httpStatus === 429 || /rateLimitExceeded|quotaExceeded/i.test(String(reason))) {
    return problem("rate_limited", { platform: "youtube", message: label + " quota or rate limit reached." });
  }
  return problem("api_error", { platform: "youtube", message: label + " API error: " + message });
}

function grantedScopes(secrets) {
  const raw = String(secrets?.scope || "").trim();
  return raw ? raw.split(/[\s,]+/).filter(Boolean) : null;
}

function missingFrom(granted, required) {
  if (!granted) return [];
  return required.filter((scope) => !granted.includes(scope));
}

// ---------------------------------------------------------------- YouTube

async function youtubeToken({ secrets, config, fetchImpl, now, onSecrets }) {
  const oauth = config?.google || config?.youtube || {};
  const next = await ensureAccess({ secrets, oauth, fetchImpl, now });
  if (next !== secrets && onSecrets) onSecrets(next);
  return next.access_token;
}

async function ytGet(url, token, fetchImpl, label) {
  const response = await fetchImpl(url, { headers: { authorization: "Bearer " + token } });
  const payload = await readJson(response);
  if (!response.ok) return { failure: classifyGoogleError(payload, response.status, label) };
  return { payload };
}

const YT_READ = "https://www.googleapis.com/auth/youtube.readonly";
const YT_ANALYTICS_SCOPE = "https://www.googleapis.com/auth/yt-analytics.readonly";

export const youtubeAdapter = {
  platform: "youtube",
  implemented: true,
  required_scopes: { account: [YT_READ], posts: [YT_READ], analytics_api: [YT_ANALYTICS_SCOPE] },

  async account({ connection, secrets, range, config, fetchImpl, now, onSecrets }) {
    const missing = missingFrom(grantedScopes(secrets), [YT_READ]);
    if (missing.length) return problem("missing_scopes", { platform: "youtube", missing_scopes: missing, message: "YouTube is missing read access. " + RECONNECT_HINT });
    let token;
    try {
      token = await youtubeToken({ secrets, config, fetchImpl, now, onSecrets });
    } catch (error) {
      return problem("needs_reconnect", { platform: "youtube", message: scrub(error?.message) || "Reconnect YouTube." });
    }
    const channel = await ytGet(YT_DATA + "/channels?part=statistics,snippet,contentDetails&mine=true", token, fetchImpl, "YouTube");
    if (channel.failure) return channel.failure;
    const item = channel.payload?.items?.[0];
    if (!item) return problem("api_error", { platform: "youtube", message: "YouTube returned no channel for this connection." });
    const stats = item.statistics || {};
    const account = {
      channel_id: item.id || connection?.channel_id || null,
      title: item.snippet?.title || null,
      subscribers: stats.hiddenSubscriberCount ? null : num(stats.subscriberCount),
      views: num(stats.viewCount),
      videos: num(stats.videoCount),
    };
    const notes = [];
    const granted = grantedScopes(secrets);
    let period = null;
    if (granted && granted.includes(YT_ANALYTICS_SCOPE)) {
      const params = new URLSearchParams({
        ids: "channel==MINE",
        startDate: range.start_date,
        endDate: range.end_date,
        metrics: "views,estimatedMinutesWatched,averageViewDuration,likes,comments,shares,subscribersGained,subscribersLost",
      });
      const report = await ytGet(YT_ANALYTICS + "?" + params, token, fetchImpl, "YouTube Analytics");
      if (report.failure) {
        notes.push(report.failure.message);
      } else {
        const headers = (report.payload?.columnHeaders || []).map((h) => h.name);
        const row = report.payload?.rows?.[0] || [];
        period = {};
        headers.forEach((name, i) => {
          period[name] = num(row[i]);
        });
      }
    } else {
      notes.push("Period analytics (watch time, shares, subscriber change) need the " + YT_ANALYTICS_SCOPE + " scope, which this connection does not have. Lifetime channel totals from the YouTube Data API are shown instead.");
    }
    return { status: "ok", account, period, period_range: period ? range : null, notes, source: "youtube_data_api" };
  },

  async posts({ secrets, range, limit, content_type, config, fetchImpl, now, onSecrets }) {
    const missing = missingFrom(grantedScopes(secrets), [YT_READ]);
    if (missing.length) return problem("missing_scopes", { platform: "youtube", missing_scopes: missing, message: "YouTube is missing read access. " + RECONNECT_HINT });
    let token;
    try {
      token = await youtubeToken({ secrets, config, fetchImpl, now, onSecrets });
    } catch (error) {
      return problem("needs_reconnect", { platform: "youtube", message: scrub(error?.message) || "Reconnect YouTube." });
    }
    const channel = await ytGet(YT_DATA + "/channels?part=contentDetails&mine=true", token, fetchImpl, "YouTube");
    if (channel.failure) return channel.failure;
    const uploads = channel.payload?.items?.[0]?.contentDetails?.relatedPlaylists?.uploads;
    if (!uploads) return { status: "ok", posts: [], source: "youtube_data_api" };
    const want = Math.max(1, Math.min(50, Number(limit) || 25));
    const list = await ytGet(
      YT_DATA + "/playlistItems?part=contentDetails&playlistId=" + encodeURIComponent(uploads) + "&maxResults=50",
      token,
      fetchImpl,
      "YouTube",
    );
    if (list.failure) return list.failure;
    const ids = (list.payload?.items || []).map((row) => row.contentDetails?.videoId).filter(Boolean);
    if (!ids.length) return { status: "ok", posts: [], source: "youtube_data_api" };
    const videos = await ytGet(
      YT_DATA + "/videos?part=snippet,statistics,contentDetails&id=" + ids.map(encodeURIComponent).join(","),
      token,
      fetchImpl,
      "YouTube",
    );
    if (videos.failure) return videos.failure;
    const posts = (videos.payload?.items || [])
      .map((video) => ({
        id: video.id,
        title: video.snippet?.title || null,
        published_at: video.snippet?.publishedAt || null,
        content_type: isShort(video.contentDetails?.duration) ? "short" : "video",
        url: "https://www.youtube.com/watch?v=" + video.id,
        metrics: {
          views: num(video.statistics?.viewCount),
          likes: num(video.statistics?.likeCount),
          comments: num(video.statistics?.commentCount),
        },
      }))
      .filter((post) => inRange(post.published_at, range))
      .filter((post) => !content_type || post.content_type === content_type)
      .slice(0, want);
    return { status: "ok", posts, source: "youtube_data_api" };
  },
};

function isShort(duration) {
  const m = /^PT(?:(\d+)M)?(?:(\d+)S)?$/.exec(String(duration || ""));
  if (!m) return false;
  return Number(m[1] || 0) * 60 + Number(m[2] || 0) <= 60 && !/H/.test(String(duration));
}

// ---------------------------------------------------------------- Meta helpers

async function metaGet(path, params, token, fetchImpl, platform, label) {
  const url = META_GRAPH + path + (params ? "?" + params : "");
  const response = await fetchImpl(url, { headers: { authorization: "Bearer " + token } });
  const payload = await readJson(response);
  if (!response.ok || payload?.error) return { failure: classifyMetaError(payload, response.status, platform, label) };
  return { payload };
}

function insightValue(entry) {
  if (!entry) return null;
  if (entry.total_value && entry.total_value.value !== undefined) return num(entry.total_value.value);
  const values = Array.isArray(entry.values) ? entry.values : [];
  if (!values.length) return null;
  return values.reduce((sum, v) => sum + (num(v.value) || 0), 0);
}

function rangeParams(range) {
  const since = Math.floor(Date.parse(range.start_date + "T00:00:00Z") / 1000);
  const until = Math.floor(Date.parse(range.end_date + "T00:00:00Z") / 1000) + 86400;
  return { since: String(since), until: String(until) };
}

// ---------------------------------------------------------------- Instagram

export const instagramAdapter = {
  platform: "instagram",
  implemented: true,
  required_scopes: { account: ["instagram_basic", "instagram_manage_insights"], posts: ["instagram_basic"] },

  async account({ connection, secrets, range, fetchImpl }) {
    const igId = connection?.instagram_id || connection?.ig_user_id;
    const token = secrets?.page_access_token || secrets?.access_token;
    if (!igId || !token) return problem("not_connected", { platform: "instagram", message: "Instagram connection is incomplete. " + RECONNECT_HINT });
    const profile = await metaGet("/" + encodeURIComponent(igId), "fields=username,followers_count,follows_count,media_count", token, fetchImpl, "instagram", "Instagram");
    if (profile.failure) return profile.failure;
    const notes = [];
    const period = {};
    const { since, until } = rangeParams(range);
    for (const metric of ["reach", "views", "profile_views", "accounts_engaged", "total_interactions"]) {
      const params = new URLSearchParams({ metric, period: "day", metric_type: "total_value", since, until });
      const res = await metaGet("/" + encodeURIComponent(igId) + "/insights", params.toString(), token, fetchImpl, "instagram", "Instagram");
      if (res.failure) {
        if (res.failure.status === "needs_reconnect") return res.failure;
        period[metric] = null;
        notes.push(metric + ": " + res.failure.message + (res.failure.status === "missing_scopes" ? " Needs instagram_manage_insights." : ""));
        continue;
      }
      period[metric] = insightValue(res.payload?.data?.[0]);
    }
    return {
      status: "ok",
      account: {
        instagram_id: igId,
        username: profile.payload?.username || null,
        followers: num(profile.payload?.followers_count),
        following: num(profile.payload?.follows_count),
        media_count: num(profile.payload?.media_count),
      },
      period,
      period_range: range,
      notes,
      source: "instagram_graph_api",
    };
  },

  async posts({ connection, secrets, range, limit, content_type, fetchImpl }) {
    const igId = connection?.instagram_id || connection?.ig_user_id;
    const token = secrets?.page_access_token || secrets?.access_token;
    if (!igId || !token) return problem("not_connected", { platform: "instagram", message: "Instagram connection is incomplete. " + RECONNECT_HINT });
    const want = Math.max(1, Math.min(50, Number(limit) || 25));
    const params = new URLSearchParams({
      fields: "id,caption,media_type,media_product_type,timestamp,permalink,like_count,comments_count",
      limit: "50",
    });
    const media = await metaGet("/" + encodeURIComponent(igId) + "/media", params.toString(), token, fetchImpl, "instagram", "Instagram");
    if (media.failure) return media.failure;
    const rows = (media.payload?.data || [])
      .filter((row) => inRange(row.timestamp, range))
      .map((row) => ({ row, type: String(row.media_product_type || row.media_type || "").toLowerCase() }))
      .filter(({ type }) => !content_type || type === String(content_type).toLowerCase())
      .slice(0, want);
    const posts = [];
    for (const { row, type } of rows) {
      const metrics = { likes: num(row.like_count), comments: num(row.comments_count), reach: null, views: null, shares: null, saves: null };
      const notes = [];
      const wanted = type === "reels" ? "reach,views,shares,saved,likes,comments" : "reach,views,shares,saved";
      const ins = await metaGet("/" + encodeURIComponent(row.id) + "/insights", new URLSearchParams({ metric: wanted }).toString(), token, fetchImpl, "instagram", "Instagram");
      if (ins.failure) {
        notes.push(ins.failure.message);
      } else {
        for (const entry of ins.payload?.data || []) {
          const key = entry.name === "saved" ? "saves" : entry.name;
          if (key in metrics || ["reach", "views", "shares", "saves", "likes", "comments"].includes(key)) metrics[key] = insightValue(entry);
        }
      }
      posts.push({
        id: row.id,
        title: row.caption ? String(row.caption).slice(0, 120) : null,
        published_at: row.timestamp || null,
        content_type: type || null,
        url: row.permalink || null,
        metrics,
        ...(notes.length ? { notes } : {}),
      });
    }
    return { status: "ok", posts, source: "instagram_graph_api" };
  },
};

// ---------------------------------------------------------------- Facebook

export const facebookAdapter = {
  platform: "facebook",
  implemented: true,
  required_scopes: { account: ["pages_read_engagement", "read_insights"], posts: ["pages_read_engagement"] },

  async account({ connection, secrets, range, fetchImpl }) {
    const pageId = connection?.page_id;
    const token = secrets?.page_access_token || secrets?.access_token;
    if (!pageId || !token) return problem("not_connected", { platform: "facebook", message: "Facebook Page connection is incomplete. " + RECONNECT_HINT });
    const page = await metaGet("/" + encodeURIComponent(pageId), "fields=name,followers_count,fan_count", token, fetchImpl, "facebook", "Facebook");
    if (page.failure) return page.failure;
    const notes = [];
    const period = {};
    const { since, until } = rangeParams(range);
    for (const metric of ["page_impressions", "page_impressions_unique", "page_post_engagements", "page_views_total"]) {
      const params = new URLSearchParams({ metric, period: "day", since, until });
      const res = await metaGet("/" + encodeURIComponent(pageId) + "/insights", params.toString(), token, fetchImpl, "facebook", "Facebook");
      if (res.failure) {
        if (res.failure.status === "needs_reconnect") return res.failure;
        period[metric] = null;
        notes.push(metric + ": " + res.failure.message + (res.failure.status === "missing_scopes" ? " Needs read_insights." : ""));
        continue;
      }
      period[metric] = insightValue(res.payload?.data?.[0]);
    }
    return {
      status: "ok",
      account: {
        page_id: pageId,
        name: page.payload?.name || null,
        followers: num(page.payload?.followers_count),
        fans: num(page.payload?.fan_count),
      },
      period,
      period_range: range,
      notes,
      source: "facebook_graph_api",
    };
  },

  async posts({ connection, secrets, range, limit, content_type, fetchImpl }) {
    const pageId = connection?.page_id;
    const token = secrets?.page_access_token || secrets?.access_token;
    if (!pageId || !token) return problem("not_connected", { platform: "facebook", message: "Facebook Page connection is incomplete. " + RECONNECT_HINT });
    const want = Math.max(1, Math.min(50, Number(limit) || 25));
    const params = new URLSearchParams({
      fields:
        "id,message,created_time,permalink_url,shares,comments.summary(true).limit(0),reactions.summary(true).limit(0),attachments{media_type}",
      limit: "50",
    });
    const feed = await metaGet("/" + encodeURIComponent(pageId) + "/posts", params.toString(), token, fetchImpl, "facebook", "Facebook");
    if (feed.failure) return feed.failure;
    const rows = (feed.payload?.data || [])
      .filter((row) => inRange(row.created_time, range))
      .map((row) => ({ row, type: String(row.attachments?.data?.[0]?.media_type || "status").toLowerCase() }))
      .filter(({ type }) => !content_type || type === String(content_type).toLowerCase())
      .slice(0, want);
    const posts = [];
    for (const { row, type } of rows) {
      const metrics = {
        reactions: num(row.reactions?.summary?.total_count),
        comments: num(row.comments?.summary?.total_count),
        shares: num(row.shares?.count) ?? 0,
        impressions: null,
        reach: null,
      };
      const notes = [];
      const ins = await metaGet(
        "/" + encodeURIComponent(row.id) + "/insights",
        new URLSearchParams({ metric: "post_impressions,post_impressions_unique" }).toString(),
        token,
        fetchImpl,
        "facebook",
        "Facebook",
      );
      if (ins.failure) {
        notes.push(ins.failure.message);
      } else {
        for (const entry of ins.payload?.data || []) {
          if (entry.name === "post_impressions") metrics.impressions = insightValue(entry);
          if (entry.name === "post_impressions_unique") metrics.reach = insightValue(entry);
        }
      }
      posts.push({
        id: row.id,
        title: row.message ? String(row.message).slice(0, 120) : null,
        published_at: row.created_time || null,
        content_type: type,
        url: row.permalink_url || null,
        metrics,
        ...(notes.length ? { notes } : {}),
      });
    }
    return { status: "ok", posts, source: "facebook_graph_api" };
  },
};

// ---------------------------------------------------------------- Registry

function stub(platform) {
  return {
    platform,
    implemented: false,
    async account() {
      return problem("adapter_not_implemented", { platform, message: "Analytics for " + platform + " is not available in PostPath yet." });
    },
    async posts() {
      return problem("adapter_not_implemented", { platform, message: "Post metrics for " + platform + " are not available in PostPath yet." });
    },
  };
}

export const ANALYTICS_ADAPTERS = {
  youtube: youtubeAdapter,
  instagram: instagramAdapter,
  facebook: facebookAdapter,
  tiktok: stub("tiktok"),
  x: stub("x"),
  pinterest: stub("pinterest"),
  linkedin: stub("linkedin"),
  threads: stub("threads"),
  bluesky: stub("bluesky"),
};

export function analyticsAdapter(platform) {
  return ANALYTICS_ADAPTERS[platform] || stub(String(platform));
}
