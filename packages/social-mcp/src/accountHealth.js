import { mcpError } from "./errors.js";

const META_GRAPH = "https://graph.facebook.com/v22.0";
const YOUTUBE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const YOUTUBE_CHANNELS_URL = "https://www.googleapis.com/youtube/v3/channels?part=id&mine=true";
const LINKEDIN_USERINFO_URL = "https://api.linkedin.com/v2/userinfo";
const PINTEREST_ACCOUNT_URL = "https://api.pinterest.com/v5/user_account";
const TIKTOK_USERINFO_URL = "https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name";

export const CONNECTION_STATUSES = ["connected", "needs_reconnect", "expired", "disconnected"];
export const LIVE_VERIFY_TIMEOUT_MS = 9_000;
export const LIVE_VERIFY_INTERVAL_MS = 6 * 60 * 60 * 1000;

const PLATFORM_LABELS = {
  facebook: "Facebook",
  instagram: "Instagram",
  youtube: "YouTube",
  linkedin: "LinkedIn",
  pinterest: "Pinterest",
  tiktok: "TikTok",
};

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

export function isMetaConnectionFailure({ payload, status, message } = {}) {
  if (isMetaAuthFailure({ payload, status, message })) return true;
  const fields = metaErrorFields(payload);
  const combined = `${fields.message} ${message || ""}`.toLowerCase();
  if (Number(status) === 403) return true;
  if (fields.code === 10 || fields.code === 200 || fields.code === 368) return true;
  if (combined.includes("checkpoint")) return true;
  if (combined.includes("suspended") || combined.includes("integrity")) return true;
  if (combined.includes("not authorized") || combined.includes("permission")) return true;
  return false;
}

export function isYouTubeAuthFailure({ payload, status, message, code } = {}) {
  const err = payload?.error;
  const errCode = typeof err === "string" ? err : err?.status || err?.code || "";
  const combined = `${typeof err === "object" ? err?.message || "" : err || ""} ${payload?.error_description || ""} ${message || ""}`.toLowerCase();
  if (String(code || "") === "youtube_auth_failed") return true;
  if (Number(status) === 401 || Number(status) === 403) return true;
  if (textOf(errCode) === "invalid_grant" || textOf(errCode) === "unauthenticated") return true;
  if (combined.includes("invalid_grant") || combined.includes("invalid credentials")) return true;
  if (combined.includes("token has been expired") || combined.includes("token expired")) return true;
  if (combined.includes("login required") || combined.includes("unauthorized")) return true;
  return false;
}

export function isTransientHttpStatus(status) {
  const code = Number(status);
  return code === 429 || code >= 500;
}

