import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createEngine } from "../src/engine.js";
import { createDeskServer } from "../src/desk/server.js";
import { createRuntime } from "../src/runtime.js";
import { resetRateLimits } from "../src/rateLimit.js";
import { resetMcpSessions } from "../src/mcp/http.js";
import { authorizationUrl, oauthConfig } from "../src/oauth/providers.js";
import { createMagicLinkStore, MAGIC_TTL_MS } from "../src/userAuth.js";
import { workspaceSignInPage } from "../src/pages.js";
import { finishMagicSignIn } from "./helpers/selfServeDesk.js";

function tempHome() {
  return mkdtempSync(join(tmpdir(), "postpath-prelaunch-auth-"));
}

function pkce() {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

function cookieValue(res, name) {
  const raw = res.headers.getSetCookie?.() || [res.headers.get("set-cookie") || ""];
  const joined = Array.isArray(raw) ? raw.join(";") : String(raw);
  const match = new RegExp(`${name}=([^;]+)`).exec(joined);
  return match ? `${name}=${match[1]}` : "";
}

async function withDesk({ port, envExtra = {}, fetchImpl }, fn) {
  resetRateLimits();
  const home = tempHome();
  const env = {
    POSTPATH_PUBLIC_BASE_URL: "https://mcp.postpath.test",
    POSTPATH_OWNER_PIN: "owner-pin-prelaunch",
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
    await fn({ base: `http://127.0.0.1:${port}`, env, home, engine, runtime });
  } finally {
    resetMcpSessions();
    await desk.stop();
    rmSync(home, { recursive: true, force: true });
  }
}

test("main login is styled and hides Workspace id, PIN, and Sandbox token", async () => {
  const page = workspaceSignInPage({ googleEnabled: true, mailEnabled: true, allowPublicSignup: false });
  assert.match(page, /Sign in to PostPath/);
  assert.match(page, /Continue with Google/);
  assert.match(page, /Email me a sign-in link/);
  assert.match(page, /postpath-mark\.svg/);
  assert.doesNotMatch(page, /Workspace id/);
  assert.doesNotMatch(page, /Sandbox token/);
  assert.doesNotMatch(page, /name="pin"/);
  assert.doesNotMatch(page, /name="tenant_id"/);
  assert.doesNotMatch(page, /innerHTML/);

  await withDesk({ port: 49601 }, async ({ base }) => {
    for (const path of ["/workspace", "/owner", "/"]) {
      const html = await fetch(`${base}${path}`).then((res) => res.text());
      assert.match(html, /Sign in to PostPath|Continue with Google/);
      assert.doesNotMatch(html, /Workspace id/);
      assert.doesNotMatch(html, /Sandbox token/);
      assert.doesNotMatch(html, /name="tenant_id"/);
      assert.doesNotMatch(html, /name="pin"/);
    }
    const sandbox = await fetch(`${base}/sandbox`).then((res) => res.text());
    assert.match(sandbox, /Sandbox token/);
    assert.doesNotMatch(sandbox, /Workspace id/);
    const legacy = await fetch(`${base}/legacy`).then((res) => res.text());
    assert.match(legacy, /Workspace id/);
    assert.match(legacy, /name="pin"/);
  });
});

test("Google OAuth login start and callback create a workspace session", async () => {
  const fetchImpl = async (url) => {
    const href = String(url);
    if (href.includes("oauth2.googleapis.com/token")) {
      return { ok: true, json: async () => ({ access_token: "google-access" }) };
    }
    if (href.includes("googleapis.com/oauth2/v2/userinfo")) {
      return { ok: true, json: async () => ({ email: "ada@example.com", verified_email: true, name: "Ada", id: "gid-1" }) };
    }
    throw new Error(`unexpected fetch ${href}`);
  };

  await withDesk({ port: 49611, fetchImpl }, async ({ base }) => {
    const start = await fetch(`${base}/auth/google?next=/`, { redirect: "manual" });
    assert.equal(start.status, 302);
    const location = start.headers.get("location") || "";
    assert.match(location, /accounts\.google\.com/);
    assert.match(location, /scope=openid\+email\+profile/);
    assert.match(location, /redirect_uri=https%3A%2F%2Fmcp.postpath.test%2Fauth%2Fgoogle%2Fcallback/);
    assert.doesNotMatch(location, /youtube/);
    const nonce = cookieValue(start, "postpath_login_nonce");
    assert.ok(nonce);
    const state = new URL(location).searchParams.get("state");
    const callback = await fetch(`${base}/auth/google/callback?code=ok&state=${encodeURIComponent(state)}`, {
      headers: { cookie: nonce },
      redirect: "manual",
    });
    assert.equal(callback.status, 302);
    assert.equal(callback.headers.get("location"), "/");
    const tenant = cookieValue(callback, "postpath_tenant");
    const owner = cookieValue(callback, "postpath_owner");
    assert.ok(tenant);
    assert.ok(owner);
    const desk = await fetch(`${base}/`, { headers: { cookie: `${tenant}; ${owner}` } }).then((res) => res.text());
    assert.match(desk, /Create Brand|Connect Facebook/);
    assert.match(desk, /Connect your socials|Connect YouTube/);
    assert.match(desk, /Connect your AI|Connect AI/);
    assert.doesNotMatch(desk, /Ask the assistant for a connect link/);
  });
});

test("email magic link is single-use, expires, and signs the user in", async () => {
  let mailed = "";
  const fetchImpl = async (url, opts) => {
    if (String(url).includes("api.resend.com/emails")) {
      mailed = JSON.parse(opts.body).text;
      return { ok: true, json: async () => ({ id: "msg_1" }) };
    }
    throw new Error(`unexpected fetch ${url}`);
  };

  await withDesk({ port: 49621, fetchImpl }, async ({ base }) => {
    const sent = await fetch(`${base}/auth/email`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ email: "lee@example.com", next: "/" }),
    });
    assert.equal(sent.status, 200);
    assert.match(await sent.text(), /Check your email/);
    const token = /token=([^&\s]+)/.exec(mailed)?.[1];
    assert.ok(token);
    for (const visitor of ["mail scanner", "mail scanner again", "the person"]) {
      const opened = await fetch(`${base}/auth/email/callback?token=${token}`, { redirect: "manual" });
      assert.equal(opened.status, 200, visitor);
      assert.equal(opened.headers.get("set-cookie"), null, visitor);
      const html = await opened.text();
      assert.match(html, /lee@example\.com/);
      assert.match(html, /<form method="post" action="\/auth\/email\/callback">/);
      assert.match(html, />Continue</);
      assert.doesNotMatch(opened.headers.get("content-security-policy"), /form-action/, "Continue may lead on to Facebook or Google");
    }
    const elsewhere = await fetch(`${base}/auth/email/callback`, { method: "POST", headers: { origin: "https://evil.example" }, body: new URLSearchParams({ token }), redirect: "manual" });
    assert.equal(elsewhere.status, 403, "another site cannot sign a visitor in");
    assert.equal(elsewhere.headers.get("set-cookie"), null);
    const callback = await finishMagicSignIn(base, token);
    assert.equal(callback.status, 303);
    const tenant = cookieValue(callback, "postpath_tenant");
    assert.ok(tenant);
    assert.equal((await finishMagicSignIn(base, token)).status, 401, "a used link does not work twice");
    const reused = await fetch(`${base}/auth/email/callback?token=${token}`);
    assert.equal(reused.status, 401);
    assert.match(await reused.text(), /already used|not valid|expired/i);
  });

  const home = tempHome();
  let now = Date.now();
  const store = createMagicLinkStore({ home, key: Buffer.alloc(32, 7), now: () => now });
  const issued = store.issue({ email: "pat@example.com", next: "/" });
  now += MAGIC_TTL_MS + 1000;
  assert.throws(() => store.consume(issued.token), /expired/);
  rmSync(home, { recursive: true, force: true });
});

