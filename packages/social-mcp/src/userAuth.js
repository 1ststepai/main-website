import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { mcpError } from "./errors.js";
import { isHostedMode, publicBase } from "./publicUrl.js";
import { OWNER_TENANT_ID, publicSignupAllowed } from "./tenants.js";
import { normalizeEmail } from "./rateLimit.js";

export const GOOGLE_LOGIN_SCOPES = ["openid", "email", "profile"];
export const LOGIN_NONCE_COOKIE = "postpath_login_nonce";
const MAGIC_TTL_MS = 15 * 60 * 1000;
const STATE_TTL_MS = 10 * 60 * 1000;
const GOOGLE_AUTH = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN = "https://oauth2.googleapis.com/token";
const GOOGLE_USERINFO = "https://www.googleapis.com/oauth2/v2/userinfo";

function safeEqual(left, right) {
  const a = Buffer.from(String(left));
  const b = Buffer.from(String(right));
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function persistJson(file, value) {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  renameSync(tmp, file);
}

function loadJson(file, fallback) {
  if (!existsSync(file)) return fallback();
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    throw mcpError("db_corrupt", "PostPath login tokens could not be read.", 503);
  }
}

export function googleLoginConfigured(env = process.env) {
  return Boolean(String(env.GOOGLE_OAUTH_CLIENT_ID || "").trim() && String(env.GOOGLE_OAUTH_CLIENT_SECRET || "").trim());
}

export function mailTransportLive(env = process.env) {
  return String(env.POSTPATH_MAIL_LIVE || "").toLowerCase() === "true" && Boolean(String(env.RESEND_API_KEY || "").trim());
}

export function loginRedirectUri(env = process.env, port) {
  return `${publicBase(env, port)}/auth/google/callback`;
}

