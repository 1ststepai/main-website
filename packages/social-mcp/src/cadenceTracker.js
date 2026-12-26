/**
 * Per-brand posting cadence from existing posts. No extra tracking UI is required.
 * Targets follow 2026 Buffer / Hootsuite / Sprout Social weekly benchmarks and can be overridden per brand.
 */
import { DEFAULT_TIMEZONE, nextBestSlotIso, postFormat } from "./qualityScorer.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;

export const DEFAULT_CADENCE = Object.freeze({
  youtube: { weekly: 1, min_gap_hours: 24, label: "YouTube long-form" },
  "youtube:short": { weekly: 3, min_gap_hours: 24, max_per_day: 1, label: "YouTube Shorts" },
  instagram: { weekly: 4, min_gap_hours: 24, label: "Instagram Feed/Reels" },
  "instagram:story": { weekly: 7, min_gap_hours: 8, label: "Instagram Stories" },
  facebook: { weekly: 5, min_gap_hours: 20, label: "Facebook" },
  linkedin: { weekly: 3, min_gap_hours: 24, label: "LinkedIn" },
  tiktok: { weekly: 4, min_gap_hours: 20, label: "TikTok" },
  pinterest: { weekly: 5, min_gap_hours: 12, label: "Pinterest" },
});

function targetFor(platform, format, overrides = {}) {
  const key = format === "short" || format === "story" ? `${platform}:${format}` : platform;
  return { ...(DEFAULT_CADENCE[key] || DEFAULT_CADENCE[platform] || { weekly: 3, min_gap_hours: 24, label: platform }), ...(overrides[key] || overrides[platform] || {}) };
}

function stamp(post) {
  return Date.parse(post.published_at || post.scheduled_at || post.updated_at || post.created_at || "") || 0;
}

function formatSlot(iso, timeZone) {
  try {
    return new Date(iso).toLocaleString("en-US", {
      timeZone: timeZone || DEFAULT_TIMEZONE,
      weekday: "short",
      hour: "numeric",
      minute: "2-digit",
      timeZoneName: "short",
    });
  } catch {
    return iso;
  }
}

export function cadenceForChannel({
  profile,
  platform,
  format = "",
  posts = [],
  connection = null,
  now = Date.now(),
  overrides = {},
} = {}) {
  const target = targetFor(platform, format, overrides);
  const connected = Boolean(connection && (!connection.status || connection.status === "connected"));
  const paused = Boolean(profile?.read_only);
  const rows = posts.filter((post) => {
    if (post.profile_id !== profile.id || post.platform !== platform || post.sample_only) return false;
    if (format === "short") return postFormat(post) === "short";
    if (platform === "youtube" && format !== "short") return postFormat(post) !== "short";
    if (format === "story") return postFormat(post) === "story";
    return true;
  });
  const published = rows.filter((post) => post.status === "published" && stamp(post) >= now - WEEK_MS);
  const scheduled = rows.filter((post) => ["scheduled", "draft"].includes(post.status) && post.scheduled_at && Date.parse(post.scheduled_at) >= now && Date.parse(post.scheduled_at) <= now + WEEK_MS);
  const counted = published.length + scheduled.length;
  const last = rows
    .filter((post) => post.status === "published")
    .map(stamp)
    .sort((a, b) => b - a)[0] || 0;
  const lastAt = last ? new Date(last).toISOString() : null;
  const gapHours = last ? (now - last) / 36e5 : Infinity;
  const daysLeft = 7 - new Date(now).getUTCDay();
  let status = "on_track";
  if (!connected || paused) status = paused ? "paused" : "unconnected";
  else if (counted >= target.weekly) status = "on_track";
  else if (!last || gapHours > target.min_gap_hours * Math.max(2, target.weekly)) status = "gap_alert";
  else status = "behind";

  const earliest = last ? last + target.min_gap_hours * 36e5 : now;
  const peak = nextBestSlotIso({
    platform,
    format: format || (platform === "youtube" ? "video" : platform === "instagram" ? "feed" : platform === "pinterest" ? "pin" : "organic"),
    now: Math.max(now, earliest),
    timeZone: profile.timezone || DEFAULT_TIMEZONE,
  });
  const recommended = new Date(Math.max(Date.parse(peak), earliest)).toISOString();
  const suggestion =
    status === "unconnected"
      ? `${target.label} is not connected for ${profile.name || profile.id}.`
      : status === "paused"
        ? `${profile.name || profile.id} is paused, so cadence is on hold.`
        : status === "on_track"
          ? `${target.label} is at ${counted}/${target.weekly} this week.`
          : `${target.label} is at ${counted}/${target.weekly} this week — next peak slot is ${formatSlot(recommended, profile.timezone)}.`;

  return {
    profile_id: profile.id,
    brand: profile.name || profile.id,
    platform,
    format: format || null,
    status,
    weekly_target: target.weekly,
    published_7d: published.length,
    scheduled_7d: scheduled.length,
    counted,
    last_post_at: lastAt,
    recommended_next_post_at: recommended,
    suggestion,
    draft_href: `/workspace/compose?brand=${encodeURIComponent(profile.id)}&platform=${encodeURIComponent(platform)}&scheduled_at=${encodeURIComponent(recommended)}`,
    connected,
    days_left: daysLeft,
  };
}

export function cadenceStatus(engine, { brand_id = "", now = Date.now() } = {}) {
  const profiles = engine.store.listProfiles().filter((profile) => !brand_id || profile.id === brand_id);
  const posts = engine.store.listPosts();
  const channels = [];
  for (const profile of profiles) {
    const connections = engine.store.listConnections(profile.id);
    const platforms = [...new Set(connections.map((row) => row.platform))];
    for (const platform of platforms) {
      const connection = connections.find((row) => row.platform === platform);
      channels.push(
        cadenceForChannel({
          profile,
          platform,
          posts,
          connection,
          now,
          overrides: profile.cadence || {},
        }),
      );
      if (platform === "youtube") {
        channels.push(cadenceForChannel({ profile, platform, format: "short", posts, connection, now, overrides: profile.cadence || {} }));
      }
    }
  }
  return {
    generated_at: new Date(now).toISOString(),
    channels,
    behind: channels.filter((row) => row.status === "behind" || row.status === "gap_alert"),
  };
}

export function cadenceStripHtml(report, { esc }) {
  if (!report?.channels?.length) return "";
  const rows = report.channels
    .map((row) => {
      const tone = row.status === "on_track" ? "on" : row.status === "behind" ? "warn" : row.status === "gap_alert" ? "bad" : "";
      const catchUp =
        row.status === "behind" || row.status === "gap_alert"
          ? `<a class="btn quiet" href="${esc(row.draft_href)}">Draft catch-up</a>`
          : "";
      return `<li class="cadence-row"><span class="pill ${tone}">${esc(row.status.replace("_", " "))}</span><strong>${esc(row.brand)}</strong><span>${esc(row.suggestion)}</span>${catchUp}</li>`;
    })
    .join("");
  return `<section class="panel cadence-health reveal" data-cadence-health><div class="cadence-head"><h2>Cadence Health</h2><form method="post" action="/workspace/compose/fill-evergreen"><button class="btn quiet" type="submit">Fill gaps from Evergreen</button></form></div><ul>${rows}</ul></section>`;
}
