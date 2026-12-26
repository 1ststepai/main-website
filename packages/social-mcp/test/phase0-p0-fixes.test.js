import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createDeskServer } from "../src/desk/server.js";
import { createEngine } from "../src/engine.js";
import { inspectMediaFile } from "../src/mediaInspect.js";
import { workspacePage } from "../src/pages.js";
import {
  LIVE_PLATFORMS_RTMP,
  createLiveStudio,
  guardLiveProcessStreams,
  liveStudioEnabled,
} from "../src/liveStudio.js";
import { weeklyGoalsCardHtml, computeWeeklyGoals } from "../src/weeklyGoals.js";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");

function tempHome(prefix) {
  return mkdtempSync(join(tmpdir(), prefix));
}

function ffmpegAvailable() {
  try {
    execFileSync("ffmpeg", ["-version"], { stdio: "ignore", timeout: 4000 });
    return true;
  } catch {
    return false;
  }
}

const HAS_FFMPEG = ffmpegAvailable();

test("Live Studio stays off unless POSTPATH_LIVE_STUDIO_ENABLED is true or 1", () => {
  assert.equal(liveStudioEnabled({}), false);
  assert.equal(liveStudioEnabled({ POSTPATH_LIVE_STUDIO_ENABLED: "" }), false);
  assert.equal(liveStudioEnabled({ POSTPATH_LIVE_STUDIO_ENABLED: "false" }), false);
  assert.equal(liveStudioEnabled({ POSTPATH_LIVE_STUDIO_ENABLED: "true" }), true);
  assert.equal(liveStudioEnabled({ POSTPATH_LIVE_STUDIO_ENABLED: "1" }), true);
});

test("Live Studio routes return coming soon while the flag is off", async () => {
  const home = tempHome("postpath-live-off-");
  const env = { SOCIAL_MCP_DESK_PORT: "0", POSTPATH_NO_BROWSER: "1" };
  const engine = createEngine({ home, env });
  const desk = createDeskServer({ engine, env, port: 0 });
  try {
    engine.upsertProfile({ id: "acme", name: "Acme Coffee" });
    const { url } = await desk.start({ open: false });
    const page = await fetch(`${url}workspace/live`);
    assert.equal(page.status, 503);
    assert.match(await page.text(), /Live Studio is coming soon/);
    const liveAlias = await fetch(`${url}live`);
    assert.equal(liveAlias.status, 503);
    const api = await fetch(`${url}api/live/studio`);
    assert.equal(api.status, 503);
    assert.equal((await api.json()).message, "Live Studio is coming soon.");
    const html = await fetch(`${url}owner`).then((res) => res.text());
    assert.doesNotMatch(html, /href="\/workspace\/live"/);
    assert.doesNotMatch(html, /Live Studio/);
  } finally {
    await desk.stop();
    engine.store.close();
    rmSync(home, { recursive: true, force: true });
  }
});

test("X is gone from Live Studio destinations", () => {
  assert.equal(LIVE_PLATFORMS_RTMP.includes("x"), false);
  const home = tempHome("postpath-live-x-");
  const engine = createEngine({ home, env: { POSTPATH_NO_BROWSER: "1" } });
  try {
    engine.upsertProfile({ id: "acme", name: "Acme Coffee" });
    const studio = createLiveStudio({
      store: engine.store,
      engine,
      env: { POSTPATH_NO_BROWSER: "1" },
      ffmpegProbe: () => ({ available: true, bin: "ffmpeg", version: "FFmpeg ready" }),
      spawnImpl: () => {
        const proc = new EventEmitter();
        proc.stdin = { write() { return true; }, end() {} };
        proc.stderr = new EventEmitter();
        proc.stdout = new EventEmitter();
        proc.kill = () => {};
        return proc;
      },
    });
    assert.throws(
      () => studio.upsertDestination({
        brand_id: "acme",
        platform: "x",
        label: "X Live",
        rtmp_url: "rtmp://127.0.0.1/live",
        stream_key: "xxxx-secret",
      }),
      /YouTube, Facebook, LinkedIn, or Custom RTMP/,
    );
  } finally {
    engine.liveStudio.shutdown();
    engine.store.close();
    rmSync(home, { recursive: true, force: true });
  }
});

