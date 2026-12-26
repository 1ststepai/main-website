import { readFileSync, statSync } from "node:fs";
import { logSafe, mcpError } from "../errors.js";
import { resolveSafeMediaPath } from "../mediaPath.js";
import { postedText } from "../postView.js";
import { beforePosting } from "./beforePosting.js";
import { providerError } from "./providerError.js";

const TOKEN_URL = "https://open.tiktokapis.com/v2/oauth/token/";
const API = "https://open.tiktokapis.com/v2";
/** Basic scope only — `username` needs `user.info.profile`, which PostPath does not request. */
const USER_INFO = `${API}/user/info/?fields=open_id,display_name,avatar_url`;
const CREATOR_INFO = `${API}/post/publish/creator_info/query/`;
const DIRECT_INIT = `${API}/post/publish/video/init/`;
const INBOX_INIT = `${API}/post/publish/inbox/video/init/`;
const STATUS_FETCH = `${API}/post/publish/status/fetch/`;

/** Default access life when TikTok omits expires_in (about a day). */
const DEFAULT_TOKEN_SECONDS = 86400;
/** TikTok accepts chunks from 5 MB up to 64 MB; a whole file smaller than that is one chunk. */
const CHUNK_SIZE = 10 * 1024 * 1024;
const STATUS_TRIES = 30;
const STATUS_WAIT_MS = 2_000;

export const TIKTOK_PRIVACY_LABELS = Object.freeze({
  PUBLIC_TO_EVERYONE: "Everyone",
  MUTUAL_FOLLOW_FRIENDS: "Friends",
  FOLLOWER_OF_CREATOR: "Followers",
  SELF_ONLY: "Only you",
});

export const TIKTOK_MUSIC_CONFIRMATION =
  "By posting, you agree to TikTok's Music Usage Confirmation";

async function readJson(response) {
  const text = typeof response.text === "function" ? await response.text() : "";
  if (!text) return {};
  try {
    return JSON.parse(text) || {};
  } catch {
    return {};
  }
}

const authFailed = () => mcpError("tiktok_auth_failed", "TikTok needs to be connected again.", 502);

function tiktokError(code, fallback, { response, payload, creates }) {
  if (Number(response?.status) === 401) return authFailed();
  const message = String(payload?.error?.message || payload?.error?.code || "");
  const readable = message && Number(response?.status) !== 504;
  return providerError(code, message || fallback, {
    response,
    payload: readable ? { error: { message } } : {},
    creates,
  });
}

function tikTokOk(payload) {
  const code = String(payload?.error?.code || "ok");
  return code === "ok" || code === "0";
}

/** What is kept for a login. Each renewal can bring a new refresh token. */
export function tiktokSecrets(payload, now = Date.now(), previous = {}) {
  const refreshSeconds = Number(payload.refresh_expires_in || payload.data?.refresh_expires_in);
  const access = payload.access_token || payload.data?.access_token;
  const refresh = payload.refresh_token || payload.data?.refresh_token || previous.refresh_token || "";
  const expiresIn = Number(payload.expires_in || payload.data?.expires_in) || DEFAULT_TOKEN_SECONDS;
  return {
    ...previous,
    access_token: access,
    refresh_token: refresh,
    expires_at: new Date(now + expiresIn * 1000).toISOString(),
    ...(refreshSeconds > 0 ? { refresh_expires_at: new Date(now + refreshSeconds * 1000).toISOString() } : {}),
    scope: String(payload.scope || payload.data?.scope || previous.scope || ""),
    open_id: String(payload.open_id || payload.data?.open_id || previous.open_id || ""),
  };
}

export async function requestTikTokToken(fields, oauth, fetchImpl = fetch) {
  const response = await fetchImpl(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_key: oauth.clientKey,
      client_secret: oauth.clientSecret,
      ...fields,
    }),
  });
  return { response, payload: await readJson(response) };
}

