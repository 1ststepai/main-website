/**
 * One place that decides whether a network can take a scheduled or published post.
 * Drafting still follows livePlatforms(); this guard is about sending.
 */
import { mcpError } from "./errors.js";
import { livePlatforms, linkedinConfigured, pinterestConfigured, tiktokConfigured } from "./livePlatforms.js";
import { PLATFORM_LABELS, PLATFORMS } from "./platforms.js";

export const TIKTOK_NOT_LIVE_REASON =
  "TikTok publishing isn't live yet — waiting on TikTok's app review approval.";
export const TIKTOK_AWAITING_PILL = "TikTok · Awaiting approval";

const ALWAYS_PENDING = Object.freeze({
  snapchat: "Snapchat publishing isn't live yet — waiting on Marketing API approval.",
  whatsapp: "WhatsApp Channels publishing isn't live yet — there is no approved third-party publish path.",
  x: "X publishing isn't live yet.",
  threads: "Threads publishing isn't live yet.",
  google_business: "Google Business publishing isn't live yet.",
  reddit: "Reddit publishing isn't live yet.",
});

export function tiktokDirectPostApproved(env = process.env) {
  return String(env?.TIKTOK_DIRECT_POST_APPROVED || "").trim().toLowerCase() === "true";
}

function labelOf(platform) {
  return PLATFORM_LABELS[platform] || platform || "This platform";
}

/**
 * @returns {{
 *   platform: string,
 *   live: boolean,
 *   configured: boolean,
 *   reason: string,
 *   pill: string,
 *   code: string | null,
 * }}
 */
export function getPlatformPublishStatus(platform, context = {}) {
  const env = context.env || process.env;
  const id = String(platform || "").trim().toLowerCase();
  const label = labelOf(id);
  if (!id || !PLATFORMS.includes(id)) {
    return {
      platform: id,
      live: false,
      configured: false,
      reason: `${label} isn't a PostPath publish destination.`,
      pill: `${label} · Unavailable`,
      code: "invalid_platform",
    };
  }

  if (id === "tiktok") {
    const configured = tiktokConfigured(env);
    if (!configured) {
      return {
        platform: id,
        live: false,
        configured: false,
        reason: "TikTok is not set up on this PostPath server yet.",
        pill: "TikTok · Not set up",
        code: "network_unavailable",
      };
    }
    if (!tiktokDirectPostApproved(env)) {
      return {
        platform: id,
        live: false,
        configured: true,
        reason: TIKTOK_NOT_LIVE_REASON,
        pill: TIKTOK_AWAITING_PILL,
        code: "platform_not_live",
      };
    }
    return { platform: id, live: true, configured: true, reason: "", pill: "", code: null };
  }

  if (id === "linkedin") {
    const configured = linkedinConfigured(env);
    if (!configured) {
      return {
        platform: id,
        live: false,
        configured: false,
        reason: "LinkedIn is not set up on this PostPath server yet.",
        pill: "LinkedIn · Coming soon",
        code: "network_unavailable",
      };
    }
    return { platform: id, live: true, configured: true, reason: "", pill: "", code: null };
  }

  if (id === "pinterest") {
    const configured = pinterestConfigured(env);
    if (!configured) {
      return {
        platform: id,
        live: false,
        configured: false,
        reason: "Pinterest is not set up on this PostPath server yet.",
        pill: "Pinterest · Coming soon",
        code: "network_unavailable",
      };
    }
    return { platform: id, live: true, configured: true, reason: "", pill: "", code: null };
  }

  if (ALWAYS_PENDING[id]) {
    return {
      platform: id,
      live: false,
      configured: false,
      reason: ALWAYS_PENDING[id],
      pill: `${label} · Coming soon`,
      code: "platform_not_live",
    };
  }

  const live = livePlatforms(env).includes(id);
  return {
    platform: id,
    live,
    configured: live,
    reason: live ? "" : `${label} publishing isn't live yet.`,
    pill: live ? "" : `${label} · Coming soon`,
    code: live ? null : "platform_not_live",
  };
}

export function platformIsLive(platform, context = {}) {
  return getPlatformPublishStatus(platform, context).live;
}

/** Platforms a person can pick to schedule or publish on this server. */
export function publishablePlatforms(env = process.env) {
  return livePlatforms(env).filter((platform) => platformIsLive(platform, { env }));
}

/** Composer choices: live platforms plus any configured destination that is waiting on approval. */
export function composerPlatformChoices(env = process.env) {
  const ids = [...livePlatforms(env)];
  if (tiktokConfigured(env) && !ids.includes("tiktok")) ids.push("tiktok");
  return ids.map((id) => {
    const status = getPlatformPublishStatus(id, { env });
    return {
      id,
      label: PLATFORM_LABELS[id] || id,
      live: status.live,
      pill: status.pill,
      reason: status.reason,
    };
  });
}

export function assertPlatformCanQueue(platform, env = process.env, action = "schedule or publish") {
  const status = getPlatformPublishStatus(platform, { env });
  const id = String(platform || "").trim().toLowerCase();
  // Only destinations PostPath currently offers, plus approval-gated TikTok / restricted networks.
  // Older publisher tests still exercise X and similar stored drafts.
  const gated = id === "tiktok" || id === "snapchat" || id === "whatsapp";
  if (!gated || status.live) return status;
  throw mcpError(
    status.code || "platform_not_live",
    status.reason || `${labelOf(platform)} isn't live yet, so PostPath cannot ${action} it.`,
    status.code === "network_unavailable" || status.code === "invalid_platform" ? 400 : 409,
  );
}
