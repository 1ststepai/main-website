import { buildCommandCenterBrief } from "../commandCenter.js";
import { mcpError } from "../errors.js";
import {
  hasYoutubeProfileFields,
  hasYoutubeWriteFields,
  isYoutube,
  platformsIncludeYoutube,
  rejectYoutubeWebOnly,
  stripYoutubeFromAccounts,
  stripYoutubeFromBrandBrief,
  stripYoutubeFromCadence,
  stripYoutubeFromMetrics,
  stripYoutubeFromWeeklyGoals,
  stripYoutubeFromStatus,
  stripYoutubePerformance,
} from "../youtubePolicy.js";

function postIsYoutube(engine, postId) {
  return isYoutube(engine.store.getPost(postId)?.platform);
}

function rejectIfYoutubePost(engine, postId) {
  if (postIsYoutube(engine, postId)) rejectYoutubeWebOnly();
}

/**
 * MCP and other assistant surfaces share the workspace engine. This wrapper is applied only after
 * trusted MCP bearer routing, never from a caller-supplied flag.
 */
export function gateEngineForExternal(engine) {
  const gated = Object.create(engine);

  gated.publicStatus = () => {
    const status = stripYoutubeFromStatus(engine.publicStatus());
    if (status.command_center?.entitled) {
      status.command_center = {
        ...status.command_center,
        attention_count: buildCommandCenterBrief(engine, { skip_youtube: true }).attention_total,
      };
    }
    return status;
  };

  gated.upsertProfile = async (input = {}) => {
    if (hasYoutubeProfileFields(input)) rejectYoutubeWebOnly();
    return engine.upsertProfile(input);
  };

  gated.listAccounts = async (profileId) => stripYoutubeFromAccounts(await engine.listAccounts(profileId));

  gated.checkAccountHealth = async (input = {}) => {
    if (isYoutube(input.platform)) rejectYoutubeWebOnly();
    const result = await engine.checkAccountHealth({ ...input, skip_youtube: true });
    return { ...result, connections: (result.connections || []).filter((row) => !isYoutube(row.platform)) };
  };

  gated.verifyLiveConnections = async (input = {}) => {
    if (isYoutube(input.platform)) rejectYoutubeWebOnly();
    const result = await engine.verifyLiveConnections({ ...input, skip_youtube: true });
    return { ...result, connections: (result.connections || []).filter((row) => !isYoutube(row.platform)) };
  };

  gated.connectSocials = async (input = {}) => {
    if (isYoutube(input.network) || String(input.network || "").toLowerCase() === "google") rejectYoutubeWebOnly();
    return engine.connectSocials(input);
  };

  gated.connectAccounts = async (profileId, options = {}) => {
    if (platformsIncludeYoutube(options.platforms)) rejectYoutubeWebOnly();
    const platforms = Array.isArray(options.platforms) && options.platforms.length
      ? options.platforms.filter((platform) => !isYoutube(platform) && String(platform).toLowerCase() !== "google")
      : ["meta", "tiktok", "linkedin", "pinterest", "instagram", "facebook"];
    if (!platforms.length) rejectYoutubeWebOnly();
    const result = await engine.connectAccounts(profileId, { ...options, platforms });
    return result?.connections ? { ...result, connections: (result.connections || []).filter((row) => !isYoutube(row.platform)) } : result;
  };

  gated.createDraft = async (input = {}) => {
    if (isYoutube(input.platform) || hasYoutubeWriteFields(input)) rejectYoutubeWebOnly();
    return engine.createDraft(input);
  };

  gated.updateDraft = async (input = {}) => {
    rejectIfYoutubePost(engine, input.post_id);
    if (hasYoutubeWriteFields(input)) rejectYoutubeWebOnly();
    return engine.updateDraft(input);
  };

  gated.scoreDraftPost = async (input = {}) => {
    if (input.post_id) rejectIfYoutubePost(engine, input.post_id);
    if (isYoutube(input.platform)) rejectYoutubeWebOnly();
    return engine.scoreDraftPost(input);
  };

  gated.requestApproval = async (input = {}) => {
    rejectIfYoutubePost(engine, input.post_id);
    return engine.requestApproval(input);
  };

  gated.schedulePost = async (input = {}) => {
    rejectIfYoutubePost(engine, input.post_id);
    return engine.schedulePost(input);
  };

  gated.cancelScheduledPost = async (input = {}) => {
    rejectIfYoutubePost(engine, input.post_id);
    return engine.cancelScheduledPost(input);
  };

  gated.publishPost = async (input = {}) => {
    rejectIfYoutubePost(engine, input.post_id);
    return engine.publishPost(input);
  };

  gated.publishDue = async (input = {}) => engine.publishDue({ ...input, skip_youtube: true });

  gated.listPosts = async (input = {}) => {
    const result = await engine.listPosts(input);
    return { posts: (result.posts || []).filter((post) => !isYoutube(post.platform)) };
  };

  gated.getPostStatus = async (postId) => {
    const post = engine.store.getPost(postId);
    if (!post || isYoutube(post.platform)) throw mcpError("not_found", "Post not found.", 404);
    return engine.getPostStatus(postId);
  };

  gated.getPostingPermissions = async (profileId) => {
    const result = await engine.getPostingPermissions(profileId);
    return {
      ...result,
      brands: (result.brands || []).map((brand) => ({
        ...brand,
        brand_brief: stripYoutubeFromBrandBrief(brand.brand_brief),
        youtube_requires_approval: true,
      })),
    };
  };

  gated.listAutolists = async (input = {}) => {
    const result = await engine.listAutolists(input);
    return {
      ...result,
      autolists: (result.autolists || []).filter((row) => !isYoutube(row.platform) && !platformsIncludeYoutube(row.platforms)),
    };
  };

  gated.refreshMetricsReport = async (input = {}) =>
    stripYoutubeFromMetrics(await engine.refreshMetricsReport({ ...input, skip_youtube: true }));

  gated.cadenceStatus = (input = {}) => stripYoutubeFromCadence(engine.cadenceStatus(input));

  gated.weeklyGoals = (input = {}) => stripYoutubeFromWeeklyGoals(engine.weeklyGoals({ ...input, skip_youtube: true }));

  gated.saveEvergreen = (input = {}) => {
    if (isYoutube(input.platform)) rejectYoutubeWebOnly();
    if (input.post_id) rejectIfYoutubePost(engine, input.post_id);
    return engine.saveEvergreen({ ...input, mcp: true });
  };

  gated.listEvergreen = (input = {}) => {
    if (isYoutube(input.platform)) rejectYoutubeWebOnly();
    const result = engine.listEvergreen({ ...input, mcp: true });
    return { ...result, items: (result.items || []).filter((item) => !isYoutube(item.platform)) };
  };

  gated.recycleEvergreen = (input = {}) => {
    if (input.evergreen_id) {
      const item = engine.store.evergreen?.get(input.evergreen_id);
      if (item && isYoutube(item.platform)) rejectYoutubeWebOnly();
    }
    return engine.recycleEvergreen({ ...input, mcp: true });
  };

  gated.fillCadenceFromEvergreen = (input = {}) => engine.fillCadenceFromEvergreen({ ...input, mcp: true });

  gated.commandCenterBrief = (input = {}) => buildCommandCenterBrief(engine, { ...input, skip_youtube: true });

  gated.generatePostCopy = async (input = {}) => {
    if (isYoutube(input.platform)) rejectYoutubeWebOnly();
    return engine.generatePostCopy(input);
  };

  gated.assertApprovedForAssistant = (post) => {
    if (isYoutube(post?.platform)) rejectYoutubeWebOnly();
    return engine.assertApprovedForAssistant(post);
  };

  return gated;
}

export function stripYoutubeCommandCenter(brief) {
  if (!brief || typeof brief !== "object") return brief;
  const next = { ...brief };
  if (Array.isArray(next.attention)) next.attention = next.attention.filter((row) => !isYoutube(row.platform));
  if (Array.isArray(next.upcoming)) next.upcoming = next.upcoming.filter((row) => !isYoutube(row.platform));
  if (Array.isArray(next.brands)) {
    next.brands = next.brands.map((brand) => ({
      ...brand,
      channels: (brand.channels || []).filter((row) => !isYoutube(row.platform)),
      performance: stripYoutubePerformance(brand.performance),
    }));
  }
  return next;
}
