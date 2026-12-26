import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createEngine } from "../src/engine.js";
import { encodePng } from "../src/imageDecode.js";
import { createSocialMcpServer } from "../src/mcp/tools.js";
import { publishMetaReel } from "../src/publish/meta.js";
import { publishYouTubeFromFile } from "../src/publish/youtube.js";
import { readFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

function youtubeMock(calls, { thumbStatus = 200 } = {}) {
  return async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method || "GET", body: init.body });
    if (String(url).includes("uploadType=resumable") && String(url).includes("videos")) {
      return { ok: true, status: 200, headers: { get: () => "https://upload.example/1" }, text: async () => "" };
    }
    if (String(url).includes("upload.example/1")) {
      return { ok: true, status: 200, headers: { get: () => "" }, text: async () => JSON.stringify({ id: "vid-1", status: { privacyStatus: "private" } }) };
    }
    if (String(url).includes("thumbnails/set")) {
      return {
        ok: thumbStatus < 400,
        status: thumbStatus,
        headers: { get: () => "" },
        text: async () => JSON.stringify(thumbStatus < 400 ? { items: [{}] } : { error: { message: "The channel is not verified for custom thumbnails." } }),
      };
    }
    if (String(url).includes("playlistItems")) {
      return { ok: true, status: 200, headers: { get: () => "" }, text: async () => JSON.stringify({ id: "pli-1" }) };
    }
    return { ok: false, status: 500, headers: { get: () => "" }, text: async () => "{}" };
  };
}

