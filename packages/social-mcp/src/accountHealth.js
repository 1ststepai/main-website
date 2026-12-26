import { mcpError } from "./errors.js";

const META_GRAPH = "https://graph.facebook.com/v22.0";
const YOUTUBE_TOKEN_URL = "https://oauth2.googleapis.com/token";

export const CONNECTION_STATUSES = ["connected", "needs_reconnect", "expired", "disconnected"];

function textOf(value) {
  return String(value || "").toLowerCase();
}

export function metaErrorFields(payload) {
  const error = payload?.error && typeof payload.error === "object" ? payload.error : {};
  return {
    code: Number(error.code),
    subcode: Number(error.error_subcode),
    type: String(error.type || ""),
    message: String(error.message || payload?.error_description || payload?.message || ""),
  };
}

export function isMetaAuthFailure({ payload, status, message } = {}) {
  const fields = metaErrorFields(payload);
  const combined = `${fields.message} ${message || ""}`.toLowerCase();
  if (fields.code === 190) return true;
  if (fields.type === "OAuthException" && (fields.code === 102 || fields.code === 190 || fields.code === 463 || fields.code === 467)) {
    return true;
  }
  if (Number(status) === 401) return true;
  if (combined.includes("error validating access token")) return true;
  if (combined.includes("invalid oauth") || combined.includes("invalid session")) return true;
  if (combined.includes("session has expired") || combined.includes("session expired")) return true;
  if (combined.includes("access token") && (combined.includes("expired") || combined.includes("invalid"))) return true;
  return false;
}

export function isYouTubeAuthFailure({ payload, status, message, code } = {}) {
  const err = payload?.error;
  const errCode = typeof err === "string" ? err : err?.status || err?.code || "";
  const combined = `${typeof err === "object" ? err?.message || "" : err || ""} ${payload?.error_description || ""} ${message || ""}`.toLowerCase();
  if (String(code || "") === "youtube_auth_failed") return true;
  if (Number(status) === 401) return true;
  if (textOf(errCode) === "invalid_grant" || textOf(errCode) === "unauthenticated") return true;
  if (combined.includes("invalid_grant") || combined.includes("invalid credentials")) return true;
  if (combined.includes("token has been expired") || combined.includes("token expired")) return true;
  if (combined.includes("login required") || combined.includes("unauthorized")) return true;
  return false;
}

export function classifyAuthFailure({ platform, error, payload, status } = {}) {
  const message = error?.message || payload?.error?.message || payload?.error_description || "";
  const httpStatus = status || error?.statusCode;
  if (platform === "facebook" || platform === "instagram" || platform === "threads") {
    if (
      error?.code === "meta_auth_failed" ||
      error?.code === "meta_not_connected" ||
      isMetaAuthFailure({ payload: payload || error?.payload, status: httpStatus, message })
    ) {
      return {
        status: "needs_reconnect",
        reason: message || "Meta access token is invalid or expired. Reconnect Facebook/Instagram.",
        provider_code: metaErrorFields(payload || error?.payload).code || 190,
      };
    }
  }
  if (platform === "youtube" || platform === "google_business") {
    if (
      error?.code === "youtube_auth_failed" ||
      error?.code === "youtube_not_connected" ||
      error?.code === "gbp_auth_failed" ||
      isYouTubeAuthFailure({ payload: payload || error?.payload, status: httpStatus, message, code: error?.code })
    ) {
      return {
        status: "needs_reconnect",
        reason: message || "YouTube/Google token is invalid or expired. Reconnect the account.",
        provider_code: "invalid_grant",
      };
    }
  }
  if (platform === "linkedin" && (["linkedin_auth_failed", "linkedin_not_connected"].includes(error?.code) || Number(httpStatus) === 401)) {
    return { status: "needs_reconnect", reason: message || "The LinkedIn login expired. Reconnect LinkedIn.", provider_code: 401 };
  }
  if (platform === "pinterest" && (["pinterest_auth_failed", "pinterest_not_connected"].includes(error?.code) || Number(httpStatus) === 401)) {
    return { status: "needs_reconnect", reason: message || "The Pinterest login expired. Reconnect Pinterest.", provider_code: 401 };
  }
  if (platform === "tiktok" && (["tiktok_auth_failed", "tiktok_not_connected"].includes(error?.code) || Number(httpStatus) === 401)) {
    return { status: "needs_reconnect", reason: message || "The TikTok login expired. Reconnect TikTok.", provider_code: 401 };
  }
  return null;
}

export function authFailureError(platform, payload, fallback) {
  const fields = metaErrorFields(payload);
  const message = fields.message || fallback;
  const error = mcpError(
    platform === "youtube" || platform === "google_business" ? "youtube_auth_failed" : "meta_auth_failed",
    message,
    401,
  );
  error.payload = payload;
  error.auth_invalid = true;
  return error;
}

async function readJson(response) {
  const text = typeof response.text === "function" ? await response.text() : "";
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
}

export async function probeMetaToken({ token, fetchImpl = fetch }) {
  if (!token) {
    return { ok: false, status: "needs_reconnect", reason: "Meta page access token is missing.", provider_code: 190 };
  }
  const response = await fetchImpl(`${META_GRAPH}/me?fields=id,name&access_token=${encodeURIComponent(token)}`);
  const payload = await readJson(response);
  if (!response.ok || payload?.error) {
    if (isMetaAuthFailure({ payload, status: response.status })) {
      return {
        ok: false,
        status: "needs_reconnect",
        reason: payload?.error?.message || "Meta access token is invalid or expired.",
        provider_code: payload?.error?.code || 190,
      };
    }
    return { ok: false, status: "connected", reason: payload?.error?.message || "Meta health check failed.", transient: true };
  }
  return { ok: true, status: "connected", reason: null };
}

export async function probeYouTubeToken({ secrets, oauth, fetchImpl = fetch }) {
  if (!secrets?.refresh_token && !secrets?.access_token) {
    return { ok: false, status: "needs_reconnect", reason: "YouTube refresh token is missing.", provider_code: "invalid_grant" };
  }
  if (!secrets.refresh_token) {
    return { ok: true, status: "connected", reason: null };
  }
  const response = await fetchImpl(YOUTUBE_TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: oauth?.clientId || "",
      client_secret: oauth?.clientSecret || "",
      refresh_token: secrets.refresh_token,
      grant_type: "refresh_token",
    }),
  });
  const payload = await readJson(response);
  if (!response.ok || !payload.access_token) {
    if (isYouTubeAuthFailure({ payload, status: response.status })) {
      return {
        ok: false,
        status: "needs_reconnect",
        reason: payload?.error_description || payload?.error || "YouTube refresh token is invalid or expired.",
        provider_code: payload?.error || "invalid_grant",
      };
    }
    return { ok: false, status: "connected", reason: "YouTube health check failed.", transient: true };
  }
  return { ok: true, status: "connected", reason: null, secrets: { ...secrets, access_token: payload.access_token } };
}
