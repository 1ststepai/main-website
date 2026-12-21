import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createEngine } from "../src/engine.js";
import { createSocialMcpServer } from "../src/mcp/tools.js";
import { createDeskServer } from "../src/desk/server.js";

// Real official SDK client + PostPath tool handlers. Platform HTTP only is mocked.
test("owner pilot MCP client -> browser approval -> timezone schedule/cancel, restart and account isolation", async () => {
  const home = mkdtempSync(join(tmpdir(), "postpath-owner-pilot-"));
  const env = { CURSOR_MCP_CONFIG: join(home, "fixture-mcp.json"), POSTPATH_NO_BROWSER: "1", SOCIAL_MCP_DESK_PORT: "48621", SOCIAL_MCP_OAUTH_PORT: "48622" };
  let clock = Date.parse("2030-05-07T12:00:00Z");
  const attempts = [];
  const transportMock = async (url, options) => {
    attempts.push({ url: String(url), text: JSON.parse(options.body).text });
    if (JSON.parse(options.body).text.includes("ambiguous")) throw new Error("fixture lost response after send");
    return { ok: true, text: async () => JSON.stringify({ data: { id: `fixture-${attempts.length}` } }) };
  };
  const engine = createEngine({ home, env, now: () => clock, fetchImpl: transportMock });
  for (const id of ["swing-trade-pros", "1ststep-ai"]) {
    await engine.upsertProfile({ id, name: id });
    engine.store.saveConnection({ profile_id: id, platform: "x", account_label: `@${id}-FIXTURE`, user_id: `${id}-fixture` }, { access_token: "fixture-only", expires_at: "2040-01-01T00:00:00Z" });
  }
  const desk = createDeskServer({ engine, env, port: 48621 });
  const { server } = createSocialMcpServer({ engine, env });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "PostPath owner-pilot acceptance (official SDK)", version: "1" });
  async function call(name, args = {}, allowError = false) {
    const result = await client.callTool({ name, arguments: args });
    const value = JSON.parse(result.content.find((part) => part.type === "text").text);
    if (!allowError) assert.equal(result.isError, undefined, JSON.stringify(value));
    return value;
  }
  async function approve(post, scheduled_at) {
    const response = await fetch(post.approval_url, { method: "POST", headers: { origin: "http://127.0.0.1:48621", "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ decision: "approve", ...(scheduled_at ? { scheduled_at } : {}) }) });
    assert.equal(response.status, 200);
  }
  try {
    await server.connect(serverTransport); await client.connect(clientTransport);
    await desk.start({ open: false }); desk.stopDueLoop();
    const accounts = await call("list_accounts", { profile_id: "swing-trade-pros" });
    assert.ok(!JSON.stringify(accounts).includes("1ststep-ai-fixture"));
    const first = await call("create_draft", { profile_id: "swing-trade-pros", platform: "x", caption: "cancel me" });
    const preview = await fetch(first.approval_url).then((r) => r.text());
    assert.match(preview, /swing-trade-pros-FIXTURE/); assert.ok(!preview.includes("1ststep-ai-FIXTURE"));
    await approve(first, "2030-05-07T10:30:00-04:00");
    assert.equal(engine.store.getPost(first.post.id).scheduled_at, "2030-05-07T14:30:00.000Z");
    await call("cancel_scheduled_post", { post_id: first.post.id });
    clock = Date.parse("2030-05-07T15:00:00Z");
    assert.equal((await call("publish_due")).count, 0); assert.equal(attempts.length, 0);
    const second = await call("create_draft", { profile_id: "1ststep-ai", platform: "x", caption: "one delivery" });
    await approve(second);
    await call("publish_post", { post_id: second.post.id });
    assert.equal(attempts.length, 1);
    const restarted = createEngine({ home, env, now: () => clock, fetchImpl: transportMock });
    assert.equal(restarted.store.readSecrets("1ststep-ai", "x").access_token, "fixture-only");
    await assert.rejects(restarted.publishPost({ post_id: second.post.id }), { code: "invalid_status" });
    const ambiguous = await call("create_draft", { profile_id: "1ststep-ai", platform: "x", caption: "ambiguous" });
    await approve(ambiguous); await call("publish_post", { post_id: ambiguous.post.id }, true);
    const uncertain = restarted.store.getPost(ambiguous.post.id);
    assert.equal(uncertain.status, "failed"); assert.equal(uncertain.delivery_uncertain, true);
    assert.equal(uncertain.delivery_target.account_id, "1ststep-ai-fixture");
    assert.ok(!engine.listPendingApprovals().items.some((item) => item.id === uncertain.id));
    await assert.rejects(restarted.publishPost({ post_id: uncertain.id }), { code: "delivery_uncertain" });
    await assert.rejects(restarted.schedulePost({ post_id: uncertain.id, scheduled_at: "2030-05-08T15:00:00Z" }), { code: "delivery_uncertain" });
    const target = await call("create_draft", { profile_id: "swing-trade-pros", platform: "x", caption: "bind account" });
    await approve(target);
    engine.store.saveConnection({ profile_id: "swing-trade-pros", platform: "x", user_id: "different-fixture", account_label: "@replacement-FIXTURE" }, { access_token: "fixture-only" });
    assert.equal(engine.store.getPost(target.post.id).approval, null);
    const stale = await fetch(target.approval_url, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "decision=approve" });
    assert.equal(stale.status, 409);
    const tasks = await fetch("http://127.0.0.1:48621/api/owner-home").then((r) => r.json());
    assert.ok(tasks.tasks.some((item) => item.id === uncertain.id && item.kind === "failed"));
    assert.equal(attempts.length, 2);
  } finally { await client.close(); await server.close(); await desk.stop(); rmSync(home, { recursive: true, force: true }); }
});
