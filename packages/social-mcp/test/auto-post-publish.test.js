import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createEngine } from "../src/engine.js";
import { createDeskServer } from "../src/desk/server.js";
import { createSocialMcpServer } from "../src/mcp/tools.js";
import { resetMcpSessions } from "../src/mcp/http.js";
import { seedXConnection, xTweetFetchMock } from "./helpers/xFetchMock.js";

function tempHome() {
  return mkdtempSync(join(tmpdir(), "postpath-autopost-"));
}

function pkce() {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

function parseMcp(text) {
  const data = String(text || "")
    .split("\n")
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice(5).trim())
    .join("");
  return JSON.parse(data || text);
}

function toolPayload(parsed) {
  const text = parsed?.result?.content?.[0]?.text;
  return text ? JSON.parse(text) : parsed;
}

async function withHostedDesk({ port, oauthPort, pin }, fn) {
  const home = tempHome();
  const env = {
    POSTPATH_PUBLIC_BASE_URL: "https://postpath-mcp.1ststep.ai",
    SOCIAL_MCP_DESK_PORT: String(port),
    SOCIAL_MCP_OAUTH_PORT: String(oauthPort),
    POSTPATH_NO_BROWSER: "1",
    ...(pin ? { POSTPATH_OWNER_PIN: pin } : {}),
  };
  const engine = createEngine({ home, env, fetchImpl: xTweetFetchMock() });
  const desk = createDeskServer({ engine, env, port });
  await desk.start({ open: false });
  try {
    await fn({
      engine,
      env,
      pin,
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

async function authorizeAndToken(base, { resource, origin, pin, scope }) {
  const client = await fetch(`${base}/oauth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      redirect_uris: ["http://127.0.0.1:9/cb"],
      client_name: "Auto-post test",
      scope,
    }),
  }).then((res) => res.json());
  const { verifier, challenge } = pkce();
  const authUrl = new URL(`${base}/oauth/authorize`);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("client_id", client.client_id);
  authUrl.searchParams.set("redirect_uri", "http://127.0.0.1:9/cb");
  authUrl.searchParams.set("code_challenge", challenge);
  authUrl.searchParams.set("code_challenge_method", "S256");
  authUrl.searchParams.set("resource", resource);
  authUrl.searchParams.set("scope", scope);
  const html = await fetch(authUrl).then((res) => res.text());
  const consent = /name="consent_id" value="([^"]+)"/.exec(html)?.[1];
  assert.ok(consent);
  const body = new URLSearchParams({ consent_id: consent, decision: "approve", scope });
  if (pin) body.set("owner_pin", pin);
  const decision = await fetch(`${base}/oauth/authorize/decision`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", origin },
    body,
    redirect: "manual",
  });
  assert.equal(decision.status, 302);
  const cookie = (decision.headers.get("set-cookie") || "").split(";")[0];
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
  return { tokens, cookie, consentHtml: html };
}

async function mcpSession(base, accessToken) {
  const init = await fetch(`${base}/mcp`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${accessToken}`,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "test", version: "0" } },
    }),
  });
  assert.equal(init.status, 200);
  const sid = init.headers.get("mcp-session-id");
  await fetch(`${base}/mcp`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${accessToken}`,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-session-id": sid,
    },
    body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
  });
  return sid;
}

async function mcpCall(base, accessToken, sid, name, args, id = 2) {
  const res = await fetch(`${base}/mcp`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${accessToken}`,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-session-id": sid,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } }),
  });
  assert.equal(res.status, 200);
  return toolPayload(parseMcp(await res.text()));
}

async function ownerSetTrust(base, { origin, cookie, pin, profileId, mode }) {
  const body = new URLSearchParams({ profile_id: profileId, mode });
  if (pin) body.set("owner_pin", pin);
  const res = await fetch(`${base}/owner/trust`, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      origin,
      ...(cookie ? { cookie } : {}),
    },
    body,
  });
  return res;
}

test("owner Auto-post lets a standard MCP token publish without queue:approve", async () => {
  const pin = "owner-pin-48501";
  await withHostedDesk({ port: 48501, oauthPort: 48502, pin }, async ({ engine, base, origin, resource }) => {
    await engine.upsertProfile({ id: "acme", name: "Acme" });
    seedXConnection(engine, { profileId: "acme" });
    const scope = "posts:read drafts:write accounts:read accounts:write";
    const { tokens, cookie, consentHtml } = await authorizeAndToken(base, { resource, origin, pin, scope });
    assert.equal(tokens.scope.includes("queue:approve"), false);
    assert.doesNotMatch(consentHtml, /queue:approve/);

    const draft = await engine.createDraft({ profile_id: "acme", platform: "x", caption: "Owner enabled auto-post" });
    const sid = await mcpSession(base, tokens.access_token);

    const blocked = await mcpCall(base, tokens.access_token, sid, "publish_post", { post_id: draft.post.id }, 3);
    assert.equal(blocked.ok, false);
    assert.equal(blocked.code, "approval_required");

    const raised = await ownerSetTrust(base, { origin, cookie, pin, profileId: "acme", mode: "auto_post" });
    assert.equal(raised.status, 200);
    const ownerHtml = await raised.text();
    assert.match(ownerHtml, /Auto-post lets a connected assistant publish/);
    assert.equal(engine.store.getProfile("acme").trust_mode, "full_auto_post");

    const published = await mcpCall(base, tokens.access_token, sid, "publish_post", { post_id: draft.post.id }, 4);
    assert.equal(published.ok, true);
    assert.equal(published.post.status, "published");
    assert.notEqual(published.code, "insufficient_scope");

    const permissions = await mcpCall(base, tokens.access_token, sid, "get_posting_permissions", { profile_id: "acme" }, 5);
    assert.equal(permissions.brands[0].assistant_publish_allowed, true);
    assert.equal(permissions.brands[0].queue_approve_required, false);
    assert.equal(permissions.brands[0].required_mcp_scope, "drafts:write");
  });
});

