import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createConnection } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createDeskServer } from "../src/desk/server.js";
import { streamUploadToFile } from "../src/desk/liveRoutes.js";
import { createEngine } from "../src/engine.js";
import { createSocialMcpServer } from "../src/mcp/tools.js";
import {
  FFMPEG_MISSING_MESSAGE,
  SWING_TRADE_PROS_PRESET_NAME,
  assertRtmpUrl,
  assertStreamKey,
  buildFfmpegTeeCommand,
  createLiveStudio,
  killLiveProcess,
  maskStreamKey,
} from "../src/liveStudio.js";

function tempHome() {
  return mkdtempSync(join(tmpdir(), "postpath-live-"));
}

function mockSpawn() {
  const calls = [];
  const spawnImpl = (bin, args) => {
    calls.push({ bin, args });
    const proc = new EventEmitter();
    proc.stdin = { write() { return true; }, end() {} };
    proc.stderr = new EventEmitter();
    proc.stdout = new EventEmitter();
    proc.killed = false;
    proc.kill = () => {
      proc.killed = true;
      proc.emit("exit", 0);
    };
    return proc;
  };
  return { calls, spawnImpl };
}

function studioFor(engine, extra = {}) {
  return createLiveStudio({
    store: engine.store,
    engine,
    env: { POSTPATH_NO_BROWSER: "1" },
    tenantId: engine.tenantId,
    ffmpegProbe: extra.ffmpegProbe || (() => ({ available: true, bin: "ffmpeg", version: "FFmpeg ready" })),
    spawnImpl: extra.spawnImpl || mockSpawn().spawnImpl,
  });
}

test("stream keys are encrypted at rest and only the last four characters are returned", () => {
  const home = tempHome();
  const engine = createEngine({ home, env: { POSTPATH_NO_BROWSER: "1" } });
  try {
    engine.upsertProfile({ id: "acme", name: "Acme Coffee" });
    const studio = engine.liveStudio;
    const saved = studio.upsertDestination({
      brand_id: "acme",
      platform: "youtube",
      label: "YouTube Live",
      rtmp_url: "rtmps://a.rtmp.youtube.com/live2",
      stream_key: "super-secret-stream-key-9876",
    });
    assert.equal(saved.stream_key_masked, "••••9876");
    assert.equal(saved.stream_key, undefined);
    const listed = studio.listDestinations({ brand_id: "acme" });
    assert.equal(listed[0].stream_key_masked.endsWith("9876"), true);
    assert.equal(JSON.stringify(listed).includes("super-secret-stream-key-9876"), false);
    const row = engine.store.sqlite.prepare("SELECT encrypted_stream_key, rtmp_url FROM live_destinations WHERE id = ?").get(saved.id);
    assert.equal(row.encrypted_stream_key.includes("super-secret-stream-key-9876"), false);
    assert.match(row.encrypted_stream_key, /^smcp_enc_v1\./);
    assert.equal(maskStreamKey("abcd1234").endsWith("1234"), true);
  } finally {
    engine.store.close();
    rmSync(home, { recursive: true, force: true });
  }
});

test("RTMP URL validation rejects injection and non-RTMP protocols", () => {
  assert.equal(assertRtmpUrl("rtmp://live.example.com/app"), "rtmp://live.example.com/app");
  assert.equal(assertRtmpUrl("rtmps://live.example.com:443/rtmp"), "rtmps://live.example.com:443/rtmp");
  for (const bad of [
    "https://evil.example/live",
    "file:///etc/passwd",
    "rtmp://live.example.com/app; rm -rf /",
    "rtmp://live.example.com/app && reboot",
    "rtmp://user:pass@live.example.com/app",
    "concat:rtmp://x",
    "rtmp://live.example.com/app\n-i /etc/passwd",
  ]) {
    assert.throws(() => assertRtmpUrl(bad), /RTMP|valid|shell|host/i);
  }
  assert.throws(() => assertStreamKey("abc def"), /shell|spaces/i);
  assert.throws(() => assertStreamKey("key;drop"), /shell/i);
});

