import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createEngine } from "../src/engine.js";
import { createDeskServer } from "../src/desk/server.js";
import { encryptJson } from "../src/crypto.js";
import { resetMcpSessions } from "../src/mcp/http.js";
import { OWNER_COOKIE } from "../src/ownerAuth.js";
import { mcpInitialize } from "./helpers/mcpHttp.js";

function tempHome() {
  return mkdtempSync(join(tmpdir(), "postpath-hosted-auth-"));
}

function pkce() {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

function cookieFrom(res) {
  const raw = res.headers.get("set-cookie") || "";
  const match = new RegExp(`${OWNER_COOKIE}=([^;]+)`).exec(raw);
  return match ? `${OWNER_COOKIE}=${match[1]}` : "";
}

function assertOwnerCookieFlags(res, { secure = true } = {}) {
  const raw = res.headers.get("set-cookie") || "";
  assert.match(raw, new RegExp(`${OWNER_COOKIE}=`));
  assert.match(raw, /HttpOnly/i);
  assert.match(raw, /SameSite=Lax/i);
  if (secure) assert.match(raw, /Secure/i);
}

async function registerClient(base, name) {
  return fetch(`${base}/oauth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ redirect_uris: ["http://127.0.0.1:9/cb"], client_name: name }),
  }).then((res) => res.json());
}

async function ownerWorkspaceCookie(base, pin) {
  const login = await fetch(`${base}/workspace/session`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ tenant_id: "owner", pin, next: "/" }),
    redirect: "manual",
  });
  const raw = login.headers.get("set-cookie") || "";
  const match = /postpath_tenant=([^;]+)/.exec(raw);
  return match ? `postpath_tenant=${match[1]}` : "";
}

async function authorizeAndToken(base, { resource, origin, pin, clientName = "Grok Bot" } = {}) {
  const workspaceCookie = await ownerWorkspaceCookie(base, pin || "hosted-owner-pin");
  const client = await registerClient(base, clientName);
  const { verifier, challenge } = pkce();
  const authUrl = new URL(`${base}/oauth/authorize`);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("client_id", client.client_id);
  authUrl.searchParams.set("redirect_uri", "http://127.0.0.1:9/cb");
  authUrl.searchParams.set("code_challenge", challenge);
  authUrl.searchParams.set("code_challenge_method", "S256");
  authUrl.searchParams.set("resource", resource);
  const html = await fetch(authUrl, { headers: { cookie: workspaceCookie } }).then((res) => res.text());
  const consent = /name="consent_id" value="([^"]+)"/.exec(html)?.[1];
  assert.ok(consent);
  const body = new URLSearchParams({
    consent_id: consent,
    decision: "approve",
    scope: "posts:read drafts:write accounts:read accounts:write",
  });
  body.set("owner_pin", pin || "hosted-owner-pin");
  const decision = await fetch(`${base}/oauth/authorize/decision`, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      origin,
      cookie: workspaceCookie,
    },
    body,
    redirect: "manual",
  });
  assert.equal(decision.status, 302);
  assert.doesNotMatch(decision.headers.get("set-cookie") || "", /postpath_owner=/);
  const code = new URL(decision.headers.get("location")).searchParams.get("code");
  const tokens = await fetch(`${base}/oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: "http://127.0.0.1:9/cb",
      code_verifier: verifier,
      resource,
    }),
  }).then((res) => res.json());
  assert.ok(tokens.access_token);
  assert.ok(tokens.refresh_token);
  return { client, tokens, decision };
}

async function mcpToolsList(base, accessToken, sid) {
  return fetch(`${base}/mcp`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${accessToken}`,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-session-id": sid,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }),
  });
}

function seedYoutubeDiscovery(engine, profileId = "acme") {
  const id = engine.store.newId("disc");
  engine.store.saveDiscovery({
    id,
    profile_id: profileId,
    network: "youtube",
    status: "discovered",
    created_at: new Date().toISOString(),
    accounts: [{ kind: "youtube_channel", channel_id: "ch1", name: "Chan", suggested_profile_id: profileId }],
    secrets_enc: encryptJson(
      {
        access_token: "a",
        refresh_token: "r",
        expires_in: 3600,
        channels: [{ channel_id: "ch1", title: "Chan", account_label: "Chan" }],
      },
      "discovery",
      engine.store.key,
    ),
  });
  return id;
}

async function withDesk({ port, oauthPort, envExtra = {} }, fn) {
  const home = tempHome();
  const env = {
    POSTPATH_PUBLIC_BASE_URL: "https://postpath-mcp.1ststep.ai",
    SOCIAL_MCP_DESK_PORT: String(port),
    SOCIAL_MCP_OAUTH_PORT: String(oauthPort),
    POSTPATH_NO_BROWSER: "1",
    POSTPATH_OWNER_PIN: envExtra.POSTPATH_OWNER_PIN || "hosted-owner-pin",
    ...envExtra,
  };
  const engine = createEngine({ home, env });
  const desk = createDeskServer({ engine, env, port });
  await desk.start({ open: false });
  try {
    await fn({
      engine,
      env,
      base: `http://127.0.0.1:${port}`,
      origin: "https://postpath-mcp.1ststep.ai",
      resource: "https://postpath-mcp.1ststep.ai/mcp",
    });
  } finally {
    resetMcpSessions();
    await desk.stop();
    rmSync(home, { recursive: true, force: true });
  }
}

