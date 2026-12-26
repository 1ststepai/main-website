/**
 * Evergreen Auto-Recycle: fill cadence gaps from the vault with zero AI calls.
 */
import { mcpError } from "./errors.js";
import { cadenceForChannel } from "./cadenceTracker.js";
import { evergreenEligible } from "./evergreenStore.js";
import { DEFAULT_TIMEZONE, nextBestSlotIso, passesAutoPostGate, postFormat } from "./qualityScorer.js";
import { spaceScheduledAt } from "./scheduleGuard.js";
import { profileTrust } from "./trust.js";

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

export function applyHookVariation(caption, hooks, hookIndex) {
  const list = (hooks || []).map((hook) => String(hook || "").trim()).filter(Boolean);
  const body = String(caption || "");
  if (!list.length) return { caption: body, hook: "", hook_index: 0 };
  const index = ((Number(hookIndex) || 0) % list.length + list.length) % list.length;
  const hook = list[index];
  if (!body.includes("\n")) {
    return { caption: body ? `${hook}\n\n${body}` : hook, hook, hook_index: index };
  }
  const rest = body
    .split(/\n/)
    .slice(1)
    .join("\n")
    .trim();
  return { caption: rest ? `${hook}\n${rest}` : hook, hook, hook_index: index };
}

function youtubeWebOnly() {
  throw mcpError("YOUTUBE_WEB_ONLY", "YouTube Evergreen is available in the signed-in PostPath workspace. An assistant cannot save, list, or recycle YouTube Evergreen items.", 403);
}

function assertMcpEvergreenPlatform(platform, mcp) {
  if (mcp && String(platform || "").toLowerCase() === "youtube") youtubeWebOnly();
}

function upcomingOccupied(posts, profileId, platform, now) {
  return posts.some((post) => {
    if (post.profile_id !== profileId || post.platform !== platform || post.sample_only) return false;
    if (!["draft", "scheduled"].includes(post.status) || !post.scheduled_at) return false;
    const at = Date.parse(post.scheduled_at);
    return Number.isFinite(at) && at >= now && at <= now + WEEK_MS;
  });
}

function pickStalest(items, now) {
  return items
    .filter((item) => evergreenEligible(item, now))
    .sort((a, b) => {
      const left = Date.parse(a.last_recycled_at || a.created_at || "") || 0;
      const right = Date.parse(b.last_recycled_at || b.created_at || "") || 0;
      return left - right;
    })[0] || null;
}

export async function saveEvergreenItem(engine, input = {}) {
  const post = input.post_id ? engine.store.getPost(input.post_id) : null;
  if (input.post_id && !post) throw mcpError("not_found", "Post not found.", 404);
  if (post) {
    if (input.profile_id && String(input.profile_id) !== post.profile_id) {
      throw mcpError("forbidden", "This post belongs to another brand.", 403);
    }
    if (input.platform && String(input.platform) !== post.platform) {
      throw mcpError("forbidden", "This post belongs to another platform.", 403);
    }
  }
  const profileId = String(post?.profile_id || input.profile_id || "").trim();
  const profile = engine.store.getProfile(profileId);
  if (!profile) throw mcpError("unknown_profile", "Unknown profile. Call upsert_profile first.");
  engine.store.assertProfileWritable(profile.id);
  const platform = String(post?.platform || input.platform || "").trim();
  if (!platform) throw mcpError("invalid_platform", "Choose a platform for this Evergreen item.");
  assertMcpEvergreenPlatform(platform, input.mcp);
  if (input.evergreen === false || input.active === false) {
    if (post) engine.store.evergreen.deactivatePost(post.id);
    else if (input.id) engine.store.evergreen.deactivate(input.id);
    if (post) {
      post.evergreen = false;
      engine.store.savePost(post);
    }
    return { evergreen: false, post_id: post?.id || null };
  }
  const item = engine.store.evergreen.save({
    id: input.id,
    profile_id: profile.id,
    platform,
    post_id: post?.id || input.post_id || null,
    caption: input.caption ?? post?.caption ?? "",
    title: input.title ?? post?.title ?? "",
    description: input.description ?? post?.description ?? "",
    tags: input.tags ?? post?.tags ?? [],
    media: input.media ?? post?.media ?? [],
    media_url: input.media_url ?? post?.media_url ?? null,
    media_path: input.media_path ?? post?.media_path ?? null,
    media_content_type: input.media_content_type ?? post?.media_content_type ?? null,
    evergreen_hooks: input.evergreen_hooks || input.hooks,
    evergreen_cooldown_days: input.evergreen_cooldown_days || input.cooldown_days,
    active: true,
  });
  if (post) {
    post.evergreen = true;
    post.evergreen_id = item.id;
    engine.store.savePost(post);
  }
  return { item, evergreen: true };
}