test("turning Auto-post off returns the brand to Review and blocks MCP self-approval", async () => {
  const pin = "owner-pin-48511";
  await withHostedDesk({ port: 48511, oauthPort: 48512, pin }, async ({ engine, base, origin, resource }) => {
    await engine.upsertProfile({ id: "acme", name: "Acme" });
    seedXConnection(engine, { profileId: "acme" });
    const { tokens, cookie } = await authorizeAndToken(base, {
      resource,
      origin,
      pin,
      scope: "posts:read drafts:write accounts:read accounts:write",
    });
    const sid = await mcpSession(base, tokens.access_token);

    const raised = await ownerSetTrust(base, { origin, cookie, pin, profileId: "acme", mode: "auto_post" });
    assert.equal(raised.status, 200);
    const lowered = await ownerSetTrust(base, { origin, cookie, pin, profileId: "acme", mode: "review" });
    assert.equal(lowered.status, 200);
    assert.equal(engine.store.getProfile("acme").trust_mode, "review");

    const draft = await engine.createDraft({ profile_id: "acme", platform: "x", caption: "Needs review again" });
    const blocked = await mcpCall(base, tokens.access_token, sid, "publish_post", { post_id: draft.post.id }, 6);
    assert.equal(blocked.ok, false);
    assert.equal(blocked.code, "approval_required");
    assert.equal(engine.store.getPost(draft.post.id).status, "draft");
    assert.equal(engine.store.getPost(draft.post.id).approval, null);
  });
});

test("MCP cannot escalate trust, approve Review drafts, or publish with a read-only token", async () => {
  const pin = "owner-pin-48521";
  await withHostedDesk({ port: 48521, oauthPort: 48522, pin }, async ({ engine, base, origin, resource }) => {
    await engine.upsertProfile({ id: "acme", name: "Acme" });
    seedXConnection(engine, { profileId: "acme" });
    const draft = await engine.createDraft({ profile_id: "acme", platform: "x", caption: "Stay in review" });

    const standard = await authorizeAndToken(base, {
      resource,
      origin,
      pin,
      scope: "posts:read drafts:write accounts:read accounts:write queue:approve",
    });
    const sid = await mcpSession(base, standard.tokens.access_token);
    const { server } = createSocialMcpServer({ engine });
    const tools = server._registeredTools || {};
    assert.equal(tools.set_trust_mode, undefined);
    assert.equal(tools.approve_post, undefined);
    assert.equal(tools.approve_all, undefined);
    assert.equal(tools.owner_decide, undefined);

    const listed = await fetch(`${base}/mcp`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${standard.tokens.access_token}`,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-session-id": sid,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 7, method: "tools/list", params: {} }),
    });
    const listedBody = parseMcp(await listed.text());
    const names = (listedBody.result?.tools || []).map((tool) => tool.name);
    assert.equal(names.includes("approve_all"), false);
    assert.equal(names.includes("set_trust_mode"), false);

    const stillReview = await mcpCall(base, standard.tokens.access_token, sid, "publish_post", { post_id: draft.post.id }, 8);
    assert.equal(stillReview.ok, false);
    assert.equal(stillReview.code, "approval_required");
    assert.equal(engine.store.getProfile("acme").trust_mode, "review");

    const bearerTrust = await fetch(`${base}/owner/trust`, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        origin,
        authorization: `Bearer ${standard.tokens.access_token}`,
      },
      body: new URLSearchParams({ profile_id: "acme", mode: "auto_post", owner_pin: pin }),
    });
    assert.equal(bearerTrust.status, 403);
    assert.equal(engine.store.getProfile("acme").trust_mode, "review");

    const approveAll = await fetch(`${base}/owner/approve-all`, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        origin,
        authorization: `Bearer ${standard.tokens.access_token}`,
      },
      body: new URLSearchParams({
        item_count: "1",
        kind_0: "post",
        id_0: draft.post.id,
        hash_0: "nope",
        owner_pin: pin,
      }),
    });
    assert.equal(approveAll.status, 403);
    assert.equal(engine.store.getPost(draft.post.id).approval, null);

    const readOnly = await authorizeAndToken(base, {
      resource,
      origin,
      pin,
      scope: "posts:read accounts:read",
    });
    const readSid = await mcpSession(base, readOnly.tokens.access_token);
    await engine.setTrustMode({ profile_id: "acme", mode: "auto_post" });
    const denied = await mcpCall(base, readOnly.tokens.access_token, readSid, "publish_post", { post_id: draft.post.id }, 9);
    assert.equal(denied.ok, false);
    assert.equal(denied.code, "insufficient_scope");
  });
});