test("default FFmpeg command uses stream copy and does not invoke libx264", () => {
  const args = buildFfmpegTeeCommand({
    destinations: [
      { rtmp_url: "rtmp://a.example.com/live", stream_key: "youtube-key-1111" },
      { rtmp_url: "rtmps://b.example.com/live", stream_key: "facebook-key-2222" },
    ],
    recordingPath: "/tmp/postpath-live/broadcast.mp4",
  });
  assert.equal(args.includes("-c"), true);
  assert.equal(args.includes("copy"), true);
  assert.equal(args.includes("libx264"), false);
  assert.equal(args.includes("veryfast"), false);
  assert.equal(args.includes("mp4"), true);
  assert.equal(args.includes("tee"), false);
  assert.equal(args.includes("h264_mp4toannexb"), true);
  assert.equal(args.includes("-tag:v"), true);
  assert.equal(args.includes("0"), true);
  assert.equal(args.includes("flv"), true);
  assert.equal(args.includes("rtmp://a.example.com/live/youtube-key-1111"), true);
  assert.equal(args.includes("rtmps://b.example.com/live/facebook-key-2222"), true);
  assert.equal(args.includes("/tmp/postpath-live/broadcast.mp4"), true);
  const recordingAt = args.lastIndexOf("/tmp/postpath-live/broadcast.mp4");
  assert.equal(args[recordingAt - 1], "mp4");
  assert.equal(args.slice(0, recordingAt).includes("h264_mp4toannexb"), true);
  assert.throws(
    () => buildFfmpegTeeCommand({ destinations: [{ rtmp_url: "http://evil", stream_key: "abcd" }] }),
    /RTMP|unsafe|rtmp/i,
  );
  assert.throws(
    () => buildFfmpegTeeCommand({ inputFormat: "webm", destinations: [{ rtmp_url: "rtmp://a.example.com/live", stream_key: "abcd" }] }),
    /Chrome or Edge/,
  );
  assert.throws(
    () =>
      buildFfmpegTeeCommand({
        destinations: [1, 2, 3, 4, 5].map((n) => ({ rtmp_url: "rtmp://a.example.com/live", stream_key: `key-${n}xxx` })),
      }),
    /at most 4/,
  );
});

test("broadcast lifecycle moves draft to live to ended and records health", async () => {
  const home = tempHome();
  const engine = createEngine({ home, env: { POSTPATH_NO_BROWSER: "1" } });
  const { spawnImpl, calls } = mockSpawn();
  try {
    engine.upsertProfile({ id: "acme", name: "Acme Coffee" });
    const studio = studioFor(engine, { spawnImpl });
    studio.upsertDestination({
      brand_id: "acme",
      platform: "custom_rtmp",
      label: "Backup",
      rtmp_url: "rtmp://127.0.0.1/live",
      stream_key: "local-key-1234",
    });
    const draft = studio.createBroadcast({ brand_id: "acme", title: "Friday Live" });
    assert.equal(draft.status, "draft");
    const live = studio.startBroadcast(draft.id, { rights_confirmed: true });
    assert.equal(live.status, "live");
    assert.equal(calls.length, 1);
    assert.equal(calls[0].bin, "ffmpeg");
    studio.writeChunk(draft.id, Buffer.alloc(2048, 7));
    const health = studio.healthOf(draft.id);
    assert.equal(health.status, "live");
    assert.equal(health.bytes_in, 2048);
    assert.equal(health.destinations[0].status, "connected");
    const ended = await studio.endBroadcast(draft.id, { queue_clips: false });
    assert.equal(ended.status, "ended");
    assert.ok(ended.duration_sec >= 0);
    assert.equal(studio.healthOf(draft.id).status, "ended");
  } finally {
    engine.liveStudio.shutdown();
    engine.store.close();
    rmSync(home, { recursive: true, force: true });
  }
});

