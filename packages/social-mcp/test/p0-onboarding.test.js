import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createEngine } from "../src/engine.js";
import { createDeskServer } from "../src/desk/server.js";
import { createSocialMcpServer, DEFAULT_MCP_TOOLS } from "../src/mcp/tools.js";
import { encryptJson } from "../src/crypto.js";
import { socialRedirectUri } from "../src/publicUrl.js";
import { SETUP_INCOMPLETE_COPY } from "../src/p0/copy.js";
import { connectionsSetupState } from "../src/p0/setup.js";
import { discoveredAccountRows, acceptAllMatches, assertOneAccountOneBrand } from "../src/p0/mapping.js";
import { translateProviderError } from "../src/p0/errors.js";
import { approvalFieldDiff } from "../src/p0/diff.js";
import { formatToolError } from "../src/errors.js";

function tempHome() {
  return mkdtempSync(join(tmpdir(), "postpath-p0-ux-"));
}

test("P0.1 hosted HTTPS callback is used and loopback/HTTP setup fails closed", async () => {
  assert.equal(
    socialRedirectUri({ POSTPATH_PUBLIC_BASE_URL: "https://mcp.postpath.dev" }),
    "https://mcp.postpath.dev/oauth/callback",
  );
  const httpState = connectionsSetupState({ POSTPATH_PUBLIC_BASE_URL: "http://mcp.postpath.dev" });
  assert.equal(httpState.ready, false);
  const loop = connectionsSetupState({ POSTPATH_PUBLIC_BASE_URL: "https://127.0.0.1" });
  assert.equal(loop.ready, false);

  const home = tempHome();
  const localEnv = {
    POSTPATH_NO_BROWSER: "1",
    SOCIAL_MCP_DESK_PORT: "48101",
    SOCIAL_MCP_OAUTH_PORT: "48102",
  };
  const engine = createEngine({ home, env: localEnv });
  const desk = createDeskServer({ engine, env: localEnv, port: 48101 });
  try {
    await desk.start({ open: false });
    const html = await fetch("http://127.0.0.1:48101/").then((res) => res.text());
    assert.match(html, /Connect your socials|Create Brand|Connect Facebook/);
    assert.doesNotMatch(html, /127\.0\.0\.1/);
    assert.doesNotMatch(html, /localhost/);
    assert.doesNotMatch(html.split("Advanced")[0], /App ID|Client secret|Redirect URI/);
  } finally {
    await desk.stop();
  }

  const hostedHome = tempHome();
  const hosted = createEngine({
    home: hostedHome,
    env: {
      POSTPATH_PUBLIC_BASE_URL: "http://postpath.example",
      POSTPATH_NO_BROWSER: "1",
      META_APP_ID: "meta-id",
      META_APP_SECRET: "meta-secret",
    },
  });
  try {
    await hosted.upsertProfile({ id: "acme", name: "Acme" });
    await assert.rejects(() => hosted.connectSocials({ profile_id: "acme" }), (error) => {
      assert.equal(error.message, SETUP_INCOMPLETE_COPY);
      assert.doesNotMatch(error.message, /certificate|proxy|localhost|127\.0\.0\.1/i);
      return true;
    });
  } finally {
    await hosted.oauth.stop();
    rmSync(home, { recursive: true, force: true });
    rmSync(hostedHome, { recursive: true, force: true });
  }
});

