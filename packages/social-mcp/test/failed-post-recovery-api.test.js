import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createEngine } from "../src/engine.js";
import { googleLoginFetch, googleSignIn, withSelfServeDesk } from "./helpers/selfServeDesk.js";

const ORIGIN = "https://mcp.postpath.test";
const TIKTOK_ENV = {
  POSTPATH_TIKTOK_CLIENT_KEY: "tt-key",
  POSTPATH_TIKTOK_CLIENT_SECRET: "tt-secret",
};

async function withEngine(fn, env = { POSTPATH_NO_BROWSER: "1" }) {
  const home = mkdtempSync(join(tmpdir(), "postpath-recovery-"));
  const engine = createEngine({
    home,
    env,
    fetchImpl: async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ id: "fb_1" }) }),
  });
  try {
    await engine.upsertProfile({ id: "acme", name: "Acme Coffee" });
    engine.store.saveConnection({ profile_id: "acme", platform: "facebook", page_id: "page_acme", account_label: "Acme" }, { page_access_token: "t" });
    await fn(engine);
  } finally {
    await engine.oauth.stop();
    rmSync(home, { recursive: true, force: true });
  }
}

test("TikTok drafts, schedules, and publishes are blocked until Direct Post is approved", async () => {
  await withEngine(async (engine) => {
    engine.store.saveConnection({ profile_id: "acme", platform: "tiktok", open_id: "oid", account_label: "@acme" }, { access_token: "t" });
    await assert.rejects(
      () => engine.createDraft({ profile_id: "acme", platform: "tiktok", caption: "Nope" }),
      (error) => error.code === "platform_not_live" && /isn't live yet/.test(error.message),
    );
    const post = engine.store.savePost({
      id: "post_tiktok_old",
      profile_id: "acme",
      platform: "tiktok",
      status: "failed",
      caption: "Old TikTok draft",
      error: { code: "publish_failed", message: "unaudited client cannot post" },
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
    await assert.rejects(() => engine.schedulePost({ post_id: post.id, scheduled_at: new Date(Date.now() + 3600_000).toISOString() }), (error) => error.code === "platform_not_live");
    await assert.rejects(() => engine.publishPost({ post_id: post.id, force: true }), (error) => error.code === "platform_not_live");
    await assert.rejects(() => engine.retryFailedPost({ post_id: post.id }), (error) => error.code === "platform_not_live");
    const moved = await engine.movePostToDraft({ post_id: post.id });
    assert.equal(moved.post.status, "draft");
  }, { POSTPATH_NO_BROWSER: "1", ...TIKTOK_ENV });
});

test("retry, reschedule, and move-to-draft work for a live platform", async () => {
  await withEngine(async (engine) => {
    const { post } = await engine.createDraft({ profile_id: "acme", platform: "facebook", caption: "Saturday espresso is ready for the regulars." });
    const stored = engine.store.getPost(post.id);
    stored.status = "failed";
    stored.error = { code: "publish_failed", message: "Too many calls", status: 429 };
    engine.store.savePost(stored);

    const later = await engine.rescheduleFailedPost({ post_id: post.id, hours: 1 });
    assert.equal(later.post.status, "scheduled");
    assert.ok(Date.parse(later.post.scheduled_at) > Date.now());

    stored.status = "failed";
    stored.scheduled_at = null;
    engine.store.savePost(stored);
    const drafted = await engine.movePostToDraft({ post_id: post.id });
    assert.equal(drafted.post.status, "draft");
  });
});

test("workspace recovery endpoints retry, reschedule, move to draft, and refuse TikTok", async () => {
  const fetchImpl = googleLoginFetch({
    extra: async (href) => {
      if (href.includes("api.resend.com")) return { ok: true, json: async () => ({ id: "msg" }) };
      if (String(href).includes("graph.facebook.com")) return { ok: true, status: 200, text: async () => JSON.stringify({ id: "fb_1" }), json: async () => ({ id: "fb_1" }) };
      throw new Error(`unexpected fetch ${href}`);
    },
  });
  await withSelfServeDesk({ port: 49611, envExtra: TIKTOK_ENV, fetchImpl }, async ({ base, runtime }) => {
    const { cookie } = await googleSignIn(base, { next: "/" });
    const engine = runtime.engineFor(runtime.tenants.tenantIdForEmail("ada@example.com"));
    await engine.upsertProfile({ id: "acme", name: "Acme Coffee" });
    engine.store.saveConnection({ profile_id: "acme", platform: "facebook", page_id: "page_acme", account_label: "Acme" }, { page_access_token: "token" });
    engine.store.saveConnection({ profile_id: "acme", platform: "tiktok", open_id: "oid", account_label: "@acme" }, { access_token: "t" });

    const compose = await fetch(`${base}/workspace/compose`, { headers: { cookie, accept: "text/html" } });
    const html = await compose.text();
    assert.match(html, /TikTok · Awaiting approval/);
    assert.match(html, /disabled/);

    const blocked = await fetch(`${base}/workspace/compose`, {
      method: "POST",
      headers: { cookie, origin: ORIGIN, accept: "application/json", "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ profile_id: "acme", platform: "tiktok", caption: "Should not save", when: "now" }),
    });
    assert.equal(blocked.status >= 400, true);
    const blockedBody = await blocked.json().catch(async () => ({ message: await blocked.text() }));
    assert.match(JSON.stringify(blockedBody), /isn't live yet|Awaiting approval|Choose a platform/i);

    const { post } = await engine.createDraft({ profile_id: "acme", platform: "facebook", caption: "A recoverable Facebook post for the Saturday crowd." });
    const failed = engine.store.getPost(post.id);
    failed.status = "failed";
    failed.error = { code: "needs_reconnect", message: "Facebook needs to be reconnected." };
    engine.store.savePost(failed);

    const queue = await fetch(`${base}/owner`, { headers: { cookie, accept: "text/html" } });
    const queueHtml = await queue.text();
    assert.match(queueHtml, /Facebook connection expired|Reconnect Facebook|Technical details/);

    const moved = await fetch(`${base}/api/posts/move-to-draft`, {
      method: "POST",
      headers: { cookie, origin: ORIGIN, accept: "application/json", "content-type": "application/json" },
      body: JSON.stringify({ post_id: post.id }),
    });
    assert.equal(moved.status, 200);
    assert.equal(engine.store.getPost(post.id).status, "draft");

    failed.status = "failed";
    engine.store.savePost(failed);
    const rescheduled = await fetch(`${base}/api/posts/reschedule`, {
      method: "POST",
      headers: { cookie, origin: ORIGIN, accept: "application/json", "content-type": "application/json" },
      body: JSON.stringify({ post_id: post.id, hours: 1 }),
    });
    assert.equal(rescheduled.status, 200);
    assert.equal(engine.store.getPost(post.id).status, "scheduled");

    const tiktokFail = engine.store.savePost({
      id: "post_tt_fail",
      profile_id: "acme",
      platform: "tiktok",
      status: "failed",
      caption: "TikTok clip",
      error: { code: "platform_not_live", message: "TikTok publishing isn't live yet — waiting on TikTok's app review approval." },
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
    const retryTikTok = await fetch(`${base}/api/posts/retry`, {
      method: "POST",
      headers: { cookie, origin: ORIGIN, accept: "application/json", "content-type": "application/json" },
      body: JSON.stringify({ post_id: tiktokFail.id }),
    });
    assert.equal(retryTikTok.status >= 400, true);
    const retryBody = await retryTikTok.json();
    assert.match(retryBody.message || "", /isn't live yet/);
  });
});
