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

export function googleLoginFetch({ email, name, id, extra } = {}) {
  return async (url, opts) => {
    const href = String(url);
    if (href.includes("oauth2.googleapis.com/token")) {
      return { ok: true, json: async () => ({ access_token: "google-access" }) };
    }
    if (href.includes("googleapis.com/oauth2/v2/userinfo")) {
      return {
        ok: true,
        json: async () => ({
          email: email || "ada@example.com",
          verified_email: true,
          name: name || "Ada",
          id: id || "gid-1",
        }),
      };
    }
    if (typeof extra === "function") return extra(href, opts);
    throw new Error(`unexpected fetch ${href}`);
  };
}

export async function withSelfServeDesk({ port, envExtra = {}, fetchImpl }, fn) {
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
    POSTPATH_MAIL_LIVE: "true",
    RESEND_API_KEY: "re_test_key",
    SOCIAL_MCP_DESK_PORT: String(port),
    SOCIAL_MCP_OAUTH_PORT: String(port + 1),
    ...envExtra,
  };
  const engine = createEngine({ home, env, fetchImpl });
  const runtime = createRuntime({ home, env, engine, fetchImpl });
  const desk = createDeskServer({ engine, env, port, runtime, fetchImpl });
  try {
    await desk.start({ open: false });
    await fn({ base: `http://127.0.0.1:${port}`, env, home, engine, runtime, desk });
  } finally {
    resetMcpSessions();
    resetRateLimits();
    await desk.stop();
    rmSync(home, { recursive: true, force: true });
  }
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

export async function googleSignIn(base, { next } = {}) {
  const start = await fetch(`${base}/auth/google?next=${encodeURIComponent(next || "/")}`, { redirect: "manual" });
  const nonce = cookieValue(start, "postpath_login_nonce");
  const state = new URL(start.headers.get("location")).searchParams.get("state");
  const callback = await fetch(`${base}/auth/google/callback?code=ok&state=${encodeURIComponent(state)}`, {
    headers: { cookie: nonce },
    redirect: "manual",
  });
  return {
    callback,
    cookie: `${cookieValue(callback, "postpath_tenant")}; ${cookieValue(callback, "postpath_owner")}`,
  };
}