test("missing FFmpeg degrades with a clear install message", () => {
  const home = tempHome();
  const engine = createEngine({ home, env: { POSTPATH_NO_BROWSER: "1" } });
  try {
    engine.upsertProfile({ id: "acme", name: "Acme Coffee" });
    const studio = studioFor(engine, {
      ffmpegProbe: () => ({ available: false, bin: "ffmpeg", version: "", message: FFMPEG_MISSING_MESSAGE }),
    });
    const draft = studio.createBroadcast({ brand_id: "acme", title: "No encoder" });
    const live = studio.startBroadcast(draft.id, { rights_confirmed: true });
    assert.equal(live.status, "error");
    assert.equal(live.ffmpeg.available, false);
    assert.match(live.health.last_error || live.ffmpeg.message, /FFmpeg is not installed/);
    assert.equal(studio.ffmpegStatus().message, FFMPEG_MISSING_MESSAGE);
  } finally {
    engine.store.close();
    rmSync(home, { recursive: true, force: true });
  }
});

test("ending a broadcast creates Approval Queue review drafts and holds TikTok in inbox", async () => {
  const home = tempHome();
  const engine = createEngine({ home, env: { POSTPATH_NO_BROWSER: "1", POSTPATH_TIKTOK_CLIENT_KEY: "k", POSTPATH_TIKTOK_CLIENT_SECRET: "s", POSTPATH_TIKTOK_REDIRECT_URI: "http://127.0.0.1:47831/connect/tiktok/callback" } });
  try {
    engine.upsertProfile({ id: "acme", name: "Acme Coffee" });
    engine.store.saveConnection(
      { profile_id: "acme", platform: "youtube", channel_id: "chan", status: "connected", title: "Acme" },
      { access_token: "tok" },
    );
    engine.store.saveConnection(
      { profile_id: "acme", platform: "facebook", page_id: "page", status: "connected", title: "Acme" },
      { access_token: "tok" },
    );
    const studio = studioFor(engine);
    const draft = studio.createBroadcast({ brand_id: "acme", title: "Sunday Live", description: "Market notes" });
    studio.startBroadcast(draft.id, { rights_confirmed: true });
    const ended = await studio.endBroadcast(draft.id, {});
    assert.ok(ended.clip_draft_ids.length >= 2);
    const posts = ended.clip_draft_ids.map((id) => engine.store.getPost(id));
    assert.equal(posts.every((post) => post.status === "draft"), true);
    assert.equal(posts.every((post) => post.approval == null), true);
    assert.equal(posts.some((post) => /replay/i.test(post.title)), true);
    assert.equal(posts.some((post) => /highlight/i.test(post.title)), true);
    assert.equal(posts.every((post) => post.quality_score), true);
  } finally {
    engine.liveStudio.shutdown();
    engine.store.close();
    rmSync(home, { recursive: true, force: true });
  }
});

test("swing-trade-pros preset seeds once and never overwrites later edits", () => {
  const home = tempHome();
  const engine = createEngine({ home, env: { POSTPATH_NO_BROWSER: "1" } });
  try {
    engine.upsertProfile({ id: "swing-trade-pros", name: "Swing Trade Pros" });
    engine.upsertProfile({ id: "acme", name: "Acme Coffee" });
    const studio = engine.liveStudio;
    const first = studio.listPresets({ brand_id: "swing-trade-pros" });
    assert.equal(first.length, 1);
    assert.equal(first[0].name, SWING_TRADE_PROS_PRESET_NAME);
    assert.equal(first[0].layout, "pip");
    assert.equal(first[0].pip_corner, "br");
    assert.equal(first[0].lower_third_title, "Professor Node");
    assert.match(first[0].ticker_text, /not financial advice/);
    const edited = studio.upsertPreset({
      id: first[0].id,
      brand_id: "swing-trade-pros",
      name: "Edited Sunday show",
      layout: "side",
      pip_corner: "tl",
      lower_third_title: "Host",
    });
    const again = studio.listPresets({ brand_id: "swing-trade-pros" });
    assert.equal(again.length, 1);
    assert.equal(again[0].name, "Edited Sunday show");
    assert.equal(again[0].layout, "side");
    const created = studio.upsertPreset({
      brand_id: "acme",
      name: "Acme weekly",
      layout: "webcam",
      lower_third_title: "Ada",
    });
    assert.equal(studio.listPresets({ brand_id: "acme" }).some((row) => row.id === created.id), true);
    studio.deletePreset(created.id);
    assert.equal(studio.listPresets({ brand_id: "acme" }).length, 0);
    const genericSeed = studio.seedBrandStudio(engine.store.getProfile("acme"));
    assert.equal(genericSeed.seeded, false);
    assert.equal(edited.pip_corner, "tl");
  } finally {
    engine.store.close();
    rmSync(home, { recursive: true, force: true });
  }
});

