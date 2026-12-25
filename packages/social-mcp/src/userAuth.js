import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readCookie } from "./cookies.js";
import { mcpError } from "./errors.js";
import { isHostedMode, publicBase } from "./publicUrl.js";
import { OWNER_TENANT_ID, publicSignupAllowed } from "./tenants.js";
import { normalizeEmail } from "./rateLimit.js";

export const SIGNUP_CLOSED_COPY = "New signups are closed right now. If your team invited you, sign in with the email address the invite went to.";
export const GOOGLE_LOGIN_SCOPES = ["openid", "email", "profile"];
export const LOGIN_NONCE_COOKIE = "postpath_login_nonce";
const MAGIC_TTL_MS = 15 * 60 * 1000;
const STATE_TTL_MS = 10 * 60 * 1000;
const GOOGLE_AUTH = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN = "https://oauth2.googleapis.com/token";
const GOOGLE_ISSUERS = new Set(["https://accounts.google.com", "accounts.google.com"]);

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

function loginClient(env) {
  return { id: String(env.POSTPATH_GOOGLE_LOGIN_CLIENT_ID || "").trim(), secret: String(env.POSTPATH_GOOGLE_LOGIN_CLIENT_SECRET || "").trim() };
}

/** Sign-in on the YouTube client would show that app's consent screen and disturb its Google review. */
export function googleLoginReusesYouTubeClient(env = process.env) {
  const { id } = loginClient(env);
  return Boolean(id) && id === String(env.GOOGLE_OAUTH_CLIENT_ID || "").trim();
}

export function googleLoginConfigured(env = process.env) {
  const { id, secret } = loginClient(env);
  return Boolean(id && secret) && !googleLoginReusesYouTubeClient(env);
}

/**
 * One random secret stays in the browser's cookie. What Google and the address bar see is hashed from it, so neither
 * reveals the cookie, and all three proofs belong to the same sign-in.
 */
