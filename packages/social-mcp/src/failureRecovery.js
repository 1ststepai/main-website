/**
 * Turns a failed post into a plain-language recovery card. Pure: no I/O.
 */
import { getPlatformPublishStatus } from "./platformReadiness.js";
import { PLATFORM_LABELS, PLATFORM_PROVIDER } from "./platforms.js";

export const FAILURE_CATEGORIES = Object.freeze([
  "platform_not_live",
  "auth_expired",
  "permission_denied",
  "too_long",
  "missing_media",
  "invalid_media",
  "duplicate_content",
  "rate_limited",
  "temporary_outage",
  "platform_restricted",
  "unknown",
]);

function labelOf(platform) {
  return PLATFORM_LABELS[platform] || "this platform";
}

function textOf(post) {
  return String(post?.error?.message || post?.hold_reason || post?.error || "").trim();
}

function codeOf(post) {
  return String(post?.error?.code || post?.error_code || "").trim().toLowerCase();
}

function statusOf(post) {
  return Number(post?.error?.status || post?.error?.provider_status || post?.provider_status || 0) || 0;
}

function haystack(post) {
  return `${codeOf(post)} ${textOf(post)} ${statusOf(post)}`.toLowerCase();
}

function action(id, label, extra = {}) {
  return { id, label, ...extra };
}

function reconnectHref(post) {
  const provider = PLATFORM_PROVIDER[post.platform] || post.platform;
  const brand = post.profile_id ? `?brand=${encodeURIComponent(post.profile_id)}` : "";
  if (!provider) return `/?tab=accounts${post.profile_id ? `&brand=${encodeURIComponent(post.profile_id)}` : ""}`;
  return `/reconnect/${encodeURIComponent(provider)}${brand}`;
}

function accountsHref(post) {
  return post.profile_id ? `/?tab=accounts&brand=${encodeURIComponent(post.profile_id)}` : "/?tab=accounts";
}

function editHref(post, focus = "") {
  const params = new URLSearchParams({ post: post.id });
  if (focus) params.set("focus", focus);
  return `/workspace/compose?${params}`;
}

function card(category, fields) {
  return {
    category,
    title: fields.title,
    explanation: fields.explanation,
    solution: fields.solution,
    primaryAction: fields.primaryAction || null,
    secondaryAction: fields.secondaryAction || null,
    rawError: fields.rawError || "",
  };
}

function classifyHaystack(post) {
  const hay = haystack(post);
  const code = codeOf(post);
  const status = statusOf(post);

  if (
    code === "platform_not_live" ||
    code === "tiktok_audit_hold" ||
    /isn't live yet|not live yet|awaiting approval|direct post audit|app review approval|under audit/.test(hay)
  ) {
    return "platform_not_live";
  }
  if (
    /needs_reconnect|auth_failed|not_connected|token.*(expired|invalid)|reconnect|login expired|401/.test(hay) ||
    status === 401
  ) {
    return "auth_expired";
  }
  if (/too[_ ]long|character limit|exceeds.*(limit|length)|caption is too long|text is too long/.test(hay)) {
    return "too_long";
  }
  if (/missing[_ ]media|requires at least|needs (an image|a video|media)|no (image|video|media)|attach (an image|a video)/.test(hay)) {
    return "missing_media";
  }
  if (/invalid_media|could not use the (image|video)|unsupported media|file type|media signature|video file is empty/.test(hay) || code === "validation_failed") {
    return "invalid_media";
  }
  if (/duplicate/.test(hay) || code === "duplicate_post") {
    return "duplicate_content";
  }
  if (/rate[_ ]limit|too many (calls|requests)|429|quota/.test(hay) || status === 429) {
    return "rate_limited";
  }
  if (
    /temporar|outage|unavailable|timeout|timed out|econnreset|busy|try again later|502|503|504/.test(hay) ||
    status >= 500
  ) {
    return "temporary_outage";
  }
  if (/permission|not allowed|forbidden|403|scope/.test(hay) || status === 403 || code === "permission_denied") {
    return "permission_denied";
  }
  if (/restricted|cannot post|api_restricted|not supported|branded content/.test(hay)) {
    return "platform_restricted";
  }
  return "unknown";
}

/**
 * @param {object} post failed post record
 * @param {{ env?: object }} [context]
 */
