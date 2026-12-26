import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createEngine } from "../src/engine.js";
import { createSocialMcpServer } from "../src/mcp/tools.js";
import { YOUTUBE_WEB_ONLY, YOUTUBE_WEB_ONLY_MESSAGE } from "../src/youtubePolicy.js";
import { youtubeFetchMock } from "./helpers/youtubeFetchMock.js";

async function withEngine(fn, { fetchImpl, mode } = {}) {
  const home = mkdtempSync(join(tmpdir(), "postpath-yt-policy-"));
  const mediaDir = join(home, "media");
  mkdirSync(mediaDir, { recursive: true });
  const media = join(mediaDir, "clip.mp4");
  writeFileSync(media, Buffer.alloc(2048, 1));
  const calls = [];
  const engine = createEngine({
    home,
    env: {
      POSTPATH_NO_BROWSER: "1",
      GOOGLE_OAUTH_CLIENT_ID: "gid",
      GOOGLE_OAUTH_CLIENT_SECRET: "gsecret",
    },
    fetchImpl: fetchImpl || youtubeFetchMock(calls, { videoId: "vid-web" }),
    now: () => Date.parse("2026-12-26T12:00:00.000Z"),
  });
  try {
    await engine.upsertProfile({ id: "acme", name: "Acme" });
    engine.store.saveConnection(
      { profile_id: "acme", platform: "youtube", account_label: "@acme", channel_id: "UCacme" },
      { refresh_token: "rt", access_token: "old", expires_at: "2099-01-01T00:00:00.000Z" },
    );
    engine.store.saveConnection(
      { profile_id: "acme", platform: "facebook", page_id: "123", account_label: "Acme Page" },
      { page_access_token: "page-token" },
    );
    await fn(engine, { home, media, calls, mode });
  } finally {
    await engine.oauth.stop();
    rmSync(home, { recursive: true, force: true });
  }
}

async function mcp(engine, mode) {
  const { server } = createSocialMcpServer({ engine, env: { POSTPATH_MCP_TOOLS: mode || "" } });
  const client = new Client({ name: "test", version: "1" });
  const [near, far] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(far), client.connect(near)]);
  const call = async (name, args = {}) => JSON.parse((await client.callTool({ name, arguments: args })).content[0].text);
  return { client, call, close: () => client.close() };
}

async function youtubeDraft(engine, media, extra = {}) {
  return engine.createDraft({
    profile_id: "acme",
    platform: "youtube",
    title: "How to ship espresso systems in 7 days",
    description: "Espresso systems for shops",
    media_path: media,
    privacy_status: "private",
    ...extra,
  });
}

for (const mode of ["", "full"]) {
  test(`MCP ${mode || "default"} blocks YouTube writes and hides YouTube reads`, async () => {
    await withEngine(async (engine, { media, calls }) => {
      const yt = await youtubeDraft(engine, media);
      const fb = await engine.createDraft({ profile_id: "acme", platform: "facebook", caption: "Open late" });
      const assistant = await mcp(engine, mode);
      try {
        const blocked = [
          ["create_draft", { profile_id: "acme", platform: "youtube", title: "Nope", media_path: media }],
          ["create_draft", { profile_id: "acme", platform: "facebook", caption: "Mixed", made_for_kids: true }],
          ["update_draft", { post_id: yt.post.id, title: "Changed" }],
          ["update_draft", { post_id: fb.post.id, youtube_category_id: "27" }],
          ["request_approval", { post_id: yt.post.id }],
          ["schedule_post", { post_id: yt.post.id, scheduled_at: "2026-12-27T12:00:00.000Z" }],
          ["publish_post", { post_id: yt.post.id }],
          ["connect_socials", { profile_id: "acme", network: "youtube" }],
        ];
        if (mode === "full") {
          blocked.push(["cancel_scheduled_post", { post_id: yt.post.id }]);
          blocked.push(["connect_accounts", { profile_id: "acme", platforms: ["facebook", "youtube"] }]);
          blocked.push(["check_account_health", { platform: "youtube" }]);
        }
        for (const [name, args] of blocked) {
          const result = await assistant.call(name, args);
          assert.equal(result.ok, false, name);
          assert.equal(result.code, YOUTUBE_WEB_ONLY, name);
          assert.equal(result.message, YOUTUBE_WEB_ONLY_MESSAGE, name);
        }

        const status = await assistant.call("status");
        assert.equal(status.connections.some((row) => row.platform === "youtube"), false);
        assert.equal((status.platforms || []).includes("youtube"), false);

        const accounts = await assistant.call("list_accounts");
        assert.equal(accounts.connections.some((row) => row.platform === "youtube"), false);

        const posts = await assistant.call("list_posts");
        assert.equal(posts.posts.some((row) => row.platform === "youtube"), false);
        assert.equal(posts.posts.some((row) => row.id === fb.post.id), true);

        if (mode === "full") {
          const missing = await assistant.call("get_post_status", { post_id: yt.post.id });
          assert.equal(missing.code, "not_found");
          const due = await assistant.call("publish_due", { profile_id: "acme" });
          assert.equal(due.count, 0);
          const health = await assistant.call("check_account_health", { profile_id: "acme" });
          assert.equal((health.connections || []).some((row) => row.platform === "youtube"), false);
          const cadence = await assistant.call("get_cadence_status");
          assert.equal((cadence.channels || []).some((row) => row.platform === "youtube"), false);
        }

        const permissions = await assistant.call("get_posting_permissions", { profile_id: "acme" });
        assert.equal(permissions.brands[0].youtube_requires_approval, true);

        const metrics = await assistant.call("refresh_metrics", { profile_id: "acme" });
        assert.equal((metrics.networks || []).some((row) => row.platform === "youtube"), false);
        assert.equal(calls.some((call) => /youtube|googleapis\.com\/youtube/.test(call.url)), false);
      } finally {
        await assistant.close();
      }
    });
  });
}

