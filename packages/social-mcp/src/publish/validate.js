import { PLATFORMS } from "../platforms.js";

/** Platform publish text caps grounded in `src/publish/*` (not inventing new networks). */
export const PLATFORM_TEXT_LIMITS = {
  x: 280,
  linkedin: 3000,
  threads: 500,
  bluesky: 300,
  google_business: 1500,
  /** createDraft caption ceiling; Meta publish also slices caption to this. */
  instagram: 2200,
  facebook: 2200,
  /** Pinterest's own limit for a Pin description */
  pinterest: 800,
  /** Reddit self-post body slice */
  reddit: 40000,
  /** YouTube description slice */
  youtube: 5000,
};

/** createDraft field ceilings from engine.js (for length warnings on raw post objects). */
export const DRAFT_FIELD_LIMITS = {
  title: 100,
  description: 5000,
  caption: 2200,
  media_url: 2000,
  link_url: 2000,
  /** Pinterest only */
  alt_text: 500,
};

/** The longest caption a draft can hold. LinkedIn takes more than the shared limit, and Pinterest less. */
export function captionLimit(platform) {
  return ["linkedin", "pinterest"].includes(platform) ? PLATFORM_TEXT_LIMITS[platform] : DRAFT_FIELD_LIMITS.caption;
}

/** A Pin shows one description, so a draft holds no more of it than Pinterest will show. */
export function descriptionLimit(platform) {
  return platform === "pinterest" ? PLATFORM_TEXT_LIMITS.pinterest : DRAFT_FIELD_LIMITS.description;
}

export const YOUTUBE_TITLE_COPY = "Add a title for this YouTube video first.";

const HTTPS_URL = /^https:\/\//i;
const KNOWN = new Set(PLATFORMS);

function push(list, message) {
  if (message && !list.includes(message)) list.push(message);
}

function primaryText(post) {
  return String(post?.caption || post?.description || post?.title || "").trim();
}

