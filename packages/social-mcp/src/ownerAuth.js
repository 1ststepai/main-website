import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { readCookie } from "./cookies.js";
import { mcpError } from "./errors.js";
import { isHostedMode, originAllowed, publicBase, requiresPublicAuth } from "./publicUrl.js";

const COOKIE = "postpath_owner";
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

export function ownerPinConfigured(env = process.env) {
  return Boolean(String(env.POSTPATH_OWNER_PIN || "").trim() || String(env.POSTPATH_OWNER_PIN_HASH || "").trim());
}

export function pinRequired(env = process.env) {
  return ownerPinConfigured(env) || requiresPublicAuth(env);
}

export function assertPublicAuthReady(env = process.env) {
  if (!requiresPublicAuth(env)) return;
  if (ownerPinConfigured(env)) return;
  throw mcpError(
    "owner_pin_required",
    "Hosted or public PostPath cannot start without POSTPATH_OWNER_PIN or POSTPATH_OWNER_PIN_HASH. Set a PIN before binding a public URL.",
    503,
  );
}

export function hashOwnerPin(pin) {
  const salt = randomBytes(16);
  const hash = scryptSync(String(pin), salt, 32);
  return `scrypt$${salt.toString("base64url")}$${hash.toString("base64url")}`;
}

function verifyHashedPin(pin, encoded) {
  const [scheme, saltB64, hashB64, extra] = String(encoded || "").split("$");
  if (scheme !== "scrypt" || !saltB64 || !hashB64 || extra) return false;
  const salt = Buffer.from(saltB64, "base64url");
  const expected = Buffer.from(hashB64, "base64url");
  const actual = scryptSync(String(pin || ""), salt, expected.length);
  if (actual.length !== expected.length) return false;
  return timingSafeEqual(actual, expected);
}

export function ownerApprovalHint(env = process.env) {
  if (pinRequired(env)) {
    return "Open the approval link and sign in to PostPath. Only older PIN workspaces are asked for an owner PIN.";
  }
  if (isHostedMode(env)) {
    return "Open the approval link and sign in to PostPath. No owner PIN is configured.";
  }
  return "Open the approval link on the PostPath desk. No owner PIN is configured.";
}

export function unauthorizedMessage(env = process.env, base) {
  const connect = `${base}/oauth/authorize`;
  if (pinRequired(env)) {
    return `PostPath is not connected yet. Start OAuth at ${connect}. Owner actions need the owner PIN on the PostPath page.`;
  }
  return `PostPath is not connected yet. Start OAuth at ${connect}. Owner actions use the PostPath approval page.`;
}