test("a closed live relay stream cannot crash the Node process", async () => {
  const errors = [];
  const proc = new EventEmitter();
  proc.stdin = new EventEmitter();
  proc.stdout = new EventEmitter();
  proc.stderr = new EventEmitter();
  guardLiveProcessStreams(proc, (error) => errors.push(error.code));
  proc.stdin.emit("error", Object.assign(new Error("write EPIPE"), { code: "EPIPE" }));
  proc.stdout.emit("error", Object.assign(new Error("destroyed"), { code: "ERR_STREAM_DESTROYED" }));
  proc.emit("error", Object.assign(new Error("spawn failed"), { code: "ENOENT" }));
  assert.deepEqual(errors, ["EPIPE", "ERR_STREAM_DESTROYED", "ENOENT"]);

  const child = spawn(process.execPath, ["-e", "process.stdin.resume(); setTimeout(() => process.exit(0), 200);"], {
    stdio: ["pipe", "pipe", "pipe"],
  });
  const childErrors = [];
  guardLiveProcessStreams(child, (error) => childErrors.push(error.code || error.message));
  child.stdin.destroy();
  try {
    child.stdin.write(Buffer.from("late-bytes"));
  } catch (error) {
    childErrors.push(error.code || error.message);
  }
  const code = await new Promise((resolve) => child.once("exit", resolve));
  assert.equal(code, 0);
});

test("Live Studio SIGTERM handler never exits ahead of the desk drain", () => {
  const live = readFileSync(join(root, "src/liveStudio.js"), "utf8");
  const bin = readFileSync(join(root, "bin/social-mcp.js"), "utf8");
  const desk = readFileSync(join(root, "src/desk/server.js"), "utf8");
  assert.match(live, /function onLiveRelaySignal\(\) \{\n  \/\/ Kill leftover FFmpeg relays/);
  assert.doesNotMatch(live, /function onLiveRelaySignal[\s\S]*process\.exit/);
  assert.match(bin, /await desk\.stop\(\{ closeStore: true \}\)/);
  assert.match(desk, /server\.closeIdleConnections\?\.\(\)/);
  assert.match(desk, /server\.closeAllConnections\?\.\(\)/);
});

test("shutdown waits for an in-flight publish and does not hang on keep-alive sockets", async () => {
  const home = tempHome("postpath-sigterm-");
  let release;
  const blocked = new Promise((resolve) => {
    release = resolve;
  });
  let started;
  const publishing = new Promise((resolve) => {
    started = resolve;
  });
  const fetchImpl = async (url, init = {}) => {
    if (String(url).includes("graph.facebook.com") && init.method === "POST") {
      started();
      await blocked;
      return { ok: true, status: 200, headers: { get: () => "" }, json: async () => ({ id: "123_456" }), text: async () => JSON.stringify({ id: "123_456" }) };
    }
    return { ok: true, status: 200, headers: { get: () => "" }, json: async () => ({ id: "123", name: "Acme" }), text: async () => JSON.stringify({ id: "123" }) };
  };
  const env = { POSTPATH_NO_BROWSER: "1", SOCIAL_MCP_DESK_PORT: "0", SOCIAL_MCP_DUE_INTERVAL_MS: "50", POSTPATH_SHUTDOWN_DRAIN_MS: "5000" };
  const engine = createEngine({ home, env, fetchImpl });
  const desk = createDeskServer({ engine, env, port: 0, fetchImpl });
  try {
    await engine.upsertProfile({ id: "acme", name: "Acme Coffee" });
    engine.store.saveConnection({ profile_id: "acme", platform: "facebook", page_id: "123", account_label: "Acme" }, { page_access_token: "page-token" });
    const draft = (await engine.createDraft({ profile_id: "acme", platform: "facebook", caption: "Drain me" })).post;
    await engine.ownerDecide({ post_id: draft.id, decision: "approve" });
    await engine.queueApprovedPost({ post_id: draft.id });
    await desk.start({ open: false });
    const keepAlive = await fetch(`http://127.0.0.1:${desk.port}/api/status`);
    assert.equal(keepAlive.status, 200);
    const publish = desk.runPublishDue();
    await Promise.race([
      publishing,
      new Promise((_, reject) => setTimeout(() => reject(new Error("publish never started")), 4000)),
    ]);
    const stopping = desk.stop();
    await new Promise((resolve) => setTimeout(resolve, 80));
    assert.equal(engine.store.getPost(draft.id).status, "publishing");
    release();
    const startedAt = Date.now();
    await Promise.race([
      stopping,
      new Promise((_, reject) => setTimeout(() => reject(new Error("shutdown hung on keep-alive sockets")), 4000)),
    ]);
    assert.ok(Date.now() - startedAt < 4000);
    await publish;
    assert.equal(engine.store.getPost(draft.id).status, "published");
  } finally {
    release?.();
    try { await desk.stop(); } catch { /* already stopped */ }
    await engine.oauth.stop();
    rmSync(home, { recursive: true, force: true });
  }
});

test("SIGTERM waits for desk.stop and exits promptly", async () => {
  const home = tempHome("postpath-sigterm-child-");
  const child = spawn(process.execPath, ["--input-type=module", "-e", `
    import { createEngine } from ${JSON.stringify(join(root, "src/engine.js"))};
    import { createDeskServer } from ${JSON.stringify(join(root, "src/desk/server.js"))};
    const engine = createEngine({ home: process.env.POSTPATH_TEST_HOME, env: process.env });
    const desk = createDeskServer({ engine, env: process.env, port: 0 });
    const { url } = await desk.start({ open: false });
    process.stdout.write(url + "\\n");
    let stopping = false;
    const halt = async (signal) => {
      if (stopping) return;
      stopping = true;
      try { await desk.stop({ closeStore: true }); }
      finally { process.exit(signal === "SIGINT" ? 130 : 143); }
    };
    process.on("SIGTERM", () => { halt("SIGTERM"); });
    process.on("SIGINT", () => { halt("SIGINT"); });
  `], {
    env: {
      ...process.env,
      POSTPATH_TEST_HOME: home,
      SOCIAL_MCP_HOME: home,
      SOCIAL_MCP_DESK_PORT: "0",
      SOCIAL_MCP_OAUTH_PORT: "0",
      POSTPATH_NO_BROWSER: "1",
      POSTPATH_SHUTDOWN_DRAIN_MS: "2000",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  try {
    const url = await new Promise((resolve, reject) => {
      let buf = "";
      const timer = setTimeout(() => reject(new Error("child desk did not start")), 8000);
      child.stdout.on("data", (chunk) => {
        buf += chunk;
        const line = buf.split("\n").find((row) => row.startsWith("http://"));
        if (line) {
          clearTimeout(timer);
          resolve(line.trim());
        }
      });
      child.once("exit", (code) => {
        clearTimeout(timer);
        reject(new Error(`child exited early: ${code}`));
      });
    });
    const held = await fetch(`${url}api/status`);
    assert.equal(held.status, 200);
    const started = Date.now();
    child.kill("SIGTERM");
    const code = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("SIGTERM shutdown hung")), 5000);
      child.once("exit", (exitCode) => {
        clearTimeout(timer);
        resolve(exitCode);
      });
    });
    assert.equal(code, 143);
    assert.ok(Date.now() - started < 5000);
  } finally {
    if (child.exitCode == null) child.kill("SIGKILL");
    rmSync(home, { recursive: true, force: true });
  }
});

