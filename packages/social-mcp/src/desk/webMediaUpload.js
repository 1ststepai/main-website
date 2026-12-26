/**
 * Browser media upload and manual post composer for the PostPath workspace.
 * Files still land through the existing signed upload pipeline.
 */
import { mcpError } from "../errors.js";
import { assertPlatformCanQueue, composerPlatformChoices, publishablePlatforms } from "../platformReadiness.js";
import { UPLOAD_MAX_BYTES, assertMime, safeMediaName } from "../mediaAssets.js";
import { PLATFORM_LABELS } from "../platforms.js";
import { captionLimit, DRAFT_FIELD_LIMITS, PLATFORM_TEXT_LIMITS } from "../publish/validate.js";
import { rankComposerSuggestions } from "./composerSuggest.js";

export const WEB_MEDIA_MAX_BYTES = UPLOAD_MAX_BYTES;
export const WEB_MEDIA_MAX_ITEMS = 10;
export const WEB_MEDIA_ACCEPT = "image/jpeg,image/png,image/webp,image/gif,video/mp4,video/quicktime,video/webm";
export const WEB_MEDIA_TYPES = new Set(WEB_MEDIA_ACCEPT.split(","));

const EXT_MIME = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
  mp4: "video/mp4",
  m4v: "video/mp4",
  mov: "video/quicktime",
  qt: "video/quicktime",
  webm: "video/webm",
};

const MEDIA_REQUIRED = {
  instagram: "Instagram requires at least 1 image or video.",
  youtube: "YouTube requires a video file.",
  tiktok: "TikTok requires a video file.",
  pinterest: "Pinterest requires an image.",
};

const TEXT_REQUIRED = new Set(["facebook", "linkedin", "x", "bluesky", "google_business"]);

export function inferWebMime(filename, mime) {
  const given = String(mime || "")
    .split(";")[0]
    .trim()
    .toLowerCase();
  if (WEB_MEDIA_TYPES.has(given)) return given;
  const ext = String(filename || "")
    .split(".")
    .pop()
    .toLowerCase();
  return EXT_MIME[ext] || given;
}

export function friendlyMediaError(error) {
  const message = String(error?.message || error || "");
  if (/larger|100 MB|size must/i.test(message)) return "That file is larger than 100 MB. Choose a smaller image or video.";
  if (/Unsupported media type|signature|do not match|allowed image/i.test(message)) {
    return "That file type is not supported. Use a JPG, PNG, WebP, GIF, MP4, MOV, or WebM file.";
  }
  if (/empty/i.test(message)) return "That file is empty. Choose another image or video.";
  if (/file name/i.test(message)) return "That file name cannot be used. Rename the file and try again.";
  return message || "The upload did not finish. Try again.";
}

export function validateWebUpload({ filename, mime, size } = {}) {
  let cleanName;
  try {
    cleanName = safeMediaName(filename || "upload.bin");
  } catch (error) {
    throw mcpError("invalid_media", friendlyMediaError(error), 400);
  }
  const cleanMime = inferWebMime(cleanName, mime);
  try {
    assertMime(cleanMime);
  } catch {
    throw mcpError("invalid_media", "That file type is not supported. Use a JPG, PNG, WebP, GIF, MP4, MOV, or WebM file.", 400);
  }
  const bytes = Number(size);
  if (!Number.isFinite(bytes) || bytes < 1) {
    throw mcpError("invalid_media", "Choose an image or video to upload.", 400);
  }
  if (bytes > WEB_MEDIA_MAX_BYTES) {
    throw mcpError("invalid_media", "That file is larger than 100 MB. Choose a smaller image or video.", 400);
  }
  return { filename: cleanName, mime: cleanMime, size: bytes };
}

export function platformMediaHint(platform) {
  return MEDIA_REQUIRED[platform] || "";
}

export function platformAllowsTextOnly(platform) {
  return !MEDIA_REQUIRED[platform];
}

export function composerPlatforms(env) {
  return publishablePlatforms(env);
}

export function composerChoices(env) {
  return composerPlatformChoices(env);
}

export function composerCharLimits(platform) {
  if (platform === "youtube") {
    return { title: DRAFT_FIELD_LIMITS.title, text: PLATFORM_TEXT_LIMITS.youtube, label: "Description" };
  }
  if (platform === "pinterest") {
    return { title: DRAFT_FIELD_LIMITS.title, text: PLATFORM_TEXT_LIMITS.pinterest, label: "Description" };
  }
  return { title: 0, text: captionLimit(platform), label: "Caption" };
}

export function hashtagGuidance(platform) {
  if (platform === "instagram") return "3–5 hashtags is the usual sweet spot on Instagram.";
  if (platform === "tiktok") return "A few specific hashtags work better than a long list on TikTok.";
  if (platform === "youtube") return "YouTube uses the tags list for discovery. Keep them specific.";
  if (platform === "linkedin") return "LinkedIn usually needs only 1–3 hashtags.";
  if (platform === "facebook") return "Facebook posts rarely need more than a couple of hashtags.";
  return "Use only the hashtags that match this post.";
}