test("P0.2 one Meta login discovers Pages and Instagram, then bulk mapping saves", async () => {
  const rows = discoveredAccountRows({
    network: "meta",
    pages: [
      { id: "p1", name: "Acme", instagram_id: "ig1", instagram_username: "acme", avatar: "https://cdn.example/a.png" },
      { id: "p2", name: "Beta", instagram_id: "", avatar: "" },
    ],
    profiles: [{ id: "acme", name: "Acme" }],
  });
  assert.equal(rows.length, 3);
  assert.equal(rows[0].platform, "facebook");
  assert.equal(rows[1].platform, "instagram");
  const accepted = acceptAllMatches(rows);
  assert.equal(accepted.every((row) => row.include), true);
  assert.throws(() =>
    assertOneAccountOneBrand([
      { platform: "facebook", page_id: "p1", profile_id: "acme" },
      { platform: "facebook", page_id: "p1", profile_id: "beta" },
    ]),
  );

  const home = tempHome();
  const engine = createEngine({ home, env: { POSTPATH_NO_BROWSER: "1" } });
  try {
    await engine.upsertProfile({ id: "acme", name: "Acme" });
    const id = engine.store.newId("disc");
    engine.store.saveDiscovery({
      id,
      profile_id: "acme",
      network: "meta",
      status: "discovered",
      accounts: rows,
      secrets_enc: encryptJson(
        {
          user_token: "u",
          pages: [
            { id: "p1", name: "Acme", access_token: "t1", instagram_id: "ig1", instagram_username: "acme" },
            { id: "p2", name: "Beta", access_token: "t2", instagram_id: "" },
          ],
        },
        "discovery",
        engine.store.key,
      ),
    });
    const saved = await engine.linkDiscoveredAccounts({
      discovery_id: id,
      links: [
        { page_id: "p1", platform: "facebook", profile_id: "acme", facebook: true },
        { page_id: "p1", instagram_id: "ig1", platform: "instagram", profile_id: "acme", instagram: true, facebook: false },
        { page_id: "p2", platform: "facebook", profile_id: "unassigned", facebook: true },
      ],
    });
    assert.equal(saved.connections.some((row) => row.platform === "facebook" && row.page_id === "p1"), true);
    assert.equal(saved.connections.some((row) => row.platform === "instagram"), true);
    assert.match(saved.onboarding.banner, /Safe mode is on/);
  } finally {
    await engine.oauth.stop();
    rmSync(home, { recursive: true, force: true });
  }
});