export function loginNonceCookie(nonce, env = process.env) {
  const flags = [
    `${LOGIN_NONCE_COOKIE}=${encodeURIComponent(nonce)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    "Max-Age=600",
  ];
  if (isHostedMode(env)) flags.push("Secure");
  return flags.join("; ");
}

export function readLoginNonce(req) {
  const header = String(req?.headers?.cookie || "");
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx < 1) continue;
    if (part.slice(0, idx).trim() === LOGIN_NONCE_COOKIE) return decodeURIComponent(part.slice(idx + 1).trim());
  }
  return "";
}

export function signLoginState(payload, key) {
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = createHmac("sha256", key).update(`login-state:${body}`).digest("base64url");
  return `${body}.${sig}`;
}

export function readLoginState(token, key) {
  const [body, sig, extra] = String(token || "").split(".");
  if (!body || !sig || extra) return null;
  const expected = createHmac("sha256", key).update(`login-state:${body}`).digest("base64url");
  if (!safeEqual(sig, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (!payload?.nonce || !payload.exp || payload.exp < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

export function googleLoginUrl({ env = process.env, port, state }) {
  if (!googleLoginConfigured(env)) {
    throw mcpError("oauth_not_configured", "Google sign-in is not configured.", 503);
  }
  return `${GOOGLE_AUTH}?${new URLSearchParams({
    client_id: String(env.GOOGLE_OAUTH_CLIENT_ID).trim(),
    redirect_uri: loginRedirectUri(env, port),
    response_type: "code",
    scope: GOOGLE_LOGIN_SCOPES.join(" "),
    state,
    prompt: "select_account",
  })}`;
}

export async function exchangeGoogleLogin({ code, env = process.env, port, fetchImpl = fetch }) {
  if (!googleLoginConfigured(env)) {
    throw mcpError("oauth_not_configured", "Google sign-in is not configured.", 503);
  }
  const tokenRes = await fetchImpl(GOOGLE_TOKEN, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code: String(code || ""),
      client_id: String(env.GOOGLE_OAUTH_CLIENT_ID).trim(),
      client_secret: String(env.GOOGLE_OAUTH_CLIENT_SECRET).trim(),
      redirect_uri: loginRedirectUri(env, port),
      grant_type: "authorization_code",
    }),
  });
  const tokenPayload = await tokenRes.json().catch(() => ({}));
  if (!tokenRes.ok || !tokenPayload.access_token) {
    throw mcpError("google_login_failed", "Google sign-in could not be completed. Try again.", 401);
  }
  const profileRes = await fetchImpl(GOOGLE_USERINFO, {
    headers: { authorization: `Bearer ${tokenPayload.access_token}` },
  });
  const profile = await profileRes.json().catch(() => ({}));
  if (!profileRes.ok || !profile.email) {
    throw mcpError("google_login_failed", "Google did not return a verified email address.", 401);
  }
  if (profile.verified_email === false || profile.email_verified === false) {
    throw mcpError("google_login_failed", "Google email is not verified.", 401);
  }
  return {
    email: String(profile.email),
    name: String(profile.name || profile.email),
    subject: String(profile.id || profile.sub || ""),
  };
}

function ownerEmailNormalized(env) {
  const raw = String(env.POSTPATH_OWNER_EMAIL || "").trim();
  if (!raw) return "";
  try {
    return normalizeEmail(raw).normalized;
  } catch {
    return "";
  }
}

export function resolveWorkspaceForEmail({ tenants, env = process.env, email, name }) {
  const parsed = normalizeEmail(email);
  const ownerEmail = ownerEmailNormalized(env);
  if (ownerEmail && ownerEmail === parsed.normalized) {
    tenants.ensureOwnerTenant();
    tenants.bindEmail({ tenantId: OWNER_TENANT_ID, email: parsed.email, email_normalized: parsed.normalized });
    return tenants.getTenant(OWNER_TENANT_ID);
  }
  const existingId = tenants.tenantIdForEmail(parsed.normalized);
  if (existingId) {
    const tenant = tenants.getTenant(existingId);
    if (tenant) return tenant;
  }
  if (!publicSignupAllowed(env)) {
    throw mcpError(
      "public_signup_closed",
      "Public signups are closed. Join the waitlist at https://postpath.dev/#waitlist.",
      403,
    );
  }
  const created = tenants.createIdentityTenant({
    name: name || parsed.email.split("@")[0],
    email: parsed.email,
    email_normalized: parsed.normalized,
  });
  return created.tenant;
}

export function createMagicLinkStore({ home, key, now = () => Date.now() } = {}) {
  const file = join(home, "login-tokens.json");

  function read() {
    return loadJson(file, () => ({ tokens: {} }));
  }

  function write(data) {
    persistJson(file, data);
  }

  function prune(data) {
    const stamp = now();
    for (const [id, row] of Object.entries(data.tokens || {})) {
      if (!row || row.used || row.exp < stamp - MAGIC_TTL_MS) delete data.tokens[id];
    }
    return data;
  }

  function issue({ email, next }) {
    const parsed = normalizeEmail(email);
    const data = prune(read());
    const id = randomBytes(16).toString("hex");
    const secret = randomBytes(24).toString("base64url");
    const exp = now() + MAGIC_TTL_MS;
    data.tokens[id] = {
      hash: createHmac("sha256", key).update(`magic:${id}:${secret}`).digest("hex"),
      email: parsed.email,
      email_normalized: parsed.normalized,
      next: String(next || "/"),
      exp,
      used: false,
    };
    write(data);
    const body = Buffer.from(JSON.stringify({ id, secret, exp }), "utf8").toString("base64url");
    const sig = createHmac("sha256", key).update(`magic-link:${body}`).digest("base64url");
    return { token: `${body}.${sig}`, email: parsed.email, exp };
  }

  function consume(token) {
    const [body, sig, extra] = String(token || "").split(".");
    if (!body || !sig || extra) throw mcpError("invalid_magic_link", "This sign-in link is not valid.", 401);
    const expected = createHmac("sha256", key).update(`magic-link:${body}`).digest("base64url");
    if (!safeEqual(sig, expected)) throw mcpError("invalid_magic_link", "This sign-in link is not valid.", 401);
    let payload;
    try {
      payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    } catch {
      throw mcpError("invalid_magic_link", "This sign-in link is not valid.", 401);
    }
    const data = prune(read());
    const row = data.tokens[payload.id];
    if (row && (row.exp < now() || payload.exp < now())) {
      delete data.tokens[payload.id];
      write(data);
      throw mcpError("expired_magic_link", "This sign-in link has expired. Request a new one.", 401);
    }
    if (!row || row.used) throw mcpError("invalid_magic_link", "This sign-in link was already used or is invalid.", 401);
    if (row.exp < now() || payload.exp < now()) {
      delete data.tokens[payload.id];
      write(data);
      throw mcpError("expired_magic_link", "This sign-in link has expired. Request a new one.", 401);
    }
    const hash = createHmac("sha256", key).update(`magic:${payload.id}:${payload.secret}`).digest("hex");
    if (!safeEqual(hash, row.hash)) throw mcpError("invalid_magic_link", "This sign-in link is not valid.", 401);
    row.used = true;
    data.tokens[payload.id] = row;
    write(data);
    return { email: row.email, email_normalized: row.email_normalized, next: row.next };
  }

  return { issue, consume };
}

export function magicLinkEmail({ url, email }) {
  return {
    subject: "Your PostPath sign-in link",
    cta: { label: "Sign in to PostPath", url },
    text: [
      `Sign in to PostPath with this one-time link:`,
      "",
      url,
      "",
      "This link expires in 15 minutes and can be used once.",
      `If you did not request it, you can ignore this email sent to ${email}.`,
      "",
      "— PostPath by 1stStep.ai",
    ].join("\n"),
  };
}

export function startGoogleLogin({ env, port, key, next }) {
  const nonce = randomBytes(16).toString("hex");
  const state = signLoginState({ nonce, next: String(next || "/"), exp: Date.now() + STATE_TTL_MS }, key);
  return {
    location: googleLoginUrl({ env, port, state }),
    cookie: loginNonceCookie(nonce, env),
    nonce,
  };
}

export { MAGIC_TTL_MS };
