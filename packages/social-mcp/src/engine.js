import {brandWorkspace,saveBrandVersion,saveWorkingDraft} from './brandWorkspace.js';
import {readMetaFeedGrant} from './oauth/metaFeedGrant.js';
import {assertFeedGrant} from './publish/facebookFeed.js';
import {createGrowth,assertPreparationPostCurrent} from './growth.js';
import {createPreparations} from './preparations.js';
import { reviewInbox } from './reviewInbox.js';
import { reviewQueueSnapshot } from './reviewQueue.js';
import { clipAssetView, readVerifiedClip } from './sourceClipAssets.js';
import { sourceBundle } from './sources.js';
import { PLATFORMS } from "./home.js";
import { accountIdentity } from "./desk/public/scheduleModel.js";
import { mcpError } from "./errors.js";
import { resolveSafeMediaPath } from "./mediaPath.js";
import { decryptJson, encryptJson } from "./crypto.js";
import { createStore, normalizeProfileId } from "./store.js";
import { createOAuthRuntime } from "./oauth/server.js";
import {
  exchangeGoogleUserToken,
  exchangeMetaUserToken,
  listMetaPages,
  listYouTubeChannels,
  oauthConfig,
} from "./oauth/providers.js";
import { accountActionHash, approvalIsValid, approvalUrl, draftContentHash, signApprovalToken } from "./approval.js";
import { defaultPrivacyStatus, normalizePrivacyStatus, privacyWasCoerced } from "./privacy.js";
import { ownerApprovalHint, pinRequired } from "./ownerAuth.js";
import { publicBase, socialRedirectUri } from "./publicUrl.js";
import { profileTrust, normalizeTrustMode } from "./trust.js";
import {
  STAGE_MEDIA_MAX_BYTES,
  UPLOAD_MAX_BYTES,
  assertMime,
  assertPublicHttpsUrl,
  downloadHttpsMedia,
  publicAsset,
  safeMediaName,
  signUploadToken,
  validateCarousel,
  writeAssetFile,
} from "./mediaAssets.js";
import { publishYouTubeFromFile } from "./publish/youtube.js";
import { publishTikTokInboxFromFile } from "./publish/tiktok.js";
import { publishMetaReel } from "./publish/meta.js";
import { publishLinkedInText } from "./publish/linkedin.js";
import { publishXPost } from "./publish/x.js";
import { publishThreadsPost } from "./publish/threads.js";
import { publishPinterestPin } from "./publish/pinterest.js";
import { connectBlueskyAccount, publishBlueskyPost } from "./publish/bluesky.js";
import { publishGoogleBusinessPost } from "./publish/google_business.js";
import { publishRedditPost } from "./publish/reddit.js";
import { publishSnapchatScaffold, publishWhatsAppScaffold } from "./publish/restricted.js";
import { validateDraftForPublish } from "./publish/validate.js";
import { assertProfileAllowed, getLicenseState } from "./license.js";

const POST_STATUSES = ["draft", "scheduled", "publishing", "published", "handed_off", "failed"];

function optionalMediaPath(value, mediaRoot) {
  if (value === undefined || value === null || value === "") return null;
  return resolveSafeMediaPath(String(value), mediaRoot);
}

