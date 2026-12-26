/**
 * Shared video cover / thumbnail fields for every PostPath draft.
 * Custom covers are JPG, PNG, or WebP under 2 MB. Frame covers store a timestamp.
 */
import { mcpError } from "./errors.js";

export const THUMBNAIL_MAX_BYTES = 2 * 1024 * 1024;
export const THUMBNAIL_MIMES = new Set(["image/jpeg", "image/png", "image/webp"]);
export const YOUTUBE_SHORT_MAX_MS = 60_000;

export const YOUTUBE_CATEGORIES = Object.freeze([
  { id: "1", label: "Film & Animation" },
  { id: "2", label: "Autos & Vehicles" },
  { id: "10", label: "Music" },
  { id: "15", label: "Pets & Animals" },
  { id: "17", label: "Sports" },
  { id: "19", label: "Travel & Events" },
  { id: "20", label: "Gaming" },
  { id: "22", label: "People & Blogs" },
  { id: "23", label: "Comedy" },
  { id: "24", label: "Entertainment" },
  { id: "25", label: "News & Politics" },
  { id: "26", label: "Howto & Style" },
  { id: "27", label: "Education" },
  { id: "28", label: "Science & Technology" },
  { id: "29", label: "Nonprofits & Activism" },
]);

const CATEGORY_IDS = new Set(YOUTUBE_CATEGORIES.map((row) => row.id));

export function youtubeCategoryId(value, { fallback = "" } = {}) {
  const id = String(value || "").trim();
  if (!id) return fallback;
  if (!CATEGORY_IDS.has(id)) throw mcpError("invalid_input", "Choose an official YouTube category.", 400);
  return id;
}

export function coverTimestampMs(value) {
  if (value === undefined || value === null || value === "") return null;
  const ms = Number(value);
  if (!Number.isFinite(ms) || ms < 0 || ms > 24 * 60 * 60 * 1000) {
    throw mcpError("invalid_input", "Cover timestamp must be a time in milliseconds from the start of the video.", 400);
  }
  return Math.round(ms);
}

export function overlayText(value) {
  return String(value || "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
}

export function overlayWordCount(text) {
  return overlayText(text)
    .split(" ")
    .filter(Boolean).length;
}

export function isYouTubeShort(post) {
  const duration = Number(post?.video_duration_ms);
  if (Number.isFinite(duration) && duration > 0) return duration <= YOUTUBE_SHORT_MAX_MS;
  return false;
}

export function hasCustomThumbnail(post) {
  return Boolean(post?.thumbnail_asset_id || post?.thumbnail_url);
}

export function assertThumbnailAsset(asset) {
  if (!asset || asset.pending || !asset.media_path) {
    throw mcpError("invalid_media", "That thumbnail upload is not ready yet. Wait for it to finish, then save.", 400);
  }
  if (!THUMBNAIL_MIMES.has(String(asset.mime || "").toLowerCase())) {
    throw mcpError("invalid_media", "Thumbnails must be a JPG, PNG, or WebP image.", 400);
  }
  if (Number(asset.size) > THUMBNAIL_MAX_BYTES) {
    throw mcpError("invalid_media", "Thumbnails must be under 2 MB. 1280×720 is the YouTube recommendation.", 400);
  }
  return asset;
}

/** Fields stored on the draft. Empty strings clear a previous cover. */
export function coverFieldsFromInput(input = {}, { store } = {}) {
  const next = {};
  if (input.thumbnail_asset_id !== undefined) {
    const id = String(input.thumbnail_asset_id || "").trim();
    if (!id) {
      next.thumbnail_asset_id = null;
      next.thumbnail_url = null;
    } else {
      const asset = store?.getAsset?.(id);
      assertThumbnailAsset(asset);
      next.thumbnail_asset_id = asset.id;
      next.thumbnail_url = asset.public_url || null;
    }
  }
  if (input.thumbnail_url !== undefined && input.thumbnail_asset_id === undefined) {
    const url = String(input.thumbnail_url || "").trim();
    next.thumbnail_url = url ? url.slice(0, 2000) : null;
  }
  if (input.cover_timestamp_ms !== undefined) next.cover_timestamp_ms = coverTimestampMs(input.cover_timestamp_ms);
  if (input.thumbnail_overlay_text !== undefined) next.thumbnail_overlay_text = overlayText(input.thumbnail_overlay_text);
  if (input.video_duration_ms !== undefined) {
    const ms = Number(input.video_duration_ms);
    next.video_duration_ms = Number.isFinite(ms) && ms > 0 ? Math.round(ms) : null;
  }
  if (input.youtube_category_id !== undefined) next.youtube_category_id = youtubeCategoryId(input.youtube_category_id);
  if (input.youtube_playlist_id !== undefined) {
    const id = String(input.youtube_playlist_id || "").trim();
    next.youtube_playlist_id = id ? id.slice(0, 80) : "";
  }
  return next;
}

export function applyCoverFields(post, input, { store } = {}) {
  Object.assign(post, coverFieldsFromInput(input, { store }));
  if (post.platform !== "youtube") {
    if (input.youtube_category_id !== undefined) post.youtube_category_id = "";
    if (input.youtube_playlist_id !== undefined) post.youtube_playlist_id = "";
  }
  return post;
}

export function publicCoverUrl(post) {
  if (post?.thumbnail_asset_id) return `/media/assets/${encodeURIComponent(post.thumbnail_asset_id)}`;
  const url = String(post?.thumbnail_url || "");
  return /^https:\/\//i.test(url) ? url : "";
}