test("Live Studio page and destination API stay on the signed-in desk", async () => {
  const home = tempHome();
  const env = { SOCIAL_MCP_DESK_PORT: "0", POSTPATH_NO_BROWSER: "1", POSTPATH_LIVE_STUDIO_ENABLED: "1" };
  const engine = createEngine({ home, env });
  engine.upsertProfile({ id: "acme", name: "Acme Coffee" });
  const desk = createDeskServer({ engine, env, port: 0 });
  try {
    const { url } = await desk.start({ open: false });
    const page = await fetch(`${url}workspace/live`).then((res) => res.text());
    assert.match(page, /Live Studio/);
    assert.match(page, /PostPath/);
    assert.match(page, /Check mic and camera/);
    assert.match(page, /id="mic-meter"/);
    assert.match(page, /Corner Camera/);
    assert.match(page, /Stream Link/);
    assert.doesNotMatch(page, /<option value="x">X<\/option>/);
    assert.doesNotMatch(page, />X<\/option>/);
    assert.match(page, /Stream Quality/);
    assert.match(page, /Details/);
    assert.match(page, /Live Chat/);
    assert.match(page, /I have the rights to broadcast and record all audio, video, and screen content, and permission from everyone on screen/);
    assert.match(page, /id="rights-confirm"/);
    assert.match(page, /id="btn-go-live" disabled/);
    assert.match(page, /Clear chat/);
    assert.match(page, /Show live chat on the stream\. Viewer names, photos, and comments will be sent to every destination you enabled\./);
    assert.doesNotMatch(page, /id="ov-chat" checked/);
    assert.doesNotMatch(page, /\bkbps\b/);
    assert.doesNotMatch(page, /\bPiP\b/);
    assert.doesNotMatch(page, /\bRTMP\b/);
    assert.doesNotMatch(page, /\bFFmpeg\b/);
    assert.doesNotMatch(page, /\bOBS\b/);
    assert.doesNotMatch(page, /by 1stStep\.ai/);
    assert.doesNotMatch(page, /StreamYard watermark/i);
    const saved = await fetch(`${url}api/live/destinations`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        brand_id: "acme",
        platform: "youtube",
        label: "YouTube",
        rtmp_url: "rtmp://a.rtmp.youtube.com/live2",
        stream_key: "abcd-secret-5555",
      }),
    }).then((res) => res.json());
    assert.equal(saved.ok, true);
    assert.equal(saved.destination.stream_key_masked.endsWith("5555"), true);
    assert.equal(JSON.stringify(saved).includes("abcd-secret-5555"), false);
    const rejected = await fetch(`${url}api/live/destinations`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        brand_id: "acme",
        platform: "custom_rtmp",
        rtmp_url: "https://example.com/not-rtmp",
        stream_key: "abcd",
      }),
    });
    assert.equal(rejected.status, 400);
  } finally {
    await desk.stop();
    engine.store.close();
    rmSync(home, { recursive: true, force: true });
  }
});

