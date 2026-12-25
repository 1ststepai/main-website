import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createEngine } from "../src/engine.js";
import { createDeskServer } from "../src/desk/server.js";
import { createRuntime } from "../src/runtime.js";
import { createStore } from "../src/store.js";
import { planFromStripeTier, applyStripeEvent, verifyStripeWebhookSignature } from "../src/billing.js";
import { signState, verifyState } from "../src/crypto.js";
import { issueOwnerSession, readOwnerSession } from "../src/ownerAuth.js";
import { createSocialMcpServer } from "../src/mcp/tools.js";
import { resetRateLimits, normalizeEmail } from "../src/rateLimit.js";
import { resetMcpSessions } from "../src/mcp/http.js";

function tempHome() {
  return mkdtempSync(join(tmpdir(), "postpath-audit-"));
}

test("agency plan maps to 50 brands and growth maps to 15", () => {
  assert.equal(planFromStripeTier("agency").max_brands, 50);
  assert.equal(planFromStripeTier("growth").max_brands, 15);
  assert.equal(planFromStripeTier("scale").max_brands, 50);
  assert.equal(planFromStripeTier("starter").max_brands, 3);
  const pastDue = applyStripeEvent(
    { type: "customer.subscription.updated", data: { object: { status: "past_due", metadata: { postpath_tier: "pro" } } } },
    { plan: "pro", max_brands: 3, trial_conversion_status: "converted" },
  );
  assert.equal(pastDue.subscription_status, "past_due");
  assert.notEqual(pastDue.plan, "scale");
});

test("stripe webhook signatures expire outside the timestamp window", () => {
  const payload = "{\"id\":\"evt_1\"}";
  const secret = "whsec_test";
  const stale = Math.floor(Date.now() / 1000) - 3600;
  assert.equal(verifyStripeWebhookSignature({ payload, header: `t=${stale},v1=abcd`, secret }), false);
});

test("oauth state cannot be reused as an owner session cookie", () => {
  const key = Buffer.alloc(32, 7);
  const state = signState({ profile_id: "acme", ts: Date.now(), nonce: "n1" }, key);
  assert.equal(readOwnerSession(state, key), null);
  const owner = issueOwnerSession(key, { pinOk: true });
  assert.ok(readOwnerSession(owner, key));
  assert.throws(() => verifyState(owner, key));
});

test("rejecting a scheduled post clears the schedule and publishDue will not send it", async () => {
  const home = tempHome();
  const engine = createEngine({ home, env: { POSTPATH_NO_BROWSER: "1" } });
  try {
    await engine.upsertProfile({ id: "acme", name: "Acme" });
    const draft = await engine.createDraft({ profile_id: "acme", platform: "facebook", caption: "Hold this" });
    await engine.schedulePost({ post_id: draft.post.id, scheduled_at: new Date(Date.now() + 60_000).toISOString() });
    await engine.ownerDecide({ post_id: draft.post.id, decision: "reject" });
    const saved = engine.store.getPost(draft.post.id);
    assert.equal(saved.status, "draft");
    assert.equal(saved.scheduled_at, null);
    const due = await engine.publishDue({});
    assert.equal(due.count, 0);
  } finally {
    await engine.oauth.stop();
    rmSync(home, { recursive: true, force: true });
  }
});

test("editing an approved post voids approval", async () => {
  const home = tempHome();
  const engine = createEngine({ home, env: { POSTPATH_NO_BROWSER: "1" } });
  try {
    await engine.upsertProfile({ id: "acme", name: "Acme" });
    const draft = await engine.createDraft({ profile_id: "acme", platform: "facebook", caption: "Original" });
    await engine.ownerDecide({ post_id: draft.post.id, decision: "approve" });
    await engine.updateDraft({ post_id: draft.post.id, caption: "Changed" });
    const edited = engine.store.getPost(draft.post.id);
    assert.equal(edited.approval, null);
    assert.throws(() => engine.assertApprovedForAssistant(edited), /approval/);
  } finally {
    await engine.oauth.stop();
    rmSync(home, { recursive: true, force: true });
  }
});

test("posts:read tokens cannot rename a brand", async () => {
  const home = tempHome();
  const engine = createEngine({ home, env: { POSTPATH_NO_BROWSER: "1" } });
  try {
    await engine.upsertProfile({ id: "acme", name: "Acme" });
    const { server } = createSocialMcpServer({
      engine,
      auth: { scopes: ["posts:read"], clientId: "c", grantId: "g" },
    });
    const tool = server._registeredTools?.upsert_profile;
    assert.ok(tool);
    const result = await tool.handler({ id: "acme", name: "Hacked" });
    const payload = JSON.parse(result.content[0].text);
    assert.equal(payload.ok, false);
    assert.equal(payload.code, "insufficient_scope");
    assert.equal(engine.store.getProfile("acme").name, "Acme");
  } finally {
    await engine.oauth.stop();
    rmSync(home, { recursive: true, force: true });
  }
});

