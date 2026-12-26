import { mcpError } from "./errors.js";
import { approvalIsValid, draftContentHash } from "./approval.js";

export const YOUTUBE_WEB_ONLY = "YOUTUBE_WEB_ONLY";
export const YOUTUBE_WEB_ONLY_MESSAGE =
  "YouTube is only available in the PostPath website. Open mcp.postpath.dev to draft, approve, and publish YouTube.";
export const YOUTUBE_APPROVAL_COPY = "YouTube always requires your approval.";

export const YOUTUBE_WRITE_FIELDS = ["made_for_kids", "youtube_category_id", "youtube_playlist_id"];

export const YOUTUBE_PROFILE_FIELDS = [
  "youtube",
  "youtube_channel_id",
  "youtube_category_id",
  "youtube_playlist_id",
  "made_for_kids",
  "privacy_status",
];

export function isYoutube(value) {
  return String(value || "").trim().toLowerCase() === "youtube";
}

export function youtubeWebOnlyError() {
  const error = mcpError(YOUTUBE_WEB_ONLY, YOUTUBE_WEB_ONLY_MESSAGE, 403);
  error.next_action = "Open mcp.postpath.dev, sign in, and finish YouTube work in the PostPath workspace.";
  return error;
}

export function rejectYoutubeWebOnly() {
  throw youtubeWebOnlyError();
}

export function hasYoutubeWriteFields(input = {}) {
  return YOUTUBE_WRITE_FIELDS.some((field) => input[field] !== undefined && input[field] !== null && input[field] !== "");
}

export function hasYoutubeProfileFields(input = {}) {
  return YOUTUBE_PROFILE_FIELDS.some((field) => Object.hasOwn(input || {}, field));
}

export function platformsIncludeYoutube(platforms) {
  if (!platforms) return false;
  const list = Array.isArray(platforms) ? platforms : [platforms];
  return list.some((row) => isYoutube(row) || String(row || "").toLowerCase() === "google");
}

export function youtubeHumanApprovalRecorded(post) {
  const approval = post?.approval;
  if (!approval || approval.status !== "approved") return false;
  if (approval.content_hash !== draftContentHash(post)) return false;
  if (approval.source !== "web_ui") return false;
  if (approval.by === "client" || approval.approver === "client") return false;
  if (!approval.approver || approval.approver === "unknown" || !approval.approved_at || !approval.profile_id || !approval.action) return false;
  if (!approval.channel && !approval.destination?.channel_id) return false;
  return true;
}

export function youtubeApprovalIsValid(post) {
  if (!isYoutube(post?.platform)) return approvalIsValid(post);
  return youtubeHumanApprovalRecorded(post);
}

export function filterYoutubeRows(rows, key = "platform") {
  return (rows || []).filter((row) => !isYoutube(row?.[key]));
}

export function stripYoutubeFromBrief(brief) {
  if (!brief || typeof brief !== "object") return brief;
  const next = { ...brief };
  if (Array.isArray(next.attention)) next.attention = next.attention.filter((row) => !isYoutube(row.platform));
  if (Array.isArray(next.upcoming)) next.upcoming = next.upcoming.filter((row) => !isYoutube(row.platform));
  if (Array.isArray(next.brands)) {
    next.brands = next.brands.map((brand) => ({
      ...brand,
      channels: filterYoutubeRows(brand.channels),
      performance: stripYoutubePerformance(brand.performance),
    }));
  }
  if (next.performance) next.performance = stripYoutubePerformance(next.performance);
  return next;
}

export function stripYoutubePerformance(performance) {
  if (!performance || typeof performance !== "object") return performance;
  const networks = performance.networks;
  let nextNetworks = networks;
  if (Array.isArray(networks)) nextNetworks = networks.filter((row) => !isYoutube(row.platform));
  else if (networks && typeof networks === "object") {
    nextNetworks = { ...networks };
    delete nextNetworks.youtube;
  }
  return {
    ...performance,
    networks: nextNetworks,
    top_winners: Array.isArray(performance.top_winners)
      ? performance.top_winners.filter((row) => !isYoutube(row.platform))
      : performance.top_winners,
    winners: Array.isArray(performance.winners) ? performance.winners.filter((row) => !isYoutube(row.platform)) : performance.winners,
  };
}