test("YouTube Live cannot start without a signed-in browser Go Live click", () => {
  const home = tempHome();
  const engine = createEngine({ home, env: { POSTPATH_NO_BROWSER: "1" } });
  try {
    engine.upsertProfile({ id: "acme", name: "Acme Coffee" });
    const studio = studioFor(engine);
    studio.upsertDestination({
      brand_id: "acme",
      platform: "youtube",
      label: "YouTube Live",
      rtmp_url: "rtmp://a.rtmp.youtube.com/live2",
      stream_key: "youtube-key-4242",
    });
    const draft = studio.createBroadcast({ brand_id: "acme", title: "Sunday Live" });
    assert.throws(() => studio.startBroadcast(draft.id, { human_initiated: true }), /rights to broadcast/);
    assert.throws(() => studio.startBroadcast(draft.id, { rights_confirmed: true }), /signed-in person clicks Go Live/);
    const live = studio.startBroadcast(draft.id, { human_initiated: true, rights_confirmed: true });
    assert.equal(live.status, "live");
  } finally {
    engine.liveStudio.shutdown();
    engine.store.close();
    rmSync(home, { recursive: true, force: true });
  }
});

test("MCP Live Studio tools never expose or trigger YouTube", async () => {
  const home = tempHome();
  const engine = createEngine({ home, env: { POSTPATH_NO_BROWSER: "1" } });
  try {
    engine.upsertProfile({ id: "acme", name: "Acme Coffee" });
    engine.store.setTrustMode("acme", "full_auto_post");
    engine.store.saveConnection(
      { profile_id: "acme", platform: "youtube", channel_id: "chan", status: "connected", title: "Acme" },
      { access_token: "tok" },
    );
    engine.store.saveConnection(
      { profile_id: "acme", platform: "facebook", page_id: "page", status: "connected", title: "Acme" },
      { access_token: "tok" },
    );
    const studio = studioFor(engine);
    studio.upsertDestination({
      brand_id: "acme",
      platform: "youtube",
      label: "YouTube Live",
      rtmp_url: "rtmp://a.rtmp.youtube.com/live2",
      stream_key: "youtube-secret-1111",
    });
    studio.upsertDestination({
      brand_id: "acme",
      platform: "facebook",
      label: "Facebook Live",
      rtmp_url: "rtmps://live-api-s.facebook.com:443/rtmp",
      stream_key: "facebook-secret-2222",
    });
    const draft = studio.createBroadcast({ brand_id: "acme", title: "Sunday Live" });
    studio.startBroadcast(draft.id, { human_initiated: true, rights_confirmed: true, destination_ids: studio.listDestinations({ brand_id: "acme" }).map((row) => row.id) });
    const ended = await studio.endBroadcast(draft.id, {});
    const youtubeDrafts = ended.clip_draft_ids.map((id) => engine.store.getPost(id)).filter((post) => post.platform === "youtube");
    assert.ok(youtubeDrafts.length >= 1);
    assert.equal(youtubeDrafts.every((post) => post.status === "draft"), true);
    assert.equal(youtubeDrafts.every((post) => post.human_approval_required === true), true);
    assert.equal(youtubeDrafts.every((post) => post.approval == null), true);
    assert.equal(youtubeDrafts.every((post) => !post.scheduled_at), true);
    assert.equal(engine.listPendingApprovals().items.some((item) => youtubeDrafts.some((post) => post.id === item.id)), true);

    const { server } = createSocialMcpServer({ engine, env: { POSTPATH_NO_BROWSER: "1", POSTPATH_LIVE_STUDIO_ENABLED: "1" } });
    const client = new Client({ name: "test", version: "1" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(a), client.connect(b)]);
    try {
      const { tools } = await client.listTools();
      const names = tools.map((tool) => tool.name);
      assert.equal(names.includes("list_live_destinations"), true);
      assert.equal(names.includes("get_live_broadcast_status"), true);
      assert.equal(names.includes("create_live_broadcast_clips"), true);
      assert.equal(names.some((name) => /start_live|end_live|go_live|create_live_broadcast$/.test(name)), false);

      const listed = await client.callTool({ name: "list_live_destinations", arguments: { brand_id: "acme" } });
      const listedText = listed.content[0].text;
      assert.match(listedText, /facebook/i);
      assert.doesNotMatch(listedText, /youtube/i);
      assert.doesNotMatch(listedText, /youtube-secret-1111/);

      const status = await client.callTool({ name: "get_live_broadcast_status", arguments: { broadcast_id: draft.id } });
      const statusText = status.content[0].text;
      assert.doesNotMatch(statusText, /youtube/i);
      assert.doesNotMatch(statusText, /youtube-secret-1111/);
      const statusBody = JSON.parse(statusText);
      const leakedYoutubeIds = (statusBody.broadcast?.clip_draft_ids || []).filter((id) => youtubeDrafts.some((post) => post.id === id));
      assert.deepEqual(leakedYoutubeIds, []);

      const clips = await client.callTool({ name: "create_live_broadcast_clips", arguments: { broadcast_id: draft.id } });
      const clipsText = clips.content[0].text;
      assert.doesNotMatch(clipsText, /"platform": "youtube"/);
      const created = JSON.parse(clipsText);
      const mcpDrafts = (created.drafts || created.draft_ids?.map((id) => engine.store.getPost(id)) || []).filter(Boolean);
      assert.equal(mcpDrafts.some((post) => post.platform === "youtube"), false);

      const blocked = await client.callTool({ name: "publish_post", arguments: { post_id: youtubeDrafts[0].id } });
      assert.equal(blocked.isError, true);
      assert.match(blocked.content[0].text, /approval|YouTube is only available in the PostPath website/i);
      assert.equal(engine.store.getPost(youtubeDrafts[0].id).status, "draft");
    } finally {
      await client.close();
      await server.close();
    }
  } finally {
    engine.liveStudio.shutdown();
    engine.store.close();
    rmSync(home, { recursive: true, force: true });
  }
});