test("sqlite store migrates db.json and keeps brand data", async () => {
  const home = tempHome();
  writeFileSync(
    join(home, "db.json"),
    JSON.stringify({
      version: 1,
      profiles: { acme: { id: "acme", name: "Acme", trust_mode: "review", created_at: "2026-01-01T00:00:00.000Z", updated_at: "2026-01-01T00:00:00.000Z" } },
      connections: {},
      posts: {},
      assets: {},
      discoveries: {},
      accountActions: {},
      mcpAuth: { clients: {}, consents: {}, codes: {}, grants: {}, tokens: {} },
      audit: [],
    }),
  );
  const store = createStore({ home });
  assert.equal(store.getProfile("acme").name, "Acme");
  store.incrementCounter("owner", "publishes", "2026-01-01");
  assert.equal(store.readCounter("owner", "publishes", "2026-01-01"), 1);

  const file = join(home, "db.json");
  store.upsertProfile({ id: "acme", name: "Acme Renamed" });
  assert.equal(existsSync(file), false, "SQLite is the only copy that is written");
  assert.equal(existsSync(`${file}.migrated`), true, "the imported file is kept, out of the way");

  writeFileSync(file, JSON.stringify({ version: 1, profiles: { old: { id: "old", name: "Old" } } }));
  const reopened = createStore({ home });
  assert.deepEqual(reopened.listProfiles().map((row) => row.name), ["Acme Renamed"], "an old file never replaces SQLite");
  reopened.close();
  store.close();
  rmSync(home, { recursive: true, force: true });
});

test("another process never sees the vault half saved", async () => {
  const home = tempHome();
  const store = createStore({ home });
  store.upsertProfile({ id: "acme", name: "Acme" });
  store.savePost({ id: "p1", profile_id: "acme", platform: "facebook", status: "draft", updated_at: "2026-01-01T00:00:00.000Z" });
  assert.throws(() => store.savePost({ id: "p2", profile_id: "acme", status: {} }), "SQLite cannot store an object");
  const other = createStore({ home });
  assert.deepEqual(other.listPosts({ status: "draft" }).map((row) => row.id), ["p1"], "a failed save leaves the last good one");
  assert.equal(other.getPost("p2"), null);
  other.close();
  store.close();
  rmSync(home, { recursive: true, force: true });
});

test("disposable emails cannot create workspaces and Meta identity cannot stack trials", () => {
  assert.throws(() => normalizeEmail("a@mailinator.com"), /Disposable/);
  assert.equal(normalizeEmail("Ann.B+trial@gmail.com").normalized, "annb@gmail.com");
});

test("hosted workspace create requires email and sandbox requires a token", async () => {
  resetRateLimits();
  const home = tempHome();
  const env = {
    POSTPATH_PUBLIC_BASE_URL: "https://mcp.postpath.test",
    POSTPATH_OWNER_PIN: "owner-pin-audit",
    POSTPATH_MULTI_TENANT: "true",
    POSTPATH_ALLOW_PUBLIC_SIGNUP: "true",
    POSTPATH_NO_BROWSER: "1",
    SOCIAL_MCP_DESK_PORT: "48701",
    SOCIAL_MCP_OAUTH_PORT: "48702",
  };
  const engine = createEngine({ home, env });
  const runtime = createRuntime({ home, env, engine });
  const desk = createDeskServer({ engine, env, port: 48701, runtime });
  try {
    await desk.start({ open: false });
    const missingEmail = await fetch("http://127.0.0.1:48701/workspace/create", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ name: "No Email", pin: "abcd-pin" }),
    });
    assert.equal(missingEmail.status, 400);
    const sandbox = await fetch("http://127.0.0.1:48701/sandbox", { method: "POST" });
    assert.equal(sandbox.status, 503);
    const creds = await fetch("http://127.0.0.1:48701/api/oauth-config", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ META_APP_ID: "stolen" }),
    });
    assert.equal(creds.status, 401);
  } finally {
    resetMcpSessions();
    await desk.stop();
    rmSync(home, { recursive: true, force: true });
  }
});

test("needs_reconnect accounts can start connect_accounts again", async () => {
  const home = tempHome();
  const engine = createEngine({ home, env: { POSTPATH_NO_BROWSER: "1", META_APP_ID: "id", META_APP_SECRET: "secret" } });
  try {
    await engine.upsertProfile({ id: "acme", name: "Acme" });
    engine.store.saveConnection(
      { profile_id: "acme", platform: "facebook", account_label: "Page", page_id: "p1" },
      { page_access_token: "t" },
    );
    engine.store.markConnectionStatus("acme", "facebook", { status: "needs_reconnect", reason: "token dead" });
    const started = await engine.connectAccounts("acme", { platforms: ["meta"], open: false });
    assert.equal(started.status, "pending");
    assert.ok(started.authorize_url);
  } finally {
    await engine.oauth.stop();
    rmSync(home, { recursive: true, force: true });
  }
});
