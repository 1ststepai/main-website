import { mcpError } from "../errors.js";
import { postLink, postedText } from "../postView.js";
import { isAmbiguousPublishFailure } from "../p0/errors.js";
import { isRetryablePublishFailure, providerError } from "./providerError.js";
import { PLATFORM_TEXT_LIMITS, hasMedia } from "./validate.js";

const API = "https://api.linkedin.com";
const TOKEN_URL = "https://www.linkedin.com/oauth/v2/accessToken";
const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/gif"]);
const POST_URN = /^urn:li:(?:share|ugcPost|activity):\d+$/;
const IMAGE_URN = /^urn:li:image:[A-Za-z0-9_-]+$/;
const DEFAULT_TOKEN_SECONDS = 60 * 24 * 60 * 60;

async function readJson(response) {
  const text = typeof response.text === "function" ? await response.text() : "";
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
}

const authFailed = () => mcpError("linkedin_auth_failed", "LinkedIn needs to be connected again.", 502);

/** What is kept for a login. LinkedIn gives refresh tokens only to approved partners, so most logins have none. */
export function linkedInSecrets(payload, now = Date.now(), previous = {}) {
  const refreshSeconds = Number(payload.refresh_token_expires_in);
  return {
    ...previous,
    access_token: payload.access_token,
    refresh_token: payload.refresh_token || previous.refresh_token || "",
    expires_at: new Date(now + (Number(payload.expires_in) || DEFAULT_TOKEN_SECONDS) * 1000).toISOString(),
    ...(refreshSeconds > 0 ? { refresh_expires_at: new Date(now + refreshSeconds * 1000).toISOString() } : {}),
    scope: String(payload.scope || previous.scope || ""),
  };
}

/** LinkedIn puts its error at the top level. The shared retry rules look for `error`. */
function linkedInError(code, fallback, { response, payload, creates }) {
  if (Number(response.status) === 401) return authFailed();
  const message = String(payload?.message || payload?.error_description || "");
  // A gateway timeout says nothing about whether the post was made, even when its body can be read.
  const readable = message && Number(response.status) !== 504;
  return providerError(code, message || fallback, { response, payload: readable ? { error: { message } } : {}, creates });
}

/** Nothing has been posted yet at this point, so a dropped connection is safe to try again. */
async function beforePosting(step) {
  try {
    return await step();
  } catch (error) {
    if (!isRetryablePublishFailure(error) && !isAmbiguousPublishFailure(error, null)) throw error;
    const safe = mcpError(error.code || "linkedin_upload_failed", "LinkedIn could not be reached. Try again in a few minutes.", 502);
    safe.retryable = true;
    safe.provider_status = error.provider_status;
    throw safe;
  }
}

async function ensureAccess({ secrets, oauth, fetchImpl, now = Date.now(), onSecrets }) {
  const expires = Date.parse(secrets?.expires_at || "");
  if (secrets?.access_token && !(expires <= now + 60_000)) return secrets;
  if (!secrets?.refresh_token || !oauth?.clientId || !oauth?.clientSecret) throw authFailed();
  const response = await fetchImpl(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: secrets.refresh_token,
      client_id: oauth.clientId,
      client_secret: oauth.clientSecret,
    }),
  });
  const payload = await readJson(response);
  if (response.status === 429 || response.status >= 500) {
    throw linkedInError("linkedin_refresh_failed", "LinkedIn could not refresh this login.", { response, payload, creates: "nothing" });
  }
  if (!response.ok || !payload.access_token) throw authFailed();
  const next = linkedInSecrets(payload, now, secrets);
  if (onSecrets) await onSecrets(next);
  return next;
}

export async function probeLinkedInToken({ secrets, oauth, fetchImpl = fetch, now, onSecrets }) {
  const signedOut = { ok: false, status: "needs_reconnect", reason: "The LinkedIn login expired or was removed. Reconnect LinkedIn.", provider_code: 401 };
  try {
    const fresh = await ensureAccess({ secrets, oauth, fetchImpl, now, onSecrets });
    const response = await fetchImpl(`${API}/v2/userinfo`, { headers: { authorization: `Bearer ${fresh.access_token}` } });
    if (response.status === 401) return signedOut;
    if (response.ok) return { ok: true, status: "connected", reason: null };
  } catch (error) {
    if (error.code === "linkedin_auth_failed") return signedOut;
  }
  return { ok: false, status: "connected", reason: "LinkedIn health check failed.", transient: true };
}