export function listEvergreenItems(engine, input = {}) {
  if (input.mcp && String(input.platform || "").toLowerCase() === "youtube") youtubeWebOnly();
  const items = engine.store.evergreen.list({
    profileId: input.profile_id || input.brand_id || "",
    platform: input.platform || "",
  }).filter((item) => !input.mcp || item.platform !== "youtube");
  const now = engine.now();
  return {
    items: items.map((item) => ({
      ...item,
      eligible: evergreenEligible(item, now),
    })),
  };
}

async function recycleItem(engine, item, { scheduledAt, allowSchedule = true } = {}) {
  const now = engine.now();
  if (!evergreenEligible(item, now)) {
    throw mcpError("evergreen_cooldown", "This Evergreen item is still inside its cooldown window.", 409);
  }
  const profile = engine.store.getProfile(item.profile_id);
  if (!profile) throw mcpError("unknown_profile", "Unknown profile.");
  const claimed = engine.store.evergreen.claimRecycle(item.id, { now });
  if (!claimed) {
    throw mcpError("evergreen_cooldown", "This Evergreen item is still inside its cooldown window.", 409);
  }
  const rotated = applyHookVariation(item.caption, item.evergreen_hooks, item.recycle_count ? item.hook_index + 1 : item.hook_index);
  const format = postFormat({ platform: item.platform, media_url: item.media_url, media_path: item.media_path });
  const peak =
    scheduledAt ||
    nextBestSlotIso({
      platform: item.platform,
      format,
      now,
      timeZone: profile.timezone || DEFAULT_TIMEZONE,
    });
  const spaced = spaceScheduledAt({
    posts: engine.store.listPosts(),
    profile,
    platform: item.platform,
    format,
    scheduledAt: peak,
    now,
  });
  const created = await engine.createDraft({
    profile_id: item.profile_id,
    platform: item.platform,
    caption: rotated.caption,
    title: item.title,
    description: item.description || rotated.caption,
    tags: item.tags,
    media: item.media?.length ? item.media : undefined,
    media_url: item.media_url || undefined,
    media_path: item.media_path || undefined,
    media_content_type: item.media_content_type || undefined,
    scheduled_at: spaced.scheduled_at,
    allow_duplicate: true,
    drafted_by: { source: "evergreen", client: "Evergreen" },
    idempotency_key: `recycle:${item.id}:${item.recycle_count + 1}:${now}`,
  });
  const post = engine.store.getPost(created.post.id);
  post.recycled_from = item.id;
  post.evergreen = true;
  engine.store.savePost(post);
  const score = post.quality_score;
  const trust = profileTrust(profile);
  const youtube = item.platform === "youtube";
  const tiktok = item.platform === "tiktok";
  const auto =
    allowSchedule &&
    !youtube &&
    !tiktok &&
    (trust.mode === "full_auto_post" || trust.mode === "scheduled_auto_post") &&
    passesAutoPostGate(score);
  let scheduled = null;
  if (auto && post.scheduled_at) {
    scheduled = await engine.schedulePost({ post_id: post.id, scheduled_at: post.scheduled_at });
  }
  engine.store.evergreen.markRecycled(item.id, { hookIndex: rotated.hook_index, at: new Date(now).toISOString() });
  return {
    item: engine.store.evergreen.get(item.id),
    post: engine.store.getPost(post.id),
    hook: rotated.hook,
    auto_posted: Boolean(auto),
    review: !auto,
    scheduled: Boolean(scheduled),
    quality_score: score,
  };
}