test("YouTube always requires human approval in every brand trust mode", async () => {
  await withEngine(async (engine, { media }) => {
    for (const mode of ["review", "scheduled_auto_post", "full_auto_post"]) {
      if (mode !== "review") await engine.setTrustMode({ profile_id: "acme", mode });
      const draft = await youtubeDraft(engine, media, { title: `Video ${mode}` });
      assert.throws(() => engine.assertApprovedForAssistant(engine.store.getPost(draft.post.id)), { code: "approval_required" });
      await assert.rejects(() => engine.schedulePost({ post_id: draft.post.id, scheduled_at: "2026-12-27T15:00:00.000Z" }), {
        code: "approval_required",
      });
      await assert.rejects(() => engine.publishPost({ post_id: draft.post.id }), { code: "approval_required" });
    }
  });
});

test("human web approval publishes YouTube and later edits void that approval", async () => {
  await withEngine(async (engine, { media, calls }) => {
    await engine.setTrustMode({ profile_id: "acme", mode: "full_auto_post" });
    const draft = await youtubeDraft(engine, media);
    const approved = await engine.ownerDecide({ post_id: draft.post.id, decision: "approve" });
    assert.equal(approved.post.approval.source, "web_ui");
    assert.equal(approved.post.approval.profile_id, "acme");
    assert.equal(approved.post.approval.channel, "UCacme");
    assert.ok(approved.post.approval.approved_at);
    assert.ok(approved.post.approval.content_hash);
    const published = await engine.publishPost({ post_id: draft.post.id });
    assert.equal(published.post.status, "published");
    assert.ok(calls.some((call) => call.url.includes("uploadType=resumable")));

    const again = await youtubeDraft(engine, media, { title: "Second video for the shop" });
    await engine.ownerDecide({ post_id: again.post.id, decision: "approve" });
    await engine.updateDraft({ post_id: again.post.id, title: "Edited after approval" });
    assert.equal(engine.store.getPost(again.post.id).approval, null);
    await assert.rejects(() => engine.publishPost({ post_id: again.post.id }), { code: "approval_required" });
  });
});

test("scheduler re-checks YouTube approval and a reschedule returns the video to Review", async () => {
  await withEngine(async (engine, { media, calls }) => {
    const draft = await youtubeDraft(engine, media);
    await engine.ownerDecide({ post_id: draft.post.id, decision: "approve" });
    await engine.schedulePost({ post_id: draft.post.id, scheduled_at: "2026-12-26T12:05:00.000Z", confirm_private: true });
    const later = createEngine({
      home: engine.store.homePaths.root,
      env: { POSTPATH_NO_BROWSER: "1", GOOGLE_OAUTH_CLIENT_ID: "gid", GOOGLE_OAUTH_CLIENT_SECRET: "gsecret" },
      fetchImpl: youtubeFetchMock(calls, { videoId: "vid-due" }),
      now: () => Date.parse("2026-12-26T12:06:00.000Z"),
    });
    try {
      const due = await later.publishDue({ profile_id: "acme" });
      assert.equal(due.count, 1);
      assert.equal(due.results[0].post.status, "published");
    } finally {
      await later.oauth.stop();
    }

    const scheduled = await youtubeDraft(engine, media, { title: "Needs a new time" });
    await engine.ownerDecide({ post_id: scheduled.post.id, decision: "approve" });
    await engine.schedulePost({ post_id: scheduled.post.id, scheduled_at: "2026-12-27T12:00:00.000Z", confirm_private: true });
    await engine.schedulePost({ post_id: scheduled.post.id, scheduled_at: "2026-12-28T12:00:00.000Z", confirm_private: true });
    assert.equal(engine.store.getPost(scheduled.post.id).approval, null);
    assert.equal(engine.store.getPost(scheduled.post.id).status, "scheduled");
  });
});

test("startup migration returns unapproved queued YouTube posts to Review", async () => {
  await withEngine(async (engine, { media, home }) => {
    const draft = await youtubeDraft(engine, media);
    const post = engine.store.getPost(draft.post.id);
    post.status = "scheduled";
    post.scheduled_at = "2026-12-26T11:00:00.000Z";
    post.approval = null;
    engine.store.savePost(post);
    await engine.setTrustMode({ profile_id: "acme", mode: "full_auto_post" });
    const restarted = createEngine({
      home,
      env: { POSTPATH_NO_BROWSER: "1" },
      now: () => Date.parse("2026-12-26T12:00:00.000Z"),
    });
    try {
      const moved = restarted.store.getPost(draft.post.id);
      assert.equal(moved.status, "draft");
      assert.equal(moved.approval, null);
      assert.equal(restarted.store.getProfile("acme").trust_mode, "full_auto_post");
    } finally {
      await restarted.oauth.stop();
    }
  });
});

test("upload_media stays available and cannot attach to a YouTube draft through MCP", async () => {
  await withEngine(async (engine, { media }) => {
    const yt = await youtubeDraft(engine, media);
    const assistant = await mcp(engine, "full");
    try {
      const uploaded = await assistant.call("upload_media", {
        filename: "clip.mp4",
        mime: "video/mp4",
        size: 2048,
      });
      assert.equal(uploaded.ok, true);
      const blocked = await assistant.call("update_draft", { post_id: yt.post.id, media_path: media });
      assert.equal(blocked.code, YOUTUBE_WEB_ONLY);
    } finally {
      await assistant.close();
    }
  });
});
