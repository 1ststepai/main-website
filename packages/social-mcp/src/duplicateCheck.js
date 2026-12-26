import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { mcpError } from "./errors.js";
import { wasRejected } from "./p0/duplicates.js";
import { postedText } from "./postView.js";
import { DUPLICATE_WINDOW_MS, normalizePostText, textsNearDuplicate } from "./scheduleGuard.js";

const CAPTION_STATUSES = new Set(["draft", "scheduled", "publishing", "published", "on_hold"]);
const MEDIA_STATUSES = new Set(["draft", "scheduled"]);

function postWords(post) {
  return [post?.title, postedText(post), post?.caption, post?.description].filter(Boolean).join(" ");
}

function stampOf(post) {
  return Date.parse(post?.published_at || post?.scheduled_at || post?.updated_at || post?.created_at || "") || 0;
}

function ownAssetId(url) {
  const match = /\/media\/assets\/([^/?#]+)/.exec(String(url || ""));
  return match ? decodeURIComponent(match[1]) : "";
}

function fileHash(path) {
  try {
    return createHash("sha256").update(readFileSync(path)).digest("hex");
  } catch {
    return "";
  }
}

function assetFileHash(asset, store) {
  if (!asset) return "";
  if (asset.media_sha256) return asset.media_sha256;
  if (asset.content_sha256) return asset.content_sha256;
  if (!asset.media_path) return "";
  const hash = fileHash(asset.media_path);
  if (hash && store?.saveAsset) {
    asset.content_sha256 = hash;
    store.saveAsset(asset);
  }
  return hash;
}

export function mediaFingerprints(post, store) {
  const keys = new Set();
  const url = String(post?.media_url || "").trim();
  if (url) keys.add(`url:${url.split("?")[0]}`);
  const ids = [...(Array.isArray(post?.media) ? post.media : []), ownAssetId(url)].filter(Boolean);
  for (const id of ids) {
    keys.add(`asset:${id}`);
    const hash = assetFileHash(store?.getAsset?.(id), store);
    if (hash) keys.add(`hash:${hash}`);
  }
  if (post?.media_path) {
    const hash = fileHash(post.media_path);
    if (hash) keys.add(`hash:${hash}`);
  }
  return keys;
}

function sharesMedia(left, right) {
  for (const key of left) if (right.has(key)) return true;
  return false;
}

function inPublishedWindow(row, now) {
  if (row.status !== "published") return true;
  const when = stampOf(row);
  return Boolean(when) && now - when <= DUPLICATE_WINDOW_MS;
}

/** Same brand and platform: near-identical words, or the same media on an active draft or scheduled post. */
export function findWorkspaceDuplicate({ posts = [], post, now = Date.now(), store } = {}) {
  if (!post || post.sample_only) return null;
  const words = postWords(post);
  const hasWords = Boolean(normalizePostText(words));
  const media = mediaFingerprints(post, store);
  for (const row of posts) {
    if (!row || row.id === post.id || row.sample_only) continue;
    if (row.profile_id !== post.profile_id || row.platform !== post.platform) continue;
    if (wasRejected(row) || row.deleted) continue;
    if (!inPublishedWindow(row, now)) continue;
    if (hasWords && CAPTION_STATUSES.has(row.status) && textsNearDuplicate(words, postWords(row))) {
      return { post: row, match: "caption", reason: "same caption" };
    }
    if (media.size && MEDIA_STATUSES.has(row.status) && sharesMedia(media, mediaFingerprints(row, store))) {
      return { post: row, match: "media", reason: "same media" };
    }
  }
  return null;
}

export function duplicateError(found) {
  const error = mcpError(
    "duplicate_post",
    `This looks like a duplicate of ${found.post.id} (${found.post.status}) because it has the ${found.reason}. Change the post, or queue it anyway if you meant to repeat it.`,
    409,
  );
  error.earlier_post_id = found.post.id;
  error.conflicting_post_id = found.post.id;
  error.conflicting_status = found.post.status;
  error.match = found.match;
  error.match_reason = found.reason;
  return error;
}

export function assertWorkspaceDuplicate({ allowDuplicate = false, ...opts } = {}) {
  if (allowDuplicate) return null;
  const found = findWorkspaceDuplicate(opts);
  if (!found) return null;
  const error = duplicateError(found);
  error.fix_hints = draftFixHints(opts);
  throw error;
}

function cleanKey(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

function hookOf(post) {
  const text = String(postedText(post) || post?.caption || post?.title || "").trim();
  const sentence = text.split(/[.!?\n]/)[0] || text;
  return sentence.slice(0, 80);
}

function recentBrandPosts({ posts = [], post, now = Date.now() } = {}) {
  return (posts || []).filter((row) => {
    if (!row || row.id === post?.id || row.sample_only || row.profile_id !== post?.profile_id) return false;
    if (wasRejected(row) || row.deleted) return false;
    if (!["draft", "scheduled", "publishing", "published", "on_hold"].includes(row.status)) return false;
    if (row.status !== "published") return true;
    const when = stampOf(row);
    return Boolean(when) && now - when <= DUPLICATE_WINDOW_MS;
  });
}

function musicMatch(left, right) {
  const leftFp = cleanKey(left?.audio_fingerprint);
  const rightFp = cleanKey(right?.audio_fingerprint);
  if (leftFp && rightFp && leftFp === rightFp) return true;
  const leftTrack = cleanKey(left?.music_track);
  const rightTrack = cleanKey(right?.music_track);
  return Boolean(leftTrack && rightTrack && leftTrack === rightTrack);
}

/** Concrete instructions an AI can act on before the owner ever sees the draft. */
export function draftFixHints({ posts = [], post, now = Date.now(), store, quality } = {}) {
  if (!post || post.sample_only) return [];
  const hints = [];
  const recent = recentBrandPosts({ posts, post, now });
  const musicHit = recent.find((row) => musicMatch(post, row));
  if (musicHit) {
    hints.push(`Rotate the background music track — recent post ${musicHit.id} used this same track.`);
  }
  const media = mediaFingerprints(post, store);
  const mediaHit = recent.find((row) => media.size && sharesMedia(media, mediaFingerprints(row, store)));
  if (mediaHit) {
    hints.push(`This photo or video was already used on recent post ${mediaHit.id} — attach a different file.`);
  }
  const hook = hookOf(post);
  const hookHit = hook.length >= 12 ? recent.find((row) => textsNearDuplicate(hook, hookOf(row))) : null;
  if (hookHit) {
    hints.push(`Hook is too close to ${hookHit.id} — write a fresh angle.`);
  }
  const captionHit = recent.find(
    (row) => row.platform === post.platform && textsNearDuplicate(postWords(post), postWords(row)),
  );
  if (captionHit && captionHit.id !== hookHit?.id) {
    hints.push(`Caption is too close to ${captionHit.id} — rewrite it before asking the owner to review.`);
  }
  const score = quality || post.quality_score;
  const total = Number(score?.total ?? score);
  if (Number.isFinite(total) && total < 85) {
    const next = Array.isArray(score?.improvements) ? score.improvements[0] : "";
    hints.push(next ? `Quality is ${total}. ${next}` : `Quality is ${total}. Tighten the hook, caption, or media before review.`);
  }
  return [...new Set(hints)];
}

export function brandReuseNotes({ posts = [], profileId, now = Date.now(), store } = {}) {
  const recent = recentBrandPosts({ posts, post: { profile_id: profileId }, now });
  const notes = [];
  const seenMusic = new Map();
  const seenMedia = new Map();
  for (const row of recent) {
    const music = cleanKey(row.audio_fingerprint || row.music_track);
    if (music) {
      if (seenMusic.has(music)) {
        notes.push(`Rotate the background music track — recent post ${row.id} reused a track already used on ${seenMusic.get(music)}.`);
      } else {
        seenMusic.set(music, row.id);
      }
    }
    for (const key of mediaFingerprints(row, store)) {
      if (seenMedia.has(key)) {
        notes.push(`Recent post ${row.id} reused media from ${seenMedia.get(key)}. Attach a different file next time.`);
        break;
      }
      seenMedia.set(key, row.id);
    }
  }
  return [...new Set(notes)].slice(0, 4);
}