export async function recycleEvergreenItem(engine, input = {}) {
  if (!input.evergreen_id && !input.id) {
    return fillCadenceFromEvergreen(engine, input);
  }
  const item = engine.store.evergreen.get(input.evergreen_id || input.id);
  if (!item?.active) throw mcpError("not_found", "Evergreen item not found.", 404);
  assertMcpEvergreenPlatform(item.platform, input.mcp);
  if (item.platform === "tiktok" && input.mcp) {
    throw mcpError("tiktok_audit_hold", "TikTok Evergreen recycle stays in Review until Direct Post audit is approved.", 409);
  }
  const allowSchedule = input.mcp ? Boolean(input.allowSchedule) : input.allowSchedule !== false;
  return recycleItem(engine, item, { scheduledAt: input.scheduled_at, allowSchedule });
}

async function fillChannel(engine, { profile, platform, connection, now, filled, skipped, allowSchedule, mcp }) {
  if (platform === "tiktok") {
    skipped.push({ profile_id: profile.id, platform, reason: "tiktok_audit_hold" });
    return;
  }
  if (mcp && platform === "youtube") {
    skipped.push({ profile_id: profile.id, platform, reason: "youtube_web_only" });
    return;
  }
  const connected = Boolean(connection && (!connection.status || connection.status === "connected"));
  if (!connected) {
    skipped.push({ profile_id: profile.id, platform, reason: "unconnected" });
    return;
  }
  const posts = engine.store.listPosts();
  const cadence = cadenceForChannel({
    profile,
    platform,
    posts,
    connection,
    now,
    overrides: profile.cadence || {},
  });
  if (cadence.status === "on_track") {
    skipped.push({ profile_id: profile.id, platform, reason: "on_track" });
    return;
  }
  if (upcomingOccupied(posts, profile.id, platform, now)) {
    skipped.push({ profile_id: profile.id, platform, reason: "already_scheduled" });
    return;
  }
  const vault = engine.store.evergreen.list({ profileId: profile.id, platform });
  const item = pickStalest(vault, now);
  if (!item) {
    skipped.push({ profile_id: profile.id, platform, reason: vault.length ? "cooldown" : "empty_vault" });
    return;
  }
  try {
    const recycled = await recycleItem(engine, item, { scheduledAt: cadence.recommended_next_post_at, allowSchedule });
    filled.push({
      profile_id: profile.id,
      platform,
      evergreen_id: item.id,
      post_id: recycled.post.id,
      scheduled_at: recycled.post.scheduled_at,
      auto_posted: recycled.auto_posted,
      review: recycled.review,
      quality_score: recycled.quality_score?.total ?? null,
    });
  } catch (error) {
    skipped.push({ profile_id: profile.id, platform, reason: error.code || "recycle_failed", message: error.message });
  }
}

export async function fillCadenceFromEvergreen(engine, { brand_id = "", profile_id = "", now = engine.now(), allowSchedule = true, mcp = false } = {}) {
  const brandId = brand_id || profile_id || "";
  const profiles = engine.store.listProfiles().filter((profile) => !brandId || profile.id === brandId);
  const filled = [];
  const skipped = [];
  for (const profile of profiles) {
    if (profile.read_only) {
      skipped.push({ profile_id: profile.id, reason: "paused" });
      continue;
    }
    const connections = engine.store.listConnections(profile.id);
    const platforms = [...new Set(connections.map((row) => row.platform))];
    for (const platform of platforms) {
      await fillChannel(engine, {
        profile,
        platform,
        connection: connections.find((row) => row.platform === platform),
        now,
        filled,
        skipped,
        allowSchedule,
        mcp,
      });
    }
  }
  return { filled, skipped, filled_count: filled.length };
}