test("a failed live destination marks the broadcast as not sending", () => {
  const home = tempHome();
  const engine = createEngine({ home, env: { POSTPATH_NO_BROWSER: "1" } });
  let proc;
  try {
    engine.upsertProfile({ id: "acme", name: "Acme Coffee" });
    const studio = studioFor(engine, {
      spawnImpl: () => {
        proc = new EventEmitter();
        proc.stdin = { write() { return true; }, end() {} };
        proc.stderr = new EventEmitter();
        proc.kill = () => {
          proc.exitCode = 0;
          proc.emit("exit", 0);
        };
        return proc;
      },
    });
    studio.upsertDestination({
      brand_id: "acme",
      platform: "facebook",
      label: "Facebook Live",
      rtmp_url: "rtmps://live-api-s.facebook.com:443/rtmp",
      stream_key: "facebook-secret-2222",
    });
    const draft = studio.createBroadcast({ brand_id: "acme", title: "Friday Live" });
    const live = studio.startBroadcast(draft.id, { rights_confirmed: true });
    assert.equal(live.status, "live");
    proc.stderr.emit("data", "rtmps://live-api-s.facebook.com:443/rtmp: Connection refused");
    const health = studio.healthOf(draft.id);
    assert.equal(health.status, "error");
    assert.equal(health.destinations[0].status, "error");
    assert.equal(studio.getBroadcast(draft.id).status, "error");
  } finally {
    engine.liveStudio.shutdown();
    engine.store.close();
    rmSync(home, { recursive: true, force: true });
  }
});