test("email fallback is explicit when mail transport is not configured", async () => {
  await withDesk(
    { port: 49631, envExtra: { POSTPATH_MAIL_LIVE: "", RESEND_API_KEY: "" } },
    async ({ base }) => {
      const page = await fetch(`${base}/workspace`).then((res) => res.text());
      assert.match(page, /Email sign-in is not available on this server yet/);
      const sent = await fetch(`${base}/auth/email`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ email: "dev@example.com", next: "/" }),
      });
      const html = await sent.text();
      assert.match(html, /Email delivery is not configured/);
      assert.doesNotMatch(html, /token=/);
    },
  );
});

test("hidden /sandbox stays isolated from the main login", async () => {
  await withDesk({ port: 49641, envExtra: { POSTPATH_SANDBOX_TOKEN: "sandbox-secret" } }, async ({ base }) => {
    const login = await fetch(`${base}/workspace`).then((res) => res.text());
    assert.doesNotMatch(login, /Sandbox token/);
    const denied = await fetch(`${base}/sandbox`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ sandbox_token: "wrong" }),
    });
    assert.equal(denied.status, 403);
    const opened = await fetch(`${base}/sandbox`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ sandbox_token: "sandbox-secret" }),
    });
    assert.equal(opened.status, 200);
    assert.match(await opened.text(), /Isolated reviewer sandbox/);
  });
});

