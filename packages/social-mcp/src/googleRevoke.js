import { logSafe } from "./errors.js";

const REVOKE_URL = "https://oauth2.googleapis.com/revoke";

/** Asks Google to drop a YouTube/Google token. A failed revoke never blocks local disconnect. */
export async function revokeGoogleToken({ token, fetchImpl = fetch } = {}) {
  const value = String(token || "").trim();
  if (!value) {
    console.warn("[postpath] Google token revoke skipped: no token");
    return { ok: false, skipped: true };
  }
  try {
    const response = await fetchImpl(`${REVOKE_URL}?token=${encodeURIComponent(value)}`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
    });
    const ok = Boolean(response?.ok);
    console.warn("[postpath] Google token revoke", ok ? "ok" : `failed ${logSafe(response?.status || "error")}`);
    return { ok, status: Number(response?.status) || 0 };
  } catch (error) {
    console.warn("[postpath] Google token revoke failed", logSafe(error?.message || "error"));
    return { ok: false, error: true };
  }
}

export function googleRevokeTokenFromSecrets(secrets = {}) {
  return String(secrets.refresh_token || secrets.access_token || "").trim();
}