/** A login that works now, renewed first if it has ended. */
export async function tiktokAccess({ secrets, oauth, fetchImpl = fetch, now = Date.now(), onSecrets }) {
  if (!oauth?.clientKey || !oauth?.clientSecret) throw mcpError("network_unavailable", "TikTok is not set up on this PostPath server.", 400);
  const expires = Date.parse(secrets?.expires_at || "");
  if (secrets?.access_token && !(expires <= now + 60_000)) return secrets;
  if (!secrets?.refresh_token) throw authFailed();
  const { response, payload } = await requestTikTokToken(
    { grant_type: "refresh_token", refresh_token: secrets.refresh_token },
    oauth,
    fetchImpl,
  );
  if (response.status === 429 || response.status >= 500) {
    throw tiktokError("tiktok_refresh_failed", "TikTok could not refresh this login.", { response, payload, creates: "nothing" });
  }
  const token = payload.access_token || payload.data?.access_token;
  if (!response.ok || !token) throw authFailed();
  const next = tiktokSecrets(payload, now, secrets);
  if (onSecrets) await onSecrets(next);
  return next;
}

export async function probeTikTokToken({ secrets, oauth, fetchImpl = fetch, now, onSecrets }) {
  const signedOut = {
    ok: false,
    status: "needs_reconnect",
    reason: "The TikTok login expired or was removed. Reconnect TikTok.",
    last_verify_error: "The TikTok login expired or was removed. Reconnect TikTok.",
    provider_code: 401,
  };
  try {
    const fresh = await tiktokAccess({ secrets, oauth, fetchImpl, now, onSecrets });
    const { probeTikTokLive } = await import("../accountHealth.js");
    const probe = await probeTikTokLive({ token: fresh.access_token, fetchImpl });
    if (!probe.ok && !probe.transient && String(probe.provider_code) === "access_token_invalid") return signedOut;
    return probe;
  } catch (error) {
    if (error.code === "tiktok_auth_failed") return signedOut;
    if (error?.statusCode === 429 || error?.statusCode >= 500) {
      return { ok: false, status: "connected", reason: "TikTok could not be checked just now. PostPath will try again.", last_verify_warning: "TikTok could not be checked just now. PostPath will try again.", transient: true };
    }
  }
  return { ok: false, status: "connected", reason: "TikTok health check failed.", last_verify_warning: "TikTok health check failed.", transient: true };
}

export async function fetchTikTokUser(accessToken, fetchImpl = fetch) {
  const response = await fetchImpl(USER_INFO, { headers: { authorization: `Bearer ${accessToken}` } });
  const payload = await readJson(response);
  const user = payload.data?.user || {};
  if (!response.ok || !tikTokOk(payload)) {
    console.error(
      "[postpath] TikTok user info failed",
      Number(response.status) || 0,
      logSafe(payload?.error?.code || ""),
    );
    throw mcpError("oauth_failed", "The TikTok account could not be read.", 502);
  }
  const openId = String(user.open_id || "").slice(0, 80);
  if (!openId) throw mcpError("oauth_failed", "The TikTok account could not be read.", 502);
  // Username is optional (profile scope). Prefer @handle; otherwise display name or open_id — never `@Display Name`.
  const username = String(user.username || "").replace(/^@/, "").trim();
  const displayName = String(user.display_name || "").trim();
  const accountLabel = username ? `@${username}` : displayName || openId;
  return {
    open_id: openId,
    account_label: accountLabel.slice(0, 120),
    display_name: (displayName || username || openId).slice(0, 120),
    avatar: /^https:\/\//i.test(user.avatar_url || "") ? String(user.avatar_url).slice(0, 1000) : "",
  };
}

/** Fresh creator posting rules for the Approve screen. Required before a Direct Post. */
export async function queryCreatorInfo({ secrets, oauth, fetchImpl = fetch, now, onSecrets }) {
  const fresh = await tiktokAccess({ secrets, oauth, fetchImpl, now, onSecrets });
  const response = await fetchImpl(CREATOR_INFO, {
    method: "POST",
    headers: {
      authorization: `Bearer ${fresh.access_token}`,
      "content-type": "application/json; charset=UTF-8",
    },
    body: "{}",
  });
  const payload = await readJson(response);
  if (response.status === 401) throw authFailed();
  if (!response.ok || !tikTokOk(payload) || !payload.data) {
    throw tiktokError("tiktok_creator_info_failed", "TikTok could not load this creator's posting options.", {
      response,
      payload,
      creates: "nothing",
    });
  }
  const data = payload.data;
  const options = Array.isArray(data.privacy_level_options)
    ? data.privacy_level_options.filter((value) => Object.hasOwn(TIKTOK_PRIVACY_LABELS, value))
    : [];
  if (!options.length) {
    throw mcpError("tiktok_cannot_post", "This TikTok account cannot post from PostPath right now.", 409);
  }
  return {
    creator_avatar_url: String(data.creator_avatar_url || "").slice(0, 1000),
    creator_username: String(data.creator_username || "").slice(0, 120),
    creator_nickname: String(data.creator_nickname || data.creator_username || "TikTok").slice(0, 120),
    privacy_level_options: options,
    comment_disabled: Boolean(data.comment_disabled),
    duet_disabled: Boolean(data.duet_disabled),
    stitch_disabled: Boolean(data.stitch_disabled),
    max_video_post_duration_sec: Number(data.max_video_post_duration_sec) || 0,
  };
}

