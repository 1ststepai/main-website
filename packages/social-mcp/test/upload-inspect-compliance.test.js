import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createEngine } from "../src/engine.js";
import { inspectMediaFile, uploadWarnings } from "../src/mediaInspect.js";
import { autoFormatDraft, inspectPlatformCompliance } from "../src/platformCompliance.js";
import { tokenExpiryState } from "../src/tokenExpiry.js";
import { encodePng } from "../src/imageDecode.js";
import { createDeskServer } from "../src/desk/server.js";
import { workspacePage } from "../src/pages.js";
import { googleLoginFetch, googleSignIn, withSelfServeDesk } from "./helpers/selfServeDesk.js";

function tempHome(prefix) {
  return mkdtempSync(join(tmpdir(), prefix));
}

function squarePng() {
  return encodePng({ width: 8, height: 8, paint: () => [20, 80, 160] });
}

function widePng() {
  return encodePng({ width: 32, height: 8, paint: () => [200, 40, 40] });
}

const TINY_MP4 = Buffer.from([
  0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0x00, 0x00, 0x02, 0x00, 0x69, 0x73, 0x6f, 0x6d, 0x6d, 0x70, 0x34, 0x31,
]);

function ffmpegAvailable() {
  try {
    execFileSync("ffmpeg", ["-version"], { stdio: "ignore", timeout: 4000 });
    return true;
  } catch {
    return false;
  }
}

const HAS_FFMPEG = ffmpegAvailable();

function makeVideo({ silent = false, seconds = 1, size = "64x64" } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "postpath-vid-"));
  const path = join(dir, "clip.mp4");
  const audio = silent ? "anullsrc=r=8000:cl=mono" : "sine=frequency=440:sample_rate=8000";
  execFileSync(
    "ffmpeg",
    ["-y", "-f", "lavfi", "-i", `color=c=blue:s=${size}:d=${seconds}`, "-f", "lavfi", "-i", audio, "-shortest", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", path],
    { stdio: "ignore", timeout: 15000 },
  );
  return { dir, path, bytes: readFileSync(path) };
}

async function withEngine(fn) {
  const home = tempHome("postpath-inspect-");
  const engine = createEngine({ home, env: { POSTPATH_NO_BROWSER: "1" } });
  try {
    await engine.upsertProfile({ id: "acme", name: "Acme Coffee", timezone: "America/Chicago" });
    await fn(engine, home);
  } finally {
    await engine.oauth.stop();
    rmSync(home, { recursive: true, force: true });
  }
}

test("upload inspection stores a sha256 hash and picture size", async () => {
  await withEngine(async (engine) => {
    const staged = await engine.stageMedia({ filename: "square.png", mime: "image/png", bytes_base64: squarePng().toString("base64") });
    assert.equal(staged.asset.media_sha256?.length, 64);
    assert.equal(staged.asset.width, 8);
    assert.equal(staged.asset.height, 8);
    assert.equal(staged.asset.aspect_ratio, "1:1");
  });
});

test("a second upload of the same file warns that the brand already has it", async () => {
  await withEngine(async (engine) => {
    const bytes = squarePng().toString("base64");
    const first = await engine.stageMedia({ filename: "one.png", mime: "image/png", bytes_base64: bytes });
    await engine.createDraft({ profile_id: "acme", platform: "facebook", caption: "First photo of the morning roast.", media: [first.asset.id] });
    const second = await engine.stageMedia({ filename: "two.png", mime: "image/png", bytes_base64: bytes });
    assert.ok(second.asset.warnings.some((line) => /already uploaded/i.test(line)));
  });
});