/**
 * LinkedIn reads this field as "little text", where these characters are markup. Unescaped, it can cut the post
 * short. Real hashtags are left alone so that they still link.
 */
export function escapeCommentary(text) {
  return String(text).replace(/(?<![\p{L}\p{N}_&/])#(?=[\p{N}_]*\p{L})[\p{L}\p{N}_]+|[|{}@[\]()<>#\\*_~]/gu, (match) => (match.length > 1 ? match : `\\${match}`));
}

function apiHeaders(token, oauth) {
  return {
    authorization: `Bearer ${token}`,
    "content-type": "application/json",
    "linkedin-version": oauth.apiVersion,
    "x-restli-protocol-version": "2.0.0",
  };
}

/** The login token goes along with the image, so it is only ever sent to LinkedIn. */
function assertLinkedInUploadUrl(value) {
  let url;
  try {
    url = new URL(String(value));
  } catch {
    url = null;
  }
  if (url?.protocol === "https:" && (url.hostname === "linkedin.com" || url.hostname.endsWith(".linkedin.com"))) return url.href;
  throw mcpError("linkedin_upload_failed", "LinkedIn did not return a usable image upload link.", 502);
}

async function uploadImage({ image, author, token, oauth, fetchImpl }) {
  if (!IMAGE_TYPES.has(image.mime)) throw mcpError("invalid_media", "LinkedIn accepts JPG, PNG, or GIF images. Attach one of those.", 400);
  const failed = "LinkedIn did not accept the image.";
  const start = await fetchImpl(`${API}/rest/images?action=initializeUpload`, {
    method: "POST",
    headers: apiHeaders(token, oauth),
    body: JSON.stringify({ initializeUploadRequest: { owner: author } }),
  });
  const payload = await readJson(start);
  if (!start.ok) throw linkedInError("linkedin_upload_failed", failed, { response: start, payload, creates: "nothing" });
  const urn = String(payload.value?.image || "");
  if (!IMAGE_URN.test(urn)) throw mcpError("linkedin_upload_failed", failed, 502);
  const upload = await fetchImpl(assertLinkedInUploadUrl(payload.value?.uploadUrl), {
    method: "PUT",
    headers: { authorization: `Bearer ${token}`, "content-type": image.mime },
    body: image.bytes,
  });
  if (!upload.ok) throw linkedInError("linkedin_upload_failed", failed, { response: upload, payload: await readJson(upload), creates: "nothing" });
  return urn;
}

/** Posts to one member's own profile. `readImage` returns the attached image as `{ bytes, mime }`. */
export async function publishLinkedInPost({ post, connection, secrets, oauth, fetchImpl = fetch, now, onSecrets, readImage }) {
  const author = connection.person_urn;
  if (!author) throw mcpError("linkedin_not_connected", "Reconnect LinkedIn.", 409);
  const text = postedText(post).slice(0, PLATFORM_TEXT_LIMITS.linkedin);
  if (!text.trim()) throw mcpError("invalid_post", "LinkedIn posts need caption or description text.", 400);

  const { token, content } = await beforePosting(async () => {
    const { access_token } = await ensureAccess({ secrets, oauth, fetchImpl, now, onSecrets });
    if (hasMedia(post)) {
      const image = await uploadImage({ image: await readImage(post), author, token: access_token, oauth, fetchImpl });
      return { token: access_token, content: { media: { id: image } } };
    }
    const link = postLink(post);
    return { token: access_token, content: link ? { article: { source: link.url, title: link.title } } : null };
  });

  const response = await fetchImpl(`${API}/rest/posts`, {
    method: "POST",
    headers: apiHeaders(token, oauth),
    body: JSON.stringify({
      author,
      commentary: escapeCommentary(text),
      visibility: "PUBLIC",
      distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] },
      ...(content ? { content } : {}),
      lifecycleState: "PUBLISHED",
      isReshareDisabledByAuthor: false,
    }),
  });
  const payload = await readJson(response);
  if (!response.ok) throw linkedInError("linkedin_publish_failed", "LinkedIn did not accept this post.", { response, payload, creates: "post" });
  const urn = String(response.headers?.get?.("x-restli-id") || payload.id || "");
  // Without an id the post is probably live but cannot be linked to. An empty result is reported as unconfirmed.
  if (!POST_URN.test(urn)) return {};
  return { platform_post_id: urn, published_url: `https://www.linkedin.com/feed/update/${urn}`, note: "LinkedIn post published." };
}