export function classifyPostFailure(post = {}, context = {}) {
  const platform = String(post.platform || "").toLowerCase();
  const network = labelOf(platform);
  const rawError = textOf(post) || codeOf(post) || "";
  const readiness = getPlatformPublishStatus(platform, context);
  const category = !readiness.live && readiness.code === "platform_not_live" ? "platform_not_live" : classifyHaystack(post);

  if (category === "platform_not_live") {
    const title = platform === "tiktok" ? "TikTok isn't live yet" : `${network} isn't live yet`;
    return card(category, {
      title,
      explanation: readiness.reason || `${network} publishing isn't live yet.`,
      solution: "Keep this post in Drafts, or copy the text and publish it yourself when the platform is ready.",
      primaryAction: action("move_to_drafts", "Move to Drafts"),
      secondaryAction: action("copy_text", "Copy Text"),
      rawError,
    });
  }

  if (category === "auth_expired") {
    return card(category, {
      title: `${network} connection expired`,
      explanation: `${network} needs you to sign in again before this post can go out.`,
      solution: `Reconnect ${network}, then retry the post.`,
      primaryAction: action("reconnect", `Reconnect ${network}`, { href: reconnectHref(post) }),
      secondaryAction: action("retry", "Retry Now"),
      rawError,
    });
  }

  if (category === "rate_limited") {
    return card(category, {
      title: `${network} asked PostPath to slow down`,
      explanation: `${network} is limiting how many posts can go out right now.`,
      solution: "Wait a bit, then send it again.",
      primaryAction: action("reschedule_hour", "Reschedule +1 hour"),
      secondaryAction: action("retry", "Retry Now"),
      rawError,
    });
  }

  if (category === "temporary_outage") {
    return card(category, {
      title: "Platform is temporarily busy",
      explanation: `${network} did not accept the post because the service was busy or briefly down.`,
      solution: "Try again in a little while.",
      primaryAction: action("reschedule_hour", "Reschedule +1 hour"),
      secondaryAction: action("retry", "Retry Now"),
      rawError,
    });
  }

  if (category === "too_long") {
    return card(category, {
      title: `Post is too long for ${network}`,
      explanation: `${network} rejected this post because the text is over its limit.`,
      solution: "Shorten the caption, then save and send it again.",
      primaryAction: action("edit", "Edit & Fix Post", { href: editHref(post) }),
      rawError,
    });
  }

  if (category === "duplicate_content") {
    return card(category, {
      title: "This looks like a duplicate post",
      explanation: `${network} or PostPath already has a matching post.`,
      solution: "Edit the caption so it is clearly a new post, or leave the earlier one as is.",
      primaryAction: action("edit", "Edit & Fix Post", { href: editHref(post) }),
      rawError,
    });
  }

  if (category === "missing_media") {
    return card(category, {
      title: platform === "instagram" ? "Instagram needs an image or video" : `${network} needs media`,
      explanation: `${network} cannot publish this post without the required image or video.`,
      solution: "Add the missing image or video, then send it again.",
      primaryAction: action("add_media", "Add / Replace Media", { href: editHref(post, "media") }),
      rawError,
    });
  }

  if (category === "invalid_media") {
    return card(category, {
      title: `${network} could not use this media`,
      explanation: `The image or video on this post is not in a form ${network} accepts.`,
      solution: "Replace the file with a supported image or video.",
      primaryAction: action("add_media", "Add / Replace Media", { href: editHref(post, "media") }),
      rawError,
    });
  }

  if (category === "permission_denied") {
    return card(category, {
      title: `${network} refused permission`,
      explanation: `The connected ${network} account is not allowed to publish this post.`,
      solution: "Check the account connection and permissions, then try again.",
      primaryAction: action("check_account", "Check Account", { href: accountsHref(post) }),
      rawError,
    });
  }

  if (category === "platform_restricted") {
    return card(category, {
      title: `${network} blocked this post`,
      explanation: `${network} does not allow this kind of post from PostPath right now.`,
      solution: "Check the account, or copy the text and post it yourself.",
      primaryAction: action("check_account", "Check Account", { href: accountsHref(post) }),
      secondaryAction: action("copy_text", "Copy Text"),
      rawError,
    });
  }

  return card("unknown", {
    title: `${network} did not publish this post`,
    explanation: rawError ? "The network did not accept the post." : "Something went wrong while sending.",
    solution: "Edit the post if needed, then try again.",
    primaryAction: action("edit", "Edit Post", { href: editHref(post) }),
    secondaryAction: action("retry", "Retry Now"),
    rawError,
  });
}