test("video inspection still hashes the file when ffmpeg is unavailable", () => {
  const home = tempHome("postpath-inspect-fallback-");
  const path = join(home, "clip.mp4");
  writeFileSync(path, TINY_MP4);
  try {
    const inspected = inspectMediaFile(path, "video/mp4");
    assert.equal(inspected.media_sha256.length, 64);
    if (!HAS_FFMPEG) {
      assert.equal(inspected.audio_fingerprint, "");
      assert.equal(inspected.has_audio, false);
    }
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("video inspection fingerprints audio and flags reused music without a track name", { skip: !HAS_FFMPEG }, async () => {
  const clip = makeVideo();
  try {
    await withEngine(async (engine) => {
      const first = await engine.stageMedia({ filename: "a.mp4", mime: "video/mp4", bytes_base64: clip.bytes.toString("base64") });
      assert.ok(first.asset.audio_fingerprint);
      assert.equal(first.asset.has_audio, true);
      assert.ok(first.asset.duration_sec > 0);
      await engine.createDraft({
        profile_id: "acme",
        platform: "facebook",
        caption: "Morning espresso with the house playlist under the pour.",
        media: [first.asset.id],
      });
      const second = await engine.stageMedia({ filename: "b.mp4", mime: "video/mp4", bytes_base64: clip.bytes.toString("base64") });
      assert.equal(second.asset.audio_fingerprint, first.asset.audio_fingerprint);
      const scored = await engine.scoreDraftPost({
        profile_id: "acme",
        platform: "facebook",
        caption: "A different caption over the same soundtrack for the afternoon crowd.",
        media: [second.asset.id],
      });
      assert.ok((scored.media_warnings || scored.fix_hints).some((line) => /same background music/i.test(line)));
    });
  } finally {
    rmSync(clip.dir, { recursive: true, force: true });
  }
});

test("a silent video track is flagged at upload", { skip: !HAS_FFMPEG }, async () => {
  const clip = makeVideo({ silent: true });
  try {
    const inspected = inspectMediaFile(clip.path, "video/mp4");
    assert.equal(inspected.has_audio, true);
    assert.equal(inspected.silent_audio, true);
    const warnings = uploadWarnings({ asset: { ...inspected, mime: "video/mp4", id: "asset_silent" } });
    assert.ok(warnings.some((line) => /silent audio/i.test(line)));
  } finally {
    rmSync(clip.dir, { recursive: true, force: true });
  }
});

test("platform compliance returns plain issues and auto-format trims hashtags", () => {
  const ig = inspectPlatformCompliance({
    platform: "instagram",
    caption: `${"Launch day. ".repeat(20)} ${Array.from({ length: 12 }, (_, i) => `#tag${i}`).join(" ")}`,
    media: ["img"],
  }, { assets: [{ id: "img", mime: "image/png", width: 32, height: 8, aspect_ratio: "4:1" }] });
  assert.ok(ig.compliance_issues.some((line) => /1:1 or 4:5/.test(line)));
  assert.ok(ig.fix_hints.length);

  const fb = inspectPlatformCompliance({ platform: "facebook", caption: "New roast. Link in bio. #a #b #c #d #e #f" });
  assert.ok(fb.compliance_issues.some((line) => /Link in bio/i.test(line)));

  const li = inspectPlatformCompliance({ platform: "linkedin", caption: `Hello\n\n\n\nworld ${"#one #two #three #four #five #six"}` });
  assert.ok(li.compliance_issues.some((line) => /5 hashtags/.test(line)));

  const formatted = autoFormatDraft({
    platform: "instagram",
    caption: "Hello   world\n\n\n\n#one #two #three #four #five #six #seven",
    media_content_type: "video/mp4",
  });
  assert.equal((formatted.caption.match(/#/g) || []).length, 5);
  assert.equal(formatted.cover_timestamp_ms, 0);
  assert.doesNotMatch(formatted.caption, /\n{3,}/);
});

test("create_draft and score_draft surface compliance_issues", async () => {
  await withEngine(async (engine) => {
    const photo = await engine.stageMedia({ filename: "wide.png", mime: "image/png", bytes_base64: widePng().toString("base64") });
    engine.store.saveConnection({ profile_id: "acme", platform: "instagram", account_label: "@acme", instagram_id: "ig1" }, { page_access_token: "tok" });
    const created = await engine.createDraft({
      profile_id: "acme",
      platform: "instagram",
      caption: "Wide banner for the new pastry case.",
      media: [photo.asset.id],
    });
    assert.ok(created.compliance_issues?.some((line) => /1:1 or 4:5/.test(line)));
    const scored = await engine.scoreDraftPost({ post_id: created.post.id });
    assert.ok(scored.compliance_issues?.length);
    const formatted = await engine.autoFormatSavedDraft({ post_id: created.post.id });
    assert.ok(formatted.post.caption);
  });
});

test("delivery_uncertain Meta posts reconcile to published when the live caption matches", async () => {
  const home = tempHome("postpath-reconcile-");
  const fetchImpl = async (href) => {
    if (String(href).includes("/ig1/media?")) {
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            data: [{ id: "media9", caption: "Saturday flight is ready.", timestamp: new Date().toISOString(), permalink: "https://www.instagram.com/p/abc/" }],
          }),
      };
    }
    throw new Error(`unexpected ${href}`);
  };
  const engine = createEngine({ home, env: { POSTPATH_NO_BROWSER: "1" }, fetchImpl });
  try {
    await engine.upsertProfile({ id: "acme", name: "Acme" });
    engine.store.saveConnection(
      { profile_id: "acme", platform: "instagram", account_label: "@acme", instagram_id: "ig1" },
      { page_access_token: "tok" },
    );
    const created = await engine.createDraft({
      profile_id: "acme",
      platform: "instagram",
      caption: "Saturday flight is ready.",
      media_url: "https://cdn.example/photo.jpg",
    });
    const post = engine.store.getPost(created.post.id);
    post.status = "delivery_uncertain";
    post.updated_at = new Date().toISOString();
    engine.store.savePost(post);
    const checked = await engine.checkDelivery({ post_id: post.id });
    assert.equal(checked.resolved, true);
    assert.equal(checked.post.status, "published");
    assert.equal(checked.published_url, "https://www.instagram.com/p/abc/");
  } finally {
    await engine.oauth.stop();
    rmSync(home, { recursive: true, force: true });
  }
});

test("token expiry ignores refreshable access tokens and flags a Meta login that ends soon", () => {
  const soon = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString();
  assert.equal(tokenExpiryState({ refresh_token: "rt", expires_at: "2020-01-01T00:00:00.000Z" }).token_expired, false);
  assert.equal(tokenExpiryState({ page_access_token: "tok", expires_at: soon }).token_expiring, true);
});

test("brand setup stores the chosen time zone and the composer shows it", async () => {
  await withSelfServeDesk({ port: 0, fetchImpl: googleLoginFetch() }, async ({ base }) => {
    const { cookie } = await googleSignIn(base, { next: "/" });
    const created = await fetch(`${base}/workspace/brand`, {
      method: "POST",
      headers: { cookie, origin: "https://mcp.postpath.test", "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ name: "Northside Coffee", timezone: "America/Denver" }),
      redirect: "manual",
    });
    assert.equal(created.status, 303);
    const socials = await fetch(`${base}/?tab=socials`, { headers: { cookie, accept: "text/html" } });
    const html = await socials.text();
    assert.match(html, /America\/Denver|America\/Denver/);
    assert.match(html, /data-timezone-select/);
    const compose = await fetch(`${base}/workspace/compose`, { headers: { cookie, accept: "text/html" } });
    const page = await compose.text();
    assert.match(page, /Auto-format for platform/);
    assert.match(page, /data-zone/);
  });
});

test("desk shutdown drains the publish loop before closing", async () => {
  const home = tempHome("postpath-drain-");
  const engine = createEngine({ home, env: { POSTPATH_NO_BROWSER: "1" } });
  const desk = createDeskServer({ engine, env: { POSTPATH_NO_BROWSER: "1", POSTPATH_SHUTDOWN_DRAIN_MS: "200" }, port: 0 });
  try {
    await desk.start({ open: false });
    await desk.stop();
  } finally {
    await engine.oauth.stop();
    rmSync(home, { recursive: true, force: true });
  }
});

test("workspace start form includes a time zone field", () => {
  const html = workspacePage({ tab: "socials", profiles: [], connections: [], posts: [], pendingItems: [] });
  assert.match(html, /data-timezone-select/);
});
