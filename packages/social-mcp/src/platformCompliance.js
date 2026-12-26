/**
 * Per-platform draft checks and a safe auto-format pass. Issues stay in plain
 * English so the composer and a connected AI can act on them before approval.
 */
import { captionLimit, DRAFT_FIELD_LIMITS, PLATFORM_TEXT_LIMITS } from "./publish/validate.js";
import { aspectRatioOf, ratioValue } from "./mediaInspect.js";

const HASHTAG = /#([\p{L}\p{N}_]{2,40})/gu;

function textOf(post) {
  return String(post?.caption || post?.description || "").trim();
}

function hashtagsOf(text) {
  return [...String(text || "").matchAll(HASHTAG)].map((match) => match[1]);
}

function mediaOf(post, assets) {
  const ids = Array.isArray(post?.media) ? post.media : [];
  return ids.map((id) => (assets || []).find((row) => row?.id === id)).filter(Boolean);
}

function firstMedia(post, assets) {
  return mediaOf(post, assets)[0] || null;
}

function near(value, target, slack = 0.08) {
  return value > 0 && Math.abs(value - target) <= slack;
}

function push(list, issue, hint) {
  if (issue && !list.issues.includes(issue)) list.issues.push(issue);
  if (hint && !list.hints.includes(hint)) list.hints.push(hint);
}

function checkCaptionLimit(post, limit, label, bag) {
  const text = textOf(post);
  if (text.length > limit) {
    push(bag, `${label} captions can be at most ${limit.toLocaleString("en-US")} characters. This one is ${text.length}.`, `Shorten the caption to ${limit} characters.`);
  }
}

function checkHashtags(text, max, label, bag) {
  const tags = hashtagsOf(text);
  if (tags.length > max) {
    push(bag, `${label} works better with ${max} hashtags or fewer. This draft has ${tags.length}.`, `Keep the first ${max} hashtags and remove the rest.`);
  }
}

function ratioOf(asset) {
  if (!asset) return 0;
  return ratioValue(asset.width, asset.height);
}

function inspectInstagram(post, assets, bag) {
  const media = mediaOf(post, assets);
  if (!media.length && !post.media_path && !post.media_url) {
    push(bag, "Instagram needs at least one image or video.", "Attach a photo or video before asking for approval.");
  }
  checkCaptionLimit(post, PLATFORM_TEXT_LIMITS.instagram, "Instagram", bag);
  checkHashtags(textOf(post), 10, "Instagram", bag);
  if (hashtagsOf(textOf(post)).length > 5) {
    push(bag, "Instagram usually does better with 3–5 hashtags, not a long block.", "Trim the hashtag list to the 3–5 that match this post.");
  }
  const asset = firstMedia(post, assets);
  const ratio = ratioOf(asset);
  const video = String(asset?.mime || post.media_content_type || "").startsWith("video/");
  if (asset && ratio) {
    if (video && !near(ratio, 9 / 16, 0.06)) {
      push(bag, `Instagram Reels want a 9:16 vertical video. This file is ${asset.aspect_ratio || aspectRatioOf(asset.width, asset.height)}.`, "Use a vertical 9:16 video for Reels.");
    }
    if (!video && !near(ratio, 1, 0.06) && !near(ratio, 4 / 5, 0.06)) {
      push(bag, `Instagram feed photos work best at 1:1 or 4:5. This file is ${asset.aspect_ratio || aspectRatioOf(asset.width, asset.height)}.`, "Crop the photo to 1:1 or 4:5.");
    }
  }
  if (video && post.cover_timestamp_ms == null && !post.thumbnail_asset_id) {
    push(bag, "This Instagram video has no cover frame yet.", "Pick a cover frame, or use Auto-format to start at the first frame.");
  }
}

function inspectFacebook(post, bag) {
  const text = textOf(post);
  checkCaptionLimit(post, PLATFORM_TEXT_LIMITS.facebook, "Facebook", bag);
  if (/\blink in bio\b/i.test(text)) {
    push(bag, "Facebook posts can include the link itself. “Link in bio” is an Instagram habit.", "Replace “link in bio” with the actual https link.");
  }
  if (hashtagsOf(text).length > 5) {
    push(bag, "Facebook posts rarely need a long hashtag block.", "Keep one or two hashtags, or none.");
  }
}

function inspectLinkedIn(post, assets, bag) {
  checkCaptionLimit(post, PLATFORM_TEXT_LIMITS.linkedin, "LinkedIn", bag);
  checkHashtags(textOf(post), 5, "LinkedIn", bag);
  if (/\n{3,}/.test(String(post.caption || ""))) {
    push(bag, "LinkedIn captions read better with single blank lines, not large gaps.", "Use Auto-format to clean extra blank lines.");
  }
  const asset = firstMedia(post, assets);
  const ratio = ratioOf(asset);
  if (asset && ratio && (ratio < 0.8 || ratio > 1.91)) {
    push(bag, `LinkedIn images usually sit between 4:5 and 1.91:1. This file is ${asset.aspect_ratio || aspectRatioOf(asset.width, asset.height)}.`, "Crop the image to a LinkedIn-friendly ratio.");
  }
}