function hasNonEmpty(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function warnIfOver(warnings, label, value, limit) {
  if (typeof value === "string" && value.length > limit) {
    push(
      warnings,
      `${label} is ${value.length} characters; ${limit} is the publish/draft cap (excess is truncated on publish).`,
    );
  }
}

function requireHttpsMediaUrl(post, errors, platformLabel) {
  const mediaUrl = String(post?.media_url || "").trim();
  if (!HTTPS_URL.test(mediaUrl)) {
    push(errors, `${platformLabel} publish needs a public https media_url on the post.`);
  }
}

function requireMediaPath(post, errors, platformLabel) {
  if (!hasNonEmpty(post?.media_path)) {
    push(errors, `${platformLabel} publish needs media_path under the PostPath media directory.`);
  }
}

/** Any sign of media, so a post that lost its image is stopped instead of going out as bare text. */
export function hasMedia(post) {
  return hasNonEmpty(post?.media_url) || hasNonEmpty(post?.media_path) || Boolean(post?.media?.length);
}

function requireText(post, errors, platformLabel) {
  if (!primaryText(post)) {
    push(errors, `${platformLabel} posts need caption or description text.`);
  }
}

/** What a LinkedIn personal-profile post cannot carry. Checked when a draft is written and again before it is sent. */
export function linkedInAttachmentError(post) {
  if (!hasMedia(post)) return "";
  if (post.link_url) return "A LinkedIn post can have an image or a link preview, not both. Remove one of them.";
  if (post.media?.length > 1) return "LinkedIn posts from PostPath can have one image. Remove the others.";
  const type = String(post.media_content_type || "").toLowerCase();
  if (type && !["image/jpeg", "image/jpg", "image/png", "image/gif"].includes(type)) return "LinkedIn posts from PostPath accept one JPG, PNG, or GIF image.";
  return "";
}

/** What a Pin cannot carry. Checked when a draft is written and again before it is sent. */
export function pinterestAttachmentError(post) {
  if (!hasMedia(post)) return "";
  if (post.media?.length > 1) return "Pins from PostPath can have one image. Remove the others.";
  const type = String(post.media_content_type || "").toLowerCase();
  if (type && !type.startsWith("image/")) return "Pins from PostPath need an image. Video is not supported yet.";
  const uploaded = post.media?.length || !post.media_url;
  if (type && uploaded && !["image/jpeg", "image/jpg", "image/png"].includes(type)) return "Pinterest accepts uploaded JPG or PNG images. Attach one of those.";
  return "";
}

/** What a TikTok draft cannot carry. Checked when a draft is written and again before it is sent. */
export function tiktokAttachmentError(post) {
  if (!hasNonEmpty(post?.media_path)) return "";
  if (post.media?.length > 1) return "TikTok posts from PostPath can have one video. Remove the others.";
  const type = String(post.media_content_type || "").toLowerCase();
  if (type && !type.startsWith("video/")) return "TikTok posts from PostPath need a video file.";
  return "";
}

/**
 * Pure pre-publish validation for a PostPath draft/post object.
 * Does not call live APIs and does not mutate the post.
 *
 * @param {object} post
 * @returns {{ ok: boolean, warnings: string[], errors: string[] }}
 */
export function validateDraftForPublish(post) {
  const warnings = [];
  const errors = [];

  if (!post || typeof post !== "object") {
    return { ok: false, warnings, errors: ["Post object is required."] };
  }

  const platform = String(post.platform || "").trim();
  if (!platform) {
    push(errors, "platform is required.");
    return { ok: false, warnings, errors };
  }
  if (!KNOWN.has(platform)) {
    push(errors, `Unknown platform "${platform}". Supported: ${PLATFORMS.join(", ")}.`);
    return { ok: false, warnings, errors };
  }

  // Draft-field ceilings (engine createDraft slices these).
  warnIfOver(warnings, "title", String(post.title || ""), DRAFT_FIELD_LIMITS.title);
  warnIfOver(warnings, "description", String(post.description || ""), DRAFT_FIELD_LIMITS.description);
  warnIfOver(warnings, "caption", String(post.caption || ""), captionLimit(platform));
  if (post.media_url != null) {
    warnIfOver(warnings, "media_url", String(post.media_url), DRAFT_FIELD_LIMITS.media_url);
  }

  switch (platform) {
    case "snapchat":
      push(
        errors,
        "Snapchat publishing requires Marketing API / Public Profile approval. Connection can be stored; live publish is not available without that access.",
      );
      break;

    case "whatsapp":
      push(
        errors,
        "WhatsApp Channels do not offer a free third-party publish API for this product. Connection scaffolding only — use Meta Business tools for Channels until an approved API path exists.",
      );
      break;

    case "youtube":
      requireMediaPath(post, errors, "YouTube");
      if (!hasNonEmpty(post.title)) push(errors, YOUTUBE_TITLE_COPY);
      warnIfOver(
        warnings,
        "YouTube description",
        String(post.description || post.caption || ""),
        PLATFORM_TEXT_LIMITS.youtube,
      );
      break;

    case "tiktok":
      requireMediaPath(post, errors, "TikTok");
      push(errors, tiktokAttachmentError(post));
      warnIfOver(warnings, "TikTok caption", primaryText(post), DRAFT_FIELD_LIMITS.caption);
      break;

    case "instagram":
      if (Array.isArray(post.media) && post.media.length > 1) {
        if (post.media.length > 10) push(errors, "Instagram carousels support at most 10 items.");
      } else {
        requireHttpsMediaUrl(post, errors, "Instagram");
      }
      warnIfOver(warnings, "Instagram caption", primaryText(post), PLATFORM_TEXT_LIMITS.instagram);
      break;

    case "facebook":
      if (hasMedia(post)) requireHttpsMediaUrl(post, errors, "Facebook");
      else requireText(post, errors, "Facebook");
      warnIfOver(warnings, "Facebook caption", primaryText(post), PLATFORM_TEXT_LIMITS.facebook);
      break;

    case "pinterest":
      if (!post.media?.length && !HTTPS_URL.test(String(post.media_url || "").trim()) && (post.media_url || !hasNonEmpty(post.media_path))) {
        push(errors, "Pins need an image: an uploaded JPG or PNG, or a public https media_url.");
      }
      push(errors, pinterestAttachmentError(post));
      warnIfOver(
        warnings,
        "Pinterest description",
        String(post.description || post.caption || ""),
        PLATFORM_TEXT_LIMITS.pinterest,
      );
      break;

    case "x":
      requireText(post, errors, "X");
      warnIfOver(warnings, "X caption", primaryText(post), PLATFORM_TEXT_LIMITS.x);
      break;

    case "linkedin":
      requireText(post, errors, "LinkedIn");
      push(errors, linkedInAttachmentError(post));
      warnIfOver(warnings, "LinkedIn caption", primaryText(post), PLATFORM_TEXT_LIMITS.linkedin);
      break;

    case "bluesky":
      requireText(post, errors, "Bluesky");
      warnIfOver(warnings, "Bluesky caption", primaryText(post), PLATFORM_TEXT_LIMITS.bluesky);
      break;

    case "google_business":
      requireText(post, errors, "Google Business");
      warnIfOver(
        warnings,
        "Google Business caption",
        primaryText(post),
        PLATFORM_TEXT_LIMITS.google_business,
      );
      break;

    case "threads": {
      const text = primaryText(post);
      const mediaUrl = String(post.media_url || "").trim();
      if (!text && !mediaUrl) {
        push(errors, "Threads posts need caption text and/or media_url.");
      }
      if (mediaUrl && !HTTPS_URL.test(mediaUrl)) {
        push(errors, "Threads image posts need a public https media_url.");
      }
      if (text) {
        warnIfOver(warnings, "Threads caption", text, PLATFORM_TEXT_LIMITS.threads);
      }
      break;
    }

    case "reddit": {
      const subreddit = String(post.tags?.[0] || "")
        .trim()
        .replace(/^r\//i, "");
      if (!subreddit) {
        push(
          errors,
          "Set tags[0] to the target subreddit name (without r/) before publishing to Reddit.",
        );
      }
      const redditTitle = String(post.title || post.caption || "").trim();
      if (!redditTitle) {
        push(errors, "Reddit posts need a title.");
      } else {
        warnIfOver(warnings, "Reddit title", redditTitle, 300);
      }
      const body = String(post.description || post.caption || "");
      warnIfOver(warnings, "Reddit body", body, PLATFORM_TEXT_LIMITS.reddit);
      break;
    }

    default:
      push(errors, `Platform "${platform}" has no pre-publish rules yet.`);
      break;
  }

  return {
    ok: errors.length === 0,
    warnings,
    errors,
  };
}