test("Approve all holds mid-session edits and still approves untouched drafts", async () => {
  const home = tempHome("postpath-approve-hold-");
  const env = { POSTPATH_NO_BROWSER: "1", SOCIAL_MCP_DESK_PORT: "0" };
  const fetchImpl = async () => ({ ok: true, status: 200, headers: { get: () => "" }, json: async () => ({ id: "123" }), text: async () => "{}" });
  const engine = createEngine({ home, env, fetchImpl });
  const desk = createDeskServer({ engine, env, port: 0, fetchImpl });
  try {
    await engine.upsertProfile({ id: "acme", name: "Acme Coffee" });
    const first = (await engine.createDraft({ profile_id: "acme", platform: "facebook", caption: "Keep me" })).post;
    const second = (await engine.createDraft({ profile_id: "acme", platform: "facebook", caption: "Edit me" })).post;
    const listed = engine.listPendingApprovals().items;
    await engine.updateDraft({ post_id: second.id, caption: "Edited after load" });
    await desk.start({ open: false });
    const body = new URLSearchParams({ item_count: String(listed.length) });
    listed.forEach((item, index) => {
      body.set(`kind_${index}`, item.kind);
      body.set(`id_${index}`, item.id);
      body.set(`hash_${index}`, item.content_hash);
    });
    const approveAll = await fetch(`http://127.0.0.1:${desk.port}/owner/approve-all`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
      redirect: "manual",
    });
    assert.equal(approveAll.status, 303);
    const location = approveAll.headers.get("location");
    assert.match(location, /approved=1/);
    assert.match(location, /held=1/);
    const html = await fetch(`http://127.0.0.1:${desk.port}${location}`).then((res) => res.text());
    assert.match(html, /1 approved · 1 draft updated after page load — review it below/);
    assert.equal(engine.store.getPost(first.id).approval?.status, "approved");
    assert.equal(engine.store.getPost(second.id).approval, null);
    assert.equal(engine.store.getPost(second.id).caption, "Edited after load");
  } finally {
    await desk.stop();
    await engine.oauth.stop();
    rmSync(home, { recursive: true, force: true });
  }
});

