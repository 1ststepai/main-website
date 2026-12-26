/**
 * Ahead-of-time login expiry. Secrets stay on the server; the public row only
 * says whether the owner should reconnect soon.
 *
 * Short-lived access tokens that can be refreshed are ignored. Meta page tokens
 * and refresh-token lifetimes are the ones that actually stop posting.
 */
const SOON_MS = 7 * 24 * 60 * 60 * 1000;

function stampMs(value) {
  const at = Date.parse(value || "");
  return Number.isFinite(at) ? at : 0;
}

export function tokenExpiryState(secrets, { now = Date.now() } = {}) {
  if (!secrets || typeof secrets !== "object") {
    return { token_expires_at: null, token_expiring: false, token_expired: false };
  }
  const refresh = stampMs(secrets.refresh_expires_at);
  const access = stampMs(secrets.expires_at);
  const at = refresh || (secrets.refresh_token ? 0 : access);
  if (!at) return { token_expires_at: null, token_expiring: false, token_expired: false };
  return {
    token_expires_at: new Date(at).toISOString(),
    token_expiring: at > now && at - now <= SOON_MS,
    token_expired: at <= now,
  };
}

export function expiryWarningCopy(platformLabel, state) {
  if (state?.token_expired) return `${platformLabel} login has expired. Reconnect before the next scheduled post.`;
  if (state?.token_expiring) return `${platformLabel} login expires soon. Reconnect now so scheduled posts keep going out.`;
  return "";
}
