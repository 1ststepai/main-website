import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { lookup as dnsLookup } from "node:dns/promises";
import { createWriteStream, existsSync, mkdirSync, openSync, readSync, closeSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { request as httpsRequest } from "node:https";
import { basename, join } from "node:path";
import { Readable, pipeline as pipeStream } from "node:stream";
import { pipeline } from "node:stream/promises";
import { isIP } from "node:net";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import { mcpError } from "./errors.js";
import { resolveSafeMediaPath } from "./mediaPath.js";

export const STAGE_MEDIA_MAX_BYTES = 8 * 1024 * 1024;
export const UPLOAD_MAX_BYTES = 100 * 1024 * 1024;
const UPLOAD_TTL_MS = 15 * 60 * 1000;
export const MEDIA_URL_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_MEDIA_REDIRECTS = 5;
export const MEDIA_IMPORT_CONCURRENCY = 3;
export const MEDIA_IMPORT_GLOBAL_CONCURRENCY = 12;
let activeMediaImports = 0;
const tenantMediaImports = new Map();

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

/** Unique even when two files with one name arrive in the same millisecond, so neither replaces the other. */
export function storedMediaName(filename) {
  return `${Date.now()}-${randomBytes(4).toString("hex")}-${safeMediaName(filename)}`;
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

function startsWithBytes(bytes, signature, offset = 0) {
  if (!bytes || bytes.length < offset + signature.length) return false;
  for (let i = 0; i < signature.length; i += 1) {
    if (bytes[offset + i] !== signature[i]) return false;
  }
  return true;
}

export function sniffMediaMime(bytes) {
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes || []);
  if (startsWithBytes(buf, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (startsWithBytes(buf, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (startsWithBytes(buf, [0x47, 0x49, 0x46, 0x38])) return "image/gif";
  if (startsWithBytes(buf, [0x52, 0x49, 0x46, 0x46]) && startsWithBytes(buf, [0x57, 0x45, 0x42, 0x50], 8)) return "image/webp";
  if (startsWithBytes(buf, [0x1a, 0x45, 0xdf, 0xa3])) return "video/webm";
  if (buf.length >= 12 && startsWithBytes(buf, [0x66, 0x74, 0x79, 0x70], 4)) {
    const brand = buf.slice(8, 12).toString("ascii");
    if (brand === "qt  ") return "video/quicktime";
    return "video/mp4";
  }
  return "";
}

export function assertMediaSignature(bytes, mime) {
  const expected = assertMime(mime);
  const sniffed = sniffMediaMime(bytes);
  if (!sniffed) throw mcpError("invalid_media", "Media file signature is not an allowed image or video type.");
  if (expected === "video/quicktime" && sniffed === "video/mp4") return expected;
  if (expected === "video/mp4" && sniffed === "video/quicktime") return expected;
  if (sniffed !== expected) {
    throw mcpError("invalid_media", `Media bytes do not match ${expected}.`);
  }
  return expected;
}

export async function readLimitedBody(response, maxBytes) {
  const declared = Number(response.headers?.get?.("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw mcpError("invalid_media", "Imported media must be between 1 byte and 100 MB.");
  }
  if (response.body && typeof response.body.getReader === "function") {
    const reader = response.body.getReader();
    const chunks = [];
    let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        throw mcpError("invalid_media", "Imported media must be between 1 byte and 100 MB.");
      }
      chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks);
  }
  const buf = Buffer.from(await response.arrayBuffer());
  if (buf.length > maxBytes) throw mcpError("invalid_media", "Imported media must be between 1 byte and 100 MB.");
  return buf;
}

export function uploadTokenTenantId(token) {
  const tenantId = String(token || "").split(".")[0] || "";
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(tenantId)) return "";
  return tenantId;
}

export function signUploadToken({ assetId, mime, size, exp, tenantId }, key) {
  const tenant = String(tenantId || "owner");
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(tenant)) throw mcpError("invalid_upload", "Upload link is not valid.", 400);
  const payload = {
    asset_id: assetId,
    mime,
    size,
    tenant_id: tenant,
    exp: exp || Date.now() + UPLOAD_TTL_MS,
    nonce: randomBytes(6).toString("hex"),
  };
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = createHmac("sha256", key).update(`upload:${tenant}:${body}`).digest("base64url");
  return `${tenant}.${body}.${sig}`;
}

export function verifyUploadToken(token, key) {
  const [tenant, body, sig, extra] = String(token || "").split(".");
  if (!tenant || !body || !sig || extra) throw mcpError("invalid_upload", "Upload link is not valid.", 400);
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(tenant)) throw mcpError("invalid_upload", "Upload link is not valid.", 400);
  const expected = createHmac("sha256", key).update(`upload:${tenant}:${body}`).digest("base64url");
  if (!safeEqual(sig, expected)) throw mcpError("invalid_upload", "Upload link is not valid.", 400);
  const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  if (String(payload.tenant_id || "") !== tenant) throw mcpError("invalid_upload", "Upload link is not valid.", 400);
  if (Number(payload.exp) < Date.now()) throw mcpError("upload_expired", "Upload link expired.", 410);
  return payload;
}

function ipv4ToInt(host) {
  const parts = String(host || "").split(".").map((item) => Number(item));
  if (parts.length !== 4 || parts.some((item) => !Number.isInteger(item) || item < 0 || item > 255)) return null;
  return ((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3];
}

function ipv4InCidr(host, base, bits) {
  const ip = ipv4ToInt(host);
  const net = ipv4ToInt(base);
  if (ip == null || net == null) return false;
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return (ip & mask) === (net & mask);
}

function ipv4Private(host) {
  return (
    ipv4InCidr(host, "0.0.0.0", 8) ||
    ipv4InCidr(host, "10.0.0.0", 8) ||
    ipv4InCidr(host, "100.64.0.0", 10) ||
    ipv4InCidr(host, "127.0.0.0", 8) ||
    ipv4InCidr(host, "169.254.0.0", 16) ||
    ipv4InCidr(host, "172.16.0.0", 12) ||
    ipv4InCidr(host, "192.168.0.0", 16) ||
    ipv4InCidr(host, "192.0.2.0", 24) ||
    ipv4InCidr(host, "198.51.100.0", 24) ||
    ipv4InCidr(host, "203.0.113.0", 24) ||
    ipv4InCidr(host, "198.18.0.0", 15) ||
    ipv4InCidr(host, "224.0.0.0", 4) ||
    ipv4InCidr(host, "240.0.0.0", 4)
  );
}

function ipv4FromHextets(hi, lo) {
  return `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
}

function parseIpv6Hextets(host) {
  let value = String(host || "").toLowerCase().replace(/^\[|\]$/g, "");
  if (value.includes("%")) value = value.slice(0, value.indexOf("%"));
  const dotted = /:(\d+\.\d+\.\d+\.\d+)$/.exec(value);
  if (dotted) {
    const packed = ipv4ToInt(dotted[1]);
    if (packed == null) return null;
    value = `${value.slice(0, dotted.index + 1)}${((packed >>> 16) & 0xffff).toString(16)}:${(packed & 0xffff).toString(16)}`;
  }
  const halves = value.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  if (head.some((part) => part === "") || tail.some((part) => part === "")) return null;
  if (halves.length === 1 && head.length !== 8) return null;
  const fill = 8 - head.length - tail.length;
  if (fill < 0 || (halves.length === 1 && fill !== 0)) return null;
  const parts = halves.length === 2 ? [...head, ...Array(fill).fill("0"), ...tail] : head;
  if (parts.length !== 8) return null;
  const hextets = parts.map((part) => Number.parseInt(part, 16));
  if (hextets.some((item) => !Number.isInteger(item) || item < 0 || item > 0xffff)) return null;
  return hextets;
}

function mappedIpv4(host) {
  const hextets = parseIpv6Hextets(host);
  if (!hextets) return "";
  if (hextets[0] === 0 && hextets[1] === 0 && hextets[2] === 0 && hextets[3] === 0 && hextets[4] === 0 && hextets[5] === 0xffff) {
    return ipv4FromHextets(hextets[6], hextets[7]);
  }
  return "";
}

function embeddedIpv4(hextets) {
  if (!hextets) return "";
  const zeroPrefix = hextets[0] === 0 && hextets[1] === 0 && hextets[2] === 0 && hextets[3] === 0;
  if (zeroPrefix && hextets[4] === 0 && hextets[5] === 0xffff) return ipv4FromHextets(hextets[6], hextets[7]);
  if (zeroPrefix && hextets[4] === 0xffff && hextets[5] === 0) return ipv4FromHextets(hextets[6], hextets[7]);
  if (zeroPrefix && hextets[4] === 0 && hextets[5] === 0) {
    const compat = ipv4FromHextets(hextets[6], hextets[7]);
    if (compat !== "0.0.0.0" && compat !== "0.0.0.1") return compat;
  }
  if (hextets[0] === 0x64 && hextets[1] === 0xff9b && hextets[2] === 0 && hextets[3] === 0 && hextets[4] === 0 && hextets[5] === 0) {
    return ipv4FromHextets(hextets[6], hextets[7]);
  }
  if (hextets[0] === 0x64 && hextets[1] === 0xff9b && hextets[2] === 1) {
    const b0 = (hextets[3] >> 8) & 255;
    const b1 = hextets[3] & 255;
    const b2 = hextets[4] & 255;
    const b3 = (hextets[5] >> 8) & 255;
    return `${b0}.${b1}.${b2}.${b3}`;
  }
  return "";
}

function ipv6Private(host) {
  const hextets = parseIpv6Hextets(host);
  if (!hextets) return true;
  if (hextets.every((item, index) => (index === 7 ? item === 0 || item === 1 : item === 0))) return true;
  if ((hextets[0] & 0xfe00) === 0xfc00) return true;
  if ((hextets[0] & 0xffc0) === 0xfe80) return true;
  if ((hextets[0] & 0xff00) === 0xff00) return true;
  if (hextets[0] === 0x2001 && hextets[1] === 0x0db8) return true;
  const embedded = embeddedIpv4(hextets);
  if (embedded) return ipv4Private(embedded);
  return false;
}

function blockedAddress(address) {
  const host = String(address || "").toLowerCase().replace(/^\[|\]$/g, "");
  if (!host) return true;
  if (privateIp(host) || privateHost(host)) return true;
  const mapped = mappedIpv4(host);
  if (mapped && (ipv4Private(mapped) || privateHost(mapped))) return true;
  return false;
}

export function privateIp(address) {
  const host = String(address || "").toLowerCase().replace(/^\[|\]$/g, "");
  const version = isIP(host);
  if (version === 4) return ipv4Private(host);
  if (version === 6) return ipv6Private(host);
  return false;
}

function privateHost(hostname) {
  const host = String(hostname || "").toLowerCase().replace(/^\[|\]$/g, "");
  if (host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "0.0.0.0") return true;
  if (host.endsWith(".local") || host === "metadata.google.internal") return true;
  if (privateIp(host)) return true;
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

export async function assertPublicResolvedHost(hostname, lookupImpl = dnsLookup) {
  const host = String(hostname || "").replace(/^\[|\]$/g, "");
  if (privateHost(host)) throw mcpError("invalid_media", "Media URLs must not target private hosts.");
  if (isIP(host)) return [host];
  let records;
  try {
    records = await lookupImpl(host, { all: true, verbatim: true });
  } catch {
    throw mcpError("invalid_media", "Media host could not be resolved.", 400);
  }
  const addresses = (Array.isArray(records) ? records : [records]).map((row) => row.address || row).filter(Boolean);
  if (!addresses.length) throw mcpError("invalid_media", "Media host could not be resolved.", 400);
  for (const address of addresses) {
    if (blockedAddress(address)) {
      throw mcpError("invalid_media", "Media URLs must not target private hosts.");
    }
  }
  return addresses;
}

export function writeAssetFile(mediaDir, filename, bytes) {
  mkdirSync(mediaDir, { recursive: true, mode: 0o700 });
  const name = storedMediaName(filename);
  const path = join(mediaDir, name);
  writeFileSync(path, bytes, { mode: 0o600 });
  return { path, name, size: bytes.length };
}

export function signMediaAccess({ assetId, tenantId, exp }, key) {
  const payload = {
    asset_id: String(assetId),
    tenant_id: String(tenantId || "owner"),
    exp: Number(exp) || Date.now() + MEDIA_URL_TTL_MS,
  };
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = createHmac("sha256", key).update(`media:${body}`).digest("base64url");
  return { ...payload, sig, token: `${body}.${sig}` };
}

export function signedMediaUrl(base, { assetId, tenantId, key, ttlMs = MEDIA_URL_TTL_MS }) {
  const exp = Date.now() + ttlMs;
  const signed = signMediaAccess({ assetId, tenantId, exp }, key);
  const url = new URL(`${String(base).replace(/\/$/, "")}/media/assets/${encodeURIComponent(assetId)}`);
  url.searchParams.set("exp", String(exp));
  url.searchParams.set("sig", signed.sig);
  url.searchParams.set("tid", String(tenantId || "owner"));
  return url.toString();
}

export function verifyMediaQuery({ assetId, tenantId, exp, sig }, key) {
  if (!assetId || !tenantId || !exp || !sig) return false;
  if (Number(exp) < Date.now()) return false;
  const expected = signMediaAccess({ assetId, tenantId, exp: Number(exp) }, key).sig;
  return safeEqual(sig, expected);
}

function nextMediaRedirect(current, response, hop) {
  if (hop === MAX_MEDIA_REDIRECTS) throw mcpError("invalid_media", "Media URL redirected too many times.");
  const location = response.headers.get("location");
  if (!location) throw mcpError("media_fetch_failed", "Could not download that media URL.", 502);
  return assertPublicHttpsUrl(new URL(location, current).toString());
}

export function unlinkQuietly(path) {
  if (!path) return;
  try {
    unlinkSync(path);
  } catch {
    // Best-effort cleanup for rejected or partial media files.
  }
}

export function resetMediaImportSlots() {
  activeMediaImports = 0;
  tenantMediaImports.clear();
}

export async function withMediaImportSlot(fn, tenantId = "owner") {
  const id = String(tenantId || "owner");
  const current = tenantMediaImports.get(id) || 0;
  if (current >= MEDIA_IMPORT_CONCURRENCY || activeMediaImports >= MEDIA_IMPORT_GLOBAL_CONCURRENCY) {
    const error = mcpError("rate_limited", "Too many media imports are already running. Try again shortly.", 429);
    error.retryAfter = 2;
    throw error;
  }
  tenantMediaImports.set(id, current + 1);
  activeMediaImports += 1;
  try {
    return await fn();
  } finally {
    tenantMediaImports.set(id, Math.max(0, (tenantMediaImports.get(id) || 1) - 1));
    activeMediaImports = Math.max(0, activeMediaImports - 1);
  }
}

export const MEDIA_SIGNATURE_PREFIX_BYTES = 64;

export function readMediaSignaturePrefix(path, length = MEDIA_SIGNATURE_PREFIX_BYTES) {
  const fd = openSync(path, "r");
  try {
    const buf = Buffer.alloc(length);
    const read = readSync(fd, buf, 0, length, 0);
    return buf.subarray(0, read);
  } finally {
    closeSync(fd);
  }
}

function readFilePrefix(path, length = MEDIA_SIGNATURE_PREFIX_BYTES) {
  return readMediaSignaturePrefix(path, length);
}

export function assertMediaSignatureFile(path, mime) {
  return assertMediaSignature(readMediaSignaturePrefix(path), mime);
}

export async function streamResponseToFile(response, destPath, maxBytes = UPLOAD_MAX_BYTES) {
  const declared = Number(response.headers?.get?.("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw mcpError("invalid_media", "Imported media must be between 1 byte and 100 MB.");
  }
  mkdirSync(join(destPath, ".."), { recursive: true, mode: 0o700 });
  const out = createWriteStream(destPath, { mode: 0o600 });
  let size = 0;
  try {
    if (response.body && typeof response.body.getReader === "function") {
      const reader = response.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > maxBytes) {
          await reader.cancel();
          throw mcpError("invalid_media", "Imported media must be between 1 byte and 100 MB.");
        }
        if (!out.write(Buffer.from(value))) {
          await new Promise((resolve) => out.once("drain", resolve));
        }
      }
    } else {
      const buf = Buffer.from(await response.arrayBuffer());
      size = buf.length;
      if (size > maxBytes) throw mcpError("invalid_media", "Imported media must be between 1 byte and 100 MB.");
      out.write(buf);
    }
    await new Promise((resolve, reject) => {
      out.end((error) => (error ? reject(error) : resolve()));
    });
  } catch (error) {
    out.destroy();
    unlinkQuietly(destPath);
    throw error;
  }
  if (size < 1) {
    unlinkQuietly(destPath);
    throw mcpError("invalid_media", "Imported media must be between 1 byte and 100 MB.");
  }
  return size;
}

function resolveDownloadedMime(contentType, prefix) {
  const mime = String(contentType || "").split(";")[0].trim().toLowerCase();
  const sniffed = sniffMediaMime(prefix);
  const resolved = ALLOWED_MIME.has(mime) ? mime : sniffed;
  if (!resolved) throw mcpError("invalid_media", "Imported media must be an allowed image or video type.");
  assertMediaSignature(prefix, resolved);
  return resolved;
}

async function readMediaResponse(response) {
  if (!response.ok) throw mcpError("media_fetch_failed", "Could not download that media URL.", 502);
  const mime = String(response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  const buf = await readLimitedBody(response, UPLOAD_MAX_BYTES);
  if (!buf.length) throw mcpError("invalid_media", "Imported media must be between 1 byte and 100 MB.");
  const sniffed = sniffMediaMime(buf);
  const resolved = ALLOWED_MIME.has(mime) ? mime : sniffed;
  if (!resolved) throw mcpError("invalid_media", "Imported media must be an allowed image or video type.");
  assertMediaSignature(buf, resolved);
  return { bytes: buf, mime: resolved };
}

function pinnedLookup(pinnedAddress) {
  const family = isIP(pinnedAddress);
  return function lookupPinned(_hostname, options, callback) {
    if (typeof options === "function") {
      callback = options;
      options = {};
    }
    if (options?.all) {
      callback(null, [{ address: pinnedAddress, family }]);
      return;
    }
    callback(null, pinnedAddress, family);
  };
}

function decodeBodyStream(response) {
  const encoding = String(response.headers["content-encoding"] || "").trim().toLowerCase();
  const decoder = { gzip: createGunzip, deflate: createInflate, br: createBrotliDecompress }[encoding]?.();
  if (!decoder) return response;
  // Unlike pipe(), this ends the decoder with an error when the response breaks off, so readers never wait forever.
  pipeStream(response, decoder, () => {});
  return decoder;
}

function incomingToFetchResponse(response) {
  const stream = decodeBodyStream(response);
  const headers = {
    get(name) {
      const value = response.headers[String(name || "").toLowerCase()];
      if (Array.isArray(value)) return value.join(", ");
      return value == null ? null : String(value);
    },
  };
  return {
    ok: response.statusCode >= 200 && response.statusCode < 300,
    status: response.statusCode,
    headers,
    body: Readable.toWeb(stream),
    async arrayBuffer() {
      const chunks = [];
      for await (const chunk of stream) chunks.push(Buffer.from(chunk));
      return Buffer.concat(chunks);
    },
  };
}

function assertPublicRemote(socket, pinnedAddress) {
  const remote = String(socket?.remoteAddress || "");
  if (!remote) throw mcpError("media_fetch_failed", "Could not download that media URL.", 502);
  if (blockedAddress(remote)) {
    throw mcpError("invalid_media", "Media URLs must not target private hosts.");
  }
  const remoteHost = remote.replace(/^\[|\]$/g, "").toLowerCase();
  const pinned = String(pinnedAddress || "").toLowerCase();
  const remoteMapped = mappedIpv4(remoteHost) || remoteHost.replace(/^::ffff:/, "");
  const pinnedMapped = mappedIpv4(pinned) || pinned;
  if (remoteHost !== pinned && remoteMapped !== pinnedMapped && remoteHost !== pinnedMapped && remoteMapped !== pinned) {
    throw mcpError("invalid_media", "Media URLs must not target private hosts.");
  }
}

export function pinnedHttpsRequest(url, { pinnedAddress, timeoutMs = 30_000, connectTimeoutMs = timeoutMs } = {}) {
  const target = url instanceof URL ? url : new URL(String(url));
  const hostname = target.hostname.replace(/^\[|\]$/g, "");
  return new Promise((resolve, reject) => {
    const req = httpsRequest(
      {
        // Node's shared agent reuses sockets by host name, so a pooled one can lead to a different address.
        agent: false,
        protocol: "https:",
        hostname,
        servername: isIP(hostname) ? undefined : hostname,
        port: target.port || 443,
        path: `${target.pathname}${target.search}`,
        method: "GET",
        lookup: pinnedLookup(pinnedAddress),
        headers: {
          host: target.host,
          accept: "*/*",
          "accept-encoding": "gzip, deflate, br",
        },
      },
      (response) => {
        try {
          assertPublicRemote(response.socket, pinnedAddress);
        } catch (error) {
          response.destroy();
          reject(error);
          return;
        }
        resolve(incomingToFetchResponse(response));
      },
    );
    const timedOut = () => req.destroy(mcpError("media_fetch_failed", "Could not download that media URL.", 502));
    const connectTimer = setTimeout(timedOut, connectTimeoutMs);
    req.on("close", () => clearTimeout(connectTimer));
    req.on("socket", (socket) => {
      const check = () => {
        clearTimeout(connectTimer);
        try {
          assertPublicRemote(socket, pinnedAddress);
        } catch (error) {
          req.destroy(error);
        }
      };
      if (socket.connecting) socket.once("secureConnect", check);
      else check();
    });
    req.setTimeout(timeoutMs, timedOut);
    req.on("error", reject);
    req.end();
  });
}

function customFetch(fetchImpl) {
  return typeof fetchImpl === "function" && fetchImpl !== globalThis.fetch;
}

const CONNECT_TIMEOUT_MS = 5000;

/** Tries each address the host resolved to, since one may be unreachable from here (IPv6 often is). */
async function fetchPinnedHop(current, fetchImpl, lookupImpl, { timeoutMs, requestImpl } = {}) {
  const addresses = await assertPublicResolvedHost(current.hostname, lookupImpl);
  if (typeof requestImpl !== "function" && customFetch(fetchImpl)) {
    return fetchImpl(current, { redirect: "manual", signal: AbortSignal.timeout(timeoutMs) });
  }
  const deadline = Date.now() + timeoutMs;
  let failure;
  for (const [index, pinnedAddress] of addresses.entries()) {
    const left = deadline - Date.now();
    if (failure && left <= 0) break;
    try {
      if (typeof requestImpl === "function") {
        return await requestImpl(current, {
          pinnedAddress,
          addresses,
          servername: current.hostname.replace(/^\[|\]$/g, ""),
          lookup: pinnedLookup(pinnedAddress),
        });
      }
      const isLast = index === addresses.length - 1;
      return await pinnedHttpsRequest(current, { pinnedAddress, timeoutMs, connectTimeoutMs: isLast ? left : Math.min(left, CONNECT_TIMEOUT_MS) });
    } catch (error) {
      // A socket that reached a private address is an attack or a broken network, never a reason to keep trying.
      if (error?.code === "invalid_media") throw error;
      failure = error;
    }
  }
  throw failure;
}

async function fetchPublicMedia(url, fetchImpl, lookupImpl, requestImpl) {
  let current = assertPublicHttpsUrl(url);
  for (let hop = 0; hop <= MAX_MEDIA_REDIRECTS; hop += 1) {
    const response = await fetchPinnedHop(current, fetchImpl, lookupImpl, { timeoutMs: 30_000, requestImpl });
    const status = Number(response.status || 0);
    if (status >= 300 && status < 400) {
      current = nextMediaRedirect(current, response, hop);
      continue;
    }
    if (!response.ok) throw mcpError("media_fetch_failed", "Could not download that media URL.", 502);
    return { current, response };
  }
  throw mcpError("invalid_media", "Media URL redirected too many times.");
}

export async function downloadHttpsMedia(url, fetchImpl = fetch, { lookupImpl = dnsLookup, requestImpl } = {}) {
  const { response } = await fetchPublicMedia(url, fetchImpl, lookupImpl, requestImpl);
  return readMediaResponse(response);
}

export async function downloadHttpsMediaToFile(url, destPath, fetchImpl = fetch, { lookupImpl = dnsLookup, requestImpl } = {}) {
  const { current, response } = await fetchPublicMedia(url, fetchImpl, lookupImpl, requestImpl);
  const size = await streamResponseToFile(response, destPath, UPLOAD_MAX_BYTES);
  try {
    const mime = resolveDownloadedMime(response.headers.get("content-type"), readFilePrefix(destPath));
    return { path: destPath, size, mime, filename: current.pathname.split("/").pop() || "import.bin" };
  } catch (error) {
    unlinkQuietly(destPath);
    throw error;
  }
}

export async function fetchHardenedHttps(url, fetchImpl = fetch, { lookupImpl = dnsLookup, requestImpl, maxBytes = 32_000, timeoutMs = 3000 } = {}) {
  let current = assertPublicHttpsUrl(url);
  for (let hop = 0; hop <= MAX_MEDIA_REDIRECTS; hop += 1) {
    const response = await fetchPinnedHop(current, fetchImpl, lookupImpl, { timeoutMs, requestImpl });
    const status = Number(response.status || 0);
    if (status >= 300 && status < 400) {
      current = nextMediaRedirect(current, response, hop);
      continue;
    }
    if (!response.ok) return null;
    const bytes = await readLimitedBody(response, maxBytes);
    return { url: current, response, bytes };
  }
  throw mcpError("invalid_media", "Media URL redirected too many times.");
}

export async function writeUploadStream(mediaDir, filename, req, expectedSize) {
  mkdirSync(mediaDir, { recursive: true, mode: 0o700 });
  const name = storedMediaName(filename);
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
  try {
    await pipeline(req, out);
    const writtenSize = existsSync(path) ? statSync(path).size : 0;
    if (writtenSize < 1) {
      throw mcpError("invalid_media", "Uploaded media is empty.");
    }
    if (writtenSize > UPLOAD_MAX_BYTES || (expectedSize && writtenSize > expectedSize + 1024)) {
      throw mcpError("invalid_media", "Uploaded media is larger than the signed upload size.");
    }
    return { path, name, size: writtenSize };
  } catch (error) {
    unlinkQuietly(path);
    throw error;
  }
}

export function validateCarousel(platform, assets) {
  const rule = CAROUSEL_LIMITS[platform];
  if (!rule) {
    if (assets.length > 1) {
      throw mcpError("invalid_media", `${platform} does not support a multi-item media carousel.`);
    }
    return;
  }
  if (assets.length <= 1) return;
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
    public_url: asset.public_url || null,
    created_at: asset.created_at,
    media_sha256: asset.media_sha256 || asset.content_sha256 || null,
    width: asset.width || 0,
    height: asset.height || 0,
    aspect_ratio: asset.aspect_ratio || "",
    duration_sec: asset.duration_sec || 0,
    has_audio: Boolean(asset.has_audio),
    audio_fingerprint: asset.audio_fingerprint || "",
    silent_audio: Boolean(asset.silent_audio),
    warnings: Array.isArray(asset.warnings) ? asset.warnings : [],
  };
}

export { basename, resolveSafeMediaPath, UPLOAD_TTL_MS };