test("unauthenticated Live Studio WebSocket upgrades are rejected when an owner PIN is set", async () => {
  const home = tempHome();
  const env = { SOCIAL_MCP_DESK_PORT: "0", POSTPATH_NO_BROWSER: "1", POSTPATH_OWNER_PIN: "desk-pin-47973", POSTPATH_LIVE_STUDIO_ENABLED: "1" };
  const engine = createEngine({ home, env });
  const desk = createDeskServer({ engine, env, port: 0 });
  try {
    await desk.start({ open: false });
    const denied = await fetch(`http://127.0.0.1:${desk.port}/api/live/studio`);
    assert.equal(denied.status, 401);
    const response = await new Promise((resolve, reject) => {
      const socket = createConnection({ host: "127.0.0.1", port: desk.port }, () => {
        socket.write([
          "GET /api/live/broadcasts/broadcast1/ingest HTTP/1.1",
          `Host: 127.0.0.1:${desk.port}`,
          "Upgrade: websocket",
          "Connection: Upgrade",
          `Sec-WebSocket-Key: ${randomBytes(16).toString("base64")}`,
          "Sec-WebSocket-Version: 13",
          "",
          "",
        ].join("\r\n"));
      });
      let body = "";
      socket.setEncoding("utf8");
      socket.on("data", (chunk) => { body += chunk; });
      socket.on("close", () => resolve(body));
      socket.on("error", reject);
      setTimeout(() => {
        socket.destroy();
        resolve(body);
      }, 2000);
    });
    assert.match(response, /^HTTP\/1\.1 401 Unauthorized/);
    assert.doesNotMatch(response, /101 Switching Protocols/);
  } finally {
    await desk.stop();
    engine.store.close();
    rmSync(home, { recursive: true, force: true });
  }
});

test("live recording uploads stream to disk and reject oversized bodies", async () => {
  const home = tempHome();
  const dest = join(home, "live", "clip.mp4");
  try {
    const saved = await streamUploadToFile(Readable.from([Buffer.from("abcd"), Buffer.from("efgh")]), dest, 16);
    assert.equal(saved.size, 8);
    await assert.rejects(
      () => streamUploadToFile(Readable.from([Buffer.alloc(12), Buffer.alloc(12)]), join(home, "live", "big.mp4"), 16),
      (error) => error.statusCode === 413,
    );
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("a stuck live relay is killed with SIGKILL after SIGTERM", async () => {
  const signals = [];
  const proc = new EventEmitter();
  proc.exitCode = null;
  proc.signalCode = null;
  proc.stdin = { end() {} };
  proc.kill = (signal) => {
    signals.push(signal);
  };
  killLiveProcess(proc);
  assert.deepEqual(signals, ["SIGTERM"]);
  await new Promise((resolve) => setTimeout(resolve, 3100));
  assert.deepEqual(signals, ["SIGTERM", "SIGKILL"]);
});

test("custom stream destinations stay owner-only and chat can be cleared", async () => {
  const home = tempHome();
  const engine = createEngine({ home, env: { POSTPATH_NO_BROWSER: "1" } });
  try {
    engine.upsertProfile({ id: "acme", name: "Acme Coffee" });
    const studio = studioFor(engine);
    assert.throws(
      () => studio.upsertDestination({
        brand_id: "acme",
        platform: "custom_rtmp",
        label: "Backup",
        rtmp_url: "rtmp://127.0.0.1/live",
        stream_key: "local-key-1234",
        actor_role: "editor",
      }),
      /workspace owner/,
    );
    const saved = studio.upsertDestination({
      brand_id: "acme",
      platform: "custom_rtmp",
      label: "Backup",
      rtmp_url: "rtmp://127.0.0.1/live",
      stream_key: "local-key-1234",
      actor_role: "owner",
    });
    assert.equal(saved.platform, "custom_rtmp");
    const draft = studio.createBroadcast({ brand_id: "acme", title: "Rights check" });
    assert.throws(() => studio.startBroadcast(draft.id, { destination_ids: [saved.id] }), /rights to broadcast/);
    assert.throws(
      () => studio.startBroadcast(draft.id, { rights_confirmed: true, destination_ids: [saved.id], actor_role: "editor" }),
      /workspace owner/,
    );
    studio.startBroadcast(draft.id, { rights_confirmed: true, destination_ids: [saved.id], actor_role: "owner" });
    studio.addSimulatedComment(draft.id, { author: "Ada", text: "Hello studio" });
    assert.equal((await studio.listChat(draft.id)).comments.length, 1);
    studio.clearChat(draft.id);
    assert.equal((await studio.listChat(draft.id)).comments.length, 0);
  } finally {
    engine.liveStudio.shutdown();
    engine.store.close();
    rmSync(home, { recursive: true, force: true });
  }
});