export function isTransientProbeError(error) {
  const name = String(error?.name || "");
  const code = String(error?.code || "");
  const message = String(error?.message || "").toLowerCase();
  if (name === "AbortError" || name === "TimeoutError") return true;
  if (["ETIMEDOUT", "ECONNRESET", "ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "EPIPE"].includes(code)) return true;
  if (message.includes("aborted") || message.includes("timeout") || message.includes("network") || message.includes("fetch failed")) return true;
  return false;
}

export function classifyAuthFailure({ platform, error, payload, status } = {}) {
  const message = error?.message || payload?.error?.message || payload?.error_description || "";
  const httpStatus = status || error?.statusCode;
  if (platform === "facebook" || platform === "instagram" || platform === "threads") {
    if (
      error?.code === "meta_auth_failed" ||
      error?.code === "meta_not_connected" ||
      isMetaConnectionFailure({ payload: payload || error?.payload, status: httpStatus, message })
    ) {
      return {
        status: "needs_reconnect",
        reason: liveVerifyReason(platform, { payload: payload || error?.payload, status: httpStatus, message }),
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
        reason: liveVerifyReason(platform === "google_business" ? "youtube" : platform, {
          payload: payload || error?.payload,
          status: httpStatus,
          message,
        }),
        provider_code: "invalid_grant",
      };
    }
  }
  if (platform === "linkedin" && (["linkedin_auth_failed", "linkedin_not_connected"].includes(error?.code) || Number(httpStatus) === 401 || Number(httpStatus) === 403)) {
    return { status: "needs_reconnect", reason: liveVerifyReason("linkedin", { status: httpStatus, message }), provider_code: Number(httpStatus) || 401 };
  }
  if (platform === "pinterest" && (["pinterest_auth_failed", "pinterest_not_connected"].includes(error?.code) || Number(httpStatus) === 401 || Number(httpStatus) === 403)) {
    return { status: "needs_reconnect", reason: liveVerifyReason("pinterest", { status: httpStatus, message }), provider_code: Number(httpStatus) || 401 };
  }
  if (platform === "tiktok" && (["tiktok_auth_failed", "tiktok_not_connected"].includes(error?.code) || Number(httpStatus) === 401 || Number(httpStatus) === 403)) {
    return { status: "needs_reconnect", reason: liveVerifyReason("tiktok", { status: httpStatus, message }), provider_code: Number(httpStatus) || 401 };
  }
  return null;
}

export function liveVerifyReason(platform, { payload, status, message } = {}) {
  const label = PLATFORM_LABELS[platform] || "This account";
  const fields = metaErrorFields(payload);
  const combined = `${fields.message} ${payload?.error_description || ""} ${typeof payload?.error === "string" ? payload.error : ""} ${message || ""}`.toLowerCase();
  if (combined.includes("checkpoint") || combined.includes("integrity")) {
    return `${label} needs a security check before PostPath can use it. Complete the checkpoint, then reconnect.`;
  }
  if (combined.includes("suspended") || fields.code === 368) {
    return `${label} is suspended or restricted. Reconnect after the account is restored.`;
  }
  if (fields.code === 10 || fields.code === 200 || Number(status) === 403 || combined.includes("permission") || combined.includes("not authorized")) {
    return `${label} denied access. Reconnect and grant the required permissions.`;
  }
  if (platform === "youtube" && (combined.includes("invalid_grant") || combined.includes("revoked") || combined.includes("expired"))) {
    return "YouTube login was revoked or expired. Reconnect YouTube.";
  }
  if (fields.code === 190 || combined.includes("password") || combined.includes("session is invalid") || combined.includes("revoked")) {
    return `${label} login is no longer valid. The password may have changed or the session expired. Reconnect ${label}.`;
  }
  if (Number(status) === 401 || combined.includes("expired") || combined.includes("invalid")) {
    return `${label} login expired or was removed. Reconnect ${label}.`;
  }
  return `${label} needs to be reconnected before scheduled posts can go out.`;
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

export async function fetchWithTimeout(fetchImpl = fetch, url, opts = {}, timeoutMs = LIVE_VERIFY_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  if (typeof timer.unref === "function") timer.unref();
  const parent = opts.signal;
  const onParentAbort = () => controller.abort();
  if (parent) {
    if (parent.aborted) controller.abort();
    else parent.addEventListener("abort", onParentAbort, { once: true });
  }
  try {
    return await fetchImpl(url, { ...opts, signal: controller.signal });
  } finally {
    clearTimeout(timer);
    parent?.removeEventListener?.("abort", onParentAbort);
  }
}

function transientResult(reason) {
  return { ok: false, status: "connected", reason, last_verify_warning: reason, transient: true };
}

function reconnectResult(platform, details) {
  const reason = liveVerifyReason(platform, details);
  return {
    ok: false,
    status: "needs_reconnect",
    reason,
    last_verify_error: reason,
    provider_code: details.provider_code ?? metaErrorFields(details.payload).code ?? details.status ?? 401,
  };
}

function liveOk(extra = {}) {
  return { ok: true, status: "connected", reason: null, last_verify_error: null, last_verify_warning: null, ...extra };
}

export async function probeMetaToken({ token, fetchImpl = fetch, timeoutMs = LIVE_VERIFY_TIMEOUT_MS } = {}) {
  return probeMetaConnection({ platform: "facebook", token, fetchImpl, timeoutMs });
}

export async function probeMetaConnection({
  platform = "facebook",
  token,
  pageId,
  instagramId,
  fetchImpl = fetch,
  timeoutMs = LIVE_VERIFY_TIMEOUT_MS,
} = {}) {
  const label = PLATFORM_LABELS[platform] || "Meta";
  if (!token) {
    return reconnectResult(platform, { message: `${label} access token is missing.`, provider_code: 190, status: 401 });
  }
  const accountId = platform === "instagram" ? instagramId : pageId;
  const fields = platform === "instagram" ? "id,username" : "id,name";
  const path = accountId ? `${encodeURIComponent(accountId)}?fields=${fields}` : "me?fields=id,name";
  try {
    const response = await fetchWithTimeout(
      fetchImpl,
      `${META_GRAPH}/${path}&access_token=${encodeURIComponent(token)}`,
      {},
      timeoutMs,
    );
    const payload = await readJson(response);
    if (isTransientHttpStatus(response.status)) {
      return transientResult(`${label} could not be checked just now. PostPath will try again.`);
    }
    if (!response.ok || payload?.error) {
      if (isMetaConnectionFailure({ payload, status: response.status })) {
        return reconnectResult(platform, { payload, status: response.status, message: payload?.error?.message });
      }
      return transientResult(payload?.error?.message || `${label} health check failed.`);
    }
    return liveOk();
  } catch (error) {
    return transientResult(`${label} could not be reached just now. PostPath will try again.`);
  }
}

export async function probeYouTubeToken({ secrets, oauth, fetchImpl = fetch, timeoutMs = LIVE_VERIFY_TIMEOUT_MS, now = Date.now() } = {}) {
  if (!secrets?.refresh_token && !secrets?.access_token) {
    return reconnectResult("youtube", { message: "YouTube refresh token is missing.", provider_code: "invalid_grant", status: 401 });
  }
  let nextSecrets = secrets;
  const expires = Date.parse(secrets?.expires_at || "");
  const accessFresh = Boolean(secrets?.access_token) && Number.isFinite(expires) && expires > now + 60_000;
  try {
    if (!accessFresh) {
      if (!secrets.refresh_token) {
        return reconnectResult("youtube", { message: "YouTube refresh token is missing.", provider_code: "invalid_grant", status: 401 });
      }
      const response = await fetchWithTimeout(
        fetchImpl,
        YOUTUBE_TOKEN_URL,
        {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            client_id: oauth?.clientId || "",
            client_secret: oauth?.clientSecret || "",
            refresh_token: secrets.refresh_token,
            grant_type: "refresh_token",
          }),
        },
        timeoutMs,
      );
      const payload = await readJson(response);
      if (isTransientHttpStatus(response.status)) {
        return transientResult("YouTube could not be checked just now. PostPath will try again.");
      }
      if (!response.ok || !payload.access_token) {
        if (isYouTubeAuthFailure({ payload, status: response.status })) {
          return reconnectResult("youtube", {
            payload,
            status: response.status,
            message: payload?.error_description || payload?.error,
            provider_code: payload?.error || "invalid_grant",
          });
        }
        return transientResult("YouTube health check failed.");
      }
      nextSecrets = {
        ...secrets,
        access_token: payload.access_token,
        expires_at: new Date(now + (Number(payload.expires_in) || 3600) * 1000).toISOString(),
      };
    }

    const live = await fetchWithTimeout(
      fetchImpl,
      YOUTUBE_CHANNELS_URL,
      { headers: { authorization: `Bearer ${nextSecrets.access_token}` } },
      timeoutMs,
    );
    const channelPayload = await readJson(live);
    if (isTransientHttpStatus(live.status)) {
      return transientResult("YouTube could not be checked just now. PostPath will try again.");
    }
    if (!live.ok) {
      if (isYouTubeAuthFailure({ payload: channelPayload, status: live.status })) {
        return reconnectResult("youtube", { payload: channelPayload, status: live.status });
      }
      return transientResult("YouTube health check failed.");
    }
    return liveOk({ secrets: nextSecrets });
  } catch (error) {
    return transientResult("YouTube could not be reached just now. PostPath will try again.");
  }
}

async function probeBearerAccount({ platform, url, token, fetchImpl, timeoutMs, okWhen }) {
  const label = PLATFORM_LABELS[platform] || platform;
  if (!token) return reconnectResult(platform, { message: `${label} access token is missing.`, status: 401 });
  try {
    const response = await fetchWithTimeout(fetchImpl, url, { headers: { authorization: `Bearer ${token}` } }, timeoutMs);
    const payload = await readJson(response);
    if (isTransientHttpStatus(response.status)) {
      return transientResult(`${label} could not be checked just now. PostPath will try again.`);
    }
    if (response.status === 401 || response.status === 403 || String(payload?.error?.code || "") === "access_token_invalid") {
      return reconnectResult(platform, { payload, status: response.status || 401, message: payload?.message || payload?.error_description || payload?.error?.message });
    }
    if (okWhen ? okWhen(response, payload) : response.ok) return liveOk();
    return transientResult(`${label} health check failed.`);
  } catch (error) {
    return transientResult(`${label} could not be reached just now. PostPath will try again.`);
  }
}

export async function probeLinkedInLive({ token, fetchImpl = fetch, timeoutMs = LIVE_VERIFY_TIMEOUT_MS } = {}) {
  return probeBearerAccount({ platform: "linkedin", url: LINKEDIN_USERINFO_URL, token, fetchImpl, timeoutMs });
}

export async function probePinterestLive({ token, apiBase = "https://api.pinterest.com/v5", fetchImpl = fetch, timeoutMs = LIVE_VERIFY_TIMEOUT_MS } = {}) {
  const url = `${String(apiBase || "https://api.pinterest.com/v5").replace(/\/$/, "")}/user_account`;
  return probeBearerAccount({ platform: "pinterest", url: url || PINTEREST_ACCOUNT_URL, token, fetchImpl, timeoutMs });
}

export async function probeTikTokLive({ token, fetchImpl = fetch, timeoutMs = LIVE_VERIFY_TIMEOUT_MS } = {}) {
  return probeBearerAccount({
    platform: "tiktok",
    url: TIKTOK_USERINFO_URL,
    token,
    fetchImpl,
    timeoutMs,
    okWhen: (response, payload) => {
      const code = String(payload?.error?.code || "ok");
      if (code === "access_token_invalid") return false;
      return response.ok && (code === "ok" || code === "0");
    },
  });
}

export function summarizeVerifyResults(connections = []) {
  const rows = connections || [];
  const total = rows.length;
  const needs_reconnect = rows.filter((row) => row.status === "needs_reconnect").length;
  const warnings = rows.filter((row) => row.status !== "needs_reconnect" && row.last_verify_warning).length;
  const live = rows.filter((row) => row.status === "connected" && !row.last_verify_warning).length;
  const parts = [`Verified ${live} of ${total} connections live`];
  if (needs_reconnect) parts.push(`${needs_reconnect} needs reconnect`);
  if (warnings) parts.push(`${warnings} could not be checked`);
  return {
    live,
    needs_reconnect,
    warnings,
    total,
    summary: parts.join(" · "),
  };
}
