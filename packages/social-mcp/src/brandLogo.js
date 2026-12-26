import { join } from "node:path";
import { digest, dropRemoteImages, loadRemoteImage } from "./remoteImage.js";

const MAX_LOGO_BYTES = 2 * 1024 * 1024;
const SOURCE_ORDER = ["facebook", "instagram", "youtube"];

/** The logo the owner set, or else the avatar of a connected account. */
export function brandLogoUrl(profile, connections = []) {
  if (profile?.logo_url) return profile.logo_url;
  const rows = connections.filter((row) => row.profile_id === profile?.id && /^https:\/\//i.test(row.avatar || ""));
  return SOURCE_ORDER.map((platform) => rows.find((row) => row.platform === platform)?.avatar).find(Boolean) || "";
}

export function brandLogoPath(profile, connections) {
  const url = brandLogoUrl(profile, connections);
  return url ? `/brand-logo/${encodeURIComponent(profile.id)}?v=${digest(url)}` : "";
}

/** Same-origin path for a connected channel picture. Remote avatar URLs cannot be shown directly because the page CSP only allows PostPath images. */
export function channelAvatarPath(profileId, platform, avatar) {
  if (!profileId || !platform || !/^https:\/\//i.test(avatar || "")) return "";
  return `/brand-logo/${encodeURIComponent(profileId)}?channel=${encodeURIComponent(platform)}&v=${digest(avatar)}`;
}

export async function loadChannelAvatar({ mediaDir, profile, connection, fetchImpl, now }) {
  const url = /^https:\/\//i.test(connection?.avatar || "") ? connection.avatar : "";
  if (!url || !profile?.id || !connection?.platform) return null;
  return loadRemoteImage({
    dir: join(mediaDir, "channel-avatars"),
    ownerId: `${profile.id}-${connection.platform}`,
    url,
    fetchImpl,
    maxBytes: MAX_LOGO_BYTES,
    now,
  });
}

/** Drawn in place of a logo that cannot be loaded, so a page never shows a broken image. */
export function monogramSvg(profile) {
  const letter = String(profile?.name || profile?.id || "?").trim().charAt(0).toUpperCase().replace(/[<>&"']/g, "") || "?";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="g" x2="1" y2="1"><stop stop-color="#2563eb"/><stop offset="1" stop-color="#7c3aed"/></linearGradient></defs><rect width="64" height="64" fill="url(#g)"/><text x="32" y="43" text-anchor="middle" font-family="Inter, system-ui, sans-serif" font-size="31" font-weight="700" fill="#fff">${letter}</text></svg>`;
}

const folder = (mediaDir) => join(mediaDir, "brand-logos");

/** Returns { bytes, mime }, or null when there is no usable logo. */
export async function loadBrandLogo({ mediaDir, profile, connections, fetchImpl, now }) {
  const url = brandLogoUrl(profile, connections);
  return url ? loadRemoteImage({ dir: folder(mediaDir), ownerId: profile.id, url, fetchImpl, maxBytes: MAX_LOGO_BYTES, now }) : null;
}

export function dropBrandLogo(mediaDir, profileId) {
  dropRemoteImages(folder(mediaDir), profileId);
}