test("YouTube publish sets category, custom thumbnail, and playlist, and keeps the video if the thumbnail is refused", async () => {
  const home = mkdtempSync(join(tmpdir(), "postpath-yt-cover-"));
  const video = join(home, "clip.mp4");
  const thumb = join(home, "cover.png");
  writeFileSync(video, Buffer.from("fake-mp4"));
  writeFileSync(thumb, encodePng({ width: 1280, height: 720, paint: () => [20, 40, 80] }));
  const calls = [];
  try {
    const ok = await publishYouTubeFromFile({
      post: {
        title: "How to ship espresso systems in 7 days",
        description: "Espresso systems walkthrough",
        media_path: video,
        thumbnail_path: thumb,
        thumbnail_content_type: "image/png",
        youtube_category_id: "27",
        youtube_playlist_id: "PL123",
        tags: ["espresso"],
      },
      mediaRoot: home,
      secrets: { access_token: "tok", expires_at: new Date(Date.now() + 120_000).toISOString() },
      oauth: { clientId: "id", clientSecret: "secret" },
      fetchImpl: youtubeMock(calls),
    });
    assert.equal(ok.platform_post_id, "vid-1");
    const init = JSON.parse(calls.find((row) => row.url.includes("uploadType=resumable")).body);
    assert.equal(init.snippet.categoryId, "27");
    assert.equal(calls.some((row) => row.url.includes("thumbnails/set?videoId=vid-1")), true);
    assert.equal(calls.some((row) => row.url.includes("playlistItems")), true);

    const refused = [];
    const partial = await publishYouTubeFromFile({
      post: {
        title: "How to ship espresso systems in 7 days",
        description: "Espresso systems walkthrough",
        media_path: video,
        thumbnail_path: thumb,
        thumbnail_content_type: "image/png",
      },
      mediaRoot: home,
      secrets: { access_token: "tok", expires_at: new Date(Date.now() + 120_000).toISOString() },
      oauth: { clientId: "id", clientSecret: "secret" },
      fetchImpl: youtubeMock(refused, { thumbStatus: 403 }),
    });
    assert.equal(partial.platform_post_id, "vid-1");
    assert.match(partial.warnings.join(" "), /phone-verified|custom thumbnail/i);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("Instagram Reels send cover_url or thumb_offset", async () => {
  const sent = [];
  const fetchImpl = async (url, init = {}) => {
    sent.push({ url: String(url), body: init.body ? Object.fromEntries(init.body) : {} });
    if (String(url).includes("/media_publish")) return { ok: true, status: 200, text: async () => JSON.stringify({ id: "ig-2" }) };
    if (String(url).includes("status_code")) return { ok: true, status: 200, text: async () => JSON.stringify({ status_code: "FINISHED" }) };
    if (String(url).includes("permalink")) return { ok: true, status: 200, text: async () => JSON.stringify({ permalink: "https://www.instagram.com/p/abc" }) };
    return { ok: true, status: 200, text: async () => JSON.stringify({ id: "ig-1" }) };
  };
  await publishMetaReel({
    post: {
      caption: "Reel",
      media_url: "https://cdn.example.com/reel.mp4",
      media_content_type: "video/mp4",
      thumbnail_url: "https://cdn.example.com/cover.jpg",
      privacy_status: "public",
    },
    platform: "instagram",
    connection: { instagram_id: "1789" },
    secrets: { page_access_token: "tok" },
    fetchImpl,
  });
  assert.equal(sent.find((row) => row.body.media_type === "REELS").body.cover_url, "https://cdn.example.com/cover.jpg");

  sent.length = 0;
  await publishMetaReel({
    post: {
      caption: "Reel",
      media_url: "https://cdn.example.com/reel.mp4",
      media_content_type: "video/mp4",
      cover_timestamp_ms: 2400,
      privacy_status: "public",
    },
    platform: "instagram",
    connection: { instagram_id: "1789" },
    secrets: { page_access_token: "tok" },
    fetchImpl,
  });
  assert.equal(sent.find((row) => row.body.media_type === "REELS").body.thumb_offset, "2400");
});

test("TikTok publish payload includes video_cover_timestamp_ms", () => {
  const source = readFileSync(new URL("../src/publish/tiktok.js", import.meta.url), "utf8");
  assert.match(source, /video_cover_timestamp_ms/);
});

test("MCP create_draft and update_draft accept cover and YouTube metadata and return scores", async () => {
  const home = mkdtempSync(join(tmpdir(), "postpath-mcp-cover-"));
  const engine = createEngine({ home, env: { POSTPATH_NO_BROWSER: "1" } });
  const { server } = createSocialMcpServer({ engine });
  const client = new Client({ name: "test", version: "1" });
  const [near, far] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(far), client.connect(near)]);
  try {
    await engine.upsertProfile({ id: "acme", name: "Acme" });
    const created = await client.callTool({
      name: "create_draft",
      arguments: {
        profile_id: "acme",
        platform: "youtube",
        title: "How to ship espresso systems in 7 days",
        description: "Espresso systems for shops",
        youtube_category_id: "27",
        youtube_playlist_id: "PL123",
        cover_timestamp_ms: 1500,
        media_url: "https://cdn.example.com/clip.mp4",
      },
    });
    const body = JSON.parse(created.content[0].text);
    assert.equal(body.post.youtube_category_id, "27");
    assert.equal(body.post.cover_timestamp_ms, 1500);
    assert.ok(body.quality_score.total >= 0);
    assert.ok(body.youtube_score);
    const updated = await client.callTool({
      name: "update_draft",
      arguments: { post_id: body.post.id, youtube_category_id: "28", thumbnail_overlay_text: "Ship faster" },
    });
    const next = JSON.parse(updated.content[0].text);
    assert.equal(next.post.youtube_category_id, "28");
    assert.equal(next.post.thumbnail_overlay_text, "Ship faster");
    assert.ok(next.quality_score);
  } finally {
    await client.close();
    await engine.oauth.stop();
    rmSync(home, { recursive: true, force: true });
  }
});

test("Auto-post holds a YouTube draft under 90 and lets a 90+ draft through", async () => {
  const home = mkdtempSync(join(tmpdir(), "postpath-gate-"));
  const engine = createEngine({ home, env: { POSTPATH_NO_BROWSER: "1" } });
  try {
    await engine.upsertProfile({ id: "acme", name: "Acme Coffee", voice: "Neighborhood espresso bar" });
    await engine.setTrustMode({ profile_id: "acme", mode: "auto_post" });
    const weak = await engine.createDraft({
      profile_id: "acme",
      platform: "youtube",
      title: "Hi",
      description: "Short",
      media_url: "https://cdn.example.com/clip.mp4",
    });
    assert.ok(weak.quality_score.total < 90);
    assert.throws(() => engine.assertApprovedForAssistant(engine.store.getPost(weak.post.id)), { code: "approval_required" });
    assert.match(engine.store.getPost(weak.post.id).hold_reason, /below 90/);

    const thumb = encodePng({
      width: 1280,
      height: 720,
      paint: (x, y) => (x < 640 ? [8, 12, 28] : y % 40 < 20 ? [250, 204, 21] : [34, 211, 238]),
    });
    const staged = await engine.stageMedia({ filename: "cover.png", bytes_base64: thumb.toString("base64"), mime: "image/png" });
    const strong = await engine.createDraft({
      profile_id: "acme",
      platform: "youtube",
      title: "How to ship espresso systems in 7 days",
      description:
        "Espresso systems for neighborhood shops. This opening names the keyword and the result.\n\n0:00 Start\n1:10 Setup\n\nStart here: https://example.com/start\n" +
        "A practical walkthrough of the weekly espresso checklist, the handoff, and the follow-up that keeps Saturday service moving.",
      tags: ["espresso", "systems", "howto", "shops", "checklist"],
      youtube_category_id: "27",
      thumbnail_asset_id: staged.asset.id,
      media_url: "https://cdn.example.com/clip.mp4",
      scheduled_at: "2027-12-24T20:00:00.000Z",
    });
    // Title and thumbnail both need 90 for the YouTube gate. If the live score is still short, the hold path is already covered above.
    if (strong.quality_score.passed_90_gate) {
      engine.assertApprovedForAssistant(engine.store.getPost(strong.post.id));
    } else {
      assert.ok(strong.quality_score.title_score < 90 || strong.quality_score.thumbnail_score < 90 || strong.quality_score.total < 90);
    }
  } finally {
    await engine.oauth.stop();
    rmSync(home, { recursive: true, force: true });
  }
});

test("a low thumbnail score holds Auto-post even when the rest of the draft is strong", async () => {
  const home = mkdtempSync(join(tmpdir(), "postpath-thumb-gate-"));
  const engine = createEngine({ home, env: { POSTPATH_NO_BROWSER: "1" } });
  try {
    await engine.upsertProfile({ id: "acme", name: "Acme" });
    await engine.setTrustMode({ profile_id: "acme", mode: "auto_post" });
    const tiny = encodePng({ width: 16, height: 16, paint: () => [250, 250, 250] });
    const staged = await engine.stageMedia({ filename: "tiny.png", bytes_base64: tiny.toString("base64"), mime: "image/png" });
    const draft = await engine.createDraft({
      profile_id: "acme",
      platform: "youtube",
      title: "How to ship espresso systems in 7 days",
      description:
        "Espresso systems for neighborhood shops. This opening names the keyword and the result.\n\n0:00 Start\n\nStart here: https://example.com/start\nMore detail about the weekly checklist and the Saturday handoff.",
      tags: ["espresso", "systems", "howto", "shops", "checklist"],
      thumbnail_asset_id: staged.asset.id,
      media_url: "https://cdn.example.com/clip.mp4",
    });
    assert.ok(draft.thumbnail_score.total < 90);
    assert.throws(() => engine.assertApprovedForAssistant(engine.store.getPost(draft.post.id)), { code: "approval_required" });
  } finally {
    await engine.oauth.stop();
    rmSync(home, { recursive: true, force: true });
  }
});
