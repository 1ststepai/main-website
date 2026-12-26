/**
 * Keep same-brand, same-platform posts from stacking on top of each other, and flag repeat captions.
 * Peak windows come from the format-aware timing bands in qualityScorer.js.
 */
import { DEFAULT_TIMEZONE, nextBestSlotIso, postFormat } from "./qualityScorer.js";
import { postedText } from "./postView.js";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
export const DUPLICATE_WINDOW_MS = 14 * DAY_MS;

/** Minimum hours between two active posts on the same brand and platform. */
export const MIN_GAP_HOURS = Object.freeze({
  facebook: 4,
  instagram: 4,
  tiktok: 4,
  linkedin: 18,
  youtube: 12,
  pinterest: 2,
});

const ACTIVE_STATUSES = new Set(["scheduled", "publishing", "draft"]);

export function minGapHours(platform) {
  return MIN_GAP_HOURS[platform] || 4;
}

function stampOf(post) {
  return Date.parse(post.published_at || post.scheduled_at || post.updated_at || post.created_at || "") || 0;
}

function occupiesSlot(post) {
  if (!post?.scheduled_at || post.sample_only) return false;
  if (post.status === "publishing") return true;
  return ACTIVE_STATUSES.has(post.status);
}

export function siblingSlots(posts, { profileId, platform, excludeId = "" } = {}) {
  return (posts || []).filter(
    (post) =>
      post.profile_id === profileId &&
      post.platform === platform &&
      post.id !== excludeId &&
      occupiesSlot(post),
  );
}

function collides(at, others, gapMs) {
  return others.some((post) => Math.abs(at - Date.parse(post.scheduled_at)) < gapMs);
}

function nextOpenPeak({ platform, format, from, others, gapMs, now, timeZone }) {
  let cursor = Math.max(from, now);
  for (let step = 0; step < 24 * 21; step += 1) {
    const peak = nextBestSlotIso({ platform, format, now: cursor, timeZone });
    const at = Date.parse(peak);
    if (Number.isFinite(at) && at > now && at >= from && !collides(at, others, gapMs)) return new Date(at).toISOString();
    cursor = Number.isFinite(at) ? at : cursor + HOUR_MS;
  }
  let fallback = Math.max(from, now) + gapMs;
  for (let step = 0; step < 48; step += 1) {
    if (!collides(fallback, others, gapMs) && fallback > now) return new Date(fallback).toISOString();
    fallback += gapMs;
  }
  return new Date(Math.max(from, now) + gapMs).toISOString();
}

/**
 * If `scheduledAt` sits inside the platform gap of another active post, move it forward to the next
 * open peak window. Unchanged times return `{ scheduled_at, schedule_adjusted: null }`.
 */
export function spaceScheduledAt({
  posts = [],
  profile = {},
  platform,
  format = "",
  scheduledAt,
  excludeId = "",
  now = Date.now(),
} = {}) {
  if (!scheduledAt) return { scheduled_at: null, schedule_adjusted: null };
  const requested = Date.parse(scheduledAt);
  if (!Number.isFinite(requested)) return { scheduled_at: scheduledAt, schedule_adjusted: null };
  const hours = minGapHours(platform);
  const gapMs = hours * HOUR_MS;
  const others = siblingSlots(posts, { profileId: profile.id, platform, excludeId });
  if (!collides(requested, others, gapMs)) {
    return { scheduled_at: new Date(requested).toISOString(), schedule_adjusted: null };
  }
  const adjusted = nextOpenPeak({
    platform,
    format: format || postFormat({ platform }),
    from: requested,
    others,
    gapMs,
    now,
    timeZone: profile.timezone || DEFAULT_TIMEZONE,
  });
  return {
    scheduled_at: adjusted,
    schedule_adjusted: {
      original_scheduled_at: new Date(requested).toISOString(),
      adjusted_scheduled_at: adjusted,
      min_gap_hours: hours,
      reason: `Moved later so this ${platform} post stays at least ${hours} hours from another post on the same brand.`,
    },
  };
}

export function normalizePostText(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function tokens(text) {
  return new Set(text.split(" ").filter((word) => word.length > 1));
}

export function textsNearDuplicate(left, right) {
  const a = normalizePostText(left);
  const b = normalizePostText(right);
  if (!a || !b) return false;
  if (a === b) return true;
  const shorter = a.length <= b.length ? a : b;
  const longer = a.length <= b.length ? b : a;
  if (shorter.length >= 28 && longer.includes(shorter)) return true;
  const leftTokens = tokens(a);
  const rightTokens = tokens(b);
  if (leftTokens.size < 4 || rightTokens.size < 4) return false;
  let shared = 0;
  for (const word of leftTokens) if (rightTokens.has(word)) shared += 1;
  return shared / (leftTokens.size + rightTokens.size - shared) >= 0.85;
}

function postWords(post) {
  return [post.title, postedText(post), post.caption, post.description].filter(Boolean).join(" ");
}

/** Recent (14 days) or upcoming same-brand, same-platform posts with the same or nearly the same words. */
export function findDuplicateWarning({ posts = [], post, now = Date.now() } = {}) {
  if (!post || post.sample_only) return null;
  const words = postWords(post);
  if (!normalizePostText(words)) return null;
  const match = (posts || []).find((row) => {
    if (row.id === post.id || row.sample_only || row.profile_id !== post.profile_id || row.platform !== post.platform) return false;
    if (row.approval?.status === "rejected") return false;
    if (!["draft", "scheduled", "publishing", "published", "on_hold"].includes(row.status)) return false;
    const when = stampOf(row);
    const upcoming = row.scheduled_at && Date.parse(row.scheduled_at) >= now - HOUR_MS;
    if (!upcoming && (!when || now - when > DUPLICATE_WINDOW_MS)) return false;
    return textsNearDuplicate(words, postWords(row));
  });
  if (!match) return null;
  const when = match.scheduled_at || match.published_at || match.created_at || "";
  const label = String(match.title || postedText(match) || match.id).slice(0, 80);
  return {
    post_id: match.id,
    scheduled_at: match.scheduled_at || null,
    published_at: match.published_at || null,
    created_at: match.created_at || null,
    excerpt: label,
    reason: `This looks like a repeat of “${label}”${when ? ` from ${when}` : ""} on the same brand and platform.`,
  };
}
