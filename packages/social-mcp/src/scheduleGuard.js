/**
 * Keep same-brand, same-platform posts from stacking on top of each other, and flag repeat captions.
 * Peak windows come from the format-aware timing bands in qualityScorer.js.
 */
import { DEFAULT_TIMEZONE } from "./qualityScorer.js";
import { postedText } from "./postView.js";
import {
  brandCadenceRules,
  cadenceBlockReason,
  cadenceSiblings,
  findOpenCadenceSlot,
  slotIsOpen,
} from "./brandCadence.js";
import { weeklyCoveredCount, weeklyTargetFor } from "./weeklyGoals.js";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
export const DUPLICATE_WINDOW_MS = 14 * DAY_MS;

/** Minimum hours between two active posts on the same brand and platform. */
export const MIN_GAP_HOURS = Object.freeze({
  facebook: 6,
  instagram: 6,
  tiktok: 4,
  linkedin: 18,
  youtube: 18,
  pinterest: 2,
  x: 2,
});

export function minGapHours(platform, profile = {}) {
  return brandCadenceRules(profile, platform).min_gap_hours;
}

function stampOf(post) {
  return Date.parse(post.published_at || post.scheduled_at || post.updated_at || post.created_at || "") || 0;
}

export function siblingSlots(posts, { profileId, platform, excludeId = "" } = {}) {
  return cadenceSiblings(posts, { profileId, platform, excludeId });
}

/**
 * If `scheduledAt` breaks the brand's daily cap or minimum gap, move it to the next open cadence slot.
 * Unchanged times return `{ scheduled_at, schedule_adjusted: null }`.
 */
export function spaceScheduledAt({
  posts = [],
  profile = {},
  platform,
  format = "",
  scheduledAt,
  excludeId = "",
  now = Date.now(),
  allowOverride = false,
} = {}) {
  if (!scheduledAt) return { scheduled_at: null, schedule_adjusted: null, rolled_over: null, rollover_reason: null };
  const requested = Date.parse(scheduledAt);
  if (!Number.isFinite(requested)) return { scheduled_at: scheduledAt, schedule_adjusted: null, rolled_over: null, rollover_reason: null };
  if (allowOverride) {
    return { scheduled_at: new Date(requested).toISOString(), schedule_adjusted: null, rolled_over: null, rollover_reason: null };
  }
  const rules = brandCadenceRules(profile, platform);
  const hours = rules.min_gap_hours;
  const others = siblingSlots(posts, { profileId: profile.id, platform, excludeId });
  const timeZone = profile.timezone || DEFAULT_TIMEZONE;
  const weeklyTarget = weeklyTargetFor(platform, profile);
  const weeklyCount = weeklyCoveredCount({
    posts,
    profileId: profile.id,
    platform,
    at: requested,
    timeZone,
    excludeId,
  });
  const weekFull = weeklyCount >= weeklyTarget;
  if (slotIsOpen({ at: requested, others, rules, timeZone }) && !weekFull) {
    return { scheduled_at: new Date(requested).toISOString(), schedule_adjusted: null, rolled_over: null, rollover_reason: null };
  }
  const slot = findOpenCadenceSlot({
    posts,
    profile,
    platform,
    from: requested,
    excludeId,
    now,
  });
  const adjusted = slot.scheduled_at;
  const reason =
    slot.rollover_reason ||
    cadenceBlockReason({ at: requested, others, rules, timeZone }) ||
    `Moved later so this ${platform} post follows this brand's cadence.`;
  return {
    scheduled_at: adjusted,
    rolled_over: slot.rolled_over,
    rollover_reason: slot.rollover_reason,
    schedule_adjusted: {
      original_scheduled_at: new Date(requested).toISOString(),
      adjusted_scheduled_at: adjusted,
      min_gap_hours: hours,
      max_per_day: rules.max_per_day,
      weekly_target: weeklyTarget,
      rolled_over: slot.rolled_over,
      rollover_reason: slot.rollover_reason,
      reason,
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
