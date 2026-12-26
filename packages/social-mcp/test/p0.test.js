import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createEngine } from "../src/engine.js";
import { createDeskServer } from "../src/desk/server.js";
import { createSocialMcpServer } from "../src/mcp/tools.js";
import { postpathInstructions } from "../src/mcp/instructions.js";
import { draftContentHash } from "../src/approval.js";
import { pinRequired } from "../src/ownerAuth.js";
import { publicBase, socialRedirectUri } from "../src/publicUrl.js";

function tempHome() {
  return mkdtempSync(join(tmpdir(), "postpath-p0-"));
}

test("public base URL drives OAuth discovery and social callbacks", async () => {
  const home = tempHome();
  const env = {
    POSTPATH_PUBLIC_BASE_URL: "https://mcp.postpath.ai",
    SOCIAL_MCP_DESK_PORT: "47981",
    SOCIAL_MCP_OAUTH_PORT: "47982",
    POSTPATH_NO_BROWSER: "1",
    POSTPATH_OWNER_PIN: "owner-pin-47981",
  };
  const engine = createEngine({ home, env });
  const desk = createDeskServer({ engine, env, port: 47981 });
  try {
    await desk.start({ open: false });
    const resource = await fetch("http://127.0.0.1:47981/.well-known/oauth-protected-resource").then((res) => res.json());
    assert.equal(resource.resource, "https://mcp.postpath.ai/mcp");
    assert.deepEqual(resource.authorization_servers, ["https://mcp.postpath.ai"]);
    const as = await fetch("http://127.0.0.1:47981/.well-known/oauth-authorization-server").then((res) => res.json());
    assert.equal(as.registration_endpoint, "https://mcp.postpath.ai/oauth/register");
    assert.equal(as.client_id_metadata_document_supported, true);
    assert.equal(socialRedirectUri(env), "https://mcp.postpath.ai/oauth/callback");
    assert.equal(publicBase(env, 47981), "https://mcp.postpath.ai");
    const denied = await fetch("http://127.0.0.1:47981/mcp", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    assert.equal(denied.status, 401);
    const body = await denied.json();
    assert.equal(body.pin_required, true);
    assert.match(body.message, /PIN|owner/i);
  } finally {
    await desk.stop();
    await engine.oauth.stop();
    rmSync(home, { recursive: true, force: true });
  }
});

test("PIN copy stays honest when pin_required is false", () => {
  assert.equal(pinRequired({}), false);
  const text = postpathInstructions({});
  assert.match(text, /Default MCP tools \(21\)/);
  assert.match(text, /upsert_profile/);
  assert.match(text, /No owner PIN is configured/);
  assert.doesNotMatch(text, /with their owner PIN/);
  const withPin = postpathInstructions({ POSTPATH_OWNER_PIN: "1234" });
  assert.match(withPin, /owner PIN/);
});

test("approval links are content-hash bound and assistants cannot self-approve", async () => {
  const home = tempHome();
  const env = { POSTPATH_NO_BROWSER: "1", SOCIAL_MCP_DESK_PORT: "47971" };
  const engine = createEngine({ home, env });
  try {
    await engine.upsertProfile({ id: "acme", name: "Acme" });
    const created = await engine.createDraft({
      profile_id: "acme",
      platform: "facebook",
      caption: "Hello from PostPath",
    });
    assert.ok(created.approval_url.includes("/approve/"));
    assert.equal(created.approval_valid, false);
    assert.throws(() => engine.assertApprovedForAssistant(created.post), /approval/);
    await engine.ownerDecide({ post_id: created.post.id, decision: "approve" });
    const approved = engine.store.getPost(created.post.id);
    engine.assertApprovedForAssistant(approved);
    await engine.updateDraft({ post_id: created.post.id, caption: "Edited caption" });
    const edited = engine.store.getPost(created.post.id);
    assert.equal(edited.approval, null);
    assert.notEqual(draftContentHash(edited), created.content_hash);
    assert.throws(() => engine.assertApprovedForAssistant(edited), /approval/);
    const { server } = createSocialMcpServer({ engine });
    const tools = server._registeredTools || {};
    assert.equal(tools.set_trust_mode, undefined);
    assert.equal(tools.approve_post, undefined);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("connect_socials returns a clickable connect link and connect_accounts never falsely claims a browser", async () => {
  const home = tempHome();
  const env = {
    POSTPATH_NO_BROWSER: "1",
    META_APP_ID: "meta-id",
    META_APP_SECRET: "meta-secret",
    SOCIAL_MCP_OAUTH_PORT: "47962",
  };
  const engine = createEngine({ home, env });
  try {
    await engine.upsertProfile({ id: "acme", name: "Acme" });
    const connect = await engine.connectSocials({ profile_id: "acme" });
    assert.match(connect.connect_url, /\/connect\//);
    assert.equal(connect.browser_opened, false);
    const started = await engine.connectAccounts("acme", { platforms: ["meta"] });
    assert.ok(started.authorize_url);
    assert.equal(started.browser_opened, false);
    assert.doesNotMatch(started.message, /Browser opened/);
    assert.match(started.message, /Open this sign-in link/);
  } finally {
    await engine.oauth.stop();
    rmSync(home, { recursive: true, force: true });
  }
});

test("upload url, import, stage_media, and carousel media arrays", async () => {
  const home = tempHome();
  const env = { POSTPATH_NO_BROWSER: "1", SOCIAL_MCP_DESK_PORT: "47951", SOCIAL_MCP_OAUTH_PORT: "47952" };
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  );
  const engine = createEngine({
    home,
    env,
    fetchImpl: async () => ({
      ok: true,
      headers: { get: () => "image/png" },
      arrayBuffer: async () => png,
    }),
    lookupImpl: async () => [{ address: "1.1.1.1", family: 4 }],
  });
  const desk = createDeskServer({ engine, env, port: 47951 });
  try {
    await desk.start({ open: false });
    await engine.upsertProfile({ id: "acme", name: "Acme" });
    const staged = await engine.stageMedia({ filename: "dot.png", bytes_base64: png.toString("base64"), mime: "image/png" });
    assert.ok(staged.asset.id);
    const upload = await engine.createUploadUrl({ filename: "dot2.png", mime: "image/png", size: png.length });
    assert.match(upload.upload_url, /\/media\/upload\//);
    const put = await fetch(upload.upload_url, {
      method: "PUT",
      headers: { "content-type": "image/png" },
      body: png,
    });
    assert.equal(put.status, 200);
    const imported = await engine.importMedia({ source: "https://cdn.example.com/dot.png" });
    const draft = await engine.createDraft({
      profile_id: "acme",
      platform: "instagram",
      caption: "Carousel",
      media: [staged.asset.id, imported.asset.id],
      media_url: "https://cdn.example.com/dot.png",
    });
    assert.deepEqual(draft.post.media, [staged.asset.id, imported.asset.id]);
  } finally {
    await desk.stop();
    await engine.oauth.stop();
    rmSync(home, { recursive: true, force: true });
  }
});

test("every MCP tool exposes explicit annotation booleans", async () => {
  const home = tempHome();
  const engine = createEngine({ home, env: { POSTPATH_NO_BROWSER: "1" } });
  const { server } = createSocialMcpServer({ engine });
  const tools = server._registeredTools || server.registeredTools || {};
  const names = Object.keys(tools);
  assert.ok(names.includes("connect_socials"));
  assert.ok(names.includes("upload_media"));
  assert.ok(names.includes("upsert_profile"));
  assert.ok(names.includes("list_posts"));
  assert.equal(names.includes("stage_media"), false);
  assert.equal(names.length, 21);
  for (const name of names) {
    const annotations = tools[name]?.annotations || {};
    assert.equal(typeof annotations.readOnlyHint, "boolean", name);
    assert.equal(typeof annotations.destructiveHint, "boolean", name);
    assert.equal(typeof annotations.openWorldHint, "boolean", name);
  }
  const publish = tools.publish_post?.annotations || {};
  assert.equal(publish.readOnlyHint, false);
  assert.equal(publish.destructiveHint, true);
  assert.equal(publish.openWorldHint, true);
  rmSync(home, { recursive: true, force: true });
});
