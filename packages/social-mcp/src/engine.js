import { readFileSync, realpathSync } from "node:fs";
import { assertNetworkAvailable, linkedinConfigured, livePlatforms, pinterestConfigured, tiktokConfigured } from "./livePlatforms.js";
import { assertPlatformCanQueue, platformIsLive } from "./platformReadiness.js";
import { mcpError } from "./errors.js";
import { resolveSafeMediaPath } from "./mediaPath.js";
import { decryptJson, encryptJson } from "./crypto.js";
import { REFRESH_HOURS, metricStatuses, refreshPostMetrics } from "./analytics.js";
import { REJECT_REASONS } from "./brandMemory.js";
import { refreshChannelMetrics } from "./channelMetrics.js";
import { createAiStudio } from "./aiCredits.js";
import { createStore, normalizeProfileId, postAssetIds } from "./store.js";
import { createLiveStudio } from "./liveStudio.js";
import { createOAuthRuntime } from "./oauth/server.js";
import {
  defaultBoard,
  exchangeGoogleUserToken,
  exchangeLinkedInToken,
  exchangeMetaUserToken,
  exchangePinterestToken,
  exchangeTikTokToken,
  fetchLinkedInProfile,
  fetchPinterestAccount,
  keptBoard,
  listMetaPages,
  listPinterestBoards,
  listYouTubeChannels,
  oauthConfig,
} from "./oauth/providers.js";
import { accountActionHash, approvalAlreadySettled, approvalIsValid, approvalUrl, awaitsApproval, destinationMatches, draftContentHash, signApprovalToken } from "./approval.js";
import { defaultPrivacyStatus, normalizePrivacyStatus, privacyWasCoerced } from "./privacy.js";
import { ownerApprovalHint, pinRequired } from "./ownerAuth.js";
import { publicBase, socialRedirectUri } from "./publicUrl.js";
import { profileTrust, platformTrust, normalizeTrustMode } from "./trust.js";
import {
  YOUTUBE_APPROVAL_COPY,
  brandHasOnlyYoutube,
  youtubeApprovalIsValid,
} from "./youtubePolicy.js";
import {
  STAGE_MEDIA_MAX_BYTES,
  UPLOAD_MAX_BYTES,
  assertMime,
  assertMediaSignature,
  assertMediaSignatureFile,
  assertPublicHttpsUrl,
  downloadHttpsMedia,
  downloadHttpsMediaToFile,
  publicAsset,
  unlinkQuietly,
  withMediaImportSlot,
  safeMediaName,
  signUploadToken,
  sniffMediaMime,
  storedMediaName,
  signedMediaUrl,
  validateCarousel,
  writeAssetFile,
} from "./mediaAssets.js";
import { mkdirSync, renameSync } from "node:fs";
import { join } from "node:path";
import { publishYouTubeFromFile } from "./publish/youtube.js";
import { applyCoverFields } from "./videoCover.js";
import { DEFAULT_TIMEZONE, QUALITY_PLATFORMS, autoPolishDraft, isVideoPost, nextBestSlotIso, passesAutoPostGate, postFormat, qualityHoldReason, scoreDraft, scoreTiming } from "./qualityScorer.js";
import { findDuplicateWarning, spaceScheduledAt } from "./scheduleGuard.js";
import {
  brandCadenceRules,
  cadenceBlockReason,
  cadenceSiblings,
  conflictFingerprint,
  DEFAULT_ESCALATION_MINUTES,
  detectBrandQueueConflicts,
  nextOpenCadenceSlot,
  normalizeCadencePatch,
  planBrandRespace,
  publicCadenceSettings,
  workspaceQueueConflicts,
} from "./brandCadence.js";
import { assertWorkspaceDuplicate, brandReuseNotes, draftFixHints } from "./duplicateCheck.js";
import { resolveMusicMeta } from "./musicMeta.js";
import { applyInspection, inspectMediaFile, uploadWarnings } from "./mediaInspect.js";
import { autoFormatDraft, inspectPlatformCompliance } from "./platformCompliance.js";
import { findLiveMetaPost } from "./deliveryReconcile.js";
import { expiryWarningCopy, tokenExpiryState } from "./tokenExpiry.js";
import { cleanDraftedBy, cleanFeedbackNote, needsRevision, withRevisionFields } from "./revision.js";
import { listYouTubePlaylists } from "./youtubeMeta.js";
import { cadenceStatus as buildCadenceStatus } from "./cadenceTracker.js";
import { weeklyGoalsFromEngine } from "./weeklyGoals.js";
import { fillCadenceFromEvergreen, listEvergreenItems, recycleEvergreenItem, saveEvergreenItem } from "./evergreen.js";
import { importCsvAsReviewDrafts, previewCsvImport, SAMPLE_CSV } from "./csvImport.js";
import { googleRevokeTokenFromSecrets, revokeGoogleToken } from "./googleRevoke.js";
import { flagOn } from "./complianceFlags.js";
import {
  fetchTikTokUser,
  normalizeTikTokOptions,
  probeTikTokToken,
  publishTikTokVideo,
  queryCreatorInfo,
  tiktokDraftFields,
  tiktokSecrets,
} from "./publish/tiktok.js";
import { publishMetaReel } from "./publish/meta.js";
import { isRetryablePublishFailure } from "./publish/providerError.js";
import { linkedInSecrets, probeLinkedInToken, publishLinkedInPost } from "./publish/linkedin.js";
import { publishXPost } from "./publish/x.js";
import { publishThreadsPost } from "./publish/threads.js";
import { pinBoard, pinterestAccess, pinterestSecrets, probePinterestToken, publishPinterestPin } from "./publish/pinterest.js";
import { connectBlueskyAccount, publishBlueskyPost } from "./publish/bluesky.js";
import { publishGoogleBusinessPost } from "./publish/google_business.js";
import { publishRedditPost } from "./publish/reddit.js";
import { publishSnapchatScaffold, publishWhatsAppScaffold } from "./publish/restricted.js";
import { DRAFT_FIELD_LIMITS, YOUTUBE_TITLE_COPY, captionLimit, descriptionLimit, linkedInAttachmentError, pinterestAttachmentError, tiktokAttachmentError, validateDraftForPublish } from "./publish/validate.js";
import { ONE_BRAND_LOGINS, PLATFORM_LABELS } from "./platforms.js";
import { hasTitle, postedText, textLimit } from "./postView.js";
import { dropBrandLogo } from "./brandLogo.js";
import { dropPostThumbnail } from "./postThumbnail.js";
import { assertProfileAllowed, getLicenseState } from "./license.js";
import { classifyAuthFailure, probeMetaConnection, probeYouTubeToken, summarizeVerifyResults } from "./accountHealth.js";
import { workspaceActivitySummary } from "./notifications.js";
import { assertBrandLimit, canUseCommandCenter } from "./billing.js";
import { publishingPausedForPayment } from "./pastDue.js";
import { buildCommandCenterBrief } from "./commandCenter.js";
import {
  APPROVAL_REMOVED_STATUS,
  PAYMENT_HOLD_COPY,
  SAFE_MODE_BANNER,
  assertHostedCallbackOrLocal,
  approvalRemovedState,
  assertNoDuplicate,
  assertOneAccountOneBrand,
  contentMediaHash,
  deliveryUncertainCopy,
  discoveredAccountRows,
  matchConnectedAccounts,
  holdCopy,
  isAmbiguousPublishFailure,
  nextValidSlot,
  onboardingView,
  practiceCaption,
  reconnectActionCopy,
  resolveIdempotency,
  translateProviderError,
  unresolvedReconnectRows,
  wasRejected,
} from "./p0/index.js";

/** Longer than any send takes: a large YouTube upload is the slowest. */
const STALE_PUBLISHING_MS = 15 * 60 * 1000;

/** Waits before each new try when a network is busy or briefly down. After the last one the post is marked failed. */
const PUBLISH_RETRY_MS = [2, 10, 30].map((minutes) => minutes * 60 * 1000);

const MAX_LISTED_BOARDS = 200;

const OWNER_REFRESH_COOLDOWN_MS = 10 * 60 * 1000;
const OWNER_REFRESH_POST_MS = 60 * 60 * 1000;

const POST_STATUSES = ["draft", "scheduled", "publishing", "published", "handed_off", "failed", "on_hold", "delivery_uncertain"];

function optionalMediaPath(value, mediaRoot) {
  if (value === undefined || value === null || value === "") return null;
  return resolveSafeMediaPath(String(value), mediaRoot);
}

function optionalLinkUrl(platform, value) {
  const text = String(value ?? "").trim();
  if (!text) return null;
  if (!ONE_BRAND_LOGINS[platform]) throw mcpError("invalid_link", "This network takes no separate link. Put it in the caption instead.");
  let url;
  try {
    url = new URL(text);
  } catch {
    url = null;
  }
  if (!url || !["http:", "https:"].includes(url.protocol) || url.username || url.password || url.href.length > DRAFT_FIELD_LIMITS.link_url) {
    throw mcpError("invalid_link", "The link must be a full web address, for example https://example.com/article.");
  }
  return url.href;
}

function optionalAltText(platform, value) {
  const text = String(value ?? "").replace(/\s+/g, " ").trim().slice(0, DRAFT_FIELD_LIMITS.alt_text);
  if (text && platform !== "pinterest") throw mcpError("invalid_alt_text", "alt_text is only for Pinterest Pins. Leave it out for this network.");
  return text || null;
}

function assertDraftAttachments(post) {
  const problem = { linkedin: linkedInAttachmentError, pinterest: pinterestAttachmentError, tiktok: tiktokAttachmentError }[post.platform]?.(post);
  if (problem) throw mcpError("invalid_attachment", problem);
}

/** The account a post is approved for. `person_urn` and `pinterest_user_id` appear only for their network, so other networks' approvals keep their hash. */
function destinationOf(post, connection) {
  if (!connection) return null;
  return {
    platform: post.platform,
    page_id: connection.page_id || null,
    instagram_id: connection.instagram_id || null,
    channel_id: connection.channel_id || null,
    ...(connection.person_urn ? { person_urn: connection.person_urn } : {}),
    ...(connection.pinterest_user_id ? { pinterest_user_id: connection.pinterest_user_id } : {}),
    ...(connection.open_id ? { open_id: connection.open_id } : {}),
  };
}

function inferDraftMediaType(input) {
  if (input.media_content_type) return String(input.media_content_type).slice(0, 80);
  const source = String(input.media_url || input.media_path || "");
  if (/\.jpe?g(?:$|\?)/i.test(source)) return "image/jpeg";
  if (/\.png(?:$|\?)/i.test(source)) return "image/png";
  if (/\.webp(?:$|\?)/i.test(source)) return "image/webp";
  if (/\.gif(?:$|\?)/i.test(source)) return "image/gif";
  if (/\.mp4(?:$|\?)/i.test(source) || /\.m4v(?:$|\?)/i.test(source)) return "video/mp4";
  if (/\.mov(?:$|\?)/i.test(source)) return "video/quicktime";
  if (/\.webm(?:$|\?)/i.test(source)) return "video/webm";
  if (source) return "";
  return "video/mp4";
}

