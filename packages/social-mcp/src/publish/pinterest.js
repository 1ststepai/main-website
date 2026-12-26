import { mcpError } from "../errors.js";
import { postedText } from "../postView.js";
import { beforePosting } from "./beforePosting.js";
import { providerError } from "./providerError.js";
import { DRAFT_FIELD_LIMITS, PLATFORM_TEXT_LIMITS } from "./validate.js";

/** The only types Pinterest takes as an upload. */
const UPLOAD_TYPES = new Set(["image/jpeg", "image/png"]);
const UPLOAD_MAX_BYTES = 20 * 1024 * 1024;
const DEFAULT_TOKEN_SECONDS = 30 * 24 * 60 * 60;

async function readJson(response) {
  const text = typeof response.text === "function" ? await response.text() : "";
  if (!text) return {};
  try {
    return JSON.parse(text) || {};
  } catch {
    return {};
  }
}

const authFailed = () => mcpError("pinterest_auth_failed", "Pinterest needs to be connected again.", 502);

/** Apps made before September 25, 2025 get a refresh token that can be renewed only if they ask. Newer apps ignore the flag. */
export async function requestPinterestToken(fields, oauth, fetchImpl = fetch) {
  const response = await fetchImpl(`${oauth.apiBase}/oauth/token`, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      authorization: `Basic ${Buffer.from(`${oauth.clientId}:${oauth.clientSecret}`).toString("base64")}`,
    },
    body: new URLSearchParams({ ...fields, continuous_refresh: "true" }),
  });
  return { response, payload: await readJson(response) };
}

/** What is kept for a login. Each renewal can bring a new refresh token, which replaces the old one. */
export function pinterestSecrets(payload, now = Date.now(), previous = {}) {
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

/** Pinterest puts its error at the top level. The shared retry rules look for `error`. */
function pinterestError(code, fallback, { response, payload, creates }) {
  if (Number(response.status) === 401) return authFailed();
  const message = String(payload.message || "");
  // A gateway timeout says nothing about whether the Pin was made, even when its body can be read.
  const readable = message && Number(response.status) !== 504;
  return providerError(code, message || fallback, { response, payload: readable ? { error: { message } } : {}, creates });
}

/** A login that works now, renewed first if it has ended. */
export async function pinterestAccess({ secrets, oauth, fetchImpl = fetch, now = Date.now(), onSecrets }) {
  if (!oauth?.clientId || !oauth?.clientSecret || !oauth?.apiBase) throw mcpError("network_unavailable", "Pinterest is not set up on this PostPath server.", 400);
  const expires = Date.parse(secrets?.expires_at || "");
  if (secrets?.access_token && !(expires <= now + 60_000)) return secrets;
  if (!secrets?.refresh_token) throw authFailed();
  const { response, payload } = await requestPinterestToken({ grant_type: "refresh_token", refresh_token: secrets.refresh_token }, oauth, fetchImpl);
  if (response.status === 429 || response.status >= 500) {
    throw pinterestError("pinterest_refresh_failed", "Pinterest could not refresh this login.", { response, payload, creates: "nothing" });
  }
  if (!response.ok || !payload.access_token) throw authFailed();
  const next = pinterestSecrets(payload, now, secrets);
  if (onSecrets) await onSecrets(next);
  return next;
}

export async function probePinterestToken({ secrets, oauth, fetchImpl = fetch, now, onSecrets }) {
  const signedOut = { ok: false, status: "needs_reconnect", reason: "The Pinterest login expired or was removed. Reconnect Pinterest.", last_verify_error: "Pinterest login expired or was removed. Reconnect Pinterest.", provider_code: 401 };
  try {
    const fresh = await pinterestAccess({ secrets, oauth, fetchImpl, now, onSecrets });
    const { probePinterestLive } = await import("../accountHealth.js");
    return probePinterestLive({ token: fresh.access_token, apiBase: oauth.apiBase, fetchImpl });
  } catch (error) {
    if (error.code === "pinterest_auth_failed") return signedOut;
    if (error?.statusCode === 429 || error?.statusCode >= 500) {
      return { ok: false, status: "connected", reason: "Pinterest could not be checked just now. PostPath will try again.", last_verify_warning: "Pinterest could not be checked just now. PostPath will try again.", transient: true };
    }
  }
  return { ok: false, status: "connected", reason: "Pinterest health check failed.", last_verify_warning: "Pinterest health check failed.", transient: true };
}

/** `image` is `{ url }` for an image on the web, or `{ bytes, mime }` for an uploaded file. */
function mediaSource(image) {
  if (image.url) return { source_type: "image_url", url: image.url };
  if (!UPLOAD_TYPES.has(image.mime)) throw mcpError("invalid_media", "Pinterest accepts uploaded JPG or PNG images. Attach one of those.", 400);
  if (image.bytes.length > UPLOAD_MAX_BYTES) throw mcpError("invalid_media", "Pinterest images can be up to 20 MB. Attach a smaller one.", 400);
  return { source_type: "image_base64", content_type: image.mime, data: Buffer.from(image.bytes).toString("base64") };
}

/** The board the owner saw on the draft. It has to belong to the account this brand has connected, never another brand's. */
export function pinBoard(post, connection) {
  if (!post.board_id) throw mcpError("board_required", "This Pin has no board yet. Choose a Pinterest board for this brand under Socials.", 409);
  const board = (connection?.boards || []).find((row) => row.id === post.board_id);
  if (!board) throw mcpError("board_required", "That board is not on this brand's Pinterest account. Choose another board under Socials.", 409);
  return board;
}

export async function publishPinterestPin({ post, connection, secrets, oauth, fetchImpl = fetch, now, onSecrets, readImage }) {
  if (!connection.pinterest_user_id) throw mcpError("pinterest_not_connected", "Reconnect Pinterest.", 409);
  const board = pinBoard(post, connection);
  const title = String(post.title || "").trim().slice(0, DRAFT_FIELD_LIMITS.title);
  const description = postedText(post).trim().slice(0, PLATFORM_TEXT_LIMITS.pinterest);

  const { token, media_source } = await beforePosting("pinterest", async () => {
    const { access_token } = await pinterestAccess({ secrets, oauth, fetchImpl, now, onSecrets });
    return { token: access_token, media_source: mediaSource(await readImage(post)) };
  });

  const response = await fetchImpl(`${oauth.apiBase}/pins`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({
      board_id: board.id,
      ...(title ? { title } : {}),
      ...(description ? { description } : {}),
      ...(post.link_url ? { link: post.link_url } : {}),
      ...(post.alt_text ? { alt_text: post.alt_text } : {}),
      ...(/^https:\/\//i.test(String(post.thumbnail_url || "")) ? { cover_image_url: String(post.thumbnail_url) } : {}),
      ...(post.cover_timestamp_ms != null && post.cover_timestamp_ms !== "" ? { cover_image_key_frame_time: Math.round(Number(post.cover_timestamp_ms) / 1000) } : {}),
      media_source,
    }),
  });
  const payload = await readJson(response);
  if (!response.ok) throw pinterestError("pinterest_publish_failed", "Pinterest did not accept this Pin.", { response, payload, creates: "post" });
  const id = String(payload.id || "");
  // Without an id the Pin is probably live but cannot be linked to. An empty result is reported as unconfirmed.
  if (!/^\d{1,40}$/.test(id)) return {};
  return { platform_post_id: id, published_url: `https://www.pinterest.com/pin/${id}/`, note: `Saved to the Pinterest board ${board.name}.` };
}