export function createEngine({ home, env = process.env, fetchImpl = fetch, now = () => Date.now() } = {}) {
  const store = createStore({ home, env, now });
  const mediaRoot = store.homePaths.mediaDir;
  const oauth = createOAuthRuntime({
    store,
    env,
    fetchImpl,
    onDiscovery: (payload) => finishDiscovery(payload),
  });

  function requireProfile(profileId) {
    const profile = store.getProfile(profileId);
    if (!profile) throw mcpError("unknown_profile", "Unknown profile. Call upsert_profile first.");
    return profile;
  }

  function deskPort() {
    return Number(env.SOCIAL_MCP_DESK_PORT || 47830);
  }

  function baseUrl() {
    return publicBase(env, deskPort());
  }

  function approvalFields(post) {
    const hash = draftContentHash(post);
    const token = signApprovalToken({ post_id: post.id, content_hash: hash }, store.key);
    return {
      content_hash: hash,
      approval_url: approvalUrl(baseUrl(), token),
      approval_valid: approvalIsValid(post),
      pin_required: pinRequired(env),
      owner_hint: ownerApprovalHint(env),
    };
  }

  function publicStatus() {
    return {
      home: store.homePaths.root,
      media_dir: mediaRoot,
      profiles: store.listProfiles(),
      connections: store.listConnections(),
      oauth_redirect_uri: oauth.redirectUri || socialRedirectUri(env),
      public_base_url: baseUrl(),
      mcp_url: `${baseUrl()}/mcp`,
      pin_required: pinRequired(env),
      platforms: PLATFORMS,
    };
  }

  async function upsertProfile(input) {
    const profiles = store.listProfiles();
    const existing = store.getProfile(normalizeProfileId(input?.id));
    if (!existing) {
      const license = getLicenseState(env);
      assertProfileAllowed(profiles.length + 1, license);
    }
    if(!existing)brandWorkspace(store,normalizeProfileId(input?.id),true);
    const profile = store.upsertProfile(input);
    store.appendAudit({
      id: store.newId("aud"),
      at: new Date(now()).toISOString(),
      action: "profile_upserted",
      profile_id: profile.id,
    });
    return { profile };
  }

  async function listAccounts(profileId) {
    if (profileId) requireProfile(profileId);
    return {
      profiles: store.listProfiles(),
      connections: store.listConnections(profileId),
    };
  }

  async function connectAccounts(profileId, options) {
    requireProfile(profileId);
    if(options?.platforms?.includes('facebook')){
      if(options.platforms.length!==1)throw mcpError('separate_consent','Connect Facebook Page separately from other networks.',400);
      return connectSocials({profile_id:profileId,network:'facebook'});
    }
    return oauth.connectAccounts(profileId, options);
  }

  async function connectBluesky(profileId, { handle, app_password } = {}) {
    requireProfile(profileId);
    const bundle = await connectBlueskyAccount({ handle, appPassword: app_password, fetchImpl });
    store.saveConnection({ profile_id: profileId, ...bundle.record }, bundle.secrets);
    store.appendAudit({
      id: store.newId("aud"),
      at: new Date(now()).toISOString(),
      action: "connected",
      profile_id: profileId,
      platform: "bluesky",
      detail: bundle.record.account_label,
    });
    return {
      profile_id: profileId,
      status: "complete",
      connection: store.getConnection(profileId, "bluesky"),
      message: "Bluesky connected with an app password.",
    };
  }

  async function createDraft(input) {
    const profile = requireProfile(input.profile_id);
    const platform = String(input.platform || "");
    if (!PLATFORMS.includes(platform)) throw mcpError("invalid_platform", `Platform must be one of: ${PLATFORMS.join(", ")}`);
    if(input.operation==='facebook_feed'){
      if(typeof input.idempotency_key!=='string'||input.idempotency_key.length<8||input.idempotency_key.length>100)throw mcpError('invalid_request','Feed draft requires a stable 8-100 character idempotency key.');
      const prior=store.listPosts({profileId:profile.id}).find(p=>p.operation==='facebook_feed'&&p.feed_request_key===input.idempotency_key);
      if(prior){if(prior.caption!==String(input.caption||'')||prior.expected_page_id!==String(input.expected_page_id||'')||prior.link_url!==(input.link_url||null)){throw mcpError('conflict','Request key already used for different content; reconcile instead of duplicating.',409);}return {post:prior,...approvalFields(prior),idempotent:true};}
    }
    const stamp = new Date(now()).toISOString();
    const post = {
      id: store.newId("post"),
      profile_id: profile.id,
      platform,
      status: "draft",
      ...(input.operation==="facebook_feed"?{operation:input.operation,feed_request_key:input.idempotency_key,expected_page_id:String(input.expected_page_id||""),link_url:input.link_url||null,review_only:true}:{}),
      title: String(input.title || "").slice(0, 100),
      description: String(input.description || "").slice(0, 5000),
      caption: String(input.caption || input.description || "").slice(0, 2200),
      tags: Array.isArray(input.tags) ? input.tags.map((tag) => String(tag).slice(0, 40)).slice(0, 30) : [],
      privacy_status: normalizePrivacyStatus(platform, input.privacy_status || defaultPrivacyStatus(platform)),
      media_path: optionalMediaPath(input.media_path, mediaRoot),
      media_url: input.media_url ? String(input.media_url).slice(0, 2000) : null,
      media_content_type: String(input.media_content_type || "video/mp4").slice(0, 80),
      media: [],
      scheduled_at: null,
      published_url: null,
      platform_post_id: null,
      error: null,
      approval: null,
      created_at: stamp,
      updated_at: stamp,
    };
    applyMediaList(post, input.media);
    store.savePost(post, { create: true });
    store.appendAudit({
      id: store.newId("aud"),
      at: stamp,
      action: "draft_created",
      profile_id: profile.id,
      post_id: post.id,
      platform,
    });
    const coerced = privacyWasCoerced(platform, input.privacy_status);
    return {
      post,
      ...approvalFields(post),
      ...(coerced
        ? { privacy_note: `${platform} only publishes public posts, so privacy_status was set to public.` }
        : {}),
    };
  }

  function applyMediaList(post, media) {
    if (!Array.isArray(media)) return;
    const assets = media.map((id) => {
      const asset = store.getAsset(id);
      if (!asset) throw mcpError("invalid_media", `Unknown media asset ${id}.`);
      if (asset.source_id && (!post.source_id || asset.source_id !== post.source_id)) throw mcpError("invalid_media", "Clip belongs to a different source.", 404);
      if (post.review_only || asset.source_id) readVerifiedClip(store, asset, { profile_id: post.profile_id, source_id: post.source_id });
      return asset;
    });
    if(assets.some(asset=>asset.sample_only))post.sample_only=true;
    post.media_checksums = assets.map(asset => asset.sha256 || null);
    validateCarousel(post.platform, assets);
    post.media = assets.map((asset) => asset.id);
    if (!assets.length) { post.media_path = null; post.media_url = null; }
    if (assets[0]) {
      post.media_path = assets[0].media_path;
      post.media_content_type = assets[0].mime;
      if (assets[0].public_url) post.media_url = assets[0].public_url;
    }
  }

  async function updateDraft(input) {
    const post = store.getPost(input.post_id);
    if (!post) throw mcpError("not_found", "Post not found.", 404);
    if (post.delivery_uncertain) throw mcpError("delivery_uncertain", "Verify the platform outcome before changing or retrying this post.", 409);
    if (!["draft", "scheduled", "failed"].includes(post.status)) {
      throw mcpError("invalid_status", "Only draft, scheduled, or failed posts can be edited.", 409);
    }
    if(post.operation==='facebook_feed'&&input.link_url!==undefined)post.link_url=input.link_url||null;
    if (input.title !== undefined) post.title = String(input.title).slice(0, 100);
    if (input.description !== undefined) post.description = String(input.description).slice(0, 5000);
    if (input.caption !== undefined) post.caption = String(input.caption).slice(0, 2200);
    if (input.privacy_status !== undefined) {
      post.privacy_status = normalizePrivacyStatus(post.platform, input.privacy_status);
    } else {
      post.privacy_status = normalizePrivacyStatus(post.platform, post.privacy_status);
    }
    if (input.media_content_type !== undefined) post.media_content_type = String(input.media_content_type).slice(0, 80);
    if (input.media_url !== undefined) post.media_url = input.media_url ? String(input.media_url).slice(0, 2000) : null;
    if (post.review_only && (input.media_path !== undefined || input.media_url !== undefined)) throw mcpError("invalid_media", "Imported drafts accept registered scoped asset IDs, not paths or URLs.");
    if (input.media_path !== undefined) post.media_path = optionalMediaPath(input.media_path, mediaRoot);
    if (Array.isArray(input.tags)) {
      post.tags = input.tags.map((tag) => String(tag).slice(0, 40)).slice(0, 30);
    }
    if (input.media !== undefined) applyMediaList(post, input.media);
    post.approval = null;
    saveWorkingDraft(store,post);
    post.updated_at = new Date(now()).toISOString();
    store.savePost(post);
    return { post, ...approvalFields(post) };
  }

  async function schedulePost({ post_id, scheduled_at }) {
    if(env.POSTPATH_PREPARE_ONLY==='1')throw mcpError('prepare_only','Dispatch and scheduling disabled in prepare-only runtime.',403);
    const post = store.getPost(post_id);
    if (!post) throw mcpError("not_found", "Post not found.", 404);
    if (post.sample_only) throw mcpError("sample_only", "Practice drafts cannot be scheduled or published.",409);
    if (post.delivery_uncertain) throw mcpError("delivery_uncertain", "Verify the platform outcome before changing or retrying this post.", 409);
    if (!["draft", "scheduled", "failed"].includes(post.status)) {
      throw mcpError("invalid_status", `Cannot schedule from status ${post.status}.`, 409);
    }
    const when = Date.parse(String(scheduled_at || ""));
    if (!Number.isFinite(when)) throw mcpError("invalid_schedule", "scheduled_at must be an ISO timestamp.");
    if (when < now() - 30_000) throw mcpError("invalid_schedule", "scheduled_at must be in the future.");
    post.scheduled_at = new Date(when).toISOString();
    post.status = "scheduled";
    post.approval = null;
    saveWorkingDraft(store,post);
    post.updated_at = new Date(now()).toISOString();
    store.savePost(post);
    store.appendAudit({
      id: store.newId("aud"),
      at: post.updated_at,
      action: "scheduled",
      profile_id: post.profile_id,
      post_id: post.id,
      detail: post.scheduled_at,
    });
    return { post };
  }

  async function cancelScheduledPost({ post_id }) {
    const post = store.getPost(post_id);
    if (!post) throw mcpError("not_found", "Post not found.", 404);
    if (post.status !== "scheduled") {
      throw mcpError("invalid_status", "Only scheduled posts can be cancelled.", 409);
    }
    post.status = "draft";
    post.scheduled_at = null;
    post.updated_at = new Date(now()).toISOString();
    store.savePost(post);
    store.appendAudit({
      id: store.newId("aud"),
      at: post.updated_at,
      action: "schedule_cancelled",
      profile_id: post.profile_id,
      post_id: post.id,
    });
    return { post };
  }

  async function getPostStatus(postId) {
    const post = store.getPost(postId);
    if (!post) throw mcpError("not_found", "Post not found.", 404);
    return { post, ...approvalFields(post) };
  }

  async function requestApproval({ post_id }) {
    const post = store.getPost(post_id);
    if (!post) throw mcpError("not_found", "Post not found.", 404);
    return {
      post,
      ...approvalFields(post),
      message: "Open approval_url to review the exact caption, media, accounts, and time. An assistant cannot approve this post.",
    };
  }

  function assertApprovedForAssistant(post) {
    const profile = store.getProfile(post.profile_id);
    const trust = profileTrust(profile);
    if (!post.review_only && trust.mode === "full_auto_post") return;
    if (approvalIsValid(post)) return;
    const fields = approvalFields(post);
    const error = mcpError(
      "approval_required",
      `This draft needs owner approval. Open ${fields.approval_url}. ${fields.owner_hint}`,
      403,
    );
    error.details = fields;
    throw error;
  }

  async function ownerDecide({ post_id, decision, scheduled_at }) {
    const post = store.getPost(post_id);
    if (!post) throw mcpError("not_found", "Post not found.", 404);
    if (post.delivery_uncertain) throw mcpError("delivery_uncertain", "Verify the platform outcome before changing or retrying this post.", 409);
    if (!["draft", "scheduled", "failed"].includes(post.status)) {
      throw mcpError("invalid_status", `Cannot review from status ${post.status}.`, 409);
    }
    const hash = draftContentHash(post);
    if (decision === "reject") {
      post.approval = { status: "rejected", content_hash: hash, at: new Date(now()).toISOString() };
      post.updated_at = post.approval.at;
      store.savePost(post);
      return { post, ...approvalFields(post) };
    }
    if (decision !== "approve") throw mcpError("invalid_decision", "Decision must be approve or reject.");
    assertPreparationPostCurrent(store,post);
    if (scheduled_at) {
      if(env.POSTPATH_PREPARE_ONLY==='1')throw mcpError('prepare_only','Scheduling disabled in prepare-only runtime.',403);
    if(post.sample_only)throw mcpError("sample_only","Practice drafts cannot be scheduled.",409);
      const when = Date.parse(String(scheduled_at));
      if (!Number.isFinite(when)) throw mcpError("invalid_schedule", "scheduled_at must be an ISO timestamp.");
      post.scheduled_at = new Date(when).toISOString();
      post.status = "scheduled";
    }
    post.approval = { status: "approved", content_hash: draftContentHash(post), at: new Date(now()).toISOString() };
    post.updated_at = new Date(now()).toISOString();
    store.savePost(post);
    store.appendAudit({
      id: store.newId("aud"),
      at: post.updated_at,
      action: "owner_approved",
      profile_id: post.profile_id,
      post_id: post.id,
    });
    return { post, ...approvalFields(post) };
  }

  async function setTrustMode({ profile_id, mode }) {
    const requested = String(mode || "").trim();
    const mapped = requested === "auto_post" || requested === "auto-post" ? "full_auto_post" : requested;
    const next = normalizeTrustMode(mapped);
    if (next !== mapped) throw mcpError("invalid_trust_mode", "Unknown trust mode.");
    const profile = store.setTrustMode(profile_id, next);
    return { profile, trust: profileTrust(profile) };
  }

  function pendingPosts() {
    return store.listPosts().filter((post) => {
      if (post.delivery_uncertain) return false;
      if (!["draft", "scheduled", "failed"].includes(post.status)) return false;
      return !approvalIsValid(post);
    });
  }

  function listPendingApprovals() {
    const posts = pendingPosts().map((post) => ({
      kind: "post",
      id: post.id,
      profile_id: post.profile_id,
      platform: post.platform,
      title: post.caption || post.title || post.description || post.id,
      content_hash: draftContentHash(post),
      privacy_status: normalizePrivacyStatus(post.platform, post.privacy_status),
      scheduled_at: post.scheduled_at,
      approval_url: approvalFields(post).approval_url,
    }));
    const actions = store.listAccountActions({ status: "pending" }).map((action) => ({
      kind: "account_action",
      id: action.id,
      profile_id: action.profile_id,
      platform: action.platform,
      title: action.summary || action.kind,
      action_kind: action.kind,
      content_hash: accountActionHash(action),
    }));
    return { items: [...posts, ...actions] };
  }

  async function queueAccountAction(input = {}) {
    const profile = requireProfile(input.profile_id);
    const stamp = new Date(now()).toISOString();
    const action = {
      id: store.newId("act"),
      profile_id: profile.id,
      platform: String(input.platform || "").slice(0, 40),
      kind: String(input.kind || "account_update").slice(0, 40),
      summary: String(input.summary || "Account update").slice(0, 240),
      payload: input.payload && typeof input.payload === "object" ? input.payload : {},
      status: "pending",
      approval: null,
      created_at: stamp,
      updated_at: stamp,
    };
    store.saveAccountAction(action);
    return { action, content_hash: accountActionHash(action) };
  }

  async function ownerDecideAccountAction({ action_id, decision, content_hash }) {
    const action = store.getAccountAction(action_id);
    if (!action) throw mcpError("not_found", "Account action not found.", 404);
    const hash = accountActionHash(action);
    if (content_hash && content_hash !== hash) {
      throw mcpError("approval_void", "This account action changed after it was listed. Review it again.", 409);
    }
    if (decision === "reject") {
      action.status = "rejected";
      action.approval = { status: "rejected", content_hash: hash, at: new Date(now()).toISOString() };
    } else if (decision === "approve") {
      action.status = "approved";
      action.approval = { status: "approved", content_hash: hash, at: new Date(now()).toISOString() };
    } else {
      throw mcpError("invalid_decision", "Decision must be approve or reject.");
    }
    action.updated_at = action.approval.at;
    store.saveAccountAction(action);
    return { action, content_hash: hash };
  }

  async function ownerApproveAll({ items } = {}) {
    const listed = Array.isArray(items) ? items : [];
    if (!listed.length) throw mcpError("invalid_request", "Approve all needs the current pending items and hashes.");
    const approved = [];
    const skipped = [];
    for (const item of listed) {
      const kind = String(item.kind || "");
      const id = String(item.id || "");
      const hash = String(item.content_hash || "");
      try {
        if (kind === "post") {
          const post = store.getPost(id);
          if (!post) throw mcpError("not_found", "Post not found.", 404);
          if (draftContentHash(post) !== hash) {
            throw mcpError("approval_void", "This draft changed after the inbox was loaded.", 409);
          }
          await ownerDecide({ post_id: id, decision: "approve", scheduled_at: post.scheduled_at });
          approved.push({ kind, id, content_hash: hash });
        } else if (kind === "account_action") {
          await ownerDecideAccountAction({ action_id: id, decision: "approve", content_hash: hash });
          approved.push({ kind, id, content_hash: hash });
        } else {
          throw mcpError("invalid_request", "Unknown approval item.");
        }
      } catch (error) {
        skipped.push({ kind, id, code: error.code || "error", message: error.message || "Skipped." });
      }
    }
    return { approved, skipped, pending: listPendingApprovals() };
  }

  async function getPostingPermissions(profileId) {
    if (profileId) requireProfile(profileId);
    const profiles = profileId ? [store.getProfile(profileId)] : store.listProfiles();
    return {
      pin_required: pinRequired(env),
      owner_hint: ownerApprovalHint(env),
      brands: profiles.filter(Boolean).map((profile) => {
        const trust = profileTrust(profile);
        const auto = trust.mode === "full_auto_post" || trust.mode === "scheduled_auto_post";
        return {
          profile_id: profile.id,
          name: profile.name,
          trust_mode: trust.mode,
          trust_label: trust.label,
          assistant_publish_allowed: auto,
          required_mcp_scope: "drafts:write",
          queue_approve_required: false,
        };
      }),
    };
  }

  async function listPosts(input = {}) {
    if (input.profile_id) requireProfile(input.profile_id);
    return { posts: store.listPosts({ profileId: input.profile_id, status: input.status }) };
  }

  function assertPublishable(post, force) {
    assertPreparationPostCurrent(store,post);
    if(post.sample_only)throw mcpError("sample_only","Practice drafts can never publish.",409);
    for (const [index,id] of (post.media || []).entries()) { const asset = store.getAsset(id); if(asset?.sample_only)throw mcpError('sample_only','Practice media can never publish.',409); if (asset?.source_id || post.review_only) { if(post.media_checksums?.[index]!==asset?.sha256)throw mcpError("media_unavailable","Attached media revision no longer matches the reviewed checksum.",409); readVerifiedClip(store, asset, {profile_id:post.profile_id,source_id:post.source_id}); } }
    if (post.review_only && !approvalIsValid(post)) throw mcpError("approval_required", "Imported content requires exact owner approval, including in Auto-post mode.", 403);
    if (post.delivery_uncertain) throw mcpError("delivery_uncertain", "Delivery outcome is unknown. Check the target platform before any retry.", 409);
    if (!force && post.status === "scheduled" && post.scheduled_at && Date.parse(post.scheduled_at) > now()) {
      throw mcpError("not_due", "Post is scheduled for later. Pass force=true to publish now.", 409);
    }
    if (post.delivery_uncertain) throw mcpError("delivery_uncertain", "Verify the platform outcome before changing or retrying this post.", 409);
    if (!["draft", "scheduled", "failed"].includes(post.status)) {
      throw mcpError("invalid_status", `Cannot publish from status ${post.status}.`, 409);
    }
  }

  async function dispatchPublish(post, connection, secrets, config) {
    const onSecrets = async (next) => store.updateSecrets(post.profile_id, post.platform, next);
    if (post.platform === "youtube") {
      return publishYouTubeFromFile({
        post,
        mediaRoot,
        secrets,
        oauth: config.google,
        fetchImpl,
        onSecrets,
      });
    }
    if (post.platform === "tiktok") {
      return publishTikTokInboxFromFile({
        post,
        mediaRoot,
        secrets,
        oauth: config.tiktok,
        fetchImpl,
        onSecrets,
      });
    }
    if (post.platform === "instagram" || post.platform === "facebook") {
      return publishMetaReel({
        post,
        platform: post.platform,
        connection,
        secrets,
        fetchImpl,
      });
    }
    if (post.platform === "linkedin") {
      return publishLinkedInText({ post, connection, secrets, oauth: config.linkedin, fetchImpl, onSecrets });
    }
    if (post.platform === "x") {
      return publishXPost({ post, secrets, oauth: config.x, fetchImpl, onSecrets });
    }
    if (post.platform === "threads") {
      return publishThreadsPost({ post, connection, secrets, fetchImpl });
    }
    if (post.platform === "pinterest") {
      return publishPinterestPin({ post, connection, secrets, fetchImpl });
    }
    if (post.platform === "bluesky") {
      return publishBlueskyPost({ post, secrets, fetchImpl, onSecrets });
    }
    if (post.platform === "google_business") {
      return publishGoogleBusinessPost({
        post,
        connection,
        secrets,
        oauth: config.google,
        fetchImpl,
        onSecrets,
      });
    }
    if (post.platform === "reddit") {
      return publishRedditPost({ post, connection, secrets, oauth: config.reddit, fetchImpl, onSecrets });
    }
    if (post.platform === "snapchat") return publishSnapchatScaffold();
    if (post.platform === "whatsapp") return publishWhatsAppScaffold();
    throw mcpError("unsupported_platform", "Platform is not supported yet.");
  }

  async function publishPost({ post_id, force = false }) {
    if(env.POSTPATH_PREPARE_ONLY==='1')throw mcpError('prepare_only','Dispatch disabled in prepare-only runtime.',403);
    const post = store.getPost(post_id);
    if (!post) throw mcpError("not_found", "Post not found.", 404);
    assertPublishable(post, force);

    if (Array.isArray(post.media) && post.media.length) {
      post.media_urls = post.media
        .map((id) => store.getAsset(id))
        .filter(Boolean)
        .map((asset) => asset.public_url || post.media_url)
        .filter(Boolean);
    }
    const publishView = {
      ...post,
      privacy_status: normalizePrivacyStatus(post.platform, post.privacy_status),
    };
    const validation = validateDraftForPublish(publishView);
    if (!validation.ok) {
      const error = mcpError("validation_failed", validation.errors.join(" "), 400);
      error.details = { errors: validation.errors, warnings: validation.warnings };
      throw error;
    }

    const connection = store.getConnection(post.profile_id, post.platform);
    if (!connection) throw mcpError("not_connected", `${post.platform} is not connected for this profile.`, 409);
    const secrets = store.readSecrets(post.profile_id, post.platform);
    if (!secrets) throw mcpError("not_connected", `${post.platform} secrets are missing. Reconnect.`, 409);

    if(post.operation==='facebook_feed')assertFeedGrant(post,connection,secrets,now());
    post.delivery_target = { profile_id: post.profile_id, platform: post.platform, account_id: accountIdentity(connection), account_label: connection.account_label || "Connected account" };
    post.status = "publishing";
    post.error = null;
    post.updated_at = new Date(now()).toISOString();
    store.savePost(post);

    const config = oauthConfig(env, oauth.redirectUri);
    try {
      const result = await dispatchPublish(publishView, connection, secrets, config);
      post.platform_post_id = result.platform_post_id || null;
      post.published_url = result.published_url || null;
      post.status = result.handoff ? "handed_off" : "published";
      post.error = null;
      post.updated_at = new Date(now()).toISOString();
      store.savePost(post);
      store.appendAudit({
        id: store.newId("aud"),
        at: post.updated_at,
        action: post.status,
        profile_id: post.profile_id,
        post_id: post.id,
        detail: result.note || post.published_url || post.platform_post_id,
      });
      return { post, result, warnings: validation.warnings };
    } catch (error) {
      post.status = "failed";
      // A transport/dispatch failure may happen after the platform accepted the request.
      // Never automatically replay it after restart or let an edit silently clear that uncertainty.
      post.delivery_uncertain = true;
      post.error = { code: error.code || "publish_failed", message: error.message || "Publish failed." };
      post.updated_at = new Date(now()).toISOString();
      store.savePost(post);
      throw error;
    }
  }

  async function publishDue({ profile_id, limit = 5 } = {}) {
    if(env.POSTPATH_PREPARE_ONLY==='1')throw mcpError('prepare_only','Dispatch and scheduling disabled in prepare-only runtime.',403);
    const due = store
      .listPosts({ profileId: profile_id, status: "scheduled" })
      .filter((post) => post.scheduled_at && Date.parse(post.scheduled_at) <= now())
      .slice(0, Math.max(1, Math.min(20, Number(limit) || 5)));
    const settled = await Promise.allSettled(due.map(async (post) => {
      // The desktop timer must honor the same owner review gate as the MCP tool.
      assertApprovedForAssistant(post);
      return publishPost({ post_id: post.id, force: true });
    }));
    const results = settled.map((item, index) => {
      if (item.status === "fulfilled") return item.value;
      return {
        post_id: due[index].id,
        error: { code: item.reason?.code || "publish_failed", message: item.reason?.message || "Publish failed." },
      };
    });
    return { count: results.length, results };
  }

  function saveImportedAsset({ filename, mime, bytes, source }) {
    const written = writeAssetFile(mediaRoot, filename, bytes);
    const asset = {
      id: store.newId("asset"),
      filename: written.name,
      mime,
      size: written.size,
      media_path: written.path,
      source: source || "upload",
      created_at: new Date(now()).toISOString(),
    };
    asset.public_url = `${baseUrl()}/media/assets/${asset.id}`;
    store.saveAsset(asset);
    return publicAsset(asset);
  }

  async function stageMedia({ filename, bytes_base64, mime }) {
    const bytes = Buffer.from(String(bytes_base64 || ""), "base64");
    if (!bytes.length || bytes.length > STAGE_MEDIA_MAX_BYTES) {
      throw mcpError("invalid_media", "stage_media accepts between 1 byte and 8 MB. Use create_upload_url or import_media for larger files.");
    }
    return { asset: saveImportedAsset({ filename: filename || "upload.bin", mime: mime || "application/octet-stream", bytes, source: "stage_media" }) };
  }

  async function createUploadUrl({ filename, mime, size }) {
    const cleanMime = assertMime(mime);
    const bytes = Number(size);
    if (!Number.isFinite(bytes) || bytes < 1 || bytes > UPLOAD_MAX_BYTES) {
      throw mcpError("invalid_media", "size must be between 1 byte and 100 MB.");
    }
    const assetId = store.newId("asset");
    const token = signUploadToken({ assetId, mime: cleanMime, size: bytes }, store.key);
    store.saveAsset({
      id: assetId,
      filename: safeMediaName(filename),
      mime: cleanMime,
      size: bytes,
      media_path: null,
      pending: true,
      created_at: new Date(now()).toISOString(),
    });
    return {
      asset_id: assetId,
      upload_url: `${baseUrl()}/media/upload/${encodeURIComponent(token)}`,
      method: "PUT",
      headers: { "content-type": cleanMime },
      expires_in: 900,
      max_bytes: UPLOAD_MAX_BYTES,
    };
  }

  async function completeUpload(token, req) {
    const { verifyUploadToken, writeUploadStream } = await import("./mediaAssets.js");
    const payload = verifyUploadToken(token, store.key);
    const pending = store.getAsset(payload.asset_id);
    if (!pending) throw mcpError("not_found", "Upload asset was not found.", 404);
    const written = await writeUploadStream(mediaRoot, pending.filename, req, payload.size);
    const asset = {
      ...pending,
      media_path: written.path,
      size: written.size,
      pending: false,
    };
    store.saveAsset(asset);
    return publicAsset(asset);
  }

  async function importMedia({ source }) {
    const raw = String(source || "").trim();
    if (!raw) throw mcpError("invalid_media", "source is required.");
    const existing = store.getAsset(raw);
    if (existing?.media_path) return { asset: publicAsset(existing) };
    const url = assertPublicHttpsUrl(raw);
    const downloaded = await downloadHttpsMedia(url, fetchImpl);
    const mime = downloaded.mime === "application/octet-stream" ? "image/jpeg" : downloaded.mime;
    return {
      asset: saveImportedAsset({
        filename: url.pathname.split("/").pop() || "import.bin",
        mime: assertMime(mime),
        bytes: downloaded.bytes,
        source: "import_media",
      }),
    };
  }

  async function connectSocials({ profile_id, network } = {}) {
    if (profile_id) requireProfile(profile_id);
    const id = store.newId("disc");
    store.saveDiscovery({
      id,
      profile_id: profile_id || null,
      network: network || null,
      page_only: network==='facebook',
      status: "pending",
      created_at: new Date(now()).toISOString(),
    });
    const connectUrl = `${baseUrl()}/connect/${id}`;
    return {
      discovery_id: id,
      connect_url: connectUrl,
      authorize_url: connectUrl,
      browser_opened: false,
      pin_required: pinRequired(env),
      message: `Open this connect link to sign in and map accounts: ${connectUrl}`,
    };
  }

  async function startDiscoveryOAuth(discoveryId, provider) {
    const discovery = store.getDiscovery(discoveryId);
    if (!discovery) throw mcpError("not_found", "Connect session not found.", 404);
    if((discovery.page_only||discovery.network==='facebook')&&provider!=='meta_page')throw mcpError('separate_consent','This owner request permits Facebook Page scopes only.',403);
    if(provider==='meta_page'&&!discovery.profile_id)throw mcpError('unknown_profile','Select an existing brand for Page-only consent.',400);
    if(discovery.status==='linked')throw mcpError('invalid_state','This account selection is already complete.',409);
    const profileId = discovery.profile_id || store.listProfiles()[0]?.id;
    if (!profileId) throw mcpError("unknown_profile", "Create a brand before connecting socials.");
    const started = await oauth.beginProvider(profileId, provider, [], {
      open: false,
      discovery: true,
      extraState: { discovery_id: discoveryId },
    });
    return started;
  }

  async function finishDiscovery({ state, code, config }) {
    const discovery = store.getDiscovery(state.discovery_id);
    if (!discovery) throw mcpError("not_found", "Connect session not found.", 404);
    if (state.provider === "meta" || state.provider === "meta_page") {
      const { userToken, expiresIn } = await exchangeMetaUserToken(code, config, fetchImpl);
      const pages = await listMetaPages(userToken, fetchImpl, {pageOnly:state.provider==='meta_page'});
      discovery.status = "discovered";
      discovery.network = "meta";
      discovery.consent_intent=state.provider==='meta_page'?'facebook_page':'legacy_meta';
      discovery.user_token_enc = null;
      discovery.expires_in = expiresIn;
      discovery.accounts = pages.map((page) => ({
        kind: "facebook_page",
        page_id: page.id,
        name: page.name,
        instagram_id: page.instagram_id || null,
        instagram_username: page.instagram_username || null,
        suggested_profile_id: normalizeProfileId(page.name) || discovery.profile_id,
      }));
      discovery.secrets_enc = encryptJson({ user_token: userToken, pages, expires_in: expiresIn }, "discovery", store.key);
      delete discovery.secrets_tmp;
      store.saveDiscovery(discovery);
    } else if (state.provider === "youtube") {
      const payload = await exchangeGoogleUserToken(code, config, fetchImpl);
      const channels = await listYouTubeChannels(payload.access_token, fetchImpl);
      discovery.status = "discovered";
      discovery.network = "youtube";
      discovery.accounts = channels.map((channel) => ({
        kind: "youtube_channel",
        channel_id: channel.channel_id,
        name: channel.title,
        suggested_profile_id: normalizeProfileId(channel.title) || discovery.profile_id,
      }));
      discovery.secrets_enc = encryptJson(
        {
          access_token: payload.access_token,
          refresh_token: payload.refresh_token,
          expires_in: payload.expires_in,
          channels,
        },
        "discovery",
        store.key,
      );
      store.saveDiscovery(discovery);
    } else {
      throw mcpError("invalid_provider", "Discovery currently supports Meta and YouTube.");
    }
    return {
      status: 302,
      location: `${baseUrl()}/connect/${discovery.id}`,
    };
  }

  async function refreshFacebookFeedGrant({profile_id,expected_page_id}) {
      requireProfile(profile_id);const connection=store.getConnection(profile_id,'facebook');
      if(!connection||connection.page_id!==expected_page_id)throw mcpError('wrong_page','Confirm the existing exact brand/Page mapping before consent/readback.',403);
      const secrets=store.readSecrets(profile_id,'facebook'),config=oauthConfig(env,oauth.redirectUri).meta;
      try{const grant=await readMetaFeedGrant({pageId:connection.page_id,userToken:secrets?.user_access_token,pageToken:secrets?.page_access_token,appId:config.appId,appSecret:config.appSecret,fetchImpl,now:now()});store.saveConnection({...connection,feed_grant:grant},secrets);return {profile_id,page_id:grant.page_id,grant,publication_verified:false};}
      catch{if(secrets)store.saveConnection({...connection,feed_grant:null},secrets);throw mcpError('meta_grant_unverified','Grant readback failed or consent is missing; Feed access revoked/unverified. No publication.',403);}
  }

  async function linkDiscoveredAccounts({ discovery_id, links }) {
    const discovery = store.getDiscovery(discovery_id);
    if (!discovery?.secrets_enc) throw mcpError("not_found", "No discovered accounts to link.", 404);
    const secretsTmp = decryptJson(discovery.secrets_enc, "discovery", store.key);
    const chosen = Array.isArray(links) ? links : [];
    if (!chosen.length) throw mcpError("invalid_request", "Select at least one account to link.");
    if (discovery.network === "meta") {
      const pages = secretsTmp.pages || [];
      if(discovery.consent_intent==='facebook_page'){
        const selected=chosen[0],page=pages.find(p=>p.id===selected?.page_id);
        if(chosen.length!==1||!page||selected.profile_id!==discovery.profile_id||selected.instagram||selected.facebook===false||!page.tasks?.includes('CREATE_CONTENT'))throw mcpError('wrong_page','Select one discovered owned Page with CREATE_CONTENT for this exact brand; no Instagram mapping.',403);
      }
      for (const link of chosen) {
        const page = pages.find((row) => row.id === link.page_id);
        if (!page) continue;
        const profileId = normalizeProfileId(link.profile_id || discovery.profile_id);
        if (!store.getProfile(profileId)) {
          brandWorkspace(store,profileId,true);
          store.upsertProfile({ id: profileId, name: link.brand_name || page.name });
        }
        const secrets = {
          page_access_token: page.access_token,
          user_access_token: secretsTmp.user_token,
          expires_at: new Date(now() + (Number(secretsTmp.expires_in || discovery.expires_in) || 3600) * 1000).toISOString(),
        };
        if (link.facebook !== false) {
          store.saveConnection(
            {
              profile_id: profileId,
              platform: "facebook",
              account_label: page.name,
              page_id: page.id,
              instagram_id: page.instagram_id || null,
            },
            secrets,
          );
        }
        if(link.facebook!==false){try{await refreshFacebookFeedGrant({profile_id:profileId,expected_page_id:page.id});}catch{/* Mapping remains visible, Feed grant stays unverified/revoked. */}}
        if (link.instagram && page.instagram_id) {
          store.saveConnection(
            {
              profile_id: profileId,
              platform: "instagram",
              account_label: page.instagram_username ? `@${page.instagram_username}` : page.instagram_id,
              instagram_id: page.instagram_id,
              page_id: page.id,
            },
            secrets,
          );
        }
      }
    }
    if (discovery.network === "youtube") {
      for (const link of chosen) {
        const channel = (secretsTmp.channels || []).find((row) => row.channel_id === link.channel_id);
        if (!channel) continue;
        const profileId = normalizeProfileId(link.profile_id || discovery.profile_id);
        if (!store.getProfile(profileId)){brandWorkspace(store,profileId,true);store.upsertProfile({ id: profileId, name: link.brand_name || channel.title });}
        store.saveConnection(
          {
            profile_id: profileId,
            platform: "youtube",
            account_label: channel.account_label,
            channel_id: channel.channel_id,
          },
          {
            access_token: secretsTmp.access_token,
            refresh_token: secretsTmp.refresh_token,
            expires_at: new Date(now() + (Number(secretsTmp.expires_in) || 3600) * 1000).toISOString(),
          },
        );
      }
    }
    discovery.status = "linked";
    delete discovery.secrets_enc;
    store.saveDiscovery(discovery);
    return { discovery_id, connections: store.listConnections(), profiles: store.listProfiles() };
  }

  return {
    store,
    oauth,
    publicStatus,
    upsertProfile,
    listAccounts,
    connectAccounts,
    connectBluesky,
    createDraft,
    growth: createGrowth(store,now),
    preparations: createPreparations(store,now),
    refreshFacebookFeedGrant,
    getFacebookFeedPreflight: ({profile_id,post_id}) => {requireProfile(profile_id);const p=store.getPost(post_id);if(!p||p.profile_id!==profile_id||p.operation!=='facebook_feed'){throw mcpError('not_found','Feed draft not in this brand.',404);}let eligible=false,reason='Exact approval required.';try{assertFeedGrant(p,store.getConnection(profile_id,'facebook'),store.readSecrets(profile_id,'facebook'),now());eligible=approvalIsValid(p)&&!p.delivery_uncertain&&['draft','scheduled'].includes(p.status);reason=eligible?'Local metadata/approval checks pass; actual provider authorization and release remain unverified.':'Exact approval/status reconciliation required.';}catch{reason='Missing/expired/revoked/mismatched grant or Page evidence.';}return {profile_id,post_id,page_id:p.expected_page_id,operation:'Page Feed TEXT/LINK',locally_eligible:eligible,live_verified:false,dispatch_ready:false,reason};},
    getReviewInbox: () => reviewInbox(store,now()),
    ownerApproveSelected: async ({items,confirmed}) => {
      if(confirmed!==true)throw mcpError("confirmation_required","Explicit owner confirmation is required.",400);
      if(!Array.isArray(items)||!items.length||items.length>100||items.some(i=>!i||typeof i.id!=="string"||!/^[a-f0-9]{64}$/.test(i.binding||"")))throw mcpError("invalid_request","Select 1-100 reviewed drafts.");
      const approved=[],skipped=[],seen=new Set();
      for(const item of items){
        const row=reviewInbox(store,now()).rows.find(r=>r.id===item.id);
        const reason=seen.has(item.id)?"Duplicate selection.":!row?"Item no longer needs review.":row.binding!==item.binding?"Revision, media, destination or time changed; review again.":!row.eligible?row.blockers.join(" "):null;
        seen.add(item.id);
        if(reason){skipped.push({id:item.id,reason});continue;}
        await ownerDecide({post_id:row.id,decision:"approve"});approved.push({id:row.id,revision:row.revision,sample_only:row.sample_only});
      }
      return {approved,skipped,...reviewInbox(store,now())};
    },
    createSampleReview: async () => {
      const id="postpath-sample",existing=store.getProfile(id);
      if(existing&&(existing.name!=="PostPath sample (never publishes)"||store.listConnections(id).length))throw mcpError("sample_conflict","Sample brand is in use; use an empty fixture workspace.",409);
      if(!existing){brandWorkspace(store,id,true);store.upsertProfile({id,name:"PostPath sample (never publishes)"});}
      const bundle=sourceBundle({profile_id:id,name:"sample.txt",text:"Sample launch update\nPractice reviewing this draft. It never connects an account or publishes.",channels:["x"]},{store,now:now()});
      const result=store.importSourceBundle(bundle.source,bundle.drafts.map(p=>({...p,sample_only:true})));
      if(result.posts.some(p=>!p.sample_only))throw mcpError("sample_conflict","Existing content is not a practice item.",409);
      return {source_id:result.source.id,...reviewInbox(store,now())};
    },
    getReviewQueue: async ({profile_id}) => { requireProfile(profile_id); return reviewQueueSnapshot(store,profile_id,now()); },
    listSourceClips: async ({ profile_id, source_id }) => {
      requireProfile(profile_id);
      return { assets: store.listSourceAssets(profile_id, source_id).map(asset => { try {readVerifiedClip(store,asset,{profile_id,source_id});return {...clipAssetView(asset),available:true};}catch{return {...clipAssetView(asset),available:false};} }) };
    },
    attachSourceClip: async ({profile_id,post_id,asset_id,sha256}) => {
      const post=store.getPost(post_id), asset=store.getAsset(asset_id);
      if(!post?.review_only || post.profile_id!==profile_id || post.platform!=="youtube") throw mcpError("invalid_media","Select a YouTube review draft in this brand; other video operations are not supported in this source slice.",404);
      readVerifiedClip(store,asset,{profile_id,source_id:post.source_id});
      if(asset.sha256!==sha256)throw mcpError("invalid_media","Clip checksum does not match selected revision.",409);
      const result=await updateDraft({post_id,media:[asset_id]});
      return {...result,asset:clipAssetView(asset)};
    },
    importSource: async (input) => {
      const { source, drafts } = sourceBundle(input, { store, now: now() });
      saveBrandVersion(store,source.profile_id,'Originals',Buffer.from(source.text),'txt');
      const result = store.importSourceBundle(source, drafts);for(const post of result.posts)saveWorkingDraft(store,post);
      return { ...result, posts: result.posts.map(post => ({ ...post, ...approvalFields(post) })) };
    },
    listSources: async ({ profile_id }) => { requireProfile(profile_id); return { sources: store.listSources(profile_id) }; },
    updateDraft,
    schedulePost,
    cancelScheduledPost,
    getPostStatus,
    requestApproval,
    ownerDecide,
    setTrustMode,
    listPendingApprovals,
    queueAccountAction,
    ownerDecideAccountAction,
    ownerApproveAll,
    getPostingPermissions,
    assertApprovedForAssistant,
    listPosts,
    publishPost,
    publishDue,
    stageMedia,
    createUploadUrl,
    completeUpload,
    importMedia,
    connectSocials,
    startDiscoveryOAuth,
    linkDiscoveredAccounts,
    getDiscoveryPublic(id) {
      const discovery = store.getDiscovery(id);
      if (!discovery) return null;
      const { secrets_enc, secrets_tmp, ...rest } = discovery;
      return rest;
    },
    approvalFields,
    statuses: POST_STATUSES,
  };
}