test("unknown mcp-session-id returns HTTP 404 so the client can re-initialize", async () => {
  await withDesk({ port: 48221, oauthPort: 48222 }, async ({ base, origin, resource }) => {
    const { tokens } = await authorizeAndToken(base, { resource, origin });
    const missing = await mcpToolsList(base, tokens.access_token, "expired-session-id");
    assert.equal(missing.status, 404);
    const body = await missing.json();
    assert.equal(body.error, "session_not_found");

    const sid = await mcpInitialize(base, tokens.access_token);
    resetMcpSessions();
    const afterRestart = await mcpToolsList(base, tokens.access_token, sid);
    assert.equal(afterRestart.status, 404);
  });
});

test("OAuth token refresh keeps the MCP session for the same grant and rejects another client", async () => {
  await withDesk({ port: 48231, oauthPort: 48232 }, async ({ base, origin, resource }) => {
    const first = await authorizeAndToken(base, { resource, origin, clientName: "Client A" });
    const sid = await mcpInitialize(base, first.tokens.access_token);
    const listed = await mcpToolsList(base, first.tokens.access_token, sid);
    assert.equal(listed.status, 200);

    const refreshed = await fetch(`${base}/oauth/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: first.tokens.refresh_token,
        resource,
      }),
    }).then((res) => res.json());
    assert.ok(refreshed.access_token);
    assert.notEqual(refreshed.access_token, first.tokens.access_token);

    const afterRefresh = await mcpToolsList(base, refreshed.access_token, sid);
    assert.equal(afterRefresh.status, 200);

    const other = await authorizeAndToken(base, { resource, origin, clientName: "Client B" });
    const stolen = await mcpToolsList(base, other.tokens.access_token, sid);
    assert.equal(stolen.status, 403);
    const stolenBody = await stolen.json();
    assert.match(stolenBody.message, /different token/);
  });
});

test("POST /connect/:id/link with a valid PIN sets postpath_owner and later actions reuse it", async () => {
  const pin = "owner-pin-48241";
  await withDesk({ port: 48241, oauthPort: 48242, envExtra: { POSTPATH_OWNER_PIN: pin } }, async ({ engine, base, origin }) => {
    await engine.upsertProfile({ id: "acme", name: "Acme" });
    const discoveryId = seedYoutubeDiscovery(engine);
    const workspace = await ownerWorkspaceCookie(base, pin);
    const page = await fetch(`${base}/connect/${discoveryId}`, { headers: { cookie: workspace } }).then((res) => res.text());
    assert.match(page, /owner_pin|Owner sign-in/);

    const denied = await fetch(`${base}/connect/${discoveryId}/link`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", origin, cookie: workspace },
      body: new URLSearchParams({ pick_0: "1", channel_id_0: "ch1", profile_id_0: "acme", owner_pin: "wrong" }),
    });
    assert.equal(denied.status, 401);

    const linked = await fetch(`${base}/connect/${discoveryId}/link`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", origin, cookie: workspace },
      body: new URLSearchParams({ pick_0: "1", channel_id_0: "ch1", profile_id_0: "acme", owner_pin: pin }),
    });
    assert.equal(linked.status, 200);
    assertOwnerCookieFlags(linked);
    const cookie = cookieFrom(linked);
    assert.ok(cookie);

    const signedInPage = await fetch(`${base}/connect/${discoveryId}`, { headers: { cookie: `${workspace}; ${cookie}` } }).then((res) => res.text());
    assert.doesNotMatch(signedInPage, /owner_pin/);

    const created = await engine.createDraft({
      profile_id: "acme",
      platform: "x",
      caption: "Needs owner approval",
    });
    const approvePath = new URL(created.approval_url).pathname;
    const approvePage = await fetch(`${base}${approvePath}`, { headers: { cookie: `${workspace}; ${cookie}` } }).then((res) => res.text());
    assert.match(approvePage, /signed in as the PostPath owner/);
    assert.doesNotMatch(approvePage, /owner_pin/);

    const approved = await fetch(`${base}${approvePath}`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", origin, cookie: `${workspace}; ${cookie}` },
      body: new URLSearchParams({ decision: "approve" }),
    });
    assert.equal(approved.status, 200);
    engine.assertApprovedForAssistant(engine.store.getPost(created.post.id));

    const bearerBlocked = await fetch(`${base}${approvePath}`, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        origin,
        authorization: "Bearer pp_at_fake",
      },
      body: new URLSearchParams({ decision: "approve" }),
    });
    assert.equal(bearerBlocked.status, 403);
  });
});

test("hosted desk fails closed without a PIN and owner pages require the PIN", async () => {
  const home = tempHome();
  const env = {
    POSTPATH_PUBLIC_BASE_URL: "https://postpath-mcp.1ststep.ai",
    SOCIAL_MCP_DESK_PORT: "48251",
    SOCIAL_MCP_OAUTH_PORT: "48252",
    POSTPATH_NO_BROWSER: "1",
  };
  const engine = createEngine({ home, env });
  const desk = createDeskServer({ engine, env, port: 48251 });
  await assert.rejects(() => desk.start({ open: false }), /POSTPATH_OWNER_PIN/);
  rmSync(home, { recursive: true, force: true });

  const pin = "hosted-owner-pin";
  await withDesk({ port: 48253, oauthPort: 48254, envExtra: { POSTPATH_OWNER_PIN: pin } }, async ({ engine, base, origin, resource }) => {
    const { decision } = await authorizeAndToken(base, { resource, origin, pin });
    assert.doesNotMatch(decision.headers.get("set-cookie") || "", /postpath_owner=/);
    const workspace = await ownerWorkspaceCookie(base, pin);
    const ownerCsrfPage = await fetch(`${base}/owner?next=/`, { headers: { cookie: workspace } }).then((res) => res.text());
    const ownerCsrf = /name="csrf" value="([^"]+)"/.exec(ownerCsrfPage)?.[1];
    assert.ok(ownerCsrf);
    const ownerLogin = await fetch(`${base}/owner/session`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", origin, cookie: workspace },
      body: new URLSearchParams({ next: "/", csrf: ownerCsrf, owner_pin: pin }),
      redirect: "manual",
    });
    assert.equal(ownerLogin.status, 302);
    assertOwnerCookieFlags(ownerLogin);
    const cookie = cookieFrom(ownerLogin);
    assert.ok(cookie);

    await engine.upsertProfile({ id: "acme", name: "Acme" });
    const discoveryId = seedYoutubeDiscovery(engine);

    const locked = await fetch(`${base}/api/status`);
    assert.equal(locked.status, 401);

    const gated = await fetch(`${base}/connect/${discoveryId}`, { headers: { cookie: workspace } }).then((res) => res.text());
    assert.match(gated, /owner_pin|Owner sign-in|workspace/i);

    const deadEnd = await fetch(`${base}/connect/${discoveryId}/link`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", origin, cookie: workspace },
      body: new URLSearchParams({ pick_0: "1", channel_id_0: "ch1", profile_id_0: "acme" }),
    });
    assert.equal(deadEnd.status, 401);

    const afterOauth = await fetch(`${base}/connect/${discoveryId}/link`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", origin, cookie: `${workspace}; ${cookie}` },
      body: new URLSearchParams({ pick_0: "1", channel_id_0: "ch1", profile_id_0: "acme" }),
    });
    assert.equal(afterOauth.status, 200);

    const csrfPage = await fetch(`${base}/owner?next=/connect/${discoveryId}`, { headers: { cookie: workspace } }).then((res) => res.text());
    const csrf = /name="csrf" value="([^"]+)"/.exec(csrfPage)?.[1];
    assert.ok(csrf);
    const signedIn = await fetch(`${base}/owner/session`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", origin, cookie: workspace },
      body: new URLSearchParams({ next: `/connect/${discoveryId}`, csrf, owner_pin: pin }),
      redirect: "manual",
    });
    assert.equal(signedIn.status, 302);
    assertOwnerCookieFlags(signedIn);

    const crossSite = await fetch(`${base}/owner/session`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", origin: "https://evil.example", cookie: workspace },
      body: new URLSearchParams({ next: `/connect/${discoveryId}`, csrf, owner_pin: pin }),
      redirect: "manual",
    });
    assert.equal(crossSite.status, 403);
  });
});
