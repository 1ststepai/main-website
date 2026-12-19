import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { mcpError } from "./errors.js";
import { isHostedMode, originAllowed, publicBase } from "./publicUrl.js";

const COOKIE = "postpath_owner";
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

export function ownerPinConfigured(env = process.env) {
  return Boolean(String(env.POSTPATH_OWNER_PIN || "").trim());
}

export function pinRequired(env = process.env) {
  return ownerPinConfigured(env);
}

export function ownerApprovalHint(env = process.env) {
  if (pinRequired(env)) {
    return "Open the approval link and confirm with the owner PIN on the PostPath page.";
  }
  if (isHostedMode(env)) {
    return "Open the approval link and sign in on the PostPath owner page. No owner PIN is configured.";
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
  if (!pinRequired(env)) return true;
  const expected = String(env.POSTPATH_OWNER_PIN || "");
  return safeEqual(String(pin || ""), expected);
}

export function issueOwnerSession(key, { pinOk = false } = {}) {
  const payload = {
    v: 1,
    pin_ok: Boolean(pinOk),
    exp: Date.now() + SESSION_TTL_MS,
    nonce: randomBytes(8).toString("hex"),
  };
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = createHmac("sha256", key).update(body).digest("base64url");
  return `${body}.${sig}`;
}

export function readOwnerSession(token, key) {
  const [body, sig, extra] = String(token || "").split(".");
  if (!body || !sig || extra) return null;
  const expected = createHmac("sha256", key).update(body).digest("base64url");
  if (!safeEqual(sig, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (!payload || payload.exp < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

export function parseCookies(header) {
  const out = {};
  for (const part of String(header || "").split(";")) {
    const idx = part.indexOf("=");
    if (idx < 1) continue;
    out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

export function ownerCookieHeader(token, { secure = false } = {}) {
  const flags = [`${COOKIE}=${encodeURIComponent(token)}`, "Path=/", "HttpOnly", "SameSite=Lax", `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`];
  if (secure) flags.push("Secure");
  return flags.join("; ");
}

export function readOwnerCookie(req) {
  return parseCookies(req.headers.cookie)[COOKIE] || "";
}

export function currentOwnerSession(req, key, env = process.env) {
  const session = readOwnerSession(readOwnerCookie(req), key);
  if (session && (!pinRequired(env) || session.pin_ok)) return session;
  return null;
}

export function requestHasAssistantBearer(req) {
  return /^Bearer\s+\S+/i.test(String(req.headers.authorization || "").trim());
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
  if (!path.startsWith("/") || path.startsWith("//") || path.includes("\\") || path.includes("://")) return "/";
  if (path === "/" || path.startsWith("/connect/") || path.startsWith("/approve/") || path.startsWith("/owner")) return path;
  return "/";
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

export function ownerSessionCookie(key, env = process.env, { pinOk = false } = {}) {
  const pin_ok = pinRequired(env) ? Boolean(pinOk) : true;
  return ownerCookieHeader(issueOwnerSession(key, { pinOk: pin_ok }), { secure: isHostedMode(env) });
}

export function assertOwnerSession(req, { key, env = process.env, pin, confirm = false } = {}) {
  const session = currentOwnerSession(req, key, env);
  if (session) return session;
  if (pinRequired(env) && verifyOwnerPin(pin, env)) {
    return { pin_ok: true, fresh: true };
  }
  if (!pinRequired(env) && !isHostedMode(env)) {
    const host = String(req.headers.host || "");
    if (host.startsWith("127.0.0.1:") || host.startsWith("localhost:")) {
      return { local: true, fresh: true };
    }
  }
  if (!pinRequired(env) && isHostedMode(env) && confirm) {
    return { pin_ok: true, fresh: true, hosted: true };
  }
  throw mcpError("owner_auth_required", ownerApprovalHint(env), 401);
}

export { COOKIE as OWNER_COOKIE };