/**
 * Owner choices from the Approve screen. Direct Post requires an explicit privacy level; Draft Inbox does not.
 * Interaction toggles stay off unless the owner checks them. Branded content cannot use Only you.
 */
export function normalizeTikTokOptions(raw = {}, creator = null) {
  const mode = String(raw.publish_mode || raw.tiktok_publish_mode || "direct") === "inbox" ? "inbox" : "direct";
  const privacy = String(raw.privacy_level || raw.tiktok_privacy_level || "").trim();
  const allowComment = raw.allow_comment === true || raw.allow_comment === "1" || raw.allow_comment === "on";
  const allowDuet = raw.allow_duet === true || raw.allow_duet === "1" || raw.allow_duet === "on";
  const allowStitch = raw.allow_stitch === true || raw.allow_stitch === "1" || raw.allow_stitch === "on";
  const disclose = raw.commercial_disclosure === true || raw.commercial_disclosure === "1" || raw.commercial_disclosure === "on";
  const yourBrand = raw.your_brand === true || raw.your_brand === "1" || raw.your_brand === "on";
  const brandedContent = raw.branded_content === true || raw.branded_content === "1" || raw.branded_content === "on";
  const musicOk = raw.music_confirmation === true || raw.music_confirmation === "1" || raw.music_confirmation === "on";

  if (mode === "direct") {
    if (!privacy) throw mcpError("tiktok_privacy_required", "Choose who can see this TikTok before approving.", 400);
    if (creator && !creator.privacy_level_options.includes(privacy)) {
      throw mcpError("tiktok_privacy_invalid", "That privacy level is not available for this TikTok account.", 400);
    }
    if (disclose && brandedContent && privacy === "SELF_ONLY") {
      throw mcpError("tiktok_privacy_invalid", "Branded content cannot use Only you. Choose another privacy level.", 400);
    }
    if (disclose && !yourBrand && !brandedContent) {
      throw mcpError("tiktok_commercial_required", "Turn on Your Brand and/or Branded Content, or turn off commercial disclosure.", 400);
    }
    if (!musicOk) {
      throw mcpError("tiktok_music_required", "Confirm TikTok's Music Usage Confirmation before posting.", 400);
    }
  }

  return {
    publish_mode: mode,
    privacy_level: mode === "direct" ? privacy : "",
    allow_comment: mode === "direct" && allowComment && !(creator?.comment_disabled),
    allow_duet: mode === "direct" && allowDuet && !(creator?.duet_disabled),
    allow_stitch: mode === "direct" && allowStitch && !(creator?.stitch_disabled),
    commercial_disclosure: mode === "direct" && disclose,
    your_brand: mode === "direct" && disclose && yourBrand,
    branded_content: mode === "direct" && disclose && brandedContent,
    music_confirmation: mode === "direct" ? true : Boolean(musicOk),
  };
}

/** Fields stored on the draft so the approval hash covers what the owner chose. */
export function tiktokDraftFields(options) {
  if (!options) return {};
  return {
    tiktok_publish_mode: options.publish_mode,
    tiktok_privacy_level: options.privacy_level || "",
    tiktok_allow_comment: Boolean(options.allow_comment),
    tiktok_allow_duet: Boolean(options.allow_duet),
    tiktok_allow_stitch: Boolean(options.allow_stitch),
    tiktok_commercial_disclosure: Boolean(options.commercial_disclosure),
    tiktok_your_brand: Boolean(options.your_brand),
    tiktok_branded_content: Boolean(options.branded_content),
  };
}