test("P0.3 reconnect refreshes mapped brands by stable account id", async () => {
  const home = tempHome();
  const engine = createEngine({ home, env: { POSTPATH_NO_BROWSER: "1" } });
  try {
    await engine.upsertProfile({ id: "acme", name: "Acme" });
    engine.store.saveConnection(
      { profile_id: "acme", platform: "facebook", account_label: "Acme", page_id: "p1" },
      { page_access_token: "old" },
    );
    const started = await engine.startReconnect({ provider: "meta" });
    assert.match(started.reconnect_url, /\/connect\//);
    const discovery = engine.store.getDiscovery(started.discovery_id);
    discovery.secrets_enc = encryptJson(
      { user_token: "new-user", expires_in: 3600, pages: [{ id: "p1", name: "Acme", access_token: "fresh" }] },
      "discovery",
      engine.store.key,
    );
    discovery.accounts = [{ platform: "facebook", account_id: "p1", page_id: "p1", name: "Acme" }];
    discovery.network = "meta";
    engine.store.saveDiscovery(discovery);
    await engine.refreshMappedTokensFromDiscovery(discovery);
    const secrets = engine.store.readSecrets("acme", "facebook");
    assert.equal(secrets.page_access_token, "fresh");
    assert.equal(engine.store.getConnection("acme", "facebook").profile_id, "acme");
    assert.equal(engine.store.getConnection("acme", "facebook").status, "connected");
  } finally {
    await engine.oauth.stop();
    rmSync(home, { recursive: true, force: true });
  }
});

test("P0.4 auth failure flips Needs Reconnect, notifies once, and holds scheduled posts", async () => {
  const home = tempHome();
  const fetchImpl = async () => ({
    ok: false,
    status: 401,
    headers: { get: () => "" },
    text: async () => JSON.stringify({ error: { message: "Error validating access token", type: "OAuthException", code: 190 } }),
  });
  const engine = createEngine({ home, fetchImpl, env: { POSTPATH_NO_BROWSER: "1" } });
  try {
    await engine.upsertProfile({ id: "acme", name: "Acme" });
    engine.store.saveConnection(
      { profile_id: "acme", platform: "facebook", account_label: "Acme", page_id: "p1" },
      { page_access_token: "dead" },
    );
    const draft = await engine.createDraft({ profile_id: "acme", platform: "facebook", caption: "Later", media_url: "https://cdn.example.com/a.mp4" });
    await engine.ownerDecide({ post_id: draft.post.id, decision: "approve" });
    await engine.schedulePost({ post_id: draft.post.id, scheduled_at: new Date(Date.now() + 3600_000).toISOString() });
    await engine.checkAccountHealth({ profile_id: "acme" });
    await engine.checkAccountHealth({ profile_id: "acme" });
    const listed = await engine.listAccounts("acme");
    assert.equal(listed.connections[0].status, "needs_reconnect");
    assert.ok(listed.connections[0].reconnect_url);
    const held = engine.store.getPost(draft.post.id);
    assert.equal(held.status, "on_hold");
    assert.match(held.hold_reason, /On hold: reconnect Meta/);
    const notices = engine.store.listNotices().filter((row) => row.kind === "needs_reconnect");
    assert.equal(notices.length, 1);
  } finally {
    await engine.oauth.stop();
    rmSync(home, { recursive: true, force: true });
  }
});

test("P0.5 reschedule failed posts keeps approval only for unchanged revisions", async () => {
  const home = tempHome();
  const engine = createEngine({ home, env: { POSTPATH_NO_BROWSER: "1" }, now: () => Date.parse("2026-12-24T12:00:00.000Z") });
  try {
    await engine.upsertProfile({ id: "acme", name: "Acme" });
    engine.store.saveConnection(
      { profile_id: "acme", platform: "facebook", account_label: "Acme", page_id: "p1" },
      { page_access_token: "tok" },
    );
    const draft = await engine.createDraft({ profile_id: "acme", platform: "facebook", caption: "Hold me", media_url: "https://cdn.example.com/a.mp4" });
    await engine.ownerDecide({ post_id: draft.post.id, decision: "approve" });
    const post = engine.store.getPost(draft.post.id);
    post.status = "on_hold";
    post.scheduled_at = "2026-12-24T10:00:00.000Z";
    post.hold_reason = "On hold: reconnect Meta";
    engine.store.savePost(post);
    const result = await engine.rescheduleFailedPosts({ provider: "meta" });
    assert.equal(result.auto_resumed, false);
    assert.equal(result.rescheduled.length, 1);
    assert.equal(result.rescheduled[0].status, "scheduled");
    assert.ok(result.rescheduled[0].approval);
  } finally {
    await engine.oauth.stop();
    rmSync(home, { recursive: true, force: true });
  }
});

test("P0.6 mapping creates safe-mode banner, practice cards, and guided prompt", async () => {
  const home = tempHome();
  const engine = createEngine({ home, env: { POSTPATH_NO_BROWSER: "1" } });
  try {
    await engine.upsertProfile({ id: "acme", name: "Acme Co" });
    const id = engine.store.newId("disc");
    engine.store.saveDiscovery({
      id,
      profile_id: "acme",
      network: "youtube",
      status: "discovered",
      accounts: [{ kind: "youtube_channel", channel_id: "ch1", name: "Acme Co" }],
      secrets_enc: encryptJson(
        { access_token: "a", refresh_token: "r", channels: [{ channel_id: "ch1", title: "Acme Co", account_label: "Acme Co" }] },
        "discovery",
        engine.store.key,
      ),
    });
    await engine.linkDiscoveredAccounts({ discovery_id: id, links: [{ channel_id: "ch1", profile_id: "acme" }] });
    const view = engine.deskOnboarding();
    assert.equal(view.banner, "Safe mode is on. Nothing will publish until you approve it and turn on publishing.");
    assert.match(view.guided_prompt, /Using PostPath, draft one Facebook post for Acme Co/);
    const practice = engine.store.listPosts().find((post) => post.sample_only);
    assert.ok(practice);
    await assert.rejects(() => engine.schedulePost({ post_id: practice.id, scheduled_at: new Date(Date.now() + 3600_000).toISOString() }), /Practice/);
    await engine.ownerDecide({ post_id: practice.id, decision: "approve" });
    await assert.rejects(() => engine.publishPost({ post_id: practice.id }), /Practice|Publishing is still off/);
  } finally {
    await engine.oauth.stop();
    rmSync(home, { recursive: true, force: true });
  }
});

test("P0.7 connect your AI tiles and readiness checklist", async () => {
  const home = tempHome();
  const engine = createEngine({ home, env: { POSTPATH_NO_BROWSER: "1" } });
  const desk = createDeskServer({ engine, env: { POSTPATH_NO_BROWSER: "1", SOCIAL_MCP_DESK_PORT: "48111" }, port: 48111 });
  try {
    await desk.start({ open: false });
    const html = await fetch("http://127.0.0.1:48111/").then((res) => res.text());
    assert.match(html, /Connect your AI/);
    assert.match(html, /Claude/);
    assert.match(html, /ChatGPT/);
    assert.match(html, /Cursor/);
    assert.match(html, /Grok/);
    const view = engine.deskOnboarding();
    assert.equal(view.connect_ai.readiness.cannot_approve_or_publish, true);
    assert.match(html, /Nothing goes live until you tap Approve|cannot publish|Starter Setup Prompt/);
  } finally {
    await desk.stop();
    rmSync(home, { recursive: true, force: true });
  }
});

test("P0.8 duplicate guard and clean public/private visibility", async () => {
  const home = tempHome();
  const engine = createEngine({ home, env: { POSTPATH_NO_BROWSER: "1" } });
  try {
    await engine.upsertProfile({ id: "acme", name: "Acme" });
    const first = await engine.createDraft({
      profile_id: "acme",
      platform: "facebook",
      caption: "Same post",
      privacy_status: "private",
      idempotency_key: "k1",
    });
    assert.equal(first.post.privacy_status, "public");
    assert.equal(first.visibility, "public");
    const retry = await engine.createDraft({
      profile_id: "acme",
      platform: "facebook",
      caption: "Same post",
      idempotency_key: "k1",
    });
    assert.equal(retry.post.id, first.post.id);
    await assert.rejects(
      () => engine.createDraft({ profile_id: "acme", platform: "facebook", caption: "Changed", idempotency_key: "k1" }),
      /already used with different content/,
    );
    const yt = await engine.createDraft({ profile_id: "acme", platform: "youtube", title: "Vid", description: "Body" });
    assert.equal(yt.post.privacy_status, "private");
    const listed = await engine.listAutolists({});
    assert.ok(Array.isArray(listed.autolists));
    const posts = await engine.listPosts({});
    assert.ok(posts.posts.length >= 1);
  } finally {
    await engine.oauth.stop();
    rmSync(home, { recursive: true, force: true });
  }
});

test("P0.9 edit after approval records a diff and owner notice", async () => {
  const home = tempHome();
  const engine = createEngine({ home, env: { POSTPATH_NO_BROWSER: "1" } });
  try {
    await engine.upsertProfile({ id: "acme", name: "Acme" });
    const created = await engine.createDraft({ profile_id: "acme", platform: "facebook", caption: "Hello" });
    await engine.ownerDecide({ post_id: created.post.id, decision: "approve" });
    const edited = await engine.updateDraft({ post_id: created.post.id, caption: "Changed" });
    assert.equal(edited.post.approval, null);
    assert.equal(edited.post.status_label, "Approval removed: edited after approval");
    assert.ok(edited.post.approval_diff.some((row) => row.field === "caption"));
    assert.ok(engine.store.listNotices().some((row) => row.kind === "approval_removed"));
    const restored = await engine.restoreApprovedVersion({ post_id: created.post.id });
    assert.equal(restored.post.caption, created.post.caption);
    const diff = approvalFieldDiff({ caption: "Hello" }, { caption: "Changed" });
    assert.equal(diff[0].field, "caption");
  } finally {
    await engine.oauth.stop();
    rmSync(home, { recursive: true, force: true });
  }
});

test("P0.10 provider errors become plain English and ambiguous publish is uncertain", async () => {
  const translated = translateProviderError(
    { code: "meta_auth_failed", message: "OAuthException 190", payload: { error: { code: 190 } } },
    { platform: "facebook" },
  );
  assert.doesNotMatch(translated.message, /OAuthException|190/);
  assert.match(translated.action.label, /Reconnect Meta/);

  const home = tempHome();
  const fetchImpl = async (url) => {
    if (String(url).includes("graph.facebook.com") && String(url).includes("/me?")) {
      return { ok: true, status: 200, headers: { get: () => "" }, text: async () => JSON.stringify({ id: "1", name: "Acme" }) };
    }
    const error = new Error("socket hang up");
    error.publish_started = true;
    throw error;
  };
  const engine = createEngine({ home, fetchImpl, env: { POSTPATH_NO_BROWSER: "1" } });
  try {
    await engine.upsertProfile({ id: "acme", name: "Acme" });
    engine.store.saveConnection(
      { profile_id: "acme", platform: "facebook", account_label: "Acme", page_id: "p1" },
      { page_access_token: "tok" },
    );
    const draft = await engine.createDraft({
      profile_id: "acme",
      platform: "facebook",
      caption: "Maybe posted",
      media_url: "https://cdn.example.com/a.mp4",
    });
    await engine.ownerDecide({ post_id: draft.post.id, decision: "approve" });
    await assert.rejects(() => engine.publishPost({ post_id: draft.post.id }), /Delivery uncertain: checking Meta/);
    const current = engine.store.getPost(draft.post.id);
    assert.equal(current.status, "delivery_uncertain");
    await assert.rejects(() => engine.publishPost({ post_id: draft.post.id }), /Delivery uncertain/);
    const checked = await engine.checkDelivery({ post_id: draft.post.id });
    assert.match(checked.action, /Check on facebook/);
  } finally {
    await engine.oauth.stop();
    rmSync(home, { recursive: true, force: true });
  }
});

test("MCP ergonomics: compact tools, upload_media, reconnect_url, idempotency, next_action", async () => {
  const home = tempHome();
  const engine = createEngine({ home, env: { POSTPATH_NO_BROWSER: "1" } });
  try {
    const { server } = createSocialMcpServer({ engine });
    const names = Object.keys(server._registeredTools || {});
    assert.deepEqual(names.sort(), [...DEFAULT_MCP_TOOLS].sort());
    assert.equal(names.length, 24);
    assert.equal(names.includes("upsert_profile"), true);
    assert.equal(names.includes("stage_media"), false);
    assert.equal(names.includes("create_upload_url"), false);

    const full = createSocialMcpServer({ engine, env: { POSTPATH_MCP_TOOLS: "full" } });
    const fullNames = Object.keys(full.server._registeredTools || {});
    assert.ok(fullNames.includes("stage_media"));
    assert.ok(fullNames.includes("list_autolists"));

    await engine.upsertProfile({ id: "acme", name: "Acme" });
    await engine.upsertProfile({ id: "beta", name: "Beta" });
    const upload = await engine.uploadMedia({ filename: "clip.mp4", mime: "video/mp4", size: 6_000_000 });
    assert.match(upload.upload_url, /\/media\/upload\//);
    assert.equal(upload.max_bytes, 100 * 1024 * 1024);

    engine.store.saveConnection(
      { profile_id: "acme", platform: "facebook", account_label: "Acme", page_id: "p1", status: "needs_reconnect" },
      { page_access_token: "dead" },
    );
    engine.store.markConnectionStatus("acme", "facebook", { status: "needs_reconnect", reason: "expired" });
    const accounts = await engine.listAccounts();
    const facebook = accounts.connections.find((row) => row.platform === "facebook");
    assert.equal(facebook.status, "needs_reconnect");
    assert.match(facebook.reconnect_url, /^https?:\/\//);

    const listed = await engine.listPosts({});
    assert.ok(Array.isArray(listed.posts));
    const autos = await engine.listAutolists({});
    assert.deepEqual(autos.brands.sort(), ["acme", "beta"]);

    const first = await engine.createDraft({ profile_id: "acme", platform: "instagram", caption: "Retry me", privacy_status: "private" });
    const second = await engine.createDraft({ profile_id: "acme", platform: "instagram", caption: "Retry me" });
    assert.equal(first.post.privacy_status, "public");
    assert.equal(second.post.id, first.post.id);

    const formatted = formatToolError(Object.assign(new Error("Post not found."), { code: "not_found" }));
    const payload = JSON.parse(formatted.content[0].text);
    assert.ok(payload.next_action);
    assert.equal(formatted.content[0].text.includes("\n"), false);
  } finally {
    await engine.oauth.stop();
    rmSync(home, { recursive: true, force: true });
  }
});