function inspectYouTube(post, assets, bag) {
  const title = String(post.title || "").trim();
  if (!title) push(bag, "YouTube videos need a title.", "Add a title of 100 characters or fewer.");
  if (title.length > DRAFT_FIELD_LIMITS.title) {
    push(bag, `YouTube titles can be at most 100 characters. This one is ${title.length}.`, "Shorten the title to 100 characters.");
  }
  const asset = firstMedia(post, assets);
  const video = String(asset?.mime || post.media_content_type || "").startsWith("video/");
  if (!video && !post.media_path) {
    push(bag, "YouTube needs a video file.", "Attach an MP4, MOV, or WebM video.");
  }
  const duration = Number(asset?.duration_sec || (post.video_duration_ms ? post.video_duration_ms / 1000 : 0));
  const ratio = ratioOf(asset);
  if (video && duration && duration <= 60 && ratio && !near(ratio, 9 / 16, 0.08)) {
    push(bag, "YouTube Shorts need a vertical 9:16 video of 60 seconds or less.", "Use a 9:16 video, or keep this as a regular landscape video longer than 60 seconds.");
  }
  if (video && duration > 60 && ratio && near(ratio, 9 / 16, 0.08)) {
    push(bag, `This vertical video is ${Math.round(duration)} seconds. Shorts stay at 60 seconds or less.`, "Trim the video to 60 seconds, or post it as a regular YouTube video.");
  }
}

function inspectTikTok(post, assets, bag) {
  const asset = firstMedia(post, assets);
  const video = String(asset?.mime || post.media_content_type || "").startsWith("video/");
  if (!video && !post.media_path) {
    push(bag, "TikTok needs a video file.", "Attach a vertical MP4, MOV, or WebM video.");
  }
  checkCaptionLimit(post, captionLimit("tiktok"), "TikTok", bag);
  const ratio = ratioOf(asset);
  if (asset && ratio && !near(ratio, 9 / 16, 0.08)) {
    push(bag, `TikTok wants a 9:16 vertical video. This file is ${asset.aspect_ratio || aspectRatioOf(asset.width, asset.height)}.`, "Use a vertical 9:16 video.");
  }
}

function inspectPinterest(post, assets, bag) {
  const asset = firstMedia(post, assets);
  const image = String(asset?.mime || post.media_content_type || "").startsWith("image/");
  if (!image && !post.media_url && !post.media_path) {
    push(bag, "Pinterest needs an image.", "Attach a JPG or PNG.");
  }
  const ratio = ratioOf(asset);
  if (asset && ratio && !near(ratio, 2 / 3, 0.08)) {
    push(bag, `Pinterest Pins work best at 2:3. This file is ${asset.aspect_ratio || aspectRatioOf(asset.width, asset.height)}.`, "Crop the image to 2:3.");
  }
  if (!String(post.link_url || "").trim()) {
    push(bag, "Pinterest Pins need a destination link.", "Add the https page this Pin should open.");
  }
  if (!String(post.board_id || "").trim()) {
    push(bag, "This Pin has no board yet.", "Choose a Pinterest board before approval.");
  }
}

export function inspectPlatformCompliance(post, { assets = [] } = {}) {
  const bag = { issues: [], hints: [] };
  const platform = String(post?.platform || "");
  if (platform === "instagram") inspectInstagram(post, assets, bag);
  else if (platform === "facebook") inspectFacebook(post, bag);
  else if (platform === "linkedin") inspectLinkedIn(post, assets, bag);
  else if (platform === "youtube") inspectYouTube(post, assets, bag);
  else if (platform === "tiktok") inspectTikTok(post, assets, bag);
  else if (platform === "pinterest") inspectPinterest(post, assets, bag);
  return { compliance_issues: bag.issues, fix_hints: bag.hints };
}

function tidyText(value) {
  return String(value || "")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

function trimHashtags(text, max) {
  const tags = hashtagsOf(text);
  if (tags.length <= max) return text;
  let kept = 0;
  return String(text || "")
    .replace(HASHTAG, (full) => {
      kept += 1;
      return kept <= max ? full : "";
    })
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const HASHTAG_CAPS = { instagram: 5, facebook: 2, linkedin: 5, tiktok: 5, youtube: 8, pinterest: 3 };

/** Safe 1-click cleanup: spacing, extra hashtags, caption length, default cover. */
export function autoFormatDraft(post) {
  const next = { ...post, tags: Array.isArray(post.tags) ? [...post.tags] : post.tags };
  const platform = String(next.platform || "");
  const cap = HASHTAG_CAPS[platform] || 8;
  if (next.caption != null) next.caption = trimHashtags(tidyText(next.caption), cap).slice(0, captionLimit(platform) || 2200);
  if (next.description != null) next.description = tidyText(next.description).slice(0, platform === "pinterest" ? PLATFORM_TEXT_LIMITS.pinterest : DRAFT_FIELD_LIMITS.description);
  if (next.title != null) next.title = tidyText(next.title).slice(0, DRAFT_FIELD_LIMITS.title);
  if (platform === "facebook" && next.caption) {
    next.caption = next.caption.replace(/\blink in bio\b/gi, "").replace(/[ \t]{2,}/g, " ").trim();
  }
  const video = String(next.media_content_type || "").startsWith("video/");
  if (video && next.cover_timestamp_ms == null && !next.thumbnail_asset_id) next.cover_timestamp_ms = 0;
  return next;
}