export function tiktokOptionsFromPost(post) {
  if (post?.platform !== "tiktok") return null;
  return {
    publish_mode: post.tiktok_publish_mode || "direct",
    privacy_level: post.tiktok_privacy_level || "",
    allow_comment: Boolean(post.tiktok_allow_comment),
    allow_duet: Boolean(post.tiktok_allow_duet),
    allow_stitch: Boolean(post.tiktok_allow_stitch),
    commercial_disclosure: Boolean(post.tiktok_commercial_disclosure),
    your_brand: Boolean(post.tiktok_your_brand),
    branded_content: Boolean(post.tiktok_branded_content),
    music_confirmation: true,
  };
}

function chunkPlan(size) {
  if (size <= 0) throw mcpError("invalid_media", "This TikTok video file is empty.", 400);
  if (size <= CHUNK_SIZE) return { chunk_size: size, total_chunk_count: 1 };
  const total = Math.ceil(size / CHUNK_SIZE);
  return { chunk_size: CHUNK_SIZE, total_chunk_count: total };
}

async function putChunks({ uploadUrl, bytes, contentType, chunkSize, fetchImpl }) {
  const total = bytes.length;
  let offset = 0;
  let index = 0;
  while (offset < total) {
    const end = Math.min(offset + chunkSize, total) - 1;
    const slice = bytes.subarray(offset, end + 1);
    const upload = await fetchImpl(uploadUrl, {
      method: "PUT",
      headers: {
        "content-type": contentType || "video/mp4",
        "content-length": String(slice.length),
        "content-range": `bytes ${offset}-${end}/${total}`,
      },
      body: slice,
    });
    if (!upload.ok) {
      throw mcpError("tiktok_upload_failed", "TikTok rejected the video upload.", 502);
    }
    offset = end + 1;
    index += 1;
  }
  return index;
}

async function sleep(ms, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))) {
  await wait(ms);
}

/**
 * Poll until TikTok finishes processing. A 429 or clear 5xx waits and tries again.
 * An uncertain answer after the upload marks delivery uncertain without posting again.
 */
export async function waitForPublishStatus({
  publishId,
  accessToken,
  fetchImpl = fetch,
  wait = sleep,
  tries = STATUS_TRIES,
  waitMs = STATUS_WAIT_MS,
}) {
  let last = {};
  for (let attempt = 0; attempt < tries; attempt += 1) {
    const response = await fetchImpl(STATUS_FETCH, {
      method: "POST",
      headers: {
        authorization: `Bearer ${accessToken}`,
        "content-type": "application/json; charset=UTF-8",
      },
      body: JSON.stringify({ publish_id: publishId }),
    });
    const payload = await readJson(response);
    last = { response, payload };
    if (response.status === 429 || response.status >= 500) {
      await wait(waitMs * Math.min(attempt + 1, 5));
      continue;
    }
    if (!response.ok || !tikTokOk(payload)) {
      throw tiktokError("tiktok_publish_failed", "TikTok did not finish publishing this video.", {
        response,
        payload,
        creates: "post",
      });
    }
    const status = String(payload.data?.status || "");
    if (status === "PUBLISH_COMPLETE" || status === "SEND_TO_USER_INBOX") {
      return { status, publicaly_available_post_id: payload.data?.publicaly_available_post_id || payload.data?.publicly_available_post_id };
    }
    if (status === "FAILED") {
      throw mcpError("tiktok_publish_failed", payload.data?.fail_reason || "TikTok could not publish this video.", 502);
    }
    await wait(waitMs);
  }
  const uncertain = mcpError("tiktok_publish_unconfirmed", "TikTok accepted the video but posting was not confirmed.", 502);
  uncertain.unconfirmed = true;
  uncertain.provider_status = Number(last.response?.status) || 0;
  throw uncertain;
}

function postInfoFromOptions(post, options) {
  const title = postedText(post).trim().slice(0, 2200);
  const info = {
    title,
    privacy_level: options.privacy_level,
    disable_comment: !options.allow_comment,
    disable_duet: !options.allow_duet,
    disable_stitch: !options.allow_stitch,
  };
  if (options.commercial_disclosure) {
    info.brand_content_toggle = Boolean(options.branded_content);
    info.brand_organic_toggle = Boolean(options.your_brand);
  }
  if (post.made_with_ai) info.is_aigc = true;
  if (post.cover_timestamp_ms != null && post.cover_timestamp_ms !== "") {
    info.video_cover_timestamp_ms = Math.round(Number(post.cover_timestamp_ms));
  }
  return info;
}