export function parseMediaIds(value) {
  const list = Array.isArray(value) ? value : value == null || value === "" ? [] : [value];
  const ids = [];
  for (const item of list) {
    const id = String(item || "").trim();
    if (id && !ids.includes(id)) ids.push(id);
  }
  if (ids.length > WEB_MEDIA_MAX_ITEMS) {
    throw mcpError("invalid_media", `A post can have at most ${WEB_MEDIA_MAX_ITEMS} images or videos.`, 400);
  }
  return ids;
}

export function parseTags(value) {
  const raw = Array.isArray(value) ? value.join(",") : String(value || "");
  const tags = [];
  for (const part of raw.split(/[,\s]+/)) {
    const tag = part.replace(/^#/, "").trim().slice(0, 40);
    if (tag && !tags.includes(tag)) tags.push(tag);
  }
  return tags.slice(0, 30);
}

export function assertReadyAssets(engine, ids) {
  return ids.map((id) => {
    const asset = engine.store.getAsset(id);
    if (!asset || asset.pending || !asset.media_path) {
      throw mcpError("invalid_media", "That upload is not ready yet. Wait for it to finish, then save.", 400);
    }
    return asset;
  });
}

function assertPlatformMedia(platform, assets) {
  const hint = platformMediaHint(platform);
  if (hint && !assets.length) throw mcpError("invalid_media", hint, 400);
  if (platform === "youtube" || platform === "tiktok") {
    if (assets.some((asset) => !String(asset.mime || "").startsWith("video/"))) {
      throw mcpError("invalid_media", `${PLATFORM_LABELS[platform]} requires a video file.`, 400);
    }
    if (assets.length > 1) throw mcpError("invalid_media", `${PLATFORM_LABELS[platform]} posts can have one video.`, 400);
  }
  if (platform === "pinterest" && assets.some((asset) => !String(asset.mime || "").startsWith("image/"))) {
    throw mcpError("invalid_media", "Pinterest requires an image.", 400);
  }
  if (platform === "instagram" && assets.length > 1 && assets.some((asset) => !String(asset.mime || "").startsWith("image/"))) {
    throw mcpError("invalid_media", "Instagram carousels use images. Attach one video, or up to 10 images.", 400);
  }
}

function scheduledAtFrom(body) {
  if (body.when === "later") return body.utc_at || (body.local_time ? `${body.local_time}Z` : "");
  if (body.when === "now" || body.scheduled_at === "") return null;
  return body.scheduled_at || null;
}

export function validateComposeInput(engine, body, env) {
  const profileId = String(body.profile_id || body.brand || "").trim();
  const profile = engine.store.getProfile(profileId);
  if (!profile) throw mcpError("invalid_profile", "Choose a brand for this post.", 400);
  const platform = String(body.platform || "").trim();
  const postId = String(body.post_id || "").trim();
  const existing = postId ? engine.store.getPost(postId) : null;
  const keepingHistorical = Boolean(existing && existing.platform === platform);
  if (!keepingHistorical && !composerPlatforms(env).includes(platform)) {
    if (composerChoices(env).some((choice) => choice.id === platform && !choice.live)) {
      assertPlatformCanQueue(platform, env, "create");
    }
    throw mcpError("invalid_platform", "Choose a platform this workspace can post to.", 400);
  }
  if (!keepingHistorical) assertPlatformCanQueue(platform, env, "create");
  if (keepingHistorical && scheduledAtFrom(body)) assertPlatformCanQueue(platform, env, "schedule");
  const caption = String(body.caption || body.text || "").trim();
  const title = String(body.title || "").trim();
  const description = String(body.description || (platform === "youtube" || platform === "pinterest" ? caption : "")).trim();
  const mediaIds = parseMediaIds(body.media);
  const assets = assertReadyAssets(engine, mediaIds);
  assertPlatformMedia(platform, assets);
  if (platform === "youtube" && !title) throw mcpError("invalid_post", "Add a title for this YouTube video first.", 400);
  if (TEXT_REQUIRED.has(platform) && !caption && !assets.length) {
    throw mcpError("invalid_post", `${PLATFORM_LABELS[platform]} posts need caption text.`, 400);
  }
  if (!caption && !title && !assets.length) {
    throw mcpError("invalid_post", "Write a caption, or attach an image or video.", 400);
  }
  const scheduled = scheduledAtFrom(body);
  if (scheduled && Number.isNaN(Date.parse(scheduled))) {
    throw mcpError("invalid_post", "Pick a date and time, or choose to publish on Approve.", 400);
  }
  return {
    profile_id: profile.id,
    platform,
    caption: platform === "youtube" || platform === "pinterest" ? description || caption : caption,
    title,
    description,
    tags: parseTags(body.tags),
    media: mediaIds,
    scheduled_at: scheduled,
    made_with_ai: body.made_with_ai === "1" || body.made_with_ai === "on" || body.made_with_ai === true,
    made_for_kids: platform === "youtube" && (body.made_for_kids === "1" || body.made_for_kids === "on" || body.made_for_kids === true),
    thumbnail_asset_id: String(body.thumbnail_asset_id || "").trim(),
    thumbnail_url: String(body.thumbnail_url || "").trim(),
    cover_timestamp_ms: body.cover_timestamp_ms === "" || body.cover_timestamp_ms == null ? undefined : Number(body.cover_timestamp_ms),
    thumbnail_overlay_text: String(body.thumbnail_overlay_text || "").trim(),
    video_duration_ms: body.video_duration_ms ? Number(body.video_duration_ms) : undefined,
    youtube_category_id: platform === "youtube" ? String(body.youtube_category_id || "").trim() : "",
    youtube_playlist_id: platform === "youtube" ? String(body.youtube_playlist_id || "").trim() : "",
    allow_duplicate: body.allow_duplicate === "1" || body.allow_duplicate === "on" || body.allow_duplicate === true,
    drafted_by: { source: "web", client: "PostPath composer" },
    music_track: String(body.music_track || "").trim(),
  };
}

export async function saveComposerDraft(engine, body, env) {
  const input = validateComposeInput(engine, body, env);
  const postId = String(body.post_id || "").trim();
  if (postId) {
    const existing = engine.store.getPost(postId);
    if (!existing) throw mcpError("not_found", "Post not found.", 404);
    if (existing.profile_id !== input.profile_id) {
      throw mcpError("forbidden", "This draft belongs to another brand.", 403);
    }
    const updated = await engine.updateDraft({
      post_id: postId,
      caption: input.caption,
      title: input.title,
      description: input.description,
      tags: input.tags,
      media: input.media,
      scheduled_at: input.scheduled_at,
      made_with_ai: input.made_with_ai,
      made_for_kids: input.made_for_kids,
      thumbnail_asset_id: input.thumbnail_asset_id,
      thumbnail_url: input.thumbnail_url,
      cover_timestamp_ms: input.cover_timestamp_ms,
      thumbnail_overlay_text: input.thumbnail_overlay_text,
      video_duration_ms: input.video_duration_ms,
      youtube_category_id: input.youtube_category_id,
      youtube_playlist_id: input.youtube_playlist_id,
      allow_duplicate: input.allow_duplicate,
      music_track: input.music_track,
    });
    const evergreenOn = body.evergreen === "1" || body.evergreen === "on" || body.evergreen === true;
    await engine.saveEvergreen({
      post_id: postId,
      evergreen: evergreenOn,
      evergreen_hooks: String(body.evergreen_hooks || "")
        .split(/\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .slice(0, 3),
      evergreen_cooldown_days: body.evergreen_cooldown_days,
    });
    return updated;
  }
  const saved = await engine.createDraft(input.media.length ? input : { ...input, media: undefined });
  if (body.evergreen === "1" || body.evergreen === "on" || body.evergreen === true) {
    await engine.saveEvergreen({
      post_id: saved.post.id,
      evergreen_hooks: String(body.evergreen_hooks || "")
        .split(/\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .slice(0, 3),
      evergreen_cooldown_days: body.evergreen_cooldown_days,
    });
  }
  return saved;
}

export async function issueWorkspaceUpload(engine, body) {
  const clean = validateWebUpload(body);
  try {
    return await engine.createUploadUrl({ ...clean, profile_id: body.profile_id });
  } catch (error) {
    throw mcpError(error.code || "invalid_media", friendlyMediaError(error), error.status || 400);
  }
}

export function composerSuggestionPayload(engine, body = {}) {
  const profileId = String(body.profile_id || "").trim();
  const profile = profileId ? engine.store.getProfile(profileId) : engine.store.listProfiles()[0];
  if (!profile) {
    return { hashtags: [], keywords: [], mentions: [], extracted: [] };
  }
  const posts = engine.store.listPosts({ profileId: profile.id }).filter((post) => !post.sample_only);
  return rankComposerSuggestions({
    text: body.text || body.caption || "",
    title: body.title || "",
    description: body.description || "",
    tags: parseTags(body.tags),
    platform: body.platform || "facebook",
    brand: profile,
    memory: engine.store.brandMemory.view(profile),
    posts,
    connections: engine.store.listConnections(profile.id),
    dismissed: Array.isArray(body.dismissed) ? body.dismissed : String(body.dismissed || "").split(",").filter(Boolean),
  });
}

export function publicComposerAsset(asset) {
  if (!asset) return null;
  return {
    id: asset.id,
    filename: asset.filename,
    mime: asset.mime,
    size: asset.size,
    url: `/media/assets/${encodeURIComponent(asset.id)}`,
    kind: String(asset.mime || "").startsWith("video/") ? "video" : "image",
  };
}