function safeEqual(left, right) {
  const a = Buffer.from(String(left));
  const b = Buffer.from(String(right));
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function verifyOwnerPin(pin, env = process.env) {
  const hashed = String(env.POSTPATH_OWNER_PIN_HASH || "").trim();
  if (hashed) return verifyHashedPin(pin, hashed);
  const expected = String(env.POSTPATH_OWNER_PIN || "");
  if (expected) return safeEqual(String(pin || ""), expected);
  if (!pinRequired(env)) return true;
  return false;
}

export function ownerPinFingerprint(key, material) {
  return createHmac("sha256", key).update(`pin-fp:${String(material || "nopin")}`).digest("base64url");
}

export function issueOwnerSession(key, { pinOk = false, tenantId = "owner", pinFp = "" } = {}) {
  const payload = {
    v: 2,
    pin_ok: Boolean(pinOk),
    tenant_id: String(tenantId || "owner"),
    pin_fp: String(pinFp || ""),
    exp: Date.now() + SESSION_TTL_MS,
    nonce: randomBytes(8).toString("hex"),
  };
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = createHmac("sha256", key).update(`owner-session:${body}`).digest("base64url");
  return `${body}.${sig}`;
}

export function readOwnerSession(token, key) {
  const [body, sig, extra] = String(token || "").split(".");
  if (!body || !sig || extra) return null;
  const expected = createHmac("sha256", key).update(`owner-session:${body}`).digest("base64url");
  if (!safeEqual(sig, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (payload?.v !== 2 || !payload.exp || payload.exp < Date.now() || !payload.tenant_id) return null;
    return payload;
  } catch {
    return null;
  }
}

export function ownerCookieHeader(token, { secure = false } = {}) {
  const flags = [`${COOKIE}=${encodeURIComponent(token)}`, "Path=/", "HttpOnly", "SameSite=Lax", `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`];
  if (secure) flags.push("Secure");
  return flags.join("; ");
}

export function clearOwnerCookieHeader({ secure = false } = {}) {
  const flags = [`${COOKIE}=`, "Path=/", "HttpOnly", "SameSite=Lax", "Max-Age=0"];
  if (secure) flags.push("Secure");
  return flags.join("; ");
}

export function readOwnerCookie(req) {
  return readCookie(req, COOKIE);
}

export function currentOwnerSession(req, key, env = process.env, { tenantId, pinFp } = {}) {
  const session = readOwnerSession(readOwnerCookie(req), key);
  if (!session) return null;
  if (tenantId && session.tenant_id !== tenantId) return null;
  if (pinFp && session.pin_fp && session.pin_fp !== pinFp) return null;
  if (session && (!pinRequired(env) || session.pin_ok)) return session;
  return null;
}

export function requestHasAssistantBearer(req) {
  return /^Bearer\s+\S+/i.test(String(req.headers.authorization || "").trim());
}

export function presentedBearer(req) {
  const header = String(req.headers.authorization || "").trim();
  const match = /^Bearer\s+(\S+)/i.exec(header);
  return match ? match[1] : "";
}

function loopbackHttpOrigin(value) {
  try {
    const url = new URL(value);
    return url.protocol === "http:" && (url.hostname === "127.0.0.1" || url.hostname === "localhost");
  } catch {
    return false;
  }
}

export function assertOwnerBrowserRequest(req, { env = process.env, port } = {}) {
  if (requestHasAssistantBearer(req)) {
    throw mcpError("forbidden", "Owner actions must be completed in the browser on a PostPath page.", 403);
  }
  if (!isHostedMode(env)) return;
  const expected = publicBase(env, port);
  const origin = String(req.headers.origin || "");
  if (origin) {
    if (origin === expected || originAllowed(origin, env, port) || loopbackHttpOrigin(origin)) return;
    throw mcpError("forbidden", "Owner request origin is not allowed.", 403);
  }
  const referer = String(req.headers.referer || "");
  if (referer === expected || referer.startsWith(`${expected}/`) || loopbackHttpOrigin(referer)) return;
  throw mcpError("forbidden", "Owner request origin is not allowed.", 403);
}

export function safeOwnerReturnPath(value) {
  const path = String(value || "").trim() || "/";
  if (!path.startsWith("/") || path.startsWith("//") || path.includes("\\") || path.includes("#")) return "/";
  if (/[\u0000-\u001f\u007f]/.test(path)) return "/";
  const pathname = path.split("?")[0];
  if (pathname.includes("://") || pathname.includes("//")) return "/";
  if (!/^\/[A-Za-z0-9/_\-.?=&%:+,@~]*$/.test(path)) return "/";
  if (
    path === "/" ||
    path === "/workspace" ||
    path.startsWith("/workspace?") ||
    path === "/workspace/compose" ||
    path.startsWith("/workspace/compose?") ||
    path === "/workspace/live" ||
    path.startsWith("/workspace/live?") ||
    path.startsWith("/?tab=") ||
    path === "/reconnect/meta" ||
    path === "/reconnect/youtube" ||
    path === "/reconnect/linkedin" ||
    path.startsWith("/reconnect/linkedin?") ||
    path === "/reconnect/pinterest" ||
    path.startsWith("/reconnect/pinterest?") ||
    path.startsWith("/connect/") ||
    path.startsWith("/approve/") ||
    path.startsWith("/owner") ||
    path === "/oauth/authorize" ||
    path.startsWith("/oauth/authorize?") ||
    path === "/auth/google" ||
    path.startsWith("/auth/") ||
    path === "/billing/checkout" ||
    path.startsWith("/billing/checkout?") ||
    path === "/billing/portal" ||
    path.startsWith("/billing/portal?")
  ) {
    return path;
  }
  return "/";
}

export function workspaceReturnPath(value) {
  const path = safeOwnerReturnPath(value || "/workspace");
  return path === "/" ? "/workspace" : path;
}

export function issueOwnerCsrf(key, next) {
  const payload = {
    n: safeOwnerReturnPath(next),
    exp: Date.now() + 30 * 60 * 1000,
    nonce: randomBytes(8).toString("hex"),
  };
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = createHmac("sha256", key).update(`owner-csrf:${body}`).digest("base64url");
  return `${body}.${sig}`;
}

export function verifyOwnerCsrf(token, key, next) {
  const [body, sig, extra] = String(token || "").split(".");
  if (!body || !sig || extra) return false;
  const expected = createHmac("sha256", key).update(`owner-csrf:${body}`).digest("base64url");
  if (!safeEqual(sig, expected)) return false;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (!payload || payload.exp < Date.now()) return false;
    return payload.n === safeOwnerReturnPath(next);
  } catch {
    return false;
  }
}

export function ownerSessionCookie(key, env = process.env, { pinOk = false, tenantId = "owner", pinFp = "" } = {}) {
  const pin_ok = pinRequired(env) ? Boolean(pinOk) : true;
  return ownerCookieHeader(issueOwnerSession(key, { pinOk: pin_ok, tenantId, pinFp }), { secure: isHostedMode(env) });
}

export function assertOwnerSession(req, { key, env = process.env, pin, confirm = false, verifyPin, tenantId, pinFp } = {}) {
  const session = currentOwnerSession(req, key, env, { tenantId, pinFp });
  if (session) return session;
  const pinOk = typeof verifyPin === "function" ? verifyPin(pin) : verifyOwnerPin(pin, env);
  if (pinRequired(env) && pinOk) {
    return { pin_ok: true, fresh: true };
  }
  if (!pinRequired(env) && !requiresPublicAuth(env)) {
    const host = String(req.headers.host || "");
    if (host.startsWith("127.0.0.1:") || host.startsWith("localhost:")) {
      return { local: true, fresh: true };
    }
  }
  throw mcpError("owner_auth_required", ownerApprovalHint(env), 401);
}

export { COOKIE as OWNER_COOKIE };