test("weekly goals collapse to a one-line bar on narrow phones", () => {
  const report = computeWeeklyGoals({
    now: Date.parse("2026-12-23T16:00:00.000Z"),
    timeZone: "America/New_York",
    profiles: [{ id: "acme", name: "Acme", timezone: "America/New_York" }],
    connections: [
      { profile_id: "acme", platform: "facebook", status: "connected" },
      { profile_id: "acme", platform: "instagram", status: "connected" },
      { profile_id: "acme", platform: "linkedin", status: "connected" },
    ],
    posts: [],
  });
  const html = weeklyGoalsCardHtml(report, { esc: (value) => String(value) });
  assert.match(html, /weekly-goals-desk/);
  assert.match(html, /weekly-goals-phone/);
  assert.match(html, /This week's goals: 0\/3 hit · Tap to view/);
  assert.doesNotMatch(html, /weekly-goals-phone[^>]*\sopen/);
  const css = readFileSync(join(root, "src/desk/public/assets/workspace.css"), "utf8");
  assert.match(css, /@media \(max-width: 480px\) \{[\s\S]*\.weekly-goals-desk \{ display: none; \}/);
  assert.match(css, /@media \(max-width: 480px\) \{[\s\S]*\.weekly-goals-phone \{ display: block;/);
  const page = workspacePage({
    tab: "queue",
    profiles: [{ id: "acme", name: "Acme" }],
    connections: [{ profile_id: "acme", platform: "facebook", status: "connected" }],
    pendingItems: [{ kind: "post", id: "draft1", profile_id: "acme", platform: "facebook", caption: "Draft", content_hash: "abc" }],
    ownerSignedIn: true,
  });
  assert.match(page, /Approve all/);
  assert.ok(page.indexOf("data-weekly-goals") < page.indexOf("Approve all"));
});

test("a 15-minute video inspects audio without a false broken_audio flag", { skip: !HAS_FFMPEG, timeout: 120000 }, () => {
  const dir = tempHome("postpath-long-vid-");
  const path = join(dir, "long.mp4");
  try {
    execFileSync(
      "ffmpeg",
      ["-y", "-f", "lavfi", "-i", "color=c=blue:s=16x16:r=1:d=900", "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=8000:duration=900", "-shortest", "-c:v", "libx264", "-preset", "ultrafast", "-tune", "stillimage", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "32k", path],
      { stdio: "ignore", timeout: 90000 },
    );
    const inspected = inspectMediaFile(path, "video/mp4");
    assert.equal(inspected.has_audio, true);
    assert.equal(inspected.broken_audio, false);
    assert.equal(inspected.silent_audio, false);
    assert.ok(inspected.audio_fingerprint);
    assert.ok(inspected.duration_sec >= 890);
    const twin = inspectMediaFile(path, "video/mp4");
    assert.equal(twin.audio_fingerprint, inspected.audio_fingerprint);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("silent long-window audio is still detected", { skip: !HAS_FFMPEG }, () => {
  const dir = tempHome("postpath-silent-vid-");
  const path = join(dir, "silent.mp4");
  try {
    execFileSync(
      "ffmpeg",
      ["-y", "-f", "lavfi", "-i", "color=c=black:s=16x16:d=2", "-f", "lavfi", "-i", "anullsrc=r=8000:cl=mono", "-shortest", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", path],
      { stdio: "ignore", timeout: 15000 },
    );
    const inspected = inspectMediaFile(path, "video/mp4");
    assert.equal(inspected.has_audio, true);
    assert.equal(inspected.silent_audio, true);
    assert.equal(inspected.broken_audio, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
