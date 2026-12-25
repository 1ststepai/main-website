/**
 * Images from other sites are fetched once, kept on disk, and served from PostPath itself: the page CSP only
 * allows same-origin images, and network links expire.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fetchHardenedHttps, sniffMediaMime, unlinkQuietly } from "./mediaAssets.js";

const RETRY_AFTER_MS = 10 * 60_000;

const failedAt = new Map();
const inFlight = new Map();

export const digest = (value) => createHash("sha256").update(value).digest("hex").slice(0, 16);

/** One image per owner, so a new link replaces the old file. `keep` caps the folder, oldest first. */
function tidy(dir, prefix, file, keep) {
  const names = readdirSync(dir);
  for (const name of names) if (name.startsWith(prefix) && join(dir, name) !== file) unlinkQuietly(join(dir, name));
  if (names.length <= keep) return;
  const others = readdirSync(dir).map((name) => join(dir, name)).filter((path) => path !== file && !path.endsWith(".part"));
  const age = new Map(others.map((path) => [path, statSync(path, { throwIfNoEntry: false })?.mtimeMs || 0]));
  others.sort((a, b) => age.get(a) - age.get(b));
  others.slice(0, Math.max(0, others.length + 1 - keep)).forEach(unlinkQuietly);
}

async function download({ dir, prefix, file, url, fetchImpl, maxBytes, keep }) {
  const result = await fetchHardenedHttps(url, fetchImpl, { maxBytes, timeoutMs: 6000 });
  const bytes = result?.bytes ? Buffer.from(result.bytes) : null;
  const mime = bytes?.length ? sniffMediaMime(bytes) : "";
  if (!String(mime || "").startsWith("image/")) return null;
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const partial = `${file}.part`;
  writeFileSync(partial, bytes, { mode: 0o600 });
  renameSync(partial, file);
  tidy(dir, prefix, file, keep);
  return { bytes, mime };
}

/** Returns { bytes, mime }, or null when the link is not a usable image. A copy older than `maxAgeMs` is fetched again. */
export async function loadRemoteImage({ dir, ownerId, url, fetchImpl, maxBytes, keep = Infinity, maxAgeMs = Infinity, now = Date.now }) {
  const prefix = `${digest(ownerId)}-`;
  const file = join(dir, `${prefix}${digest(url)}`);
  const saved = statSync(file, { throwIfNoEntry: false });
  if (saved && now() - saved.mtimeMs < maxAgeMs) {
    const bytes = readFileSync(file);
    return { bytes, mime: sniffMediaMime(bytes) };
  }
  if (now() - (failedAt.get(file) || 0) < RETRY_AFTER_MS) return null;
  if (!inFlight.has(file)) {
    inFlight.set(
      file,
      download({ dir, prefix, file, url, fetchImpl, maxBytes, keep })
        .catch(() => null)
        .then((image) => {
          if (image) failedAt.delete(file);
          else failedAt.set(file, now());
          return image;
        })
        .finally(() => inFlight.delete(file)),
    );
  }
  return inFlight.get(file);
}

export function dropRemoteImages(dir, ownerId) {
  if (!existsSync(dir)) return;
  const prefix = `${digest(ownerId)}-`;
  for (const name of readdirSync(dir)) if (name.startsWith(prefix)) unlinkQuietly(join(dir, name));
}