export function createEngine({
  home,
  env = process.env,
  fetchImpl = fetch,
  lookupImpl,
  now = () => Date.now(),
  tenantId = "owner",
  stateKey,
  getBillingPolicy,
  getCommandCenterPolicy,
  bindOAuthIdentity,
  releaseOAuthIdentities,
  getTrialState,
  publishGuard,
} = {}) {
  const store = createStore({ home, env, now, getBillingPolicy, tenantId });
  const mediaRoot = store.homePaths.mediaDir;
  let billingPolicy = getBillingPolicy;
  let trialState = getTrialState;
  let commandCenterPolicy = getCommandCenterPolicy;
  function currentAiPlan() {
    if (typeof billingPolicy === "function") return billingPolicy()?.plan || "free";
    if (typeof trialState === "function") return trialState()?.plan || "free";
    return env.POSTPATH_TIER || env.POSTPATH_PLAN || "free";
  }
  function bindBilling(hooks = {}) {
    if (typeof hooks.getBillingPolicy === "function") billingPolicy = hooks.getBillingPolicy;
    if (typeof hooks.getTrialState === "function") trialState = hooks.getTrialState;
    if (typeof hooks.getCommandCenterPolicy === "function") commandCenterPolicy = hooks.getCommandCenterPolicy;
    store.bindBillingPolicy(billingPolicy);
  }
  const inFlight = publishGuard || new Set();
  const sending = new Set();
  const decideLocks = new Map();

  async function withPostDecisionLock(id, fn) {
    const previous = decideLocks.get(id) || Promise.resolve();
    let release = () => {};
    const current = previous.catch(() => {}).then(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    decideLocks.set(id, current);
    await previous.catch(() => {});
    try {
      return await fn();
    } finally {
      release();
      if (decideLocks.get(id) === current) decideLocks.delete(id);
    }
  }

  const oauth = createOAuthRuntime({
    store,
    env,
    fetchImpl,
    tenantId,
    stateKey: stateKey || store.key,
    onDiscovery: (payload) => finishDiscovery(payload),
    bindOAuthIdentity,
  });

  function requireProfile(profileId) {
    const profile = store.getProfile(profileId);
    if (!profile) throw mcpError("unknown_profile", "Unknown profile. Call upsert_profile first.");
    return profile;
  }

  function requireWritableProfile(profileId) {
    const profile = requireProfile(profileId);
    store.assertProfileWritable(profile.id);
    return profile;
  }

  async function googleAccountId(accessToken) {
    try {
      const response = await fetchImpl("https://www.googleapis.com/oauth2/v2/userinfo", {
        headers: { authorization: `Bearer ${accessToken}` },
      });
      const payload = JSON.parse(await response.text());
      return String(payload?.sub || payload?.id || "");
    } catch {
      return "";
    }
  }

  function deskPort() {
    const port = Number(env.SOCIAL_MCP_DESK_PORT);
    return Number.isInteger(port) && port > 0 ? port : 47830;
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
      tenant_id: tenantId,
      profiles: store.listProfiles(),
      connections: store.listConnections().map((row) => decorateConnection(row)),
      oauth_redirect_uri: oauth.redirectUri || socialRedirectUri(env),
      public_base_url: baseUrl(),
      mcp_url: `${baseUrl()}/mcp`,
      pin_required: pinRequired(env),
      platforms: livePlatforms(env),
      trial: typeof trialState === "function" ? trialState() : null,
      notices: store.listNotices(),
      onboarding: deskOnboarding(),
      command_center: commandCenterStatus(),
      ...workspaceActivitySummary({ store, listPendingApprovals, now }),
      cadence_conflicts: escalatedCadenceAlerts(),
    };
  }

  function commandCenterEntitled() {
    return canUseCommandCenter(typeof commandCenterPolicy === "function" ? commandCenterPolicy() : null, tenantId);
  }

  function commandCenterStatus() {
    const entitled = commandCenterEntitled();
    return { entitled, attention_count: entitled ? buildCommandCenterBrief(self).attention_total : null };
  }

  function providerForPlatform(platform) {
    if (platform === "youtube" || platform === "google_business") return "youtube";
    if (platform === "facebook" || platform === "instagram" || platform === "threads") return "meta";
    return platform;
  }

  /** One Meta or Google login covers many brands. A LinkedIn or Pinterest login is one account, for one brand. */
  function reconnectKey(network, profileId) {
    return ONE_BRAND_LOGINS[network] ? `${network}:${profileId}` : network;
  }

  function ensureReconnectDiscovery(platform, profileId) {
    const provider = providerForPlatform(platform);
    const network = provider === "youtube" || ONE_BRAND_LOGINS[provider] ? provider : "meta";
    const stateKey = reconnectKey(provider, profileId);
    const existing = store.getReconnectState(stateKey);
    if (existing?.discovery_id && store.getDiscovery(existing.discovery_id)) {
      return `${baseUrl()}/connect/${existing.discovery_id}?reconnect=1`;
    }
    const id = store.newId("disc");
    store.saveDiscovery({
      id,
      profile_id: profileId || null,
      network,
      status: "pending",
      reconnect: true,
      created_at: new Date(now()).toISOString(),
    });
    store.saveReconnectState(stateKey, { discovery_id: id, at: new Date(now()).toISOString() });
    return `${baseUrl()}/connect/${id}?reconnect=1`;
  }

  function connectionStatusLabel(connection, needs) {
    if (needs) return "Needs Reconnect";
    if (!connection.status || connection.status === "connected") return "Connected";
    return connection.status;
  }

  function decorateConnection(connection) {
    if (!connection) return connection;
    const expiry = tokenExpiryState(store.readSecrets(connection.profile_id, connection.platform), { now: now() });
    const expired = expiry.token_expired;
    const needs = (connection.status && connection.status !== "connected") || expired;
    const label = PLATFORM_LABELS[connection.platform] || connection.platform;
    return {
      ...connection,
      status: expired && (!connection.status || connection.status === "connected") ? "needs_reconnect" : connection.status,
      status_label: connectionStatusLabel({ ...connection, status: needs ? "needs_reconnect" : connection.status }, needs),
      reconnect_url: needs || expiry.token_expiring ? ensureReconnectDiscovery(connection.platform, connection.profile_id) : null,
      reconnect_action: needs ? reconnectActionCopy(connection.platform) : null,
      token_expires_at: expiry.token_expires_at,
      token_expiring: expiry.token_expiring,
      token_expired: expiry.token_expired,
      expiry_warning: expiryWarningCopy(label, expiry),
    };
  }

  function holdPostsForReconnect(profileId, platform) {
    const held = [];
    for (const post of store.listPosts({ profileId, status: "scheduled" })) {
      if (post.platform !== platform) continue;
      post.status = "on_hold";
      post.hold_reason = holdCopy(platform);
      post.updated_at = new Date(now()).toISOString();
      store.savePost(post);
      held.push(post);
    }
    return held;
  }

  function notifyReconnectOnce(profileId, platform) {
    store.addNotice({
      kind: "needs_reconnect",
      profile_id: profileId,
      platform,
      dedupe_key: `reconnect:${profileId}:${platform}`,
      message: `${reconnectActionCopy(platform)} so scheduled posts can go out.`,
    });
  }

  function deskOnboarding() {
    const pending = store.listPosts({ status: "draft" }).find((post) => !post.sample_only);
    return onboardingView({
      onboarding: store.getOnboarding(),
      profiles: store.listProfiles(),
      connections: store.listConnections(),
      mcpUrl: `${baseUrl()}/mcp`,
      pendingDraft: pending || null,
      posts: store.listPosts(),
    });
  }

  async function upsertProfile(input) {
    if (typeof billingPolicy === "function") store.applyReadOnlyOverflow();
    const profiles = store.listProfiles();
    const existing = store.getProfile(normalizeProfileId(input?.id));
    if (!existing) {
      const license = getLicenseState(env);
      assertProfileAllowed(profiles.length + 1, license);
      assertBrandLimit(profiles.length + 1, env);
      store.assertBrandSlotAvailable();
    }
    const profile = store.upsertProfile(input);
    store.appendAudit({
      id: store.newId("aud"),
      at: new Date(now()).toISOString(),
      action: "profile_upserted",
      profile_id: profile.id,
    });
    return { profile };
  }

  /** A Pinterest account can hold thousands of boards, so they are listed only when one brand is asked for. */
  function listedBoards({ profile_id, platform }, named) {
    if (platform !== "pinterest") return {};
    const boards = store.getConnection(profile_id, platform)?.boards || [];
    return { boards_total: boards.length, ...(named ? { boards: boards.slice(0, MAX_LISTED_BOARDS) } : {}) };
  }

  async function listAccounts(profileId) {
    if (profileId) requireProfile(profileId);
    return {
      tenant_id: tenantId,
      profiles: store
        .listProfiles()
        .map((profile) => (profileId && profile.id !== profileId ? profile : { ...profile, brand_brief: brandBrief(profile) })),
      connections: store.listConnections(profileId).map((row) => ({ ...decorateConnection(row), ...listedBoards(row, Boolean(profileId)) })),
    };
  }

  function markAuthFailure(profileId, platform, error) {
    const classified = classifyAuthFailure({ platform, error, payload: error?.payload, status: error?.statusCode });
    if (!classified) return null;
    const marked = store.markConnectionStatus(profileId, platform, classified);
    notifyReconnectOnce(profileId, platform);
    holdPostsForReconnect(profileId, platform);
    return marked;
  }

  async function checkAccountHealth({ profile_id, platform, skip_youtube = false, signal } = {}) {
    const connections = store
      .listConnections(profile_id)
      .filter((row) => !platform || row.platform === platform)
      .filter((row) => !skip_youtube || row.platform !== "youtube");
    const results = [];
    const timedFetch = (url, opts = {}) => {
      if (!signal) return fetchImpl(url, opts);
      if (!opts.signal) return fetchImpl(url, { ...opts, signal });
      const controller = new AbortController();
      const abort = () => controller.abort();
      if (signal.aborted || opts.signal.aborted) controller.abort();
      else {
        signal.addEventListener("abort", abort, { once: true });
        opts.signal.addEventListener("abort", abort, { once: true });
      }
      return Promise.resolve(fetchImpl(url, { ...opts, signal: controller.signal })).finally(() => {
        signal.removeEventListener?.("abort", abort);
        opts.signal.removeEventListener?.("abort", abort);
      });
    };
    for (const connection of connections) {
      if (signal?.aborted) break;
      const secrets = store.readSecrets(connection.profile_id, connection.platform);
      let probe = { ok: true, status: connection.status || "connected", reason: connection.status_reason || null };
      if (connection.platform === "facebook" || connection.platform === "instagram") {
        probe = await probeMetaConnection({
          platform: connection.platform,
          token: secrets?.page_access_token,
          pageId: connection.page_id,
          instagramId: connection.instagram_id,
          fetchImpl: timedFetch,
        });
      } else if (connection.platform === "youtube") {
        probe = await probeYouTubeToken({ secrets, oauth: oauthConfig(env, oauth.redirectUri).google, fetchImpl: timedFetch, now: now() });
        if (probe.ok && probe.secrets?.access_token && probe.secrets.access_token !== secrets?.access_token) {
          store.updateSecrets(connection.profile_id, "youtube", probe.secrets);
        }
      } else if (connection.platform === "linkedin") {
        probe = await probeLinkedInToken({
          secrets,
          oauth: oauthConfig(env, oauth.redirectUri).linkedin,
          fetchImpl: timedFetch,
          now: now(),
          onSecrets: (next) => store.updateSecrets(connection.profile_id, "linkedin", next),
        });
      } else if (connection.platform === "pinterest") {
        probe = await probePinterestToken({
          secrets,
          oauth: oauthConfig(env, oauth.redirectUri).pinterest,
          fetchImpl: timedFetch,
          now: now(),
          onSecrets: (next) => store.updateSecrets(connection.profile_id, "pinterest", next),
        });
      } else if (connection.platform === "tiktok") {
        probe = await probeTikTokToken({
          secrets,
          oauth: oauthConfig(env, oauth.redirectUri).tiktok,
          fetchImpl: timedFetch,
          now: now(),
          onSecrets: (next) => store.updateSecrets(connection.profile_id, "tiktok", next),
        });
      }
      const stamp = new Date(now()).toISOString();
      if (!probe.ok && !probe.transient) {
        store.markConnectionStatus(connection.profile_id, connection.platform, {
          status: probe.status || "needs_reconnect",
          reason: probe.reason,
          provider_code: probe.provider_code,
        });
        store.updateConnectionVerify(connection.profile_id, connection.platform, {
          last_verified_at: stamp,
          last_verify_error: probe.last_verify_error || probe.reason,
          last_verify_warning: null,
        });
        notifyReconnectOnce(connection.profile_id, connection.platform);
        holdPostsForReconnect(connection.profile_id, connection.platform);
      } else if (probe.transient) {
        store.updateConnectionVerify(connection.profile_id, connection.platform, {
          last_verify_warning: probe.last_verify_warning || probe.reason || "This account could not be checked just now.",
        });
      } else if (probe.ok) {
        if (connection.status && connection.status !== "connected") {
          store.markConnectionStatus(connection.profile_id, connection.platform, {
            status: "connected",
            reason: null,
          });
        }
        store.updateConnectionVerify(connection.profile_id, connection.platform, {
          last_verified_at: stamp,
          last_verify_error: null,
          last_verify_warning: null,
        });
      }
      results.push({
        profile_id: connection.profile_id,
        platform: connection.platform,
        ...decorateConnection(store.listConnections(connection.profile_id).find((row) => row.platform === connection.platform) || connection),
      });
    }
    return { tenant_id: tenantId, connections: results, ...summarizeVerifyResults(results) };
  }

  async function verifyLiveConnections(input = {}) {
    return checkAccountHealth(input);
  }

  async function connectAccounts(profileId, options) {
    requireProfile(profileId);
    assertHostedCallbackOrLocal(env);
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

  /** A time the assistant proposes before approval. Without an offset it would silently be read as UTC. */
  function proposedTime(value) {
    if (value === undefined || value === null || value === "") return null;
    const text = String(value).trim();
    const when = Date.parse(text);
    if (!Number.isFinite(when) || !/T.*(?:Z|[+-]\d{2}:?\d{2})$/i.test(text)) {
      throw mcpError("invalid_schedule", "scheduled_at must be an ISO time with a UTC offset, for example 2027-01-15T09:00:00-05:00.");
    }
    if (when < now() - 30_000) throw mcpError("invalid_schedule", "scheduled_at must be in the future.");
    return new Date(when).toISOString();
  }

  /** Asks Pinterest for this brand's boards again. The default board stays while the account still has it. */
  async function readBoards(profileId) {
    const connection = store.getConnection(profileId, "pinterest");
    if (!connection) throw mcpError("not_connected", "Connect Pinterest for this brand first.", 409);
    const config = oauthConfig(env, oauth.redirectUri);
    let boards;
    try {
      const { access_token } = await pinterestAccess({
        secrets: store.readSecrets(profileId, "pinterest"),
        oauth: config.pinterest,
        fetchImpl,
        now: now(),
        onSecrets: (next) => store.updateSecrets(profileId, "pinterest", next),
      });
      boards = await listPinterestBoards(access_token, config, fetchImpl);
    } catch (error) {
      markAuthFailure(profileId, "pinterest", error);
      throw error.statusCode ? error : mcpError("pinterest_unavailable", "Pinterest could not be reached. Try again in a few minutes.", 502);
    }
    const current = store.getConnection(profileId, "pinterest");
    if (current?.pinterest_user_id !== connection.pinterest_user_id) throw mcpError("post_changed", "The Pinterest account changed meanwhile. Try again.", 409);
    store.saveBoards(profileId, { boards, ...defaultBoard(boards, current.board_id) });
    return boards;
  }

  /** A board of the account this brand has connected. One made on Pinterest after connecting is looked up once. */
  async function ownBoard(profileId, boardId) {
    const id = String(boardId);
    const find = (boards) => (boards || []).find((row) => row.id === id);
    let board = find(store.getConnection(profileId, "pinterest")?.boards);
    if (!board && /^\d{1,40}$/.test(id)) board = find(await readBoards(profileId));
    if (!board) throw mcpError("invalid_board", "That board is not on this brand's Pinterest account.", 400);
    return { board_id: board.id, board_name: board.name };
  }

  /** The board a draft names, or else the brand's default. It is saved on the draft, so the owner approves the board too. */
  async function draftBoard(platform, profileId, boardId) {
    const wanted = String(boardId ?? "").trim();
    if (platform !== "pinterest") {
      if (wanted) throw mcpError("invalid_board", "board_id is only for Pinterest Pins.");
      return {};
    }
    if (wanted) return ownBoard(profileId, wanted);
    const { board_id = null, board_name = null } = store.getConnection(profileId, "pinterest") || {};
    return { board_id, board_name };
  }

  /** Waiting Pins with no board, or one this account does not have, move to the default board. An approved one needs a new approval. */
  async function moveStrandedPins(profileId) {
    const connection = store.getConnection(profileId, "pinterest");
    if (!connection?.board_id || store.getProfile(profileId)?.read_only) return;
    for (const post of store.listPosts({ profileId })) {
      if (post.platform !== "pinterest" || post.sample_only || wasRejected(post) || inFlight.has(post.id)) continue;
      if (!["draft", "scheduled", "failed", "on_hold"].includes(post.status) || connection.boards.some((row) => row.id === post.board_id)) continue;
      const later = Date.parse(post.scheduled_at || "") > now();
      await updateDraft({ post_id: post.id, board_id: connection.board_id, ...(later ? { scheduled_at: post.scheduled_at } : {}) });
    }
  }

  /** Owner page only. No MCP tool reaches this. Without `board_id` it only reads the boards from Pinterest again. */
  async function setPinterestBoard({ profile_id, board_id }) {
    requireWritableProfile(profile_id);
    if (board_id) {
      const board = await ownBoard(profile_id, board_id);
      store.saveBoards(profile_id, { boards: store.getConnection(profile_id, "pinterest").boards, ...board });
      store.appendAudit({ id: store.newId("aud"), at: new Date(now()).toISOString(), action: "pinterest_board_set", profile_id, platform: "pinterest", detail: board.board_name });
    } else {
      await readBoards(profile_id);
    }
    await moveStrandedPins(profile_id);
    return { connection: store.listConnections(profile_id).find((row) => row.platform === "pinterest") };
  }

  async function createDraft(input) {
    const proposedAt = proposedTime(input.scheduled_at);
    const profile = requireWritableProfile(input.profile_id);
    const platform = String(input.platform || "");
    const available = livePlatforms(env);
    if (!available.includes(platform)) {
      throw mcpError("invalid_platform", `PostPath can draft for ${available.join(", ")} today. More networks are coming.`);
    }
    assertPlatformCanQueue(platform, env, "create");
    const board = await draftBoard(platform, profile.id, input.board_id);
    const altText = optionalAltText(platform, input.alt_text);
    const stamp = new Date(now()).toISOString();
    const post = {
      id: store.newId("post"),
      profile_id: profile.id,
      platform,
      status: "draft",
      title: String(input.title || "").slice(0, 100),
      description: String(input.description || "").slice(0, descriptionLimit(platform)),
      caption: String(input.caption || input.description || "").slice(0, captionLimit(platform)),
      tags: Array.isArray(input.tags) ? input.tags.map((tag) => String(tag).slice(0, 40)).slice(0, 30) : [],
      privacy_status: normalizePrivacyStatus(platform, input.privacy_status || defaultPrivacyStatus(platform)),
      made_with_ai: flagOn(input.made_with_ai),
      made_for_kids: platform === "youtube" ? flagOn(input.made_for_kids) : false,
      media_path: optionalMediaPath(input.media_path, mediaRoot),
      media_url: input.media_url ? String(input.media_url).slice(0, 2000) : null,
      media_content_type: inferDraftMediaType(input),
      media: [],
      scheduled_at: proposedAt,
      // Bound, so the owner approves the time together with the words and media.
      ...(proposedAt ? { schedule_bound: true } : {}),
      published_url: null,
      platform_post_id: null,
      error: null,
      approval: null,
      sample_only: Boolean(input.sample_only),
      drafted_by: cleanDraftedBy(input.drafted_by) || { source: "unknown" },
      created_at: stamp,
      updated_at: stamp,
      ...resolveMusicMeta(input, { store, mediaPath: input.media_path }),
    };
    const linkUrl = optionalLinkUrl(platform, input.link_url);
    if (linkUrl) post.link_url = linkUrl;
    if (altText) post.alt_text = altText;
    Object.assign(post, board);
    applyMediaList(post, input.media);
    Object.assign(post, resolveMusicMeta({ ...input, media: post.media }, { store, mediaPath: post.media_path }));
    applyCoverFields(post, input, { store });
    const spaced = applyScheduleGuard(post, proposedAt);
    if (spaced.scheduled_at) post.schedule_bound = true;
    refreshQuality(post);
    assertDraftAttachments(post);
    post.content_hash = draftContentHash(post);
    post.media_hash = contentMediaHash(post);
    const autoKey = `${profile.id}:${post.content_hash}:${post.media_hash}`;
    const requestHash = proposedAt ? `${post.media_hash}:${proposedAt}` : post.media_hash;
    if (input.idempotency_key) {
      const idem = resolveIdempotency({
        store,
        key: input.idempotency_key,
        postInput: input,
        contentHash: requestHash,
      });
      if (idem.hit && idem.post) {
        return { post: idem.post, ...approvalFields(idem.post), deduped: true };
      }
    }
    if (!post.sample_only) {
      assertWorkspaceDuplicate({
        posts: store.listPosts({ profileId: profile.id }),
        post,
        now: now(),
        store,
        allowDuplicate: Boolean(input.allow_duplicate),
      });
    }
    const duplicateWarning = applyDuplicateWarning(post);
    store.savePost(post, { create: true });
    store.saveIdempotency(input.idempotency_key || autoKey, { post_id: post.id, content_hash: requestHash });
    if (!post.sample_only) {
      const onboarding = store.getOnboarding();
      if (onboarding.mapping_saved_at) {
        store.saveOnboarding({ first_draft: { status: "received", post_id: post.id } });
      }
    }
    store.appendAudit({
      id: store.newId("aud"),
      at: stamp,
      action: "draft_created",
      profile_id: profile.id,
      post_id: post.id,
      platform,
    });
    const coerced = privacyWasCoerced(platform, input.privacy_status);
    const hints = post.sample_only ? [] : store.brandMemory.draftHints(post);
    const compliance = post.sample_only ? { compliance_issues: [], fix_hints: [] } : complianceFor(post);
    const mediaNotes = post.sample_only ? [] : mediaWarningsFor(post);
    const fixes = post.sample_only ? [] : [...new Set([...fixHintsFor(post), ...compliance.fix_hints, ...mediaNotes])];
    return {
      post,
      ...approvalFields(post),
      ...(hints.length ? { brand_hints: hints } : {}),
      ...(fixes.length ? { fix_hints: fixes } : {}),
      ...(compliance.compliance_issues.length ? { compliance_issues: compliance.compliance_issues } : {}),
      ...(mediaNotes.length ? { media_warnings: mediaNotes } : {}),
      ...(lacksTitle(post) && !post.sample_only ? { title_note: "YouTube videos need a title. Add one with update_draft before the owner reviews this." } : {}),
      ...(post.scheduled_at ? { schedule_note: `Proposed for ${post.scheduled_at}. Nothing is scheduled until the owner approves it.` } : {}),
      ...(spaced.schedule_adjusted ? { schedule_adjusted: spaced.schedule_adjusted } : {}),
      ...(duplicateWarning ? { duplicate_warning: duplicateWarning } : {}),
      ...(platform === "pinterest" && !post.board_id && !post.sample_only ? { board_note: "This brand has no default Pinterest board yet. Set board_id with update_draft, or ask the owner to choose a board under Socials, before this can be approved." } : {}),
      visibility: platform === "youtube" ? post.privacy_status : "public",
      ...(platform === "youtube" && post.privacy_status === "private"
        ? { privacy_note: "This YouTube video is Private until you choose Unlisted or Public." }
        : {}),
      quality_score: post.quality_score,
      ...(platform === "youtube" ? { youtube_score: post.quality_score, thumbnail_score: post.thumbnail_score } : post.thumbnail_score ? { thumbnail_score: post.thumbnail_score } : {}),
      ...(post.quality_floor ? { quality_floor: post.quality_floor } : {}),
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
      return asset;
    });
    for (const asset of assets) {
      if (asset.pending || !asset.media_path) throw mcpError("invalid_media", "That upload is not ready yet. Wait for it to finish, then save.");
    }
    validateCarousel(post.platform, assets);
    post.media = assets.map((asset) => asset.id);
    if (assets[0]) {
      post.media_path = assets[0].media_path;
      post.media_content_type = assets[0].mime;
      if (assets[0].public_url) post.media_url = refreshAssetPublicUrl(assets[0]) || assets[0].public_url;
      if (assets[0].audio_fingerprint && !post.audio_fingerprint) post.audio_fingerprint = assets[0].audio_fingerprint;
      if (assets[0].duration_sec && !post.video_duration_ms) post.video_duration_ms = Math.round(Number(assets[0].duration_sec) * 1000);
    } else {
      post.media_path = null;
      post.media_url = null;
      post.media_content_type = null;
    }
  }

  function assetsForPost(post) {
    return (post?.media || []).map((id) => store.getAsset(id)).filter(Boolean);
  }

  function inspectSavedAsset(asset, { profileId } = {}) {
    if (!asset?.media_path) return asset;
    applyInspection(asset, inspectMediaFile(asset.media_path, asset.mime));
    if (profileId) asset.profile_id = profileId;
    asset.warnings = uploadWarnings({
      asset,
      assets: store.listAssets(),
      posts: store.listPosts(),
      profileId: profileId || asset.profile_id || "",
      now: now(),
    });
    store.saveAsset(asset);
    return asset;
  }

  function complianceFor(post) {
    return inspectPlatformCompliance(post, { assets: assetsForPost(post) });
  }

  function mediaWarningsFor(post) {
    const notes = [];
    for (const asset of assetsForPost(post)) {
      notes.push(
        ...uploadWarnings({
          asset,
          assets: store.listAssets(),
          posts: store.listPosts(),
          profileId: post.profile_id,
          now: now(),
        }),
      );
    }
    return [...new Set(notes)];
  }

  async function updateDraft(input) {
    const target = input.board_id === undefined ? null : store.getPost(input.post_id);
    const board = target ? await draftBoard(target.platform, target.profile_id, input.board_id) : {};
    // Read after the board lookup, which can take a moment, so nothing saved meanwhile is overwritten.
    const post = store.getPost(input.post_id);
    if (!post) throw mcpError("not_found", "Post not found.", 404);
    if (post.sample_only) throw mcpError("sample_only", "This is a Practice post. It stays on this desk and cannot be scheduled or published.", 409);
    store.assertProfileWritable(post.profile_id);
    if (!["draft", "scheduled", "failed", "on_hold"].includes(post.status)) {
      throw mcpError("invalid_status", "Only draft, scheduled, or failed posts can be edited.", 409);
    }
    const before = { ...post, media: Array.isArray(post.media) ? [...post.media] : post.media };
    const proposedAt = proposedTime(input.scheduled_at);
    if (proposedAt) assertPlatformCanQueue(post.platform, env, "schedule");
    const wasApproved = approvalIsValid(post);
    const changes = { ...input, ...(input.scheduled_at === undefined ? {} : { scheduled_at: proposedAt }), board };
    // Tried on a copy first, so a refused change leaves the saved draft and its approval alone.
    const trial = { ...post };
    applyDraftInput(trial, changes);
    assertDraftAttachments(trial);
    if (!post.sample_only) {
      assertWorkspaceDuplicate({
        posts: store.listPosts({ profileId: post.profile_id }),
        post: trial,
        now: now(),
        store,
        allowDuplicate: Boolean(input.allow_duplicate),
      });
    }
    if (wasApproved) post.approved_snapshot = snapshotApprovedPost(post);
    applyDraftInput(post, changes);
    applyCoverFields(post, changes, { store });
    const spaced = input.scheduled_at === undefined ? { schedule_adjusted: post.schedule_adjusted || null } : applyScheduleGuard(post, proposedAt);
    refreshQuality(post);
    post.approval = null;
    post.destination = null;
    if (post.status === "scheduled") {
      post.status = "draft";
      post.scheduled_at = input.scheduled_at !== undefined ? post.scheduled_at : null;
    }
    post.updated_at = new Date(now()).toISOString();
    post.content_hash = draftContentHash(post);
    post.media_hash = contentMediaHash(post);
    if (wasApproved) markApprovalRemoved(post, before);
    const duplicateWarning = applyDuplicateWarning(post);
    Object.assign(post, resolveMusicMeta({ ...post, ...input }, { store, mediaPath: post.media_path }));
    store.savePost(post);
    const hints = post.sample_only ? [] : store.brandMemory.draftHints(post);
    const compliance = post.sample_only ? { compliance_issues: [], fix_hints: [] } : complianceFor(post);
    const mediaNotes = post.sample_only ? [] : mediaWarningsFor(post);
    const fixes = post.sample_only ? [] : [...new Set([...fixHintsFor(post), ...compliance.fix_hints, ...mediaNotes])];
    return {
      post,
      ...approvalFields(post),
      quality_score: post.quality_score,
      ...(hints.length ? { brand_hints: hints } : {}),
      ...(fixes.length ? { fix_hints: fixes } : {}),
      ...(compliance.compliance_issues.length ? { compliance_issues: compliance.compliance_issues } : {}),
      ...(mediaNotes.length ? { media_warnings: mediaNotes } : {}),
      ...(post.platform === "youtube" ? { youtube_score: post.quality_score, thumbnail_score: post.thumbnail_score } : post.thumbnail_score ? { thumbnail_score: post.thumbnail_score } : {}),
      ...(post.quality_floor ? { quality_floor: post.quality_floor } : {}),
      ...(spaced.schedule_adjusted ? { schedule_adjusted: spaced.schedule_adjusted } : {}),
      ...(duplicateWarning ? { duplicate_warning: duplicateWarning } : {}),
    };
  }

  function invalidEdit(field, message) {
    const error = mcpError("invalid_edit", message, 400);
    error.field = field;
    return error;
  }

  function editedWords(post, text) {
    const plain = (value) => String(value).replace(/\r\n?/g, "\n").trim();
    const current = postedText(post);
    const next = plain(text);
    if (next === plain(current)) return null;
    const words = hasTitle(post.platform) ? "description" : "caption";
    if (!next) throw invalidEdit("text", `The ${words} is empty. Write something, or discard your edits.`);
    const limit = textLimit(post.platform);
    if (next.length > limit) throw invalidEdit("text", `The ${words} is ${next.length} characters. The limit is ${limit}.`);
    const other = words === "caption" ? "description" : "caption";
    const copyLimit = other === "caption" ? captionLimit(post.platform) : descriptionLimit(post.platform);
    // A draft often holds the same words in both fields. The copy follows, so the old wording is not left behind.
    const copied = String(post[other] || "") === current.slice(0, copyLimit);
    return { [words]: next, ...(copied && post[other] ? { [other]: next.slice(0, copyLimit) } : {}) };
  }

  function editedTitle(post, title) {
    const plain = (value) => String(value || "").replace(/[\r\n]+/g, "").trim();
    const next = plain(title);
    if (next === plain(post.title)) return null;
    // A Pin can go out without a title.
    if (!next && post.platform !== "pinterest") throw invalidEdit("title", "The title is empty. Write one, or discard your edits.");
    if (next.length > DRAFT_FIELD_LIMITS.title) throw invalidEdit("title", `The title is ${next.length} characters. The limit is ${DRAFT_FIELD_LIMITS.title}.`);
    return { title: next };
  }

  /** null means publish on approval. The picker works in minutes, so the same minute is not a change. */
  function editedTime(post, value) {
    const current = Date.parse(post.scheduled_at || "");
    if (value === null) return current > now() ? { scheduled_at: null } : null;
    const at = Date.parse(String(value));
    if (!Number.isFinite(at)) throw invalidEdit("time", "Pick a date and time, or choose to publish on approval.");
    if (Math.floor(at / 60_000) === Math.floor(current / 60_000)) return null;
    if (at <= now()) throw invalidEdit("time", "That time has already passed. Pick a later one, or choose to publish on approval.");
    return { scheduled_at: new Date(at).toISOString() };
  }

  /**
   * The owner's own edit from the review page or the queue. No MCP tool reaches this. Every field is checked
   * before anything is saved, and the result still needs an approval.
   */
  async function ownerEditDraft({ post_id, text, title, scheduled_at, by = null }) {
    const post = store.getPost(post_id);
    if (!post) throw mcpError("not_found", "Post not found.", 404);
    const words = text === undefined ? null : editedWords(post, text);
    const heading = title === undefined ? null : editedTitle(post, title);
    const time = scheduled_at === undefined ? null : editedTime(post, scheduled_at);
    const changed = [words && "caption", heading && "title", time && "time"].filter(Boolean);
    if (!changed.length) return { post, changed, ...approvalFields(post) };
    if (post.sample_only) throw mcpError("sample_only", "This is a Practice post. It stays on this desk and cannot be scheduled or published.", 409);
    if (wasSent(post) || inFlight.has(post.id)) throw mcpError("already_sent", "This post was already sent. Nothing changed.", 409);
    store.assertProfileWritable(post.profile_id);

    const wasApproved = approvalIsValid(post);
    Object.assign(post, words, heading, time, {
      status: "draft",
      approval: null,
      destination: null,
      error: null,
      hold_reason: null,
      updated_at: new Date(now()).toISOString(),
    });
    // The page shows the time next to the words, so the next approval covers both.
    post.schedule_bound = Boolean(post.scheduled_at);
    if (words || heading) post.edited_before_approve = true;
    refreshApprovalRemoved(post, wasApproved);
    post.content_hash = draftContentHash(post);
    post.media_hash = contentMediaHash(post);
    // The owner is not emailed about their own edit, but does hear about one a teammate made.
    post.owner_saved_hash = by && by.role !== "owner" ? null : post.content_hash;
    store.savePost(post);
    store.appendAudit({
      id: store.newId("aud"),
      at: post.updated_at,
      action: "owner_edited",
      profile_id: post.profile_id,
      post_id: post.id,
      detail: changed.join(", "),
      ...(by ? { by } : {}),
    });
    return { post, changed, ...approvalFields(post) };
  }

  /** "Changed after you approved it" warns about someone else's edit, so it must not appear for the owner's own. */
  function refreshApprovalRemoved(post, wasApproved) {
    if (!post.approval_removed) return;
    const state = approvalRemovedState({ before: post.approved_snapshot || {}, after: post, at: post.approval_removed_at });
    const settled = wasApproved || !state.approval_diff.length;
    Object.assign(post, settled ? { approval_removed: false, approval_diff: [], status_label: null } : state);
  }

  function snapshotApprovedPost(post) {
    return {
      title: post.title,
      description: post.description,
      caption: post.caption,
      tags: post.tags,
      privacy_status: post.privacy_status,
      made_with_ai: Boolean(post.made_with_ai),
      made_for_kids: Boolean(post.made_for_kids),
      media_path: post.media_path,
      media_url: post.media_url,
      link_url: post.link_url || null,
      board_id: post.board_id || null,
      board_name: post.board_name || null,
      alt_text: post.alt_text || null,
      media: Array.isArray(post.media) ? [...post.media] : [],
      scheduled_at: post.scheduled_at,
      schedule_bound: post.schedule_bound,
      platform: post.platform,
      profile_id: post.profile_id,
      approval: post.approval,
    };
  }

  function applyDraftInput(post, input) {
    if (input.title !== undefined) post.title = String(input.title).slice(0, 100);
    if (input.description !== undefined) post.description = String(input.description).slice(0, descriptionLimit(post.platform));
    if (input.caption !== undefined) post.caption = String(input.caption).slice(0, captionLimit(post.platform));
    if (input.music_track !== undefined) post.music_track = String(input.music_track || "").trim().slice(0, 160);
    if (input.audio_fingerprint !== undefined) post.audio_fingerprint = String(input.audio_fingerprint || "").trim().slice(0, 160);
    const privacy = input.privacy_status !== undefined ? input.privacy_status : post.privacy_status;
    post.privacy_status = normalizePrivacyStatus(post.platform, privacy);
    if (input.made_with_ai !== undefined) post.made_with_ai = flagOn(input.made_with_ai);
    if (input.made_for_kids !== undefined) post.made_for_kids = post.platform === "youtube" ? flagOn(input.made_for_kids) : false;
    if (input.media_content_type !== undefined) post.media_content_type = String(input.media_content_type).slice(0, 80);
    if (input.media_url !== undefined) post.media_url = input.media_url ? String(input.media_url).slice(0, 2000) : null;
    if (input.media_path !== undefined) post.media_path = optionalMediaPath(input.media_path, mediaRoot);
    if (ONE_BRAND_LOGINS[post.platform] && input.media_content_type === undefined && (input.media_url || input.media_path)) {
      post.media_content_type = inferDraftMediaType(input);
    }
    if (input.link_url !== undefined) post.link_url = optionalLinkUrl(post.platform, input.link_url);
    if (input.alt_text !== undefined) post.alt_text = optionalAltText(post.platform, input.alt_text);
    Object.assign(post, input.board);
    if (input.scheduled_at !== undefined) {
      post.scheduled_at = input.scheduled_at || null;
      post.schedule_bound = Boolean(post.scheduled_at);
    }
    if (Array.isArray(input.tags)) {
      post.tags = input.tags.map((tag) => String(tag).slice(0, 40)).slice(0, 30);
    }
    if (input.media !== undefined) applyMediaList(post, input.media);
    applyCoverFields(post, input, { store });
  }

  function markApprovalRemoved(post, before) {
    Object.assign(post, approvalRemovedState({ before, after: post, at: post.updated_at }));
    store.addNotice({
      kind: "approval_removed",
      post_id: post.id,
      profile_id: post.profile_id,
      dedupe_key: `approval_removed:${post.id}:${post.updated_at}`,
      message: APPROVAL_REMOVED_STATUS,
      diff: post.approval_diff,
    });
  }

  async function schedulePost({ post_id, scheduled_at, confirm_private = false, allow_duplicate = false, allow_cadence_override = false }) {
    const post = store.getPost(post_id);
    if (!post) throw mcpError("not_found", "Post not found.", 404);
    if (post.sample_only) throw mcpError("sample_only", "This is a Practice post. It stays on this desk and cannot be scheduled or published.", 409);
    assertPlatformCanQueue(post.platform, env, "schedule");
    const privateYoutubeWarning =
      post.platform === "youtube" && (post.privacy_status || "private") === "private" && !confirm_private
        ? "This YouTube video is Private. Confirm Unlisted or Public if you want it visible."
        : null;
    const connection = store.getConnection(post.profile_id, post.platform);
    if (connection?.status && connection.status !== "connected") {
      throw mcpError("needs_reconnect", `${reconnectActionCopy(post.platform)} before scheduling.`, 409);
    }
    if (post.platform === "youtube" && !youtubeApprovalIsValid(post)) {
      throw mcpError("approval_required", `${YOUTUBE_APPROVAL_COPY} Review and approve this video first.`, 403);
    }
    const when = Date.parse(String(scheduled_at || ""));
    if (!Number.isFinite(when)) throw mcpError("invalid_schedule", "scheduled_at must be an ISO timestamp.");
    if (when < now() - 30_000) throw mcpError("invalid_schedule", "scheduled_at must be in the future.");
    const previous = post.scheduled_at;
    const previousStatus = post.status;
    const previousBound = post.schedule_bound;
    const previousApproval = post.approval;
    const spaced = applyScheduleGuard(post, new Date(when).toISOString(), { allowOverride: Boolean(allow_cadence_override) });
    const nextScheduled = spaced.scheduled_at;
    const reschedule = Boolean(previous) && previous !== nextScheduled;
    post.scheduled_at = nextScheduled;
    post.status = "scheduled";
    if (reschedule) {
      post.schedule_bound = true;
      post.approval = null;
    }
    post.updated_at = new Date(now()).toISOString();
    try {
      if (!post.sample_only) {
        assertWorkspaceDuplicate({
          posts: store.listPosts({ profileId: post.profile_id }),
          post,
          now: now(),
          store,
          allowDuplicate: Boolean(allow_duplicate),
        });
      }
    } catch (error) {
      post.scheduled_at = previous;
      post.status = previousStatus;
      post.schedule_bound = previousBound;
      post.approval = previousApproval;
      throw error;
    }
    const duplicateWarning = applyDuplicateWarning(post);
    store.savePost(post);
    store.appendAudit({
      id: store.newId("aud"),
      at: post.updated_at,
      action: "scheduled",
      profile_id: post.profile_id,
      post_id: post.id,
      detail: post.scheduled_at,
    });
    refreshBrandCadenceState(post.profile_id);
    return {
      post,
      ...(privateYoutubeWarning ? { privacy_warning: privateYoutubeWarning } : {}),
      ...(spaced.schedule_adjusted ? { schedule_adjusted: spaced.schedule_adjusted } : {}),
      ...(spaced.rolled_over ? { rolled_over: spaced.rolled_over, rollover_reason: spaced.rollover_reason } : {}),
      ...(duplicateWarning ? { duplicate_warning: duplicateWarning } : {}),
    };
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
    return { post: withRevisionFields(post, store.getProfile(post.profile_id) || { id: post.profile_id }), ...approvalFields(post) };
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

  function readAssetBytes(assetId) {
    const asset = assetId ? store.getAsset(assetId) : null;
    if (!asset?.media_path) return null;
    try {
      return readFileSync(resolveSafeMediaPath(asset.media_path, mediaRoot));
    } catch {
      return null;
    }
  }

  function applyScheduleGuard(post, requestedAt, { allowOverride = false } = {}) {
    if (!requestedAt) {
      post.schedule_adjusted = null;
      return { scheduled_at: null, schedule_adjusted: null };
    }
    const profile = store.getProfile(post.profile_id) || { id: post.profile_id };
    const previousAdjusted = post.schedule_adjusted;
    const previousAt = post.scheduled_at;
    const spaced = spaceScheduledAt({
      posts: store.listPosts(),
      profile,
      platform: post.platform,
      format: postFormat(post),
      scheduledAt: requestedAt,
      excludeId: post.id,
      now: now(),
      allowOverride,
    });
    post.scheduled_at = spaced.scheduled_at;
    post.schedule_adjusted = spaced.schedule_adjusted;
    if (
      !spaced.schedule_adjusted &&
      previousAdjusted?.rolled_over &&
      previousAt &&
      spaced.scheduled_at === previousAt
    ) {
      post.schedule_adjusted = previousAdjusted;
      spaced.schedule_adjusted = previousAdjusted;
      spaced.rolled_over = previousAdjusted.rolled_over;
      spaced.rollover_reason = previousAdjusted.rollover_reason;
    }
    post.cadence_override = Boolean(allowOverride);
    return spaced;
  }

  function slotRollover(post) {
    return post?.schedule_adjusted?.rolled_over || null;
  }

  function brandConflictReport(profile) {
    return detectBrandQueueConflicts({ posts: store.listPosts(), profile, now: now() });
  }

  function refreshBrandCadenceState(profileId) {
    const profile = store.getProfile(profileId);
    if (!profile) return null;
    const report = brandConflictReport(profile);
    const fingerprint = conflictFingerprint(report);
    const previous = profile.cadence_conflict || null;
    if (!report.conflict) {
      if (previous) store.patchProfile(profile.id, { cadence_conflict: null });
      return { ...report, conflict_detected_at: null };
    }
    const same = previous?.fingerprint === fingerprint;
    const detectedAt = same && previous?.detected_at ? previous.detected_at : new Date(now()).toISOString();
    const next = {
      detected_at: detectedAt,
      fingerprint,
      escalated_at: same ? previous?.escalated_at || null : null,
    };
    store.patchProfile(profile.id, { cadence_conflict: next });
    return { ...report, conflict_detected_at: detectedAt, escalated_at: next.escalated_at };
  }

  function refreshAllCadenceStates() {
    return store.listProfiles().map((profile) => refreshBrandCadenceState(profile.id));
  }

  function cadenceEscalationMinutes() {
    return store.workspaceSettings?.cadenceEscalationMinutes?.() || DEFAULT_ESCALATION_MINUTES;
  }

  function escalatedCadenceAlerts() {
    const minutes = cadenceEscalationMinutes();
    const alerts = [];
    for (const profile of store.listProfiles()) {
      const report = refreshBrandCadenceState(profile.id);
      if (!report?.conflict) continue;
      const detectedAt = report.conflict_detected_at;
      const started = Date.parse(detectedAt || "");
      if (!Number.isFinite(started) || now() - started < minutes * 60 * 1000) continue;
      for (const conflict of report.conflicts) {
        alerts.push({
          kind: "queue_cadence_conflict",
          brand: conflict.brand,
          profile_id: conflict.profile_id,
          platform: conflict.platform,
          post_ids: conflict.post_ids,
          reasons: conflict.reasons,
          conflict_detected_at: detectedAt,
          next_tool: { name: "respace_queue", arguments: { profile_id: conflict.profile_id } },
          message: `${conflict.brand} has a ${conflict.platform} queue that breaks cadence. Call respace_queue to space those posts.`,
        });
      }
    }
    return alerts;
  }

  async function emitCadenceWebhook(payload) {
    const url = store.workspaceSettings?.cadenceWebhookUrl?.() || "";
    if (!url) return { sent: false };
    try {
      assertPublicHttpsUrl(url);
      const response = await fetchImpl(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      return { sent: response.ok, status: response.status };
    } catch (error) {
      console.error("[postpath] cadence webhook failed", error?.message);
      return { sent: false, error: error?.message || "webhook_failed" };
    }
  }

  async function tickCadenceEscalation() {
    const minutes = cadenceEscalationMinutes();
    const emitted = [];
    for (const profile of store.listProfiles()) {
      const report = refreshBrandCadenceState(profile.id);
      if (!report?.conflict) continue;
      const current = store.getProfile(profile.id);
      const state = current?.cadence_conflict;
      if (!state?.detected_at || state.escalated_at) continue;
      if (now() - Date.parse(state.detected_at) < minutes * 60 * 1000) continue;
      const payload = {
        event: "queue_cadence_conflict",
        tenant_id: tenantId,
        profile_id: profile.id,
        brand: profile.name || profile.id,
        conflict_detected_at: state.detected_at,
        conflicts: report.conflicts,
        next_tool: { name: "respace_queue", arguments: { profile_id: profile.id } },
      };
      await emitCadenceWebhook(payload);
      store.patchProfile(profile.id, { cadence_conflict: { ...state, escalated_at: new Date(now()).toISOString() } });
      emitted.push(payload);
    }
    return { emitted };
  }

  function getBrandCadence({ profile_id } = {}) {
    if (profile_id) requireProfile(profile_id);
    const profiles = profile_id ? [store.getProfile(profile_id)] : store.listProfiles();
    return {
      brands: profiles.filter(Boolean).map((profile) => ({
        profile_id: profile.id,
        brand: profile.name || profile.id,
        timezone: profile.timezone || null,
        cadence: publicCadenceSettings(profile),
        queue: brandConflictReport(profile),
      })),
    };
  }

  function updateBrandCadence({ profile_id, cadence, timezone } = {}) {
    const profile = requireWritableProfile(profile_id);
    const patch = {};
    if (cadence) {
      const next = { ...profile.cadence, ...normalizeCadencePatch(cadence) };
      for (const [platform, row] of Object.entries(next)) {
        const weekly = cadence?.[platform]?.weekly ?? profile.cadence?.[platform]?.weekly;
        if (weekly != null && row && typeof row === "object") next[platform] = { ...row, weekly };
      }
      patch.cadence = next;
    }
    if (timezone) patch.timezone = String(timezone).slice(0, 80);
    const saved = store.patchProfile(profile.id, patch);
    refreshBrandCadenceState(saved.id);
    return getBrandCadence({ profile_id: saved.id });
  }

  function respaceQueue({ profile_id } = {}) {
    const profile = requireWritableProfile(profile_id);
    const planned = planBrandRespace({ posts: store.listPosts(), profile, now: now() });
    let moved = 0;
    for (const row of planned) {
      if (!row.changed) continue;
      const post = store.getPost(row.post_id);
      if (!post || post.status !== "scheduled") continue;
      post.scheduled_at = row.to;
      post.schedule_adjusted = {
        original_scheduled_at: row.from,
        adjusted_scheduled_at: row.to,
        min_gap_hours: brandCadenceRules(profile, post.platform).min_gap_hours,
        rolled_over: row.rolled_over || null,
        rollover_reason: row.rollover_reason || null,
        reason: row.rollover_reason || "Re-spaced to follow this brand's posting cadence.",
      };
      post.updated_at = new Date(now()).toISOString();
      store.savePost(post);
      moved += 1;
    }
    const report = refreshBrandCadenceState(profile.id);
    return {
      profile_id: profile.id,
      brand: profile.name || profile.id,
      respaced: moved,
      planned,
      queue: report,
      message: moved ? `Re-spaced ${moved} queued post${moved === 1 ? "" : "s"} for ${profile.name || profile.id}.` : "The queue already follows this brand's cadence.",
    };
  }

  function slotQueuedPost(post, { allowOverride = false } = {}) {
    if (allowOverride || post.cadence_override) return post;
    const requested = post.scheduled_at || new Date(now()).toISOString();
    applyScheduleGuard(post, requested, { allowOverride: false });
    return post;
  }

  function publishCadenceBlock(post) {
    if (post.cadence_override) return "";
    const profile = store.getProfile(post.profile_id) || { id: post.profile_id };
    const rules = brandCadenceRules(profile, post.platform);
    const others = cadenceSiblings(store.listPosts(), { profileId: post.profile_id, platform: post.platform, excludeId: post.id }).filter(
      (row) => row.status === "published" || row.status === "handed_off" || row.status === "publishing",
    );
    return cadenceBlockReason({
      at: now(),
      others,
      rules,
      timeZone: profile.timezone,
    });
  }

  function applyDuplicateWarning(post) {
    const warning = findDuplicateWarning({ posts: store.listPosts(), post, now: now() });
    post.duplicate_warning = warning;
    return warning;
  }

  function fixHintsFor(post) {
    return draftFixHints({
      posts: store.listPosts({ profileId: post.profile_id }),
      post,
      now: now(),
      store,
      quality: post.quality_score,
    });
  }

  function brandBrief(profile) {
    const brief = store.brandMemory.brief(profile);
    const reuse = brandReuseNotes({
      posts: store.listPosts({ profileId: profile.id }),
      profileId: profile.id,
      now: now(),
      store,
    });
    return reuse.length ? { ...brief, reuse_notes: reuse } : brief;
  }

  async function scoreDraftPost(input = {}) {
    const existing = input.post_id ? store.getPost(input.post_id) : null;
    if (input.post_id && !existing) throw mcpError("not_found", "Post not found.", 404);
    const profileId = existing?.profile_id || input.profile_id;
    if (profileId) requireProfile(profileId);
    const post = {
      ...(existing || {}),
      ...input,
      id: existing?.id || "score",
      profile_id: profileId,
      platform: existing?.platform || input.platform,
      caption: input.caption ?? existing?.caption ?? "",
      ...resolveMusicMeta({ ...(existing || {}), ...input }, { store, mediaPath: existing?.media_path || input.media_path }),
    };
    const profile = store.getProfile(profileId) || {};
    const quality = scoreDraft(post, {
      brand: profile,
      memory: profile.id ? store.brandMemory.view(profile) : {},
      now: now(),
    });
    const compliance = inspectPlatformCompliance(post, { assets: assetsForPost(post) });
    const mediaNotes = mediaWarningsFor(post);
    const hints = [...new Set([
      ...(profile.id ? store.brandMemory.draftHints(post) : []),
      ...draftFixHints({
        posts: profileId ? store.listPosts({ profileId }) : [],
        post,
        now: now(),
        store,
        quality,
      }),
      ...compliance.fix_hints,
      ...mediaNotes,
    ])];
    return {
      quality_score: quality,
      fix_hints: hints,
      brand_hints: hints,
      compliance_issues: compliance.compliance_issues,
      ...(mediaNotes.length ? { media_warnings: mediaNotes } : {}),
      brand_brief: profile.id ? brandBrief(profile) : null,
    };
  }

  async function autoFormatSavedDraft({ post_id } = {}) {
    const post = store.getPost(post_id);
    if (!post) throw mcpError("not_found", "Post not found.", 404);
    const formatted = autoFormatDraft(post);
    return updateDraft({
      post_id,
      caption: formatted.caption,
      title: formatted.title,
      description: formatted.description,
      cover_timestamp_ms: formatted.cover_timestamp_ms,
    });
  }

  function refreshQuality(post, { publishNow = false } = {}) {
    const profile = store.getProfile(post.profile_id) || {};
    const memory = profile.id ? store.brandMemory.view(profile) : {};
    const thumbnailBytes = readAssetBytes(post.thumbnail_asset_id);
    const mediaBytes = readAssetBytes(post.media?.[0]);
    let score = scoreDraft(post, {
      brand: profile,
      memory,
      thumbnailBytes,
      mediaBytes,
      now: now(),
      publishNow,
    });
    if (score.total < 85 && !post.sample_only) {
      const polished = autoPolishDraft(post, {
        brand: profile,
        memory,
        thumbnailBytes,
        mediaBytes,
        now: now(),
        publishNow,
      });
      post.polish_passes = polished.passes;
      post.quality_floor = polished.score.total < 85 ? { floor: 85, remaining: polished.remaining.length ? polished.remaining : polished.score.improvements } : null;
    } else {
      post.quality_floor = null;
    }
    post.quality_score = score;
    post.thumbnail_score = isVideoPost(post) ? score.thumbnail || { total: score.thumbnail_score } : null;
    if (
      platformTrust(profile, post.platform).mode === "full_auto_post" &&
      QUALITY_PLATFORMS.includes(post.platform) &&
      !post.scheduled_at &&
      !post.sample_only
    ) {
      const live = scoreTiming({
        platform: post.platform,
        format: postFormat(post),
        publishNow: true,
        now: now(),
        timeZone: profile.timezone || DEFAULT_TIMEZONE,
      });
      if (live.band !== "peak") {
        post.scheduled_at = nextBestSlotIso({
          platform: post.platform,
          format: postFormat(post),
          now: now(),
          timeZone: profile.timezone || DEFAULT_TIMEZONE,
        });
        post.schedule_bound = true;
        return refreshQuality(post);
      }
    }
    if (platformTrust(profile, post.platform).mode === "full_auto_post" && QUALITY_PLATFORMS.includes(post.platform) && !passesAutoPostGate(score)) {
      post.hold_reason = qualityHoldReason(score);
    } else if (String(post.hold_reason || "").startsWith("Quality score")) {
      post.hold_reason = null;
    }
    return score;
  }

  function assertApprovedForAssistant(post) {
    const profile = store.getProfile(post.profile_id);
    const trust = platformTrust(profile, post.platform);
    if (post.platform === "youtube") {
      if (youtubeApprovalIsValid(post)) return;
      const fields = approvalFields(post);
      const error = mcpError(
        "approval_required",
        `${YOUTUBE_APPROVAL_COPY} Open ${fields.approval_url}. ${fields.owner_hint}`,
        403,
      );
      error.details = fields;
      throw error;
    }
    if (post.human_approval_required) {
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
    if (trust.mode === "full_auto_post") {
      const score = post.quality_score || refreshQuality(post, { publishNow: !post.scheduled_at });
      if (QUALITY_PLATFORMS.includes(post.platform) && !passesAutoPostGate(score)) {
        post.hold_reason = qualityHoldReason(score);
        store.savePost(post);
        const fields = approvalFields(post);
        const error = mcpError("approval_required", `${post.hold_reason} Open ${fields.approval_url}.`, 403);
        error.details = { ...fields, quality_score: score, hold_reason: post.hold_reason };
        throw error;
      }
      return;
    }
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

  /** Only a person's choice teaches: practice posts and Auto-post brands are left out. Learning never blocks a decision. */
  function teachBrandMemory(post, teach) {
    if (post.sample_only || platformTrust(store.getProfile(post.profile_id), post.platform).mode === "full_auto_post") return;
    try {
      teach(store.brandMemory);
    } catch (error) {
      console.error("[postpath] brand memory was not updated", error?.message);
    }
  }

  /**
   * `by` records a teammate or client who decided instead of the owner. A client's taste is not the owner's,
   * so their decisions are never taught to Brand Memory.
   */
  async function ownerDecide({ post_id, decision, scheduled_at, reason, note, by = null, tiktok = null }) {
    return withPostDecisionLock(post_id, () => ownerDecideLocked({ post_id, decision, scheduled_at, reason, note, by, tiktok }));
  }

  async function ownerDecideLocked({ post_id, decision, scheduled_at, reason, note, by = null, tiktok = null }) {
    const client = by?.role === "client";
    const post = store.getPost(post_id);
    if (!post) throw mcpError("not_found", "Post not found.", 404);
    // A second tap, tab, or Back submit must not approve, publish, or re-slot the same post again.
    if (decision === "approve" && approvalAlreadySettled(post)) {
      return { post, ...approvalFields(post), idempotent: true };
    }
    // An old approval link must never put a sent post back in line to be sent again.
    if (wasSent(post)) throw mcpError("already_sent", "This post was already sent. Nothing changed.", 409);
    if (post.sample_only && decision === "approve") {
      const approvedAt = new Date(now()).toISOString();
      post.approval = {
        status: "approved",
        content_hash: draftContentHash(post),
        at: approvedAt,
        practice: true,
        ...(post.platform === "youtube"
          ? {
              source: "web_ui",
              approver: "owner",
              profile_id: post.profile_id,
              channel: "practice",
              action: "publish",
              approved_at: approvedAt,
            }
          : {}),
      };
      post.updated_at = post.approval.at;
      store.savePost(post);
      return { post, ...approvalFields(post), practice: true, publishes: false };
    }
    if (decision === "approve") assertPlatformCanQueue(post.platform, env, "approve");
    if (decision === "approve" && post.platform === "youtube" && client) {
      throw mcpError("youtube_session_required", "YouTube approval needs a signed-in PostPath workspace session.", 403);
    }
    if (decision === "approve" && lacksTitle(post)) throw mcpError("title_required", YOUTUBE_TITLE_COPY, 400);
    const connection = store.getConnection(post.profile_id, post.platform);
    if (decision === "approve" && post.platform === "pinterest") pinBoard(post, connection);
    if (decision === "approve" && post.platform === "tiktok") {
      const creator = await queryCreatorInfo({
        secrets: store.readSecrets(post.profile_id, "tiktok"),
        oauth: oauthConfig(env, oauth.redirectUri).tiktok,
        fetchImpl,
        now: now(),
        onSecrets: (next) => store.updateSecrets(post.profile_id, "tiktok", next),
      });
      const options = normalizeTikTokOptions(tiktok || {
        publish_mode: post.tiktok_publish_mode,
        privacy_level: post.tiktok_privacy_level,
        allow_comment: post.tiktok_allow_comment,
        allow_duet: post.tiktok_allow_duet,
        allow_stitch: post.tiktok_allow_stitch,
        commercial_disclosure: post.tiktok_commercial_disclosure,
        your_brand: post.tiktok_your_brand,
        branded_content: post.tiktok_branded_content,
        music_confirmation: true,
      }, creator);
      Object.assign(post, tiktokDraftFields(options));
    }
    post.destination = destinationOf(post, connection);
    // Cleared before hashing: a bound time is part of the hash, and the rejected draft must keep matching it.
    const proposedAt = post.scheduled_at;
    if (decision === "reject") post.scheduled_at = null;
    const hash = draftContentHash(post);
    if (decision === "reject") {
      const why = Object.hasOwn(REJECT_REASONS, String(reason)) ? reason : null;
      const feedback = cleanFeedbackNote(note);
      post.approval = {
        status: "rejected",
        content_hash: hash,
        at: new Date(now()).toISOString(),
        ...(why ? { reason: why } : {}),
        ...(feedback && !client ? { note: feedback, feedback_note: feedback } : {}),
        ...(client ? { by: "client" } : {}),
      };
      post.status = "draft";
      post.updated_at = post.approval.at;
      store.savePost(post);
      if (by) store.appendAudit({ id: store.newId("aud"), at: post.updated_at, action: "draft_rejected", profile_id: post.profile_id, post_id: post.id, by });
      if (!client) teachBrandMemory(post, (memory) => memory.recordDecision(post, { decision: "rejected", reason: why, scheduledAt: proposedAt }));
      return { post, ...approvalFields(post) };
    }
    if (decision !== "approve") throw mcpError("invalid_decision", "Decision must be approve or reject.");
    const approvedAt = new Date(now()).toISOString();
    const profile = store.getProfile(post.profile_id);
    post.approval = {
      status: "approved",
      content_hash: hash,
      at: approvedAt,
      ...(client ? { by: "client" } : {}),
      destination: destinationOf(post, connection),
      ...(post.platform === "youtube"
        ? {
            source: "web_ui",
            approver: by?.email || by?.member_id || (by?.role && by.role !== "client" ? by.role : "owner"),
            profile_id: post.profile_id,
            channel: connection?.channel_id || connection?.account_label || post.destination?.channel_id || "youtube",
            action: scheduled_at || post.scheduled_at ? "schedule" : "publish",
            approved_at: approvedAt,
            scheduled_at: scheduled_at || post.scheduled_at || null,
            timezone: profile?.timezone || "UTC",
          }
        : {}),
    };
    if (scheduled_at) {
      const when = Date.parse(String(scheduled_at));
      if (!Number.isFinite(when)) throw mcpError("invalid_schedule", "scheduled_at must be an ISO timestamp.");
      post.scheduled_at = new Date(when).toISOString();
      post.status = "scheduled";
      applyScheduleGuard(post, post.scheduled_at, { allowOverride: Boolean(post.cadence_override) });
    }
    post.updated_at = new Date(now()).toISOString();
    store.savePost(post);
    refreshBrandCadenceState(post.profile_id);
    store.appendAudit({
      id: store.newId("aud"),
      at: post.updated_at,
      action: client ? "client_approved" : "owner_approved",
      profile_id: post.profile_id,
      post_id: post.id,
      ...(by ? { by } : {}),
    });
    if (!client) teachBrandMemory(post, (memory) => memory.recordDecision(post, { decision: "approved" }));
    return { post, ...approvalFields(post) };
  }

  async function setTrustMode({ profile_id, mode }) {
    const requested = String(mode || "").trim();
    const mapped = requested === "auto_post" || requested === "auto-post" ? "full_auto_post" : requested;
    const next = normalizeTrustMode(mapped);
    if (next !== mapped) throw mcpError("invalid_trust_mode", "Choose Review or Auto-post.");
    if (next !== "review" && brandHasOnlyYoutube(store, profile_id)) {
      throw mcpError("youtube_review_only", YOUTUBE_APPROVAL_COPY, 409);
    }
    const profile = store.setTrustMode(profile_id, next);
    return { profile, trust: profileTrust(profile) };
  }

  /** Owner page only. No MCP tool reaches this, so an assistant can read Brand Memory but never change it. */
  async function updateBrandMemory({ profile_id, action, voice, kind, text, rule_id }) {
    const profile = requireWritableProfile(profile_id);
    const memory = store.brandMemory;
    const actions = {
      save_voice: () => store.upsertProfile({ id: profile.id, voice: String(voice ?? "") }),
      add_rule: () => memory.addOwnerRule(profile.id, { kind, text }),
      remove_rule: () => memory.removeRule(profile.id, rule_id),
      pin: () => memory.pin(profile.id, rule_id),
      dismiss: () => memory.dismiss(profile.id, rule_id),
      pause: () => memory.setPaused(profile.id, true),
      resume: () => memory.setPaused(profile.id, false),
      reset: () => memory.reset(profile.id),
    };
    if (!Object.hasOwn(actions, String(action))) throw mcpError("invalid_request", "Unknown Brand Memory action.", 400);
    actions[action]();
    store.appendAudit({
      id: store.newId("aud"),
      at: new Date(now()).toISOString(),
      action: `brand_memory_${action}`,
      profile_id: profile.id,
    });
  }

  function lacksTitle(post) {
    return post.platform === "youtube" && !String(post.title || "").trim();
  }

  function wasSent(post) {
    return ["published", "publishing", "handed_off", "delivery_uncertain"].includes(post.status);
  }

  function pendingPosts() {
    return store.listPosts().filter(awaitsApproval);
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
    if (decision === "approve" && action.status === "approved" && action.approval?.content_hash === hash) {
      return { action, content_hash: hash, idempotent: true };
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

  async function ownerApproveAll({ items, by = null } = {}) {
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
          if (approvalAlreadySettled(post)) {
            approved.push({ kind, id, content_hash: draftContentHash(post), idempotent: true });
            continue;
          }
          if (!awaitsApproval(post)) {
            throw mcpError("approval_void", "This draft is no longer waiting for approval.", 409);
          }
          if (post.platform === "youtube") {
            throw mcpError("youtube_individual_approval", "YouTube videos must be approved individually.", 409);
          }
          if (post.status === "failed") {
            throw mcpError("invalid_status", "Failed posts need recovery, not approval.", 409);
          }
          const latest = draftContentHash(post);
          const decided = await ownerDecide({ post_id: id, decision: "approve", scheduled_at: post.scheduled_at, by });
          approved.push({ kind, id, content_hash: latest, ...(decided.idempotent ? { idempotent: true } : {}) });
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
          youtube_trust_mode: "review",
          youtube_requires_approval: true,
          assistant_publish_allowed: auto,
          required_mcp_scope: "drafts:write",
          queue_approve_required: false,
          brand_brief: brandBrief(profile),
        };
      }),
    };
  }

  async function listPosts(input = {}) {
    if (input.profile_id) requireProfile(input.profile_id);
    const revisionOnly = input.status === "rejected" || input.status === "needs_revision" || input.needs_revision === true;
    const rows = store.listPosts({
      profileId: input.profile_id,
      status: revisionOnly ? undefined : input.status,
    });
    const posts = (revisionOnly ? rows.filter(needsRevision) : rows).map((post) =>
      withRevisionFields(post, store.getProfile(post.profile_id) || { id: post.profile_id }),
    );
    return { posts };
  }

  async function listAutolists(input = {}) {
    if (input.profile_id) requireProfile(input.profile_id);
    return {
      autolists: store.listAutolists(input.profile_id),
      brands: store.listProfiles().map((profile) => profile.id),
    };
  }

  function assertPublishable(post, force) {
    if (!force && post.status === "scheduled" && post.scheduled_at && Date.parse(post.scheduled_at) > now()) {
      throw mcpError("not_due", "Post is scheduled for later. Pass force=true to publish now.", 409);
    }
    if (post.status === "delivery_uncertain") {
      throw mcpError("delivery_uncertain", deliveryUncertainCopy(post.platform), 409);
    }
    if (!["draft", "scheduled", "failed"].includes(post.status)) {
      throw mcpError("invalid_status", `Cannot publish from status ${post.status}.`, 409);
    }
  }

  async function dispatchPublish(post, connection, secrets, config) {
    const onSecrets = async (next) => store.updateSecrets(post.profile_id, post.platform, next);
    if (post.platform === "youtube") {
      assertYoutubeHumanApproval(post);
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
      return publishTikTokVideo({
        post,
        connection,
        mediaRoot,
        secrets,
        oauth: config.tiktok,
        fetchImpl,
        now: now(),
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
      return publishLinkedInPost({ post, connection, secrets, oauth: config.linkedin, fetchImpl, now: now(), onSecrets, readImage: readPostImage });
    }
    if (post.platform === "x") {
      return publishXPost({ post, secrets, oauth: config.x, fetchImpl, onSecrets });
    }
    if (post.platform === "threads") {
      return publishThreadsPost({ post, connection, secrets, fetchImpl });
    }
    if (post.platform === "pinterest") {
      return publishPinterestPin({ post, connection, secrets, oauth: config.pinterest, fetchImpl, now: now(), onSecrets, readImage: readPinImage });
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

  /** The attached image itself, for a network that takes an upload instead of a link. */
  async function readPostImage(post) {
    const asset = store.getAsset(post.media?.[0] || ownMediaAssetId(post.media_url));
    const file = asset?.media_path || post.media_path;
    if (!file) return downloadHttpsMedia(post.media_url, fetchImpl, lookupImpl ? { lookupImpl } : {});
    const bytes = readFileSync(resolveSafeMediaPath(file, mediaRoot));
    return { bytes, mime: sniffMediaMime(bytes) };
  }

  /** Pinterest fetches an image that is already on the web. An uploaded one is sent to it. */
  async function readPinImage(post) {
    const uploaded = post.media?.[0] || ownMediaAssetId(post.media_url) || !post.media_url;
    return uploaded ? readPostImage(post) : { url: post.media_url };
  }

  async function probeQuietly(target) {
    try {
      await checkAccountHealth(target);
    } catch {
      // Publish still classifies provider auth failures from the live call.
    }
  }

  async function assertHealthyForPublish(post, probed, allowDuplicate = false) {
    if (!probed) await probeQuietly({ profile_id: post.profile_id, platform: post.platform });
    const live = store.getConnection(post.profile_id, post.platform);
    if (live?.status && live.status !== "connected") {
      const error = mcpError("needs_reconnect", `${reconnectActionCopy(post.platform)} before publishing.`, 409);
      error.reconnect_url = ensureReconnectDiscovery(post.platform, post.profile_id);
      throw error;
    }
    if (allowDuplicate) return;
    assertWorkspaceDuplicate({
      posts: store.listPosts({ profileId: post.profile_id }),
      post,
      now: now(),
      store,
    });
    assertNoDuplicate({
      posts: store.listPosts({ profileId: post.profile_id }),
      post,
      connection: live,
      now: now(),
    });
  }

  async function publishPost({ post_id, force = false, allow_duplicate = false, allow_cadence_override = false }) {
    if (allow_cadence_override) {
      const post = store.getPost(post_id);
      if (post) {
        post.cadence_override = true;
        store.savePost(post);
      }
    }
    return sendPost({ post_id, force, allow_duplicate });
  }

  /** `scheduled` is set only by the due loop, which has already checked the account and may try again later. */
  async function sendPost({ post_id, force, scheduled = false, allow_duplicate = false }) {
    if (inFlight.has(post_id)) {
      throw mcpError("publish_in_progress", "This post is already being sent. Check again in a moment.", 409);
    }
    inFlight.add(post_id);
    sending.add(post_id);
    try {
      return await publishOnce({ post_id, force, scheduled, allow_duplicate });
    } finally {
      inFlight.delete(post_id);
      sending.delete(post_id);
    }
  }

  function countPublish() {
    const day = new Date(now()).toISOString().slice(0, 10);
    const used = store.readCounter(tenantId, "publishes", day);
    const plan = typeof billingPolicy === "function" ? billingPolicy()?.plan : "scale";
    const cap = { free: 5, trial: 75, pro: 75, agency: 375, scale: 1250 }[plan] || 5;
    if (used >= cap) throw mcpError("rate_limited", "Daily publish limit reached for this workspace.", 429);
    store.incrementCounter(tenantId, "publishes", day);
  }

  async function publishOnce({ post_id, force, scheduled, allow_duplicate = false }) {
    const post = store.getPost(post_id);
    if (!post) throw mcpError("not_found", "Post not found.", 404);
    if (post.status === "published") {
      return { post, already_published: true, warnings: [] };
    }
    if (post.sample_only) throw mcpError("sample_only", "This is a Practice post. It stays on this desk and cannot be scheduled or published.", 409);
    if (publishingPaused()) {
      throw mcpError("plan_past_due", `${PAYMENT_HOLD_COPY} Update it at ${baseUrl()}/?tab=billing.`, 402);
    }
    const onboarding = store.getOnboarding();
    if (onboarding.mapping_saved_at && !onboarding.publishing_enabled?.[post.profile_id]) {
      throw mcpError("publishing_off", "Publishing is still off for this brand. Approve the draft, then turn on publishing when you are ready.", 409);
    }
    store.assertProfileWritable(post.profile_id);
    assertPlatformCanQueue(post.platform, env, "publish");
    assertPublishable(post, force);
    if (post.approval?.status === "rejected") {
      throw mcpError("approval_rejected", "This post was rejected and cannot be published.", 409);
    }

    const publishView = {
      ...post,
      media: Array.isArray(post.media) ? [...post.media] : post.media,
      privacy_status: normalizePrivacyStatus(post.platform, post.privacy_status),
    };
    mintFreshPublishMedia(publishView);
    const validation = validateDraftForPublish(publishView);
    if (!validation.ok) {
      const error = mcpError("validation_failed", validation.errors.join(" "), 400);
      error.details = { errors: validation.errors, warnings: validation.warnings };
      throw error;
    }

    if (post.platform === "youtube") assertYoutubeHumanApproval(post);
    const cadenceBlock = publishCadenceBlock(post);
    if (cadenceBlock) {
      if (scheduled) {
        const next = nextOpenCadenceSlot({
          posts: store.listPosts(),
          profile: store.getProfile(post.profile_id) || { id: post.profile_id },
          platform: post.platform,
          from: now(),
          excludeId: post.id,
          now: now(),
        });
        post.scheduled_at = next;
        post.status = "scheduled";
        post.updated_at = new Date(now()).toISOString();
        store.savePost(post);
        refreshBrandCadenceState(post.profile_id);
        throw mcpError("cadence_hold", cadenceBlock, 409);
      }
      throw mcpError("cadence_conflict", `${cadenceBlock} Pass allow_cadence_override to publish anyway.`, 409);
    }
    // A second try at the same post is not a second post.
    if (!scheduled || !currentRetry(post)) countPublish();
    await assertHealthyForPublish(post, scheduled, allow_duplicate);
    const current = store.getPost(post_id);
    if (!current || current.status !== post.status || current.approval?.status !== post.approval?.status || draftContentHash(current) !== draftContentHash(post)) {
      throw mcpError("post_changed", "This post changed while it was being checked. Look at it again, then publish.", 409);
    }

    const connection = store.getConnection(post.profile_id, post.platform);
    if (!connection) throw mcpError("not_connected", `${post.platform} is not connected for this profile.`, 409);
    assertLockedDestination(post, connection);
    if (connection.status && connection.status !== "connected") {
      throw mcpError(
        "needs_reconnect",
        connection.status_reason || `${post.platform} needs to be reconnected before publishing.`,
        409,
      );
    }
    const secrets = store.readSecrets(post.profile_id, post.platform);
    if (!secrets) throw mcpError("not_connected", `${post.platform} secrets are missing. Reconnect.`, 409);

    post.status = "publishing";
    post.error = null;
    post.updated_at = new Date(now()).toISOString();
    store.savePost(post);

    const config = oauthConfig(env, oauth.redirectUri);
    try {
      const result = await dispatchPublish(publishView, connection, secrets, config);
      return finishPublishResult(post, result, validation.warnings);
    } catch (error) {
      throw recordPublishFailure(post, error, { scheduled });
    }
  }

  function markDeliveryUncertain(post) {
    delete post.publish_retry;
    post.status = "delivery_uncertain";
    post.error = { code: "delivery_uncertain", message: deliveryUncertainCopy(post.platform) };
    post.updated_at = new Date(now()).toISOString();
    store.savePost(post);
  }

  function finishPublishResult(post, result, warnings) {
    if (!result?.platform_post_id && !result?.published_url && !result?.handoff) {
      markDeliveryUncertain(post);
      return { post, result, warnings, delivery_uncertain: true };
    }
    post.platform_post_id = result.platform_post_id || null;
    post.published_url = result.published_url || null;
    if (result.privacy_status) post.published_privacy_status = result.privacy_status;
    if (result.warnings?.length) post.publish_warnings = result.warnings;
    if (result.handoff) post.handoff = result.handoff;
    else delete post.handoff;
    post.status = result.handoff ? "handed_off" : "published";
    delete post.publish_retry;
    post.error = null;
    post.published_at = new Date(now()).toISOString();
    post.updated_at = post.published_at;
    store.savePost(post);
    store.appendAudit({
      id: store.newId("aud"),
      at: post.updated_at,
      action: post.status,
      profile_id: post.profile_id,
      post_id: post.id,
      detail: result.note || post.published_url || post.platform_post_id,
    });
    teachBrandMemory(post, (memory) => memory.recordPublished(post));
    return { post, result, warnings: [...(warnings || []), ...(result.warnings || [])] };
  }

  /** Tries made for exactly this content and time. An edit or a new time starts over. */
  function currentRetry(post) {
    const retry = post.publish_retry;
    return retry && retry.scheduled_at === post.scheduled_at && retry.content_hash === draftContentHash(post) ? retry : null;
  }

  /** Puts the post back in line for a later try. Its scheduled time stays, because the approval covers it. */
  function retryLater(post, message) {
    const attempts = (currentRetry(post)?.attempts || 0) + 1;
    if (attempts > PUBLISH_RETRY_MS.length) return false;
    post.publish_retry = {
      attempts,
      next_at: new Date(now() + PUBLISH_RETRY_MS[attempts - 1]).toISOString(),
      message,
      scheduled_at: post.scheduled_at,
      content_hash: draftContentHash(post),
    };
    post.status = "scheduled";
    post.error = null;
    post.updated_at = new Date(now()).toISOString();
    store.savePost(post);
    return true;
  }

  function recordPublishFailure(post, error, { scheduled = false } = {}) {
    if (isAmbiguousPublishFailure(error, null)) {
      markDeliveryUncertain(post);
      const uncertain = mcpError("delivery_uncertain", deliveryUncertainCopy(post.platform), 409);
      uncertain.next_action = `Use Check on ${post.platform} before any retry.`;
      return uncertain;
    }
    const translated = translateProviderError(error, { platform: post.platform });
    if (scheduled && isRetryablePublishFailure(error) && retryLater(post, translated.message)) {
      error.retry_at = post.publish_retry.next_at;
      return error;
    }
    delete post.publish_retry;
    post.status = "failed";
    post.error = { code: error.code || "publish_failed", message: translated.message };
    post.updated_at = new Date(now()).toISOString();
    store.savePost(post);
    markAuthFailure(post.profile_id, post.platform, error);
    error.public_message = translated.message;
    error.next_action = translated.action?.label;
    return error;
  }

  function publishingPaused() {
    return typeof billingPolicy === "function" && publishingPausedForPayment(billingPolicy(), now());
  }

  /** On hold, not failed: nothing is wrong with the post, and it should not go out late without the owner. */
  function holdForPayment(post) {
    post.status = "on_hold";
    post.hold_reason = PAYMENT_HOLD_COPY;
    post.error = { code: "plan_past_due", message: PAYMENT_HOLD_COPY };
    post.updated_at = new Date(now()).toISOString();
    store.savePost(post);
    return { post_id: post.id, error: post.error };
  }

  function assertYoutubeHumanApproval(post) {
    if (post?.platform !== "youtube") return;
    if (youtubeApprovalIsValid(post)) {
      const approvedAt = Date.parse(post.approval.scheduled_at || "");
      const currentAt = Date.parse(post.scheduled_at || "");
      if (post.approval.action === "schedule" && Number.isFinite(approvedAt) && Number.isFinite(currentAt) && approvedAt !== currentAt) {
        throw mcpError("approval_required", "This YouTube schedule changed after approval. Review and approve it again.", 403);
      }
      return;
    }
    throw mcpError("approval_required", `${YOUTUBE_APPROVAL_COPY} This video needs a current human approval from the PostPath workspace.`, 403);
  }

  /** YouTube stays Review-only. Queued videos without a human web approval go back to the Approval Queue. */
  function enforceYoutubeReviewPolicy() {
    for (const post of store.listPosts()) {
      if (post.platform !== "youtube") continue;
      if (["published", "publishing", "handed_off", "delivery_uncertain"].includes(post.status)) continue;
      if (youtubeApprovalIsValid(post)) continue;
      if (!["scheduled", "on_hold", "failed"].includes(post.status) && post.approval?.status !== "approved") continue;
      post.status = "draft";
      post.approval = null;
      post.hold_reason = null;
      post.updated_at = new Date(now()).toISOString();
      store.savePost(post);
      store.appendAudit({
        id: store.newId("aud"),
        at: post.updated_at,
        action: "youtube_returned_to_review",
        profile_id: post.profile_id,
        post_id: post.id,
      });
    }
  }

  function assertPublishEntitlements(post) {
    if (post.approval?.status === "rejected") {
      throw mcpError("approval_rejected", "This post was rejected and cannot be published.", 409);
    }
    const profile = store.getProfile(post.profile_id);
    if (post.platform === "youtube") {
      assertYoutubeHumanApproval(post);
    } else if (post.human_approval_required || profileTrust(profile).mode !== "full_auto_post") {
      if (!approvalIsValid(post)) {
        throw mcpError("approval_required", "This scheduled post needs a current owner approval.", 403);
      }
    } else if (QUALITY_PLATFORMS.includes(post.platform)) {
      const score = post.quality_score || refreshQuality(post, { publishNow: !post.scheduled_at });
      if (!passesAutoPostGate(score)) {
        throw mcpError("approval_required", qualityHoldReason(score), 403);
      }
    }
  }

  function assertLockedDestination(post, connection) {
    if (!destinationMatches(post, connection)) {
      throw mcpError("destination_changed", "The destination account changed after approval. Request a new approval.", 409);
    }
  }

  /**
   * A post left at "publishing" by a crash or restart may or may not have gone out, so it is never sent again
   * on its own. Recent ones are left alone because another process on this vault could still be sending them.
   */
  function recoverStalePublishing() {
    const recovered = [];
    for (const post of store.listPosts({ status: "publishing" })) {
      if (inFlight.has(post.id) || now() - Date.parse(post.updated_at) < STALE_PUBLISHING_MS) continue;
      markDeliveryUncertain(post);
      recovered.push(post.id);
    }
    return recovered;
  }

  async function publishDue({ profile_id, limit = 5, skip_youtube = false } = {}) {
    recoverStalePublishing();
    await reconcileUncertainPosts();
    const isDue = (post) =>
      post?.status === "scheduled" &&
      post.scheduled_at &&
      Date.parse(post.scheduled_at) <= now() &&
      !(Date.parse(currentRetry(post)?.next_at) > now()) &&
      !(skip_youtube && post.platform === "youtube");
    const readDue = () =>
      store
        .listPosts({ profileId: profile_id, status: "scheduled" })
        .filter(isDue)
        .slice(0, Math.max(1, Math.min(20, Number(limit) || 5)));
    let due = readDue();
    if (!due.length) return { count: 0, results: [] };
    if (publishingPaused()) {
      const results = due.map((post) => holdForPayment(post));
      return { count: results.length, results, paused: "plan_past_due" };
    }
    const accounts = new Map(due.map((post) => [`${post.profile_id}:${post.platform}`, post]));
    for (const { profile_id: brand, platform } of accounts.values()) await probeQuietly({ profile_id: brand, platform });
    // A signed-out account just put its posts on hold, so they are not due any more.
    const probed = due.map((post) => post.id);
    due = readDue().filter((post) => probed.includes(post.id));
    const results = [];
    for (const { id } of due) {
      // Sending the posts before this one takes time, and it may have been edited, moved, or canceled meanwhile.
      const post = store.getPost(id);
      if (!isDue(post)) continue;
      try {
        assertPlatformCanQueue(post.platform, env, "publish");
        if (post.platform === "youtube") assertYoutubeHumanApproval(post);
        assertPublishEntitlements(post);
        results.push(await sendPost({ post_id: post.id, force: true, scheduled: true }));
      } catch (error) {
        if (error.code === "publish_in_progress" || error.code === "post_changed" || error.code === "cadence_hold") continue;
        if (error.retry_at) {
          results.push({ post_id: post.id, retry_at: error.retry_at });
          continue;
        }
        const current = store.getPost(post.id);
        if (current && current.status === "scheduled") {
          current.status = "failed";
          current.error = { code: error.code || "publish_failed", message: error.message || "Publish failed." };
          current.updated_at = new Date(now()).toISOString();
          store.savePost(current);
        }
        results.push({
          post_id: post.id,
          error: { code: error.code || "publish_failed", message: error.message || "Publish failed." },
        });
      }
    }
    return { count: results.length, results };
  }

  let metricsRun = Promise.resolve();
  let metricsWaiting = 0;

  /** One at a time, so a person and the background refresh never read the same post twice. */
  function refreshMetrics({ profile_id = null, background = false, freshMs, signal, skip_youtube = false } = {}) {
    if (profile_id) requireProfile(profile_id);
    metricsWaiting += 1;
    const run = metricsRun
      .then(async () => {
        const run = { store, oauth: oauthConfig(env, oauth.redirectUri).google, fetchImpl, now, profileId: profile_id, background, signal, skipYoutube: skip_youtube };
        const { refreshed, waiting, stopped } = await refreshPostMetrics({ ...run, freshMs });
        await refreshChannelMetrics({ ...run, stopped });
        const networks = metricStatuses(store, profile_id);
        return { refreshed, waiting, networks: skip_youtube ? networks.filter((row) => row.platform !== "youtube") : networks };
      })
      .finally(() => {
        metricsWaiting -= 1;
      });
    metricsRun = run.catch(() => {});
    return run;
  }

  /** The owner's Refresh button: posts read in the last hour are left alone, and it works once every 10 minutes. */
  function claimOwnerRefresh() {
    return store.claimCooldown("owner_metrics_refresh", OWNER_REFRESH_COOLDOWN_MS);
  }

  const ownerRefresh = ({ signal } = {}) => refreshMetrics({ freshMs: OWNER_REFRESH_POST_MS, signal });

  async function refreshMetricsReport({ profile_id, skip_youtube = false } = {}) {
    const result = await refreshMetrics({ profile_id, skip_youtube });
    const profiles = profile_id ? [requireProfile(profile_id)] : store.listProfiles();
    return {
      ...result,
      brands: profiles.map((profile) => {
        const performance = store.brandMemory.brief(profile).performance || null;
        if (!skip_youtube || !performance) return { profile_id: profile.id, name: profile.name, performance };
        const networks = performance.networks && typeof performance.networks === "object" ? { ...performance.networks } : performance.networks;
        if (networks && !Array.isArray(networks)) delete networks.youtube;
        return {
          profile_id: profile.id,
          name: profile.name,
          performance: {
            ...performance,
            networks: Array.isArray(networks) ? networks.filter((row) => row.platform !== "youtube") : networks,
            top_winners: Array.isArray(performance.top_winners) ? performance.top_winners.filter((row) => row.platform !== "youtube") : performance.top_winners,
          },
        };
      }),
      note: `Each post is read at most once every ${REFRESH_HOURS} hours, a limited number per call. If waiting is above 0, call this again later.`,
    };
  }

  /** Lets another workspace connect accounts this one no longer uses. */
  function releaseUnusedIdentities(removed) {
    if (typeof releaseOAuthIdentities !== "function") return;
    const left = store.listConnections();
    const idsOf = (rows) =>
      rows.flatMap((row) => [
        row.page_id && `page:${row.page_id}`,
        row.instagram_id && `instagram:${row.instagram_id}`,
        row.channel_id && `youtube_channel:${row.channel_id}`,
        row.person_urn && `linkedin:${row.person_urn}`,
        row.pinterest_user_id && `pinterest:${row.pinterest_user_id}`,
        row.open_id && `tiktok:${row.open_id}`,
      ].filter(Boolean));
    const used = new Set(idsOf(left));
    const providers = new Set(removed.map((row) => providerForPlatform(row.platform)));
    for (const row of left) providers.delete(providerForPlatform(row.platform));
    releaseOAuthIdentities({
      tenantId,
      identities: idsOf(removed).filter((id) => !used.has(id)),
      // The login itself is let go only with the last account that came from it.
      providers: [...providers].map((provider) => (provider === "youtube" ? "google" : provider)),
    });
  }

  /** Instagram is reached through its Facebook Page, so it goes with the Page. */
  async function disconnectAccount({ profile_id, platform }) {
    const gone = platform === "facebook" ? ["facebook", "instagram"] : [platform];
    const removed = store.listConnections(profile_id).filter((row) => gone.includes(row.platform));
    if (removed.some((row) => row.platform === "youtube")) {
      const secrets = store.readSecrets(profile_id, "youtube") || {};
      const token = googleRevokeTokenFromSecrets(secrets);
      const stillUsed = store.listConnections().some((row) => {
        if (row.platform !== "youtube" || (row.profile_id === profile_id && gone.includes(row.platform))) return false;
        const other = store.readSecrets(row.profile_id, "youtube") || {};
        return googleRevokeTokenFromSecrets(other) === token && token;
      });
      if (!stillUsed) await revokeGoogleToken({ token, fetchImpl });
    }
    for (const row of removed) store.deleteConnection(row.profile_id, row.platform);
    releaseUnusedIdentities(removed);
    return { removed };
  }

  function removeMediaOf(posts) {
    for (const file of store.dropUnusedAssets(posts.flatMap(postAssetIds))) unlinkQuietly(file);
    for (const post of posts) dropPostThumbnail(store.homePaths.mediaDir, post.id);
  }

  function assertNotSending(post) {
    if (post.status === "publishing" || inFlight.has(post.id)) {
      throw mcpError("publish_in_progress", "This post is being sent right now. Try again in a minute.", 409);
    }
  }

  /** Owner page only, like deleteProfile. Neither touches what is already live on the networks. */
  async function deletePost({ post_id, by = null }) {
    const post = store.getPost(post_id);
    if (!post) throw mcpError("not_found", "That post was already deleted.", 404);
    assertNotSending(post);
    store.deletePost(post.id);
    removeMediaOf([post]);
    store.appendAudit({
      id: store.newId("aud"),
      at: new Date(now()).toISOString(),
      action: "post_deleted",
      profile_id: post.profile_id,
      post_id: post.id,
      ...(by ? { by } : {}),
    });
    return { post };
  }

  async function deleteProfile({ profile_id }) {
    const profile = requireProfile(profile_id);
    const posts = store.listPosts({ profileId: profile.id });
    posts.forEach(assertNotSending);
    const connections = store.listConnections(profile.id);
    store.deleteProfile(profile.id);
    removeMediaOf(posts);
    dropBrandLogo(store.homePaths.mediaDir, profile.id);
    releaseUnusedIdentities(connections);
    store.appendAudit({
      id: store.newId("aud"),
      at: new Date(now()).toISOString(),
      action: "profile_deleted",
      profile_id: profile.id,
      detail: `${posts.length} posts`,
    });
    return { profile, posts, connections };
  }

  function refreshAssetPublicUrl(asset) {
    if (!asset?.id) return null;
    asset.public_url = signedMediaUrl(baseUrl(), { assetId: asset.id, tenantId, key: store.key });
    store.saveAsset(asset);
    return asset.public_url;
  }

  function ownMediaAssetId(mediaUrl) {
    try {
      const url = new URL(String(mediaUrl || ""), baseUrl());
      const match = /^\/media\/assets\/([^/?#]+)/.exec(url.pathname);
      return match ? decodeURIComponent(match[1]) : "";
    } catch {
      return "";
    }
  }

  function mintFreshPublishMedia(post) {
    if (Array.isArray(post.media) && post.media.length) {
      post.media_urls = post.media
        .map((id) => store.getAsset(id))
        .filter(Boolean)
        .map((asset) => refreshAssetPublicUrl(asset))
        .filter(Boolean);
      if (post.media_urls[0]) post.media_url = post.media_urls[0];
      const first = store.getAsset(post.media[0]);
      if (first?.mime) post.media_content_type = first.mime;
    } else {
      const assetId = ownMediaAssetId(post.media_url);
      const asset = assetId ? store.getAsset(assetId) : null;
      if (asset) {
        post.media_url = refreshAssetPublicUrl(asset);
        if (asset.mime) post.media_content_type = asset.mime;
      }
    }
    if (post.thumbnail_asset_id) {
      const thumb = store.getAsset(post.thumbnail_asset_id);
      if (thumb) {
        post.thumbnail_url = refreshAssetPublicUrl(thumb);
        post.thumbnail_path = thumb.media_path;
        post.thumbnail_content_type = thumb.mime;
      }
    }
  }

  function saveImportedAsset({ filename, mime, bytes, source }) {
    const cleanMime = assertMediaSignature(bytes, mime);
    const written = writeAssetFile(mediaRoot, filename, bytes);
    const asset = {
      id: store.newId("asset"),
      filename: written.name,
      mime: cleanMime,
      size: written.size,
      media_path: written.path,
      source: source || "upload",
      created_at: new Date(now()).toISOString(),
    };
    asset.public_url = signedMediaUrl(baseUrl(), { assetId: asset.id, tenantId, key: store.key });
    inspectSavedAsset(asset);
    return publicAsset(asset);
  }

  const ai = createAiStudio({
    store,
    env,
    fetchImpl,
    now,
    tenantId,
    getPlan: currentAiPlan,
    saveGeneratedAsset: (input) => saveImportedAsset(input),
    lookupImpl,
  });

  async function stageMedia({ filename, bytes_base64, mime }) {
    const bytes = Buffer.from(String(bytes_base64 || ""), "base64");
    if (!bytes.length || bytes.length > STAGE_MEDIA_MAX_BYTES) {
      throw mcpError("invalid_media", "stage_media accepts between 1 byte and 8 MB. Use create_upload_url or import_media for larger files.");
    }
    const cleanMime = assertMime(mime);
    return { asset: saveImportedAsset({ filename: filename || "upload.bin", mime: cleanMime, bytes, source: "stage_media" }) };
  }

  async function createUploadUrl({ filename, mime, size, profile_id } = {}) {
    const cleanMime = assertMime(mime);
    const bytes = Number(size);
    if (!Number.isFinite(bytes) || bytes < 1 || bytes > UPLOAD_MAX_BYTES) {
      throw mcpError("invalid_media", "size must be between 1 byte and 100 MB.");
    }
    const assetId = store.newId("asset");
    const token = signUploadToken({ assetId, mime: cleanMime, size: bytes, tenantId }, store.key);
    store.saveAsset({
      id: assetId,
      filename: safeMediaName(filename),
      mime: cleanMime,
      size: bytes,
      media_path: null,
      pending: true,
      ...(profile_id && store.getProfile(profile_id) ? { profile_id } : {}),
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
    if (String(payload.tenant_id || "owner") !== String(tenantId || "owner")) {
      throw mcpError("invalid_upload", "Upload link is not valid.", 400);
    }
    const pending = store.getAsset(payload.asset_id);
    if (!pending) throw mcpError("not_found", "Upload asset was not found.", 404);
    if (!pending.pending || pending.media_path) {
      throw mcpError("upload_reused", "This upload link was already used.", 409);
    }
    let written;
    try {
      written = await writeUploadStream(mediaRoot, pending.filename, req, payload.size);
      assertMediaSignatureFile(written.path, pending.mime);
    } catch (error) {
      unlinkQuietly(written?.path);
      throw error;
    }
    const asset = {
      ...pending,
      media_path: written.path,
      size: written.size,
      pending: false,
    };
    asset.public_url = signedMediaUrl(baseUrl(), { assetId: asset.id, tenantId, key: store.key });
    inspectSavedAsset(asset, { profileId: pending.profile_id });
    return publicAsset(asset);
  }

  async function importMedia({ source }) {
    const raw = String(source || "").trim();
    if (!raw) throw mcpError("invalid_media", "source is required.");
    const existing = store.getAsset(raw);
    if (existing?.media_path) return { asset: publicAsset(existing) };
    const url = assertPublicHttpsUrl(raw);
    return withMediaImportSlot(async () => {
      mkdirSync(mediaRoot, { recursive: true, mode: 0o700 });
      const tempPath = join(mediaRoot, `import-${store.newId("tmp")}.part`);
      try {
        const downloaded = await downloadHttpsMediaToFile(url, tempPath, fetchImpl, lookupImpl ? { lookupImpl } : {});
        const finalName = storedMediaName(downloaded.filename || "import.bin");
        const finalPath = join(mediaRoot, finalName);
        renameSync(downloaded.path, finalPath);
        const asset = {
          id: store.newId("asset"),
          filename: finalName,
          mime: assertMime(downloaded.mime),
          size: downloaded.size,
          media_path: finalPath,
          source: "import_media",
          created_at: new Date(now()).toISOString(),
        };
        asset.public_url = signedMediaUrl(baseUrl(), { assetId: asset.id, tenantId, key: store.key });
        inspectSavedAsset(asset);
        return { asset: publicAsset(asset) };
      } catch (error) {
        unlinkQuietly(tempPath);
        throw error;
      }
    }, tenantId);
  }

  async function uploadMedia(input = {}) {
    if (input.source) return importMedia({ source: input.source });
    if (input.filename && input.mime && input.size) {
      return createUploadUrl({ filename: input.filename, mime: input.mime, size: input.size, profile_id: input.profile_id });
    }
    throw mcpError(
      "invalid_media",
      "Upload a file with a signed link, or import a public https URL. Do not paste the file as base64.",
      400,
    );
  }

  async function connectSocials({ profile_id, network } = {}) {
    assertHostedCallbackOrLocal(env);
    if (profile_id) requireProfile(profile_id);
    assertNetworkAvailable(network, env);
    const id = store.newId("disc");
    store.saveDiscovery({
      id,
      profile_id: profile_id || null,
      network: network || null,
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
    assertHostedCallbackOrLocal(env);
    const discovery = store.getDiscovery(discoveryId);
    if (!discovery) throw mcpError("not_found", "Connect session not found.", 404);
    assertNetworkAvailable(provider, env);
    const profileId = discovery.profile_id || store.listProfiles()[0]?.id;
    if (!profileId) throw mcpError("unknown_profile", "Create a brand before connecting socials.");
    const started = await oauth.beginProvider(profileId, provider, [], {
      open: false,
      discovery: true,
      extraState: { discovery_id: discoveryId, reconnect: Boolean(discovery.reconnect) },
    });
    return started;
  }

  async function finishDiscovery({ state, code, config }) {
    const discovery = store.getDiscovery(state.discovery_id);
    if (!discovery) throw mcpError("not_found", "Connect session not found.", 404);
    if (state.provider === "meta") {
      const { userToken, expiresIn } = await exchangeMetaUserToken(code, config, fetchImpl);
      const pages = await listMetaPages(userToken, fetchImpl);
      discovery.status = "discovered";
      discovery.network = "meta";
      discovery.user_token_enc = null;
      discovery.expires_in = expiresIn;
      discovery.accounts = discoveredAccountRows({
        network: "meta",
        pages,
        profiles: store.listProfiles(),
        fallbackProfileId: discovery.profile_id,
      });
      let metaUserId = "";
      try {
        const meUrl = new URL("https://graph.facebook.com/v22.0/me");
        meUrl.searchParams.set("fields", "id");
        const me = await fetchImpl(meUrl, { headers: { authorization: `Bearer ${userToken}` } });
        const mePayload = JSON.parse(await me.text());
        metaUserId = String(mePayload?.id || "");
      } catch {
        metaUserId = "";
      }
      discovery.secrets_enc = encryptJson({ user_token: userToken, pages, expires_in: expiresIn, meta_user_id: metaUserId }, "discovery", store.key);
      delete discovery.secrets_tmp;
      store.saveDiscovery(discovery);
    } else if (state.provider === "youtube") {
      const payload = await exchangeGoogleUserToken(code, config, fetchImpl);
      const channels = await listYouTubeChannels(payload.access_token, fetchImpl);
      discovery.status = "discovered";
      discovery.network = "youtube";
      discovery.accounts = discoveredAccountRows({
        network: "youtube",
        channels,
        profiles: store.listProfiles(),
        fallbackProfileId: discovery.profile_id,
      });
      discovery.secrets_enc = encryptJson(
        {
          access_token: payload.access_token,
          refresh_token: payload.refresh_token,
          expires_in: payload.expires_in,
          channels,
          google_account_id: await googleAccountId(payload.access_token),
        },
        "discovery",
        store.key,
      );
      store.saveDiscovery(discovery);
    } else if (state.provider === "linkedin") {
      const payload = await exchangeLinkedInToken(code, config, fetchImpl);
      const member = await fetchLinkedInProfile(payload.access_token, fetchImpl);
      discovery.status = "discovered";
      discovery.network = "linkedin";
      discovery.accounts = discoveredAccountRows({ network: "linkedin", members: [member], fallbackProfileId: discovery.profile_id });
      discovery.secrets_enc = encryptJson({ member, login: linkedInSecrets(payload, now()) }, "discovery", store.key);
      store.saveDiscovery(discovery);
    } else if (state.provider === "pinterest") {
      const payload = await exchangePinterestToken(code, config, fetchImpl);
      const member = await fetchPinterestAccount(payload.access_token, config, fetchImpl);
      discovery.status = "discovered";
      discovery.network = "pinterest";
      discovery.accounts = discoveredAccountRows({ network: "pinterest", members: [member], fallbackProfileId: discovery.profile_id });
      discovery.secrets_enc = encryptJson({ member, login: pinterestSecrets(payload, now()) }, "discovery", store.key);
      store.saveDiscovery(discovery);
    } else if (state.provider === "tiktok") {
      const payload = await exchangeTikTokToken(code, config, fetchImpl, state.code_verifier || "");
      const token = payload.access_token || payload.data?.access_token;
      const member = await fetchTikTokUser(token, fetchImpl);
      discovery.status = "discovered";
      discovery.network = "tiktok";
      discovery.accounts = discoveredAccountRows({ network: "tiktok", members: [member], fallbackProfileId: discovery.profile_id });
      discovery.secrets_enc = encryptJson({ member, login: tiktokSecrets(payload, now()) }, "discovery", store.key);
      store.saveDiscovery(discovery);
    } else {
      throw mcpError("invalid_provider", "Discovery currently supports Meta, YouTube, LinkedIn, Pinterest, and TikTok.");
    }
    if (discovery.reconnect || state.reconnect) {
      await refreshMappedTokensFromDiscovery(discovery);
    }
    return {
      status: 302,
      location: `${baseUrl()}/connect/${discovery.id}${discovery.reconnect ? "?reconnect=1" : ""}`,
    };
  }

  function refreshMetaConnections(connections, secretsTmp, discovery) {
    for (const connection of connections) {
      if (connection.platform !== "facebook" && connection.platform !== "instagram") continue;
      const page = (secretsTmp.pages || []).find((row) => row.id === connection.page_id);
      if (!page) continue;
      store.saveConnection(
        {
          ...connection,
          status: "connected",
          status_reason: null,
          avatar: page.avatar || connection.avatar || "",
        },
        {
          page_access_token: page.access_token,
          user_access_token: secretsTmp.user_token,
          expires_at: new Date(now() + (Number(secretsTmp.expires_in || discovery.expires_in) || 3600) * 1000).toISOString(),
        },
      );
    }
  }

  function refreshYouTubeConnections(connections, secretsTmp) {
    for (const connection of connections) {
      if (connection.platform !== "youtube") continue;
      const channel = (secretsTmp.channels || []).find((row) => row.channel_id === connection.channel_id);
      if (!channel) continue;
      store.saveConnection(
        {
          ...connection,
          status: "connected",
          status_reason: null,
          avatar: channel.avatar || connection.avatar || "",
        },
        {
          access_token: secretsTmp.access_token,
          refresh_token: secretsTmp.refresh_token,
          expires_at: new Date(now() + (Number(secretsTmp.expires_in) || 3600) * 1000).toISOString(),
        },
      );
    }
  }

  /** The brand connection that already uses the account behind a LinkedIn or Pinterest login. */
  function holderOf(network, member) {
    const key = ONE_BRAND_LOGINS[network];
    return store.listConnections().find((row) => row.platform === network && row[key] === member[key]);
  }

  async function refreshOneBrandLogin(network, { member, login }) {
    const connection = holderOf(network, member);
    if (!connection) return;
    store.saveConnection(
      {
        ...connection,
        status: "connected",
        status_reason: null,
        avatar: member.avatar || connection.avatar || "",
        ...(member.boards ? { boards: member.boards, ...keptBoard(member, connection) } : {}),
      },
      login,
    );
    if (network === "pinterest") await moveStrandedPins(connection.profile_id);
  }

  async function refreshMappedTokensFromDiscovery(discovery) {
    const secretsTmp = decryptJson(discovery.secrets_enc, "discovery", store.key);
    const connections = store.listConnections();
    if (discovery.network === "meta") refreshMetaConnections(connections, secretsTmp, discovery);
    if (discovery.network === "youtube") refreshYouTubeConnections(connections, secretsTmp);
    if (ONE_BRAND_LOGINS[discovery.network]) await refreshOneBrandLogin(discovery.network, secretsTmp);
    const unresolved = unresolvedReconnectRows({
      discovered: discovery.accounts || [],
      connections: store.listConnections().filter((row) => !ONE_BRAND_LOGINS[discovery.network] || row.platform === discovery.network),
    });
    discovery.unresolved = unresolved;
    store.saveDiscovery(discovery);
    store.saveReconnectState(reconnectKey(discovery.network, discovery.profile_id), {
      discovery_id: discovery.id,
      refreshed_at: new Date(now()).toISOString(),
      unresolved,
    });
    return unresolved;
  }

  /** The accounts to claim: only ones this sign-in really manages, and only if they are going to a brand. */
  function accountsToClaim(network, signIn, chosen) {
    const assigned = chosen.filter((link) => link.profile_id && link.profile_id !== "unassigned");
    if (network === "youtube") {
      const channels = (signIn.channels || []).filter((channel) => assigned.some((link) => link.channel_id === channel.channel_id));
      return channels.map((channel) => ({ platform: "youtube", channel_id: channel.channel_id }));
    }
    if (ONE_BRAND_LOGINS[network]) {
      const key = ONE_BRAND_LOGINS[network];
      const id = signIn.member[key];
      return assigned.some((link) => link[key] === id) ? [{ platform: network, [key]: id }] : [];
    }
    return (signIn.pages || []).flatMap((page) => {
      const links = assigned.filter((link) => link.page_id === page.id);
      const instagram = links.some((link) => link.instagram || link.platform === "instagram");
      return links.length ? [{ platform: "facebook", page_id: page.id, instagram_id: instagram ? page.instagram_id : "" }] : [];
    });
  }

  function claimAccounts(network, signIn, rows) {
    if (typeof bindOAuthIdentity !== "function" || !rows.length) return;
    const login = {
      meta: ["meta", signIn.meta_user_id],
      youtube: ["google", signIn.google_account_id],
      linkedin: ["linkedin", signIn.member?.person_urn],
      pinterest: ["pinterest", signIn.member?.pinterest_user_id],
      tiktok: ["tiktok", signIn.member?.open_id],
    }[network];
    const accounts = rows.flatMap((row) => [["page", row.page_id], ["instagram", row.instagram_id], ["youtube_channel", row.channel_id]]);
    for (const [provider, accountId] of [login, ...accounts]) if (accountId) bindOAuthIdentity({ tenantId, provider, accountId });
  }

  /** A LinkedIn or Pinterest login goes to the brand it was started for, or back to the brand that already has this account. */
  function assertStartedBrand(discovery, member, chosen) {
    const label = PLATFORM_LABELS[discovery.network];
    const holder = holderOf(discovery.network, member);
    const allowed = holder?.profile_id || discovery.profile_id;
    for (const link of chosen) {
      if (!link.profile_id || link.profile_id === "unassigned") continue;
      if (allowed && link.profile_id !== allowed) {
        const name = store.getProfile(allowed)?.name || allowed;
        throw mcpError("brand_mismatch", `This ${label} sign-in is for ${name}. To use ${label} with another brand, start from that brand.`, 409);
      }
      requireProfile(link.profile_id);
    }
  }

  async function linkDiscoveredAccounts({ discovery_id, links }) {
    const discovery = store.getDiscovery(discovery_id);
    if (!discovery?.secrets_enc) throw mcpError("not_found", "No discovered accounts to link.", 404);
    const secretsTmp = decryptJson(discovery.secrets_enc, "discovery", store.key);
    assertOneAccountOneBrand(links);
    const chosen = Array.isArray(links) ? links : [];
    if (!chosen.length) throw mcpError("invalid_request", "Select at least one account to link.");
    if (ONE_BRAND_LOGINS[discovery.network]) assertStartedBrand(discovery, secretsTmp.member, chosen);
    if (chosen.some((link) => link.board_id && !secretsTmp.member?.boards?.some((board) => board.id === link.board_id))) {
      throw mcpError("invalid_board", "That board is not on this Pinterest account.", 400);
    }
    const claims = accountsToClaim(discovery.network, secretsTmp, chosen);
    try {
      claimAccounts(discovery.network, secretsTmp, claims);
      saveLinkedAccounts(discovery, secretsTmp, chosen);
    } catch (error) {
      releaseUnusedIdentities(claims);
      throw error;
    }
    discovery.status = "linked";
    delete discovery.secrets_enc;
    store.saveDiscovery(discovery);
    if (discovery.network === "pinterest") for (const { profile_id } of chosen) await moveStrandedPins(profile_id);
    const onboarding = await completeMappingOnboarding();
    return { discovery_id, connections: store.listConnections(), profiles: store.listProfiles(), onboarding };
  }

  function saveLinkedAccounts(discovery, secretsTmp, chosen) {
    if (ONE_BRAND_LOGINS[discovery.network]) {
      const { member, login } = secretsTmp;
      const key = ONE_BRAND_LOGINS[discovery.network];
      const link = chosen.find((row) => row.profile_id && row.profile_id !== "unassigned" && row[key] === member[key]);
      const board = link && member.boards ? { ...defaultBoard(member.boards, link.board_id), ...(link.board_id ? {} : keptBoard(member, store.getConnection(link.profile_id, "pinterest"))) } : {};
      if (link) store.saveConnection({ profile_id: link.profile_id, platform: discovery.network, ...member, ...board }, login);
    }
    if (discovery.network === "meta") {
      const pages = secretsTmp.pages || [];
      for (const link of chosen) {
        if (!link.profile_id || link.profile_id === "unassigned") continue;
        const page = pages.find((row) => row.id === link.page_id);
        if (!page) continue;
        const profileId = normalizeProfileId(link.profile_id || discovery.profile_id);
        if (!store.getProfile(profileId)) {
          store.upsertProfile({ id: profileId, name: link.brand_name || page.name });
        }
        const secrets = {
          page_access_token: page.access_token,
          user_access_token: secretsTmp.user_token,
          expires_at: new Date(now() + (Number(secretsTmp.expires_in || discovery.expires_in) || 3600) * 1000).toISOString(),
        };
        const instagramOnly = link.platform === "instagram" || (link.instagram && link.facebook === false);
        if (!instagramOnly && link.facebook !== false) {
          store.saveConnection(
            {
              profile_id: profileId,
              platform: "facebook",
              account_label: page.name,
              page_id: page.id,
              instagram_id: page.instagram_id || null,
              avatar: page.avatar || "",
            },
            secrets,
          );
        }
        if ((link.instagram || instagramOnly) && page.instagram_id) {
          store.saveConnection(
            {
              profile_id: profileId,
              platform: "instagram",
              account_label: page.instagram_username ? `@${page.instagram_username}` : page.instagram_id,
              instagram_id: page.instagram_id,
              page_id: page.id,
              avatar: page.instagram_avatar || page.avatar || "",
            },
            secrets,
          );
        }
      }
    }
    if (discovery.network === "youtube") {
      for (const link of chosen) {
        if (!link.profile_id || link.profile_id === "unassigned") continue;
        const channel = (secretsTmp.channels || []).find((row) => row.channel_id === link.channel_id);
        if (!channel) continue;
        const profileId = normalizeProfileId(link.profile_id || discovery.profile_id);
        if (!store.getProfile(profileId)) store.upsertProfile({ id: profileId, name: link.brand_name || channel.title });
        store.saveConnection(
          {
            profile_id: profileId,
            platform: "youtube",
            account_label: channel.account_label,
            channel_id: channel.channel_id,
            avatar: channel.avatar || "",
          },
          {
            access_token: secretsTmp.access_token,
            refresh_token: secretsTmp.refresh_token,
            expires_at: new Date(now() + (Number(secretsTmp.expires_in) || 3600) * 1000).toISOString(),
          },
        );
      }
    }
  }

  async function completeMappingOnboarding() {
    const stamp = new Date(now()).toISOString();
    store.saveOnboarding({
      mapping_saved_at: stamp,
      safe_mode: true,
      first_draft: { status: "waiting", post_id: null },
    });
    if (!store.getOnboarding().practice_created) {
      for (const profile of store.listProfiles()) {
        const connection = store.listConnections(profile.id).find((row) => livePlatforms(env).includes(row.platform));
        if (!connection) continue;
        await createDraft({
          profile_id: profile.id,
          platform: connection.platform,
          caption: practiceCaption(profile.name),
          sample_only: true,
        });
      }
      store.saveOnboarding({ practice_created: true });
    }
    return {
      banner: SAFE_MODE_BANNER,
      ...deskOnboarding(),
    };
  }

  async function startReconnect({ provider, profile_id } = {}) {
    assertHostedCallbackOrLocal(env);
    assertNetworkAvailable(provider, env);
    const network = ONE_BRAND_LOGINS[provider] ? provider : provider === "google" || provider === "youtube" ? "youtube" : "meta";
    const logins = ONE_BRAND_LOGINS[network] ? store.listConnections().filter((row) => row.platform === network) : [];
    const signedOut = logins.find((row) => row.status !== "connected") || logins[0];
    const profileId = store.getProfile(profile_id)?.id || signedOut?.profile_id || store.listProfiles()[0]?.id;
    if (!profileId) throw mcpError("unknown_profile", "Create a brand before reconnecting.");
    const id = store.newId("disc");
    store.saveDiscovery({
      id,
      profile_id: profileId,
      network,
      status: "pending",
      reconnect: true,
      created_at: new Date(now()).toISOString(),
    });
    store.saveReconnectState(reconnectKey(network, profileId), { discovery_id: id, at: new Date(now()).toISOString() });
    return {
      discovery_id: id,
      connect_url: `${baseUrl()}/connect/${id}?reconnect=1`,
      reconnect_url: `${baseUrl()}/connect/${id}?reconnect=1`,
      action: reconnectActionCopy(network),
    };
  }

  function heldPostsForProvider(provider) {
    const platforms = ONE_BRAND_LOGINS[provider] ? [provider] : provider === "google" || provider === "youtube" ? ["youtube"] : ["facebook", "instagram"];
    return store.listPosts().filter((post) => platforms.includes(post.platform) && (post.status === "on_hold" || post.status === "failed"));
  }

  async function rescheduleFailedPosts({ provider } = {}) {
    const posts = heldPostsForProvider(provider);
    const rescheduled = [];
    for (const post of posts) {
      if (!platformIsLive(post.platform, { env })) continue;
      const next = nextValidSlot(post.scheduled_at, now());
      const unchanged = post.approval?.content_hash && post.approval.content_hash === draftContentHash(post);
      post.scheduled_at = next;
      post.status = "scheduled";
      post.hold_reason = null;
      post.error = null;
      if (!unchanged || post.platform === "youtube") post.approval = null;
      post.updated_at = new Date(now()).toISOString();
      store.savePost(post);
      rescheduled.push(post);
    }
    return { rescheduled, auto_resumed: false };
  }

  function requireOwnedPost(postId) {
    const post = store.getPost(postId);
    if (!post) throw mcpError("not_found", "Post not found.", 404);
    store.assertProfileWritable(post.profile_id);
    return post;
  }

  async function movePostToDraft({ post_id }) {
    const post = requireOwnedPost(post_id);
    if (!["failed", "scheduled", "on_hold", "delivery_uncertain"].includes(post.status)) {
      throw mcpError("invalid_status", "Only a failed, scheduled, held, or unconfirmed post can move back to Drafts.", 409);
    }
    post.status = "draft";
    post.scheduled_at = null;
    post.schedule_bound = false;
    post.hold_reason = null;
    post.updated_at = new Date(now()).toISOString();
    store.savePost(post);
    store.appendAudit({
      id: store.newId("aud"),
      at: post.updated_at,
      action: "moved_to_draft",
      profile_id: post.profile_id,
      post_id: post.id,
    });
    return { post };
  }

  async function retryFailedPost({ post_id }) {
    const post = requireOwnedPost(post_id);
    if (post.status === "delivery_uncertain") {
      const checked = await reconcileUncertainPost(post);
      if (checked.resolved) return { post: checked.post, already_live: true };
      post.status = "failed";
      post.error = { code: "delivery_uncertain", message: checked.message || deliveryUncertainCopy(post.platform) };
      post.updated_at = new Date(now()).toISOString();
      store.savePost(post);
    } else if (post.status !== "failed") {
      throw mcpError("invalid_status", "Only a failed post can be retried.", 409);
    }
    assertPlatformCanQueue(post.platform, env, "publish");
    if (post.platform === "youtube") assertYoutubeHumanApproval(post);
    return publishPost({ post_id: post.id, force: true });
  }

  async function rescheduleFailedPost({ post_id, hours = 1 }) {
    const post = requireOwnedPost(post_id);
    if (post.status !== "failed") throw mcpError("invalid_status", "Only a failed post can be rescheduled.", 409);
    assertPlatformCanQueue(post.platform, env, "schedule");
    const waitHours = Math.max(1, Math.min(24, Number(hours) || 1));
    const next = new Date(now() + waitHours * 60 * 60 * 1000).toISOString();
    post.scheduled_at = next;
    post.status = "scheduled";
    post.error = null;
    post.hold_reason = null;
    post.schedule_bound = true;
    if (post.platform === "youtube") post.approval = null;
    post.updated_at = new Date(now()).toISOString();
    store.savePost(post);
    store.appendAudit({
      id: store.newId("aud"),
      at: post.updated_at,
      action: "rescheduled_failed",
      profile_id: post.profile_id,
      post_id: post.id,
      detail: post.scheduled_at,
    });
    return { post };
  }

  async function restoreApprovedVersion({ post_id }) {
    const post = store.getPost(post_id);
    if (!post?.approved_snapshot) throw mcpError("not_found", "No approved version is saved for this post.", 404);
    const snap = post.approved_snapshot;
    Object.assign(post, {
      title: snap.title,
      description: snap.description,
      caption: snap.caption,
      tags: snap.tags,
      privacy_status: snap.privacy_status,
      media_path: snap.media_path,
      media_url: snap.media_url,
      ...Object.fromEntries(["link_url", "board_id", "board_name", "alt_text"].filter((key) => snap[key] || post[key]).map((key) => [key, snap[key] || null])),
      media: snap.media,
      scheduled_at: snap.scheduled_at,
      schedule_bound: snap.schedule_bound ?? post.schedule_bound,
      approval: snap.approval,
      approval_removed: false,
      approval_diff: [],
      status_label: null,
    });
    post.updated_at = new Date(now()).toISOString();
    store.savePost(post);
    return { post, ...approvalFields(post) };
  }

  async function turnOnPublishing({ profile_id }) {
    requireProfile(profile_id);
    const onboarding = store.getOnboarding();
    store.saveOnboarding({
      publishing_enabled: { ...onboarding.publishing_enabled, [profile_id]: true },
    });
    return { profile_id, publishing_enabled: true };
  }

  /**
   * Owner-initiated "send it": turns on publishing for the brand and hands the
   * approved post to the due loop (now, or at its already chosen future time).
   */
  async function queueApprovedPost({ post_id }) {
    return withPostDecisionLock(post_id, async () => {
      const post = store.getPost(post_id);
      if (!post) throw mcpError("not_found", "Post not found.", 404);
      if (post.sample_only) return { post, queued: false };
      if (["published", "publishing", "handed_off"].includes(post.status)) return { post, queued: false };
      if (post.publish_queued_at && post.status === "scheduled" && approvalIsValid(post)) return { post, queued: false };
      if (post.status === "delivery_uncertain") {
        throw mcpError("delivery_uncertain", deliveryUncertainCopy(post.platform), 409);
      }
      assertPlatformCanQueue(post.platform, env, "publish");
      if (!approvalIsValid(post)) throw mcpError("approval_required", "Review and approve this post first.", 403);
      await turnOnPublishing({ profile_id: post.profile_id });
      post.status = "scheduled";
      if (!post.scheduled_at) {
        // The owner approved "now", not a time. Binding this stamp would void the approval it came from.
        post.scheduled_at = new Date(now()).toISOString();
        post.schedule_bound = false;
      }
      slotQueuedPost(post);
      post.error = null;
      post.hold_reason = null;
      post.publish_queued_at = new Date(now()).toISOString();
      post.updated_at = post.publish_queued_at;
      store.savePost(post);
      refreshBrandCadenceState(post.profile_id);
      return {
        post,
        queued: true,
        rolled_over: slotRollover(post),
        rollover_reason: post.schedule_adjusted?.rollover_reason || null,
      };
    });
  }

  function publishingEnabled(profileId) {
    const onboarding = store.getOnboarding();
    return !onboarding.mapping_saved_at || Boolean(onboarding.publishing_enabled?.[profileId]);
  }

  async function reconcileUncertainPost(post) {
    if (!post || post.status !== "delivery_uncertain") return { post, resolved: false };
    if (!["instagram", "facebook"].includes(post.platform)) {
      return {
        post,
        resolved: false,
        message: deliveryUncertainCopy(post.platform),
        action: `Check on ${post.platform}`,
      };
    }
    const connection = store.getConnection(post.profile_id, post.platform);
    const secrets = store.readSecrets(post.profile_id, post.platform);
    let live = null;
    try {
      live = await findLiveMetaPost({ post, connection, secrets, fetchImpl });
    } catch {
      live = null;
    }
    if (live?.platform_post_id) {
      post.platform_post_id = live.platform_post_id;
      post.published_url = live.published_url || post.published_url;
      post.status = "published";
      post.error = null;
      post.published_at = post.published_at || new Date(now()).toISOString();
      post.updated_at = new Date(now()).toISOString();
      store.savePost(post);
      return { post, resolved: true, published_url: post.published_url, platform_post_id: post.platform_post_id };
    }
    return {
      post,
      resolved: false,
      message: `We still cannot find this post on ${post.platform === "instagram" ? "Instagram" : "Facebook"}. Open the account and look for it. If it is not there, you can retry.`,
      action: `Check on ${post.platform}`,
      retry_ok: true,
    };
  }

  async function reconcileUncertainPosts() {
    const rows = store.listPosts({ status: "delivery_uncertain" }).filter((post) => ["instagram", "facebook"].includes(post.platform));
    const results = [];
    for (const post of rows) results.push(await reconcileUncertainPost(post));
    return results;
  }

  async function checkDelivery({ post_id }) {
    const post = store.getPost(post_id);
    if (!post) throw mcpError("not_found", "Post not found.", 404);
    if (post.status !== "delivery_uncertain") return { post, checked: false };
    const result = await reconcileUncertainPost(post);
    return {
      post: result.post,
      checked: true,
      resolved: Boolean(result.resolved),
      message: result.resolved ? "This post is live." : result.message || deliveryUncertainCopy(post.platform),
      action: result.resolved ? "Open the live post" : result.action || `Check on ${post.platform}`,
      published_url: result.post.published_url,
      platform_post_id: result.post.platform_post_id,
      retry_ok: Boolean(result.retry_ok),
    };
  }

  recoverStalePublishing();
  enforceYoutubeReviewPolicy();

  const self = {
    store,
    // Media paths are stored resolved, so a vault behind a symlink has two spellings.
    vaultRoots: [...new Set([store.homePaths.root, realpathSync(store.homePaths.root)])],
    oauth,
    tenantId,
    now,
    baseUrl,
    linkedinConfigured: () => linkedinConfigured(env),
    pinterestConfigured: () => pinterestConfigured(env),
    tiktokConfigured: () => tiktokConfigured(env),
    async tiktokCreatorInfo(profileId) {
      const connection = store.getConnection(profileId, "tiktok");
      if (!connection?.open_id) throw mcpError("tiktok_not_connected", "Reconnect TikTok.", 409);
      return queryCreatorInfo({
        secrets: store.readSecrets(profileId, "tiktok"),
        oauth: oauthConfig(env, oauth.redirectUri).tiktok,
        fetchImpl,
        now: now(),
        onSecrets: (next) => store.updateSecrets(profileId, "tiktok", next),
      });
    },
    commandCenterEntitled,
    bindBilling,
    publishingPaused,
    /** True while something in this process depends on the engine staying in memory. */
    busy: () => sending.size > 0 || metricsWaiting > 0 || oauth.busy() || Boolean(self.liveStudio?.busy()),
    publicStatus,
    upsertProfile,
    listAccounts,
    checkAccountHealth,
    verifyLiveConnections,
    connectAccounts,
    connectBluesky,
    setPinterestBoard,
    createDraft,
    updateDraft,
    scoreDraftPost,
    autoFormatSavedDraft,
    ownerEditDraft,
    schedulePost,
    cancelScheduledPost,
    getPostStatus,
    requestApproval,
    ownerDecide,
    updateBrandMemory,
    setTrustMode,
    listPendingApprovals,
    queueAccountAction,
    ownerDecideAccountAction,
    ownerApproveAll,
    getPostingPermissions,
    assertApprovedForAssistant,
    listPosts,
    cadenceStatus(input = {}) {
      return buildCadenceStatus({ store, now }, input);
    },
    weeklyGoals(input = {}) {
      return weeklyGoalsFromEngine({ store, now }, input);
    },
    getBrandCadence,
    updateBrandCadence,
    respaceQueue,
    tickCadenceEscalation,
    queueCadenceConflicts() {
      refreshAllCadenceStates();
      return workspaceQueueConflicts({ profiles: store.listProfiles(), posts: store.listPosts(), now: now() });
    },
    saveCadenceWorkspaceSettings({ webhook_url, escalation_minutes } = {}) {
      if (webhook_url !== undefined) {
        const url = String(webhook_url || "").trim();
        if (url) assertPublicHttpsUrl(url);
        store.workspaceSettings.setCadenceWebhookUrl(url);
      }
      if (escalation_minutes !== undefined) store.workspaceSettings.setCadenceEscalationMinutes(escalation_minutes);
      return {
        webhook_url: store.workspaceSettings.cadenceWebhookUrl(),
        escalation_minutes: store.workspaceSettings.cadenceEscalationMinutes(),
      };
    },
    saveEvergreen(input = {}) {
      return saveEvergreenItem(self, input);
    },
    listEvergreen(input = {}) {
      return listEvergreenItems(self, input);
    },
    recycleEvergreen(input = {}) {
      return recycleEvergreenItem(self, input);
    },
    fillCadenceFromEvergreen(input = {}) {
      return fillCadenceFromEvergreen(self, input);
    },
    previewCsvImport(csv, input = {}) {
      return previewCsvImport(self, csv, { env, now: now(), ...input });
    },
    importCsv(csv, input = {}) {
      return importCsvAsReviewDrafts(self, csv, { env, ...input });
    },
    sampleCsv() {
      return SAMPLE_CSV;
    },
    async listYouTubePlaylistsForBrand(profileId) {
      const secrets = store.readSecrets(profileId, "youtube");
      return listYouTubePlaylists({
        secrets,
        oauth: oauthConfig(env, oauth.redirectUri).google,
        fetchImpl,
        onSecrets: async (next) => store.updateSecrets(profileId, "youtube", next),
      });
    },
    listAutolists,
    publishPost,
    publishDue,
    disconnectAccount,
    deletePost,
    deleteProfile,
    refreshMetrics,
    refreshMetricsReport,
    claimOwnerRefresh,
    ownerRefresh,
    stageMedia,
    createUploadUrl,
    completeUpload,
    importMedia,
    uploadMedia,
    connectSocials,
    startDiscoveryOAuth,
    linkDiscoveredAccounts,
    startReconnect,
    refreshMappedTokensFromDiscovery,
    heldPostsForProvider,
    rescheduleFailedPosts,
    movePostToDraft,
    retryFailedPost,
    rescheduleFailedPost,
    restoreApprovedVersion,
    turnOnPublishing,
    queueApprovedPost,
    publishingEnabled,
    checkDelivery,
    deskOnboarding,
    getDiscoveryPublic(id) {
      const discovery = store.getDiscovery(id);
      if (!discovery) return null;
      const { secrets_enc, secrets_tmp, ...rest } = discovery;
      return { ...rest, accounts: matchConnectedAccounts(rest.accounts, store.listConnections()) };
    },
    approvalFields,
    statuses: POST_STATUSES,
    ai,
    getAiCredits: () => ai.snapshot(),
    saveAiKey: (input) => ai.saveKey(input),
    clawbackAiBonusCredits: (input) => ai.clawbackBonusCredits(input),
    deleteAiKey: (provider) => ai.deleteKey(provider),
    generatePostCopy: (input) => ai.generateCopy(input),
    generatePostImage: (input) => ai.generateImage(input),
    grantAiBonusCredits: (input) => ai.grantBonusCredits(input),
  };
  self.liveStudio = createLiveStudio({ store, engine: self, env, fetchImpl, now, tenantId });
  return self;
}