test("unified human and MCP OAuth uses the same signed-in session", async () => {
  let mailed = "";
  const fetchImpl = async (url, opts) => {
    if (String(url).includes("api.resend.com/emails")) {
      mailed = JSON.parse(opts.body).text;
      return { ok: true, json: async () => ({ id: "msg_2" }) };
    }
    throw new Error(`unexpected fetch ${url}`);
  };

  await withDesk({ port: 49651, fetchImpl }, async ({ base }) => {
    await fetch(`${base}/auth/email`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ email: "mcp@example.com", next: "/" }),
    });
    const token = /token=([^&\s]+)/.exec(mailed)?.[1];
    const login = await finishMagicSignIn(base, token);
    const cookie = `${cookieValue(login, "postpath_tenant")}; ${cookieValue(login, "postpath_owner")}`;

    const client = await fetch(`${base}/oauth/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ redirect_uris: ["http://127.0.0.1:9/cb"], client_name: "Cursor" }),
    }).then((res) => res.json());
    const { challenge } = pkce();
    const authUrl = new URL(`${base}/oauth/authorize`);
    authUrl.searchParams.set("response_type", "code");
    authUrl.searchParams.set("client_id", client.client_id);
    authUrl.searchParams.set("redirect_uri", "http://127.0.0.1:9/cb");
    authUrl.searchParams.set("code_challenge", challenge);
    authUrl.searchParams.set("code_challenge_method", "S256");
    authUrl.searchParams.set("resource", "https://mcp.postpath.test/mcp");

    const signedOut = await fetch(authUrl).then((res) => res.text());
    assert.match(signedOut, /Sign in to PostPath/);
    assert.doesNotMatch(signedOut, /Workspace id/);
    assert.doesNotMatch(signedOut, /Sandbox token/);

    const consent = await fetch(authUrl, { headers: { cookie } }).then((res) => res.text());
    assert.match(consent, /Connect your AI|Approve/);
    assert.match(consent, /signed in to PostPath/);
    assert.doesNotMatch(consent, /owner_pin/);
    assert.doesNotMatch(consent, /Workspace id/);

    const dash = await fetch(`${base}/`, { headers: { cookie } }).then((res) => res.text());
    assert.match(dash, /https:\/\/mcp.postpath.dev\/mcp|Connect your AI/);
    const startConnect = await fetch(`${base}/connect/start?provider=meta`, { headers: { cookie }, redirect: "manual" });
    assert.equal(startConnect.status, 302);
    assert.match(startConnect.headers.get("location") || "", /\/connect\/.+\/start\?provider=meta/);
  });
});

test("YouTube OAuth disables include_granted_scopes and desk uses same-origin referrer policy", async () => {
  const url = authorizationUrl("youtube", {
    state: "abc",
    config: oauthConfig(
      { GOOGLE_OAUTH_CLIENT_ID: "gid", GOOGLE_OAUTH_CLIENT_SECRET: "gsecret" },
      "https://mcp.postpath.test/oauth/callback",
    ),
  });
  assert.match(url, /include_granted_scopes=false/);
  assert.doesNotMatch(url, /include_granted_scopes=true/);
  await withDesk({ port: 49661 }, async ({ base }) => {
    const res = await fetch(`${base}/workspace`);
    assert.equal(res.headers.get("referrer-policy"), "same-origin");
  });
});
