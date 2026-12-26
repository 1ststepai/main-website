import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createEngine } from "../../src/engine.js";
import { createDeskServer } from "../../src/desk/server.js";
import { createRuntime } from "../../src/runtime.js";
import { resetRateLimits } from "../../src/rateLimit.js";
import { resetMcpSessions } from "../../src/mcp/http.js";

export function tempHome(prefix = "postpath-self-serve-") {
  return mkdtempSync(join(tmpdir(), prefix));
}

export function cookieValue(res, name) {
  const cookies = res.headers.getSetCookie?.() || [];
  const header = cookies.length ? cookies.join(";") : String(res.headers.get("set-cookie") || "");
  const match = header.match(new RegExp(`${name}=([^;]+)`));
  return match ? `${name}=${match[1]}` : "";
}

export const GOOGLE_LOGIN_ENV = {
  POSTPATH_GOOGLE_LOGIN_CLIENT_ID: "signin.apps.googleusercontent.com",
  POSTPATH_GOOGLE_LOGIN_CLIENT_SECRET: "signin-secret",
};

/** Google's token answer. Tests send the sign-in's nonce as the code, so the reply can carry it like Google's does. */
export function googleTokenReply(opts, claims = {}) {
  const body = new URLSearchParams(opts.body);
  const payload = {
    iss: "https://accounts.google.com",
    aud: body.get("client_id"),
    exp: Math.floor(Date.now() / 1000) + 3600,
    nonce: body.get("code"),
    email_verified: true,
    ...claims,
  };
  const part = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return { ok: true, json: async () => ({ id_token: `${part({ alg: "RS256" })}.${part(payload)}.signature` }) };
}

export function googleLoginFetch({ email = "ada@example.com", name = "Ada", id = `gid-${email}`, claims, extra } = {}) {
  return async (url, opts) => {
    const href = String(url);
    if (href.includes("oauth2.googleapis.com/token")) return googleTokenReply(opts, { sub: id, email, name, ...claims });
    if (typeof extra === "function") return extra(href, opts);
    throw new Error(`unexpected fetch ${href}`);
  };
}

export async function withSelfServeDesk({ port: _requestedPort, envExtra = {}, fetchImpl } = {}, fn) {
  resetRateLimits();
  const home = tempHome();
  const env = {
    POSTPATH_PUBLIC_BASE_URL: "https://mcp.postpath.test",
    POSTPATH_OWNER_PIN: "owner-pin-checkout",
    POSTPATH_OWNER_EMAIL: "owner@example.com",
    POSTPATH_MULTI_TENANT: "true",
    POSTPATH_ALLOW_PUBLIC_SIGNUP: "true",
    POSTPATH_NO_BROWSER: "1",
    GOOGLE_OAUTH_CLIENT_ID: "gid.apps.googleusercontent.com",
    GOOGLE_OAUTH_CLIENT_SECRET: "gsecret",
    ...GOOGLE_LOGIN_ENV,
    POSTPATH_MAIL_LIVE: "true",
    RESEND_API_KEY: "re_test_key",
    SOCIAL_MCP_DESK_PORT: "0",
    SOCIAL_MCP_OAUTH_PORT: "0",
    ...envExtra,
    SOCIAL_MCP_DESK_PORT: "0",
    SOCIAL_MCP_OAUTH_PORT: "0",
  };
  const engine = createEngine({ home, env, fetchImpl });
  const runtime = createRuntime({ home, env, engine, fetchImpl });
  const desk = createDeskServer({ engine, env, port: 0, runtime, fetchImpl });
  try {
    const started = await desk.start({ open: false });
    const port = started.port;
    await fn({ base: `http://127.0.0.1:${port}`, env, home, engine, runtime, desk, port });
  } finally {
    resetMcpSessions();
    resetRateLimits();
    await desk.stop();
    rmSync(home, { recursive: true, force: true });
  }
}

/** The server owner's session, which is the only one that can make a PIN workspace. */
export async function serverOwnerCookie(base, pin = "owner-pin-checkout") {
  const res = await fetch(`${base}/workspace/session`, { method: "POST", body: new URLSearchParams({ tenant_id: "owner", pin }), redirect: "manual" });
  return cookieValue(res, "postpath_tenant");
}

export async function createPinWorkspace(base, fields, { ownerPin } = {}) {
  return fetch(`${base}/workspace/create`, {
    method: "POST",
    headers: { origin: "https://mcp.postpath.test", cookie: await serverOwnerCookie(base, ownerPin) },
    body: new URLSearchParams(fields),
  });
}

/** Presses Continue on the page a sign-in link opens. */
export function finishMagicSignIn(base, token) {
  return fetch(`${base}/auth/email/callback`, {
    method: "POST",
    headers: { origin: "https://mcp.postpath.test" },
    body: new URLSearchParams({ token }),
    redirect: "manual",
  });
}

/** Starts at `path`, then comes back from Google in the same browser. */
export async function googleRoundTrip(base, path, { cookie = "" } = {}) {
  const start = await fetch(`${base}${path}`, { headers: { cookie, "sec-fetch-site": "same-origin", referer: "https://mcp.postpath.test/" }, redirect: "manual" });
  const google = new URL(start.headers.get("location")).searchParams;
  return fetch(`${base}/auth/google/callback?${new URLSearchParams({ code: google.get("nonce"), state: google.get("state") })}`, {
    headers: { cookie: `${cookieValue(start, "postpath_login_nonce")}; ${cookie}` },
    redirect: "manual",
  });
}

export function sessionCookie(res) {
  return `${cookieValue(res, "postpath_tenant")}; ${cookieValue(res, "postpath_owner")}`;
}

export async function googleSignIn(base, { next } = {}) {
  const callback = await googleRoundTrip(base, `/auth/google?next=${encodeURIComponent(next || "/")}`);
  return { callback, cookie: sessionCookie(callback) };
}