export function stripYoutubeFromBrandBrief(brief) {
  if (!brief || typeof brief !== "object") return brief;
  const next = { ...brief };
  if (next.observed && typeof next.observed === "object") {
    next.observed = { ...next.observed };
    delete next.observed.youtube;
  }
  if (next.performance) next.performance = stripYoutubePerformance(next.performance);
  return next;
}

export function stripYoutubeFromStatus(status) {
  if (!status || typeof status !== "object") return status;
  const next = {
    ...status,
    connections: filterYoutubeRows(status.connections),
    platforms: Array.isArray(status.platforms) ? status.platforms.filter((platform) => !isYoutube(platform)) : status.platforms,
  };
  if (next.recent_activity) {
    next.recent_activity = {
      pending_approvals: filterActivity(next.recent_activity.pending_approvals),
      published_last_24h: filterActivity(next.recent_activity.published_last_24h),
    };
  }
  if (next.alerts) {
    next.alerts = {
      ...next.alerts,
      failed_posts: filterYoutubeRows(next.alerts.failed_posts),
      disconnected_accounts: filterYoutubeRows(next.alerts.disconnected_accounts),
      cadence_gaps: filterYoutubeRows(next.alerts.cadence_gaps),
    };
  }
  if (Array.isArray(next.notices)) next.notices = filterYoutubeRows(next.notices);
  if (next.onboarding && typeof next.onboarding === "object") next.onboarding = stripYoutubeFromOnboarding(next.onboarding);
  return next;
}

export function stripYoutubeFromOnboarding(onboarding) {
  if (!onboarding || typeof onboarding !== "object") return onboarding;
  const brands = (onboarding.brands || []).map((brand) => ({
    ...brand,
    accounts: filterYoutubeRows(brand.accounts),
  }));
  const connected = brands.some((brand) => (brand.accounts || []).length > 0);
  return {
    ...onboarding,
    brands,
    connect_ai: onboarding.connect_ai
      ? {
          ...onboarding.connect_ai,
          readiness: {
            ...(onboarding.connect_ai.readiness || {}),
            connected,
            can_create_drafts: connected,
          },
        }
      : onboarding.connect_ai,
    checklist: onboarding.checklist
      ? {
          ...onboarding.checklist,
          socials_connected: connected,
          ai_ready: connected,
          show: !connected || onboarding.checklist.first_post_approved === false,
        }
      : onboarding.checklist,
  };
}

function filterActivity(block) {
  if (!block) return block;
  const items = filterYoutubeRows(block.items);
  return { count: items.length, items };
}

export function stripYoutubeFromAccounts(result) {
  if (!result || typeof result !== "object") return result;
  return {
    ...result,
    connections: filterYoutubeRows(result.connections),
    profiles: (result.profiles || []).map((profile) =>
      profile?.brand_brief ? { ...profile, brand_brief: stripYoutubeFromBrandBrief(profile.brand_brief) } : profile,
    ),
  };
}

export function stripYoutubeFromCadence(report) {
  if (!report || typeof report !== "object") return report;
  return {
    ...report,
    channels: filterYoutubeRows(report.channels),
    behind: filterYoutubeRows(report.behind),
  };
}

export function stripYoutubeFromWeeklyGoals(report) {
  if (!report || typeof report !== "object") return report;
  const goals = filterYoutubeRows(report.goals);
  const hit = goals.filter((row) => row.status === "hit").length;
  return {
    ...report,
    goals,
    summary: {
      platform_goals: goals.length,
      hit,
      remaining_posts: goals.reduce((sum, row) => sum + (Number(row.remaining_count) || 0), 0),
      all_hit: goals.length > 0 && hit === goals.length,
    },
  };
}

export function stripYoutubeFromMetrics(report) {
  if (!report || typeof report !== "object") return report;
  return {
    ...report,
    networks: Array.isArray(report.networks) ? report.networks.filter((row) => !isYoutube(row.platform) && !isYoutube(row)) : report.networks,
    brands: (report.brands || []).map((brand) => ({
      ...brand,
      performance: stripYoutubePerformance(brand.performance),
    })),
  };
}

export function brandHasOnlyYoutube(store, profileId) {
  const connections = store.listConnections(profileId);
  if (!connections.length) return false;
  return connections.every((row) => isYoutube(row.platform));
}

export function brandHasYoutube(store, profileId) {
  return store.listConnections(profileId).some((row) => isYoutube(row.platform));
}
