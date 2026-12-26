import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createEngine } from "../src/engine.js";
import { createDeskServer } from "../src/desk/server.js";
import { createRuntime } from "../src/runtime.js";
import { resetMcpSessions } from "../src/mcp/http.js";
import { resetRateLimits } from "../src/rateLimit.js";
import { authorizationUrl, oauthConfig, YOUTUBE_SCOPES } from "../src/oauth/providers.js";
import { assertOwnerBrowserRequest } from "../src/ownerAuth.js";

function tempHome() {
  return mkdtempSync(join(tmpdir(), "postpath-referrer-oauth-"));
}

function pkce() {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

async function withHostedDesk({ port: _port, oauthPort: _oauthPort } = {}, fn) {
  resetRateLimits();
  const home = tempHome();
  const env = {
    POSTPATH_PUBLIC_BASE_URL: "https://mcp.postpath.test",
    POSTPATH_OWNER_PIN: "owner-pin-referrer",
    POSTPATH_MULTI_TENANT: "true",
    POSTPATH_NO_BROWSER: "1",
    SOCIAL_MCP_DESK_PORT: "0",
    SOCIAL_MCP_OAUTH_PORT: "0",
  };
  const engine = createEngine({ home, env });
  const runtime = createRuntime({ home, env, engine });
  const desk = createDeskServer({ engine, env, port: 0, runtime });
  const started = await desk.start({ open: false });
  const port = started.port;
  try {
    await fn({
      engine,
      env,
      base: `http://127.0.0.1:${port}`,
      origin: "https://mcp.postpath.test",
      resource: "https://mcp.postpath.test/mcp",
    });
  } finally {
    resetMcpSessions();
    resetRateLimits();
    await desk.stop();
    rmSync(home, { recursive: true, force: true });
  }
}

test("YouTube authorize URL requests only current scopes and disables include_granted_scopes", () => {
  const config = oauthConfig(
    {
      GOOGLE_OAUTH_CLIENT_ID: "gid.apps.googleusercontent.com",
      GOOGLE_OAUTH_CLIENT_SECRET: "gsecret",
    },
    "https://mcp.postpath.dev/oauth/callback",
  );
  const url = new URL(authorizationUrl("youtube", { state: "state-token", config }));
  assert.equal(url.origin + url.pathname, "https://accounts.google.com/o/oauth2/v2/auth");
  assert.equal(url.searchParams.get("include_granted_scopes"), "false");
  assert.equal(url.searchParams.get("scope"), YOUTUBE_SCOPES.join(" "));
  assert.deepEqual(YOUTUBE_SCOPES, [
    "https://www.googleapis.com/auth/youtube.upload",
    "https://www.googleapis.com/auth/youtube.readonly",
    "openid",
  ]);
  assert.doesNotMatch(url.searchParams.get("scope") || "", /force-ssl/);
  assert.equal(YOUTUBE_SCOPES.includes("https://www.googleapis.com/auth/youtube"), false);
  assert.equal(url.searchParams.get("access_type"), "offline");
  assert.equal(url.searchParams.get("prompt"), "consent");
});

test("assertOwnerBrowserRequest keeps strict same-origin CSRF checks", () => {
  const env = { POSTPATH_PUBLIC_BASE_URL: "https://mcp.postpath.dev" };
  assert.doesNotThrow(() =>
    assertOwnerBrowserRequest({ headers: { origin: "https://mcp.postpath.dev" } }, { env, port: 443 }),
  );
  assert.doesNotThrow(() =>
    assertOwnerBrowserRequest(
      { headers: { referer: "https://mcp.postpath.dev/owner/session" } },
      { env, port: 443 },
    ),
  );
  assert.throws(
    () => assertOwnerBrowserRequest({ headers: { origin: "null" } }, { env, port: 443 }),
    /Owner request origin is not allowed/,
  );
  assert.throws(
    () => assertOwnerBrowserRequest({ headers: { origin: "https://evil.example" } }, { env, port: 443 }),
    /Owner request origin is not allowed/,
  );
  assert.throws(
    () => assertOwnerBrowserRequest({ headers: {} }, { env, port: 443 }),
    /Owner request origin is not allowed/,
  );
});

test("hosted owner and workspace HTML send Referrer-Policy same-origin", async () => {
  await withHostedDesk({ port: 49821, oauthPort: 49822 }, async ({ base, origin }) => {
    const workspace = await fetch(`${base}/workspace`);
    assert.equal(workspace.status, 200);
    assert.match(workspace.headers.get("content-type") || "", /text\/html/);
    assert.equal(workspace.headers.get("referrer-policy"), "same-origin");

    const login = await fetch(`${base}/workspace/session`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ tenant_id: "owner", pin: "owner-pin-referrer", next: "/workspace" }),
      redirect: "manual",
    });
    const workspaceCookie = /postpath_tenant=[^;]+/.exec(login.headers.get("set-cookie") || "")?.[0];
    assert.ok(workspaceCookie);

    const owner = await fetch(`${base}/owner`, { headers: { cookie: workspaceCookie } });
    assert.equal(owner.status, 200);
    assert.match(owner.headers.get("content-type") || "", /text\/html/);
    assert.equal(owner.headers.get("referrer-policy"), "same-origin");

    const ownerSession = await fetch(`${base}/owner/session?next=/owner`, { headers: { cookie: workspaceCookie } });
    assert.equal(ownerSession.status, 200);
    assert.equal(ownerSession.headers.get("referrer-policy"), "same-origin");
    const csrfHtml = await ownerSession.text();
    const csrf = /name="csrf" value="([^"]+)"/.exec(csrfHtml)?.[1];
    assert.ok(csrf);

    const nullOrigin = await fetch(`${base}/owner/session`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", origin: "null", cookie: workspaceCookie },
      body: new URLSearchParams({ next: "/owner", csrf, owner_pin: "owner-pin-referrer" }),
      redirect: "manual",
    });
    assert.equal(nullOrigin.status, 403);
    assert.match(await nullOrigin.text(), /Owner request origin is not allowed/);

    const sameOrigin = await fetch(`${base}/owner/session`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", origin, cookie: workspaceCookie },
      body: new URLSearchParams({ next: "/owner", csrf, owner_pin: "owner-pin-referrer" }),
      redirect: "manual",
    });
    assert.equal(sameOrigin.status, 302);
    assert.equal(sameOrigin.headers.get("referrer-policy"), "same-origin");
  });
});