async function publishViaFileUpload({
  post,
  mediaRoot,
  secrets,
  oauth,
  options,
  fetchImpl,
  now,
  onSecrets,
  wait,
}) {
  if (!post?.media_path) throw mcpError("invalid_media", "TikTok posts need a video file under the PostPath media directory.", 400);
  const filePath = resolveSafeMediaPath(post.media_path, mediaRoot);
  const stat = statSync(filePath);
  const plan = chunkPlan(stat.size);
  const mode = options.publish_mode === "inbox" ? "inbox" : "direct";

  const { token, initBody } = await beforePosting("tiktok", async () => {
    const fresh = await tiktokAccess({ secrets, oauth, fetchImpl, now, onSecrets });
    const body =
      mode === "inbox"
        ? {
            ...(post.made_with_ai ? { post_info: { is_aigc: true } } : {}),
            source_info: {
              source: "FILE_UPLOAD",
              video_size: stat.size,
              chunk_size: plan.chunk_size,
              total_chunk_count: plan.total_chunk_count,
            },
          }
        : {
            post_info: postInfoFromOptions(post, options),
            source_info: {
              source: "FILE_UPLOAD",
              video_size: stat.size,
              chunk_size: plan.chunk_size,
              total_chunk_count: plan.total_chunk_count,
            },
          };
    return { token: fresh.access_token, initBody: body };
  });

  const initUrl = mode === "inbox" ? INBOX_INIT : DIRECT_INIT;
  const init = await fetchImpl(initUrl, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json; charset=UTF-8",
    },
    body: JSON.stringify(initBody),
  });
  const initPayload = await readJson(init);
  const uploadUrl = initPayload.data?.upload_url;
  const publishId = initPayload.data?.publish_id;
  if (!init.ok || !tikTokOk(initPayload) || !uploadUrl || !publishId) {
    throw tiktokError("tiktok_upload_failed", initPayload?.error?.message || "TikTok did not start the video upload.", {
      response: init,
      payload: initPayload,
      creates: "nothing",
    });
  }

  const bytes = readFileSync(filePath);
  await putChunks({
    uploadUrl,
    bytes,
    contentType: post.media_content_type || "video/mp4",
    chunkSize: plan.chunk_size,
    fetchImpl,
  });

  const done = await waitForPublishStatus({ publishId, accessToken: token, fetchImpl, wait });
  if (mode === "inbox") {
    return {
      platform_post_id: String(publishId),
      published_url: null,
      handoff: "tiktok_inbox",
      note: "Video is in the TikTok inbox for the creator to finish posting in the app.",
    };
  }
  const publicIds = Array.isArray(done.publicaly_available_post_id) ? done.publicaly_available_post_id : [];
  const publicId = publicIds[0] ? String(publicIds[0]) : "";
  return {
    platform_post_id: publicId || String(publishId),
    published_url: publicId ? `https://www.tiktok.com/@/video/${publicId}` : null,
    note: "Published to TikTok.",
  };
}

/** Direct Post or Draft Inbox, using FILE_UPLOAD so domain verification is not required. */
export async function publishTikTokVideo({
  post,
  connection,
  mediaRoot,
  secrets,
  oauth,
  fetchImpl = fetch,
  now,
  onSecrets,
  wait,
  creator,
}) {
  if (!connection?.open_id) throw mcpError("tiktok_not_connected", "Reconnect TikTok.", 409);
  const options = normalizeTikTokOptions(tiktokOptionsFromPost(post) || {}, creator);
  if (options.publish_mode === "direct" && !creator) {
    // Creator rules must be loaded for Direct Post. Callers that already have them pass `creator`.
    const info = await queryCreatorInfo({ secrets, oauth, fetchImpl, now, onSecrets });
    return publishViaFileUpload({
      post,
      mediaRoot,
      secrets,
      oauth,
      options: normalizeTikTokOptions(tiktokOptionsFromPost(post) || {}, info),
      fetchImpl,
      now,
      onSecrets,
      wait,
    });
  }
  return publishViaFileUpload({ post, mediaRoot, secrets, oauth, options, fetchImpl, now, onSecrets, wait });
}

/** @deprecated Prefer publishTikTokVideo; kept for older call sites that only used inbox upload. */
export async function publishTikTokInboxFromFile(args) {
  const post = { ...args.post, tiktok_publish_mode: "inbox" };
  return publishTikTokVideo({ ...args, post, connection: args.connection || { open_id: "legacy" } });
}
