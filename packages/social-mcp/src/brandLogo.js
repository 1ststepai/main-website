/**
 * Brand logos are served from PostPath itself because the page CSP only allows
 * same-origin images, and because Facebook and Instagram avatar links expire.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fetchHardenedHttps, sniffMediaMime, unlinkQuietly } from "./mediaAssets.js";

const MAX_LOGO_BYTES = 2 * 1024 * 1024;
const RETRY_AFTER_MS = 10 * 60_000;
const SOURCE_ORDER = ["facebook", "instagram", "youtube"];

const failedAt = new Map();
const inFlight = new Map();

const digest = (value) => createHash("sha256").update(value).digest("hex").slice(0, 16);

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

/** Drawn in place of a logo that cannot be loaded, so a page never shows a broken image. */
export function monogramSvg(profile) {
  const letter = String(profile?.name || profile?.id || "?").trim().charAt(0).toUpperCase().replace(/[<>&"']/g, "") || "?";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="g" x2="1" y2="1"><stop stop-color="#2563eb"/><stop offset="1" stop-color="#7c3aed"/></linearGradient></defs><rect width="64" height="64" fill="url(#g)"/><text x="32" y="43" text-anchor="middle" font-family="Inter, system-ui, sans-serif" font-size="31" font-weight="700" fill="#fff">${letter}</text></svg>`;
}

async function download({ dir, prefix, file, url, fetchImpl }) {
  const result = await fetchHardenedHttps(url, fetchImpl, { maxBytes: MAX_LOGO_BYTES, timeoutMs: 6000 });
  const bytes = result?.bytes ? Buffer.from(result.bytes) : null;
  const mime = bytes?.length ? sniffMediaMime(bytes) : "";
  if (!String(mime || "").startsWith("image/")) return null;
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const partial = `${file}.part`;
  writeFileSync(partial, bytes, { mode: 0o600 });
  renameSync(partial, file);
  for (const name of readdirSync(dir)) {
    if (name.startsWith(prefix) && join(dir, name) !== file) unlinkQuietly(join(dir, name));
  }
  return { bytes, mime };
}

/** Returns { bytes, mime }, or null when there is no usable logo. */
export async function loadBrandLogo({ mediaDir, profile, connections, fetchImpl, now = Date.now }) {
  const url = brandLogoUrl(profile, connections);
  if (!url) return null;
  const dir = join(mediaDir, "brand-logos");
  const prefix = `${digest(profile.id)}-`;
  const file = join(dir, `${prefix}${digest(url)}`);
  if (existsSync(file)) {
    const bytes = readFileSync(file);
    return { bytes, mime: sniffMediaMime(bytes) };
  }
  if (now() - (failedAt.get(file) || 0) < RETRY_AFTER_MS) return null;
  if (!inFlight.has(file)) {
    inFlight.set(
      file,
      download({ dir, prefix, file, url, fetchImpl })
        .catch(() => null)
        .then((logo) => {
          if (logo) failedAt.delete(file);
          else failedAt.set(file, now());
          return logo;
        })
        .finally(() => inFlight.delete(file)),
    );
  }
  return inFlight.get(file);
}