test("MCP OAuth consent HTML sends Referrer-Policy same-origin", async () => {
  await withHostedDesk({ port: 49831, oauthPort: 49832 }, async ({ base, origin, resource }) => {
    const login = await fetch(`${base}/workspace/session`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ tenant_id: "owner", pin: "owner-pin-referrer", next: "/workspace" }),
      redirect: "manual",
    });
    const workspaceCookie = /postpath_tenant=[^;]+/.exec(login.headers.get("set-cookie") || "")?.[0];
    assert.ok(workspaceCookie);

    const registered = await fetch(`${base}/oauth/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        client_name: "Referrer Check",
        redirect_uris: ["http://127.0.0.1:9/cb"],
      }),
    });
    assert.equal(registered.status, 201);
    const client = await registered.json();
    const { challenge } = pkce();
    const authUrl = `${base}/oauth/authorize?${new URLSearchParams({
      response_type: "code",
      client_id: client.client_id,
      redirect_uri: "http://127.0.0.1:9/cb",
      code_challenge: challenge,
      code_challenge_method: "S256",
      resource,
    })}`;
    const consent = await fetch(authUrl, { headers: { cookie: workspaceCookie } });
    assert.equal(consent.status, 200);
    assert.match(consent.headers.get("content-type") || "", /text\/html/);
    assert.equal(consent.headers.get("referrer-policy"), "same-origin");
    const html = await consent.text();
    const consentId = /name="consent_id" value="([^"]+)"/.exec(html)?.[1];
    assert.ok(consentId);

    const denied = await fetch(`${base}/oauth/authorize/decision`, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        origin: "null",
        cookie: workspaceCookie,
      },
      body: new URLSearchParams({
        consent_id: consentId,
        decision: "approve",
        scope: "posts:read",
        owner_pin: "owner-pin-referrer",
      }),
      redirect: "manual",
    });
    assert.equal(denied.status, 403);

    const allowed = await fetch(`${base}/oauth/authorize/decision`, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        origin,
        cookie: workspaceCookie,
      },
      body: new URLSearchParams({
        consent_id: consentId,
        decision: "deny",
        scope: "posts:read",
        owner_pin: "owner-pin-referrer",
      }),
      redirect: "manual",
    });
    assert.equal(allowed.status, 302);
    assert.equal(allowed.headers.get("referrer-policy"), "same-origin");
  });
});
