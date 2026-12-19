import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { createWriteStream, existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { mcpError } from "./errors.js";
import { resolveSafeMediaPath } from "./mediaPath.js";

export const STAGE_MEDIA_MAX_BYTES = 8 * 1024 * 1024;
export const UPLOAD_MAX_BYTES = 100 * 1024 * 1024;
const UPLOAD_TTL_MS = 15 * 60 * 1000;

const ALLOWED_MIME = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "video/mp4",
  "video/quicktime",
  "video/webm",
]);

export const CAROUSEL_LIMITS = {
  instagram: { min: 2, max: 10, mime: /^image\// },
  facebook: { min: 2, max: 10, mime: /^image\// },
  threads: { min: 2, max: 10, mime: /^image\// },
  linkedin: { min: 2, max: 9, mime: /^image\// },
  x: { min: 2, max: 4, mime: /^image\// },
};

function safeEqual(left, right) {
  const a = Buffer.from(String(left));
  const b = Buffer.from(String(right));
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function safeMediaName(name) {
  const base = String(name || "upload.bin").split(/[/\\]/).pop();
  const clean = base.replace(/[^A-Za-z0-9._-]/g, "").slice(0, 80);
  if (!clean || clean.startsWith(".")) throw mcpError("invalid_media", "Media file name is invalid.");
  return clean;
}

export function assertMime(mime) {
  const value = String(mime || "").trim().toLowerCase();
  if (!ALLOWED_MIME.has(value)) {
    throw mcpError("invalid_media", `Unsupported media type ${value || "(missing)"}.`);
  }
  return value;
}

export function signUploadToken({ assetId, mime, size, exp }, key) {
  const payload = { asset_id: assetId, mime, size, exp: exp || Date.now() + UPLOAD_TTL_MS, nonce: randomBytes(6).toString("hex") };
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = createHmac("sha256", key).update(`upload:${body}`).digest("base64url");
  return `${body}.${sig}`;
}

export function verifyUploadToken(token, key) {
  const [body, sig, extra] = String(token || "").split(".");
  if (!body || !sig || extra) throw mcpError("invalid_upload", "Upload link is not valid.", 400);
  const expected = createHmac("sha256", key).update(`upload:${body}`).digest("base64url");
  if (!safeEqual(sig, expected)) throw mcpError("invalid_upload", "Upload link is not valid.", 400);
  const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  if (Number(payload.exp) < Date.now()) throw mcpError("upload_expired", "Upload link expired.", 410);
  return payload;
}

function privateHost(hostname) {
  const host = String(hostname || "").toLowerCase().replace(/^\[|\]$/g, "");
  if (host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "0.0.0.0") return true;
  if (host.endsWith(".local") || host === "metadata.google.internal") return true;
  if (/^10\./.test(host) || /^192\.168\./.test(host) || /^169\.254\./.test(host) || /^127\./.test(host)) return true;
  const match = /^172\.(\d+)\./.exec(host);
  if (match && Number(match[1]) >= 16 && Number(match[1]) <= 31) return true;
  return false;
}

export function assertPublicHttpsUrl(source) {
  let url;
  try {
    url = new URL(String(source || ""));
  } catch {
    throw mcpError("invalid_media", "import_media needs a public https URL or an existing asset id.");
  }
  if (url.protocol !== "https:") throw mcpError("invalid_media", "import_media only fetches public https URLs.");
  if (url.username || url.password) throw mcpError("invalid_media", "Media URLs must not include credentials.");
  if (privateHost(url.hostname)) throw mcpError("invalid_media", "Media URLs must not target private hosts.");
  return url;
}

export function writeAssetFile(mediaDir, filename, bytes) {
  mkdirSync(mediaDir, { recursive: true, mode: 0o700 });
  const name = `${Date.now()}-${safeMediaName(filename)}`;
  const path = join(mediaDir, name);
  writeFileSync(path, bytes, { mode: 0o600 });
  return { path, name, size: bytes.length };
}

export async function downloadHttpsMedia(url, fetchImpl = fetch) {
  const response = await fetchImpl(url, { redirect: "follow", signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw mcpError("media_fetch_failed", "Could not download that media URL.", 502);
  const mime = String(response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  const buf = Buffer.from(await response.arrayBuffer());
  if (!buf.length || buf.length > UPLOAD_MAX_BYTES) {
    throw mcpError("invalid_media", "Imported media must be between 1 byte and 100 MB.");
  }
  return { bytes: buf, mime: ALLOWED_MIME.has(mime) ? mime : "application/octet-stream" };
}

export async function writeUploadStream(mediaDir, filename, req, expectedSize) {
  mkdirSync(mediaDir, { recursive: true, mode: 0o700 });
  const name = `${Date.now()}-${safeMediaName(filename)}`;
  const path = join(mediaDir, name);
  const out = createWriteStream(path, { mode: 0o600 });
  let size = 0;
  req.on("data", (chunk) => {
    size += chunk.length;
    if (size > UPLOAD_MAX_BYTES || (expectedSize && size > expectedSize + 1024)) {
      req.destroy();
      out.destroy();
    }
  });
  await pipeline(req, out);
  if (!existsSync(path) || statSync(path).size < 1) {
    throw mcpError("invalid_media", "Uploaded media is empty.");
  }
  return { path, name, size: statSync(path).size };
}

export function validateCarousel(platform, assets) {
  const rule = CAROUSEL_LIMITS[platform];
  if (!rule) {
    if (assets.length > 1) {
      throw mcpError("invalid_media", `${platform} does not support a multi-item media carousel.`);
    }
    return;
  }
  if (assets.length === 1) return;
  if (assets.length < rule.min || assets.length > rule.max) {
    throw mcpError("invalid_media", `${platform} carousels need ${rule.min}–${rule.max} items.`);
  }
  for (const asset of assets) {
    if (!rule.mime.test(String(asset.mime || ""))) {
      throw mcpError("invalid_media", `${platform} carousels accept images only.`);
    }
  }
}

export function publicAsset(asset) {
  if (!asset) return null;
  return {
    id: asset.id,
    filename: asset.filename,
    mime: asset.mime,
    size: asset.size,
    media_path: asset.media_path,
    created_at: asset.created_at,
  };
}

export { basename, resolveSafeMediaPath, UPLOAD_TTL_MS };