function loginProofs(secret) {
  const derive = (use) => createHash("sha256").update(`${use}:${secret}`).digest("base64url");
  const verifier = derive("pkce");
  return { binding: derive("state"), nonce: derive("nonce"), verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
}

export function mailTransportLive(env = process.env) {
  return String(env.POSTPATH_MAIL_LIVE || "").toLowerCase() === "true" && Boolean(String(env.RESEND_API_KEY || "").trim());
}

export function loginRedirectUri(env = process.env, port) {
  return `${publicBase(env, port)}/auth/google/callback`;
}

function loginNonceCookie(nonce, env = process.env) {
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

export function clearLoginNonceCookie(env = process.env) {
  return `${LOGIN_NONCE_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${isHostedMode(env) ? "; Secure" : ""}`;
}

function readLoginNonce(req) {
  return readCookie(req, LOGIN_NONCE_COOKIE);
}

function signLoginState(payload, key) {
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = createHmac("sha256", key).update(`login-state:${body}`).digest("base64url");
  return `${body}.${sig}`;
}

function readLoginState(token, key) {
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

function googleLoginUrl({ env = process.env, port, state, nonce, challenge }) {
  if (!googleLoginConfigured(env)) {
    throw mcpError("oauth_not_configured", "Google sign-in is not available right now. Use the email link instead.", 503);
  }
  return `${GOOGLE_AUTH}?${new URLSearchParams({
    client_id: loginClient(env).id,
    redirect_uri: loginRedirectUri(env, port),
    response_type: "code",
    scope: GOOGLE_LOGIN_SCOPES.join(" "),
    include_granted_scopes: "false",
    state,
    nonce,
    code_challenge: challenge,
    code_challenge_method: "S256",
    prompt: "select_account",
  })}`;
}

function readClaims(idToken) {
  try {
    return JSON.parse(Buffer.from(String(idToken).split(".")[1], "base64url").toString("utf8")) || {};
  } catch {
    return {};
  }
}

/**
 * The ID token comes straight from Google over TLS in answer to our own request, so OpenID Connect (3.1.3.7) lets
 * the connection vouch for it instead of its signature. Never pass a token from a browser through here.
 */
function readIdToken(idToken, { clientId, nonce }) {
  const claims = readClaims(idToken);
  const valid =
    GOOGLE_ISSUERS.has(claims.iss) &&
    claims.aud === clientId &&
    Number(claims.exp) * 1000 > Date.now() &&
    Boolean(nonce) &&
    safeEqual(claims.nonce || "", nonce) &&
    typeof claims.sub === "string" &&
    claims.sub;
  if (!valid) throw mcpError("google_login_failed", "Google sign-in could not be completed. Try again.", 401);
  if (!claims.email || claims.email_verified !== true) {
    throw mcpError("google_login_failed", "Google has not verified this account's email address, so it cannot be used to sign in.", 401);
  }
  return claims;
}

export async function exchangeGoogleLogin({ code, secret, env = process.env, port, fetchImpl = fetch }) {
  if (!googleLoginConfigured(env)) {
    throw mcpError("oauth_not_configured", "Google sign-in is not available right now. Use the email link instead.", 503);
  }
  const client = loginClient(env);
  const { nonce, verifier } = loginProofs(secret);
  const tokenRes = await fetchImpl(GOOGLE_TOKEN, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code: String(code || ""),
      client_id: client.id,
      client_secret: client.secret,
      redirect_uri: loginRedirectUri(env, port),
      grant_type: "authorization_code",
      code_verifier: verifier,
    }),
    signal: AbortSignal.timeout(15_000),
  }).catch(() => null);
  const tokenPayload = await tokenRes?.json().catch(() => null);
  if (!tokenRes?.ok || !tokenPayload?.id_token) {
    throw mcpError("google_login_failed", "Google sign-in could not be completed. Try again.", 401);
  }
  const claims = readIdToken(tokenPayload.id_token, { clientId: client.id, nonce });
  return { email: String(claims.email), name: String(claims.name || claims.email), subject: claims.sub };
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
      SIGNUP_CLOSED_COPY,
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

  function find(token) {
    const invalid = (message = "This sign-in link is not valid.") => mcpError("invalid_magic_link", message, 401);
    const [body, sig, extra] = String(token || "").split(".");
    if (!body || !sig || extra) throw invalid();
    const expected = createHmac("sha256", key).update(`magic-link:${body}`).digest("base64url");
    if (!safeEqual(sig, expected)) throw invalid();
    let payload;
    try {
      payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    } catch {
      throw invalid();
    }
    const data = read();
    const row = data.tokens?.[payload.id];
    if (row && (row.exp < now() || payload.exp < now())) {
      throw mcpError("expired_magic_link", "This sign-in link has expired. Request a new one.", 401);
    }
    if (!row || row.used) throw invalid("This sign-in link was already used or is invalid.");
    const hash = createHmac("sha256", key).update(`magic:${payload.id}:${payload.secret}`).digest("hex");
    if (!safeEqual(hash, row.hash)) throw invalid();
    return { data, row };
  }

  /** Who a link signs in, without using it up. Mail scanners open links, so opening one must change nothing. */
  function peek(token) {
    const { email, next } = find(token).row;
    return { email, next };
  }

  function consume(token) {
    const { data, row } = find(token);
    row.used = true;
    write(prune(data));
    return { email: row.email, email_normalized: row.email_normalized, next: row.next };
  }

  return { issue, peek, consume };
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

/** `link` names the signed-in seat that asked to link Google. Without it, the round trip signs someone in. */
export function startGoogleLogin({ env, port, key, next, link = null }) {
  const secret = randomBytes(32).toString("base64url");
  const { binding, nonce, challenge } = loginProofs(secret);
  const state = signLoginState({ nonce: binding, next: String(next || "/"), exp: Date.now() + STATE_TTL_MS, ...(link ? { link } : {}) }, key);
  return { location: googleLoginUrl({ env, port, state, nonce, challenge }), cookie: loginNonceCookie(secret, env) };
}

/** The signed state, but only in the browser that started this sign-in. */
export function finishLoginState(req, token, key) {
  const state = readLoginState(token, key);
  const secret = readLoginNonce(req);
  if (!state || !secret || !safeEqual(loginProofs(secret).binding, state.nonce)) {
    throw mcpError("invalid_state", "Google sign-in expired. Start again from the PostPath sign-in page.", 401);
  }
  return { state, secret };
}

export { MAGIC_TTL_MS };
