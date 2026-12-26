import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createEngine } from "../src/engine.js";
import { createDeskServer } from "../src/desk/server.js";
import { findOpenCadenceSlot, zonedDayKey } from "../src/brandCadence.js";
import { weekWindow } from "../src/weeklyGoals.js";

const NOW = Date.parse("2026-12-23T15:00:00.000Z"); // Wednesday 10:00 America/New_York
const SUNDAY_NIGHT = Date.parse("2026-12-28T03:00:00.000Z"); // Sunday 22:00 America/New_York
const ZONE = "America/New_York";

function stamp(id, fields) {
  return {
    id,
    profile_id: "acme",
    platform: fields.platform || "facebook",
    status: fields.status,
    caption: fields.caption || id,
    title: fields.caption || id,
    description: fields.caption || id,
    scheduled_at: fields.scheduled_at || null,
    published_at: fields.published_at || null,
    published_url: fields.published_url,
    tiktok_publish_mode: fields.tiktok_publish_mode,
    sample_only: false,
    created_at: new Date(NOW).toISOString(),
    updated_at: new Date(NOW).toISOString(),
  };
}

function fillWeek(engine, { platform = "facebook", count, weekStartIso, status = "published" }) {
  const start = Date.parse(weekStartIso);
  for (let index = 0; index < count; index += 1) {
    const at = new Date(start + index * 24 * 60 * 60 * 1000).toISOString();
    engine.store.savePost(
      stamp(`${platform}-${status}-${weekStartIso}-${index}`, {
        platform,
        status,
        scheduled_at: at,
        published_at: status === "published" ? at : null,
      }),
    );
  }
}

async function withEngine(fn, { now = NOW } = {}) {
  const home = mkdtempSync(join(tmpdir(), "postpath-goal-rollover-"));
  const engine = createEngine({ home, env: { POSTPATH_NO_BROWSER: "1" }, now: () => now });
  try {
    await engine.upsertProfile({ id: "acme", name: "Acme", timezone: ZONE });
    engine.store.saveConnection({ profile_id: "acme", platform: "facebook", account_label: "Acme" }, { page_access_token: "t" });
    engine.store.saveConnection({ profile_id: "acme", platform: "instagram", account_label: "Acme IG" }, { page_access_token: "t" });
    await fn(engine);
  } finally {
    await engine.oauth.stop();
    rmSync(home, { recursive: true, force: true });
  }
}

test("daily cap rolls the next auto-slot into the next open day", async () => {
  await withEngine(async (engine) => {
    engine.store.savePost(stamp("fb-am", { status: "scheduled", scheduled_at: "2026-12-23T15:00:00.000Z" }));
    engine.store.savePost(stamp("fb-pm", { status: "scheduled", scheduled_at: "2026-12-23T21:00:00.000Z" }));
    const slot = findOpenCadenceSlot({
      posts: engine.store.listPosts(),
      profile: engine.store.getProfile("acme"),
      platform: "facebook",
      from: NOW,
      now: NOW,
    });
    assert.equal(slot.rolled_over, "next_day");
    assert.match(slot.rollover_reason, /daily goal \(2\/2\) is already hit/);
    assert.equal(zonedDayKey(Date.parse(slot.scheduled_at), ZONE), "2026-12-24");

    const draft = await engine.createDraft({
      profile_id: "acme",
      platform: "facebook",
      caption: "A third Facebook note after today's two posts already filled the daily goal.",
    });
    await engine.ownerDecide({ post_id: draft.post.id, decision: "approve" });
    const queued = await engine.queueApprovedPost({ post_id: draft.post.id });
    assert.equal(queued.rolled_over, "next_day");
    assert.equal(zonedDayKey(Date.parse(queued.post.scheduled_at), ZONE), "2026-12-24");
  });
});

test("weekly goal rolls across the Sunday to Monday boundary in America/New_York", async () => {
  await withEngine(
    async (engine) => {
      fillWeek(engine, { count: 7, weekStartIso: "2026-12-21T16:00:00.000Z" });
      const window = weekWindow(SUNDAY_NIGHT, ZONE);
      assert.equal(window.week_start, "2026-12-21");
      assert.equal(window.week_end, "2026-12-27");

      const slot = findOpenCadenceSlot({
        posts: engine.store.listPosts(),
        profile: engine.store.getProfile("acme"),
        platform: "facebook",
        from: SUNDAY_NIGHT,
        now: SUNDAY_NIGHT,
      });
      assert.equal(slot.rolled_over, "next_week");
      assert.match(slot.rollover_reason, /This week's Facebook goal \(7\/7\) is already hit — scheduled for next Monday/);
      assert.equal(zonedDayKey(Date.parse(slot.scheduled_at), ZONE), "2026-12-28");
      assert.equal(weekWindow(Date.parse(slot.scheduled_at), ZONE).week_start, "2026-12-28");

      const draft = await engine.createDraft({
        profile_id: "acme",
        platform: "facebook",
        caption: "Sunday night extra Facebook post after this week's seven already landed.",
      });
      await engine.ownerDecide({ post_id: draft.post.id, decision: "approve" });
      const queued = await engine.queueApprovedPost({ post_id: draft.post.id });
      assert.equal(queued.rolled_over, "next_week");
      assert.equal(zonedDayKey(Date.parse(queued.post.scheduled_at), ZONE), "2026-12-28");
    },
    { now: SUNDAY_NIGHT },
  );
});

test("weekly rollover cascades when this week and next week are both full", async () => {
  await withEngine(async (engine) => {
    fillWeek(engine, { count: 7, weekStartIso: "2026-12-21T16:00:00.000Z" });
    fillWeek(engine, { count: 7, weekStartIso: "2026-12-28T16:00:00.000Z" });
    const slot = findOpenCadenceSlot({
      posts: engine.store.listPosts(),
      profile: engine.store.getProfile("acme"),
      platform: "facebook",
      from: NOW,
      now: NOW,
    });
    assert.equal(slot.rolled_over, "next_week");
    assert.equal(zonedDayKey(Date.parse(slot.scheduled_at), ZONE), "2027-01-04");
    assert.equal(weekWindow(Date.parse(slot.scheduled_at), ZONE).week_start, "2027-01-04");
  });
});

test("TikTok inbox handoffs do not fill the weekly goal for rollover", async () => {
  await withEngine(async (engine) => {
    engine.store.saveConnection({ profile_id: "acme", platform: "tiktok", account_label: "Acme TT" }, { access_token: "t" });
    engine.updateBrandCadence({ profile_id: "acme", cadence: { tiktok: { weekly: 2, max_per_day: 2, min_gap_hours: 4 } } });
    engine.store.savePost(
      stamp("tt-live", {
        platform: "tiktok",
        status: "published",
        published_at: "2026-12-22T16:00:00.000Z",
        published_url: "https://www.tiktok.com/@acme/video/1",
      }),
    );
    engine.store.savePost(
      stamp("tt-inbox", {
        platform: "tiktok",
        status: "handed_off",
        published_at: "2026-12-23T16:00:00.000Z",
        tiktok_publish_mode: "inbox",
      }),
    );
    const slot = findOpenCadenceSlot({
      posts: engine.store.listPosts(),
      profile: engine.store.getProfile("acme"),
      platform: "tiktok",
      from: NOW,
      now: NOW,
    });
    assert.equal(slot.rolled_over, null);
    assert.equal(weekWindow(Date.parse(slot.scheduled_at), ZONE).week_start, "2026-12-21");
  });
});

test("explicit cadence override keeps a manual time even after the weekly goal is hit", async () => {
  await withEngine(async (engine) => {
    fillWeek(engine, { count: 7, weekStartIso: "2026-12-21T16:00:00.000Z" });
    const draft = await engine.createDraft({
      profile_id: "acme",
      platform: "facebook",
      caption: "Keep this Facebook post on the requested afternoon even though the week is full.",
    });
    const kept = await engine.schedulePost({
      post_id: draft.post.id,
      scheduled_at: "2026-12-24T18:00:00.000Z",
      allow_cadence_override: true,
    });
    assert.equal(kept.post.scheduled_at, "2026-12-24T18:00:00.000Z");
    assert.equal(kept.rolled_over, undefined);
  });
});

test("Re-space Queue rolls overflow scheduled posts into the next open week", async () => {
  await withEngine(async (engine) => {
    fillWeek(engine, { count: 7, weekStartIso: "2026-12-21T16:00:00.000Z", status: "scheduled" });
    engine.store.savePost(stamp("fb-extra", { status: "scheduled", scheduled_at: "2026-12-27T22:00:00.000Z" }));
    const result = engine.respaceQueue({ profile_id: "acme" });
    const extra = engine.store.getPost("fb-extra");
    assert.ok(result.respaced >= 1);
    assert.equal(weekWindow(Date.parse(extra.scheduled_at), ZONE).week_start, "2026-12-28");
    assert.equal(extra.schedule_adjusted?.rolled_over, "next_week");
  });
});

test("single Approve from the queue rolls into next week and shows the owner banner", async () => {
  const home = mkdtempSync(join(tmpdir(), "postpath-goal-rollover-approve-"));
  const env = { SOCIAL_MCP_OAUTH_PORT: "0", SOCIAL_MCP_DESK_PORT: "0", POSTPATH_NO_BROWSER: "1" };
  const engine = createEngine({ home, env, now: () => NOW });
  const desk = createDeskServer({ engine, env, port: 0 });
  try {
    await engine.upsertProfile({ id: "acme", name: "Acme", timezone: ZONE });
    engine.store.saveConnection({ profile_id: "acme", platform: "facebook", account_label: "Acme" }, { page_access_token: "t" });
    fillWeek(engine, { count: 7, weekStartIso: "2026-12-21T16:00:00.000Z" });
    const draft = await engine.createDraft({
      profile_id: "acme",
      platform: "facebook",
      caption: "One extra Facebook draft after this week's goal is already full.",
    });
    const { url } = await desk.start({ open: false });
    const queue = await fetch(`${url}owner`).then((res) => res.text());
    const action = /<form method="post" action="(\/approve\/[^"]+)"/.exec(queue.slice(queue.indexOf(`id="post-${draft.post.id}"`)))?.[1];
    const hash = /name="seen_hash" value="([^"]*)"/.exec(queue)?.[1];
    assert.ok(action);
    const approve = await fetch(`${url}${action.replace(/^\//, "")}`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        from: "queue",
        decision: "approve",
        seen_hash: hash || engine.approvalFields(engine.store.getPost(draft.post.id)).content_hash,
        text: draft.post.caption,
        when: "now",
      }),
      redirect: "manual",
    });
    assert.equal(approve.status, 303);
    const location = approve.headers.get("location");
    assert.match(location, /rolled_week=1/);
    const html = await fetch(`${url}${location.replace(/^\//, "")}`).then((res) => res.text());
    assert.match(html, /1 approved · 1 rolled into next week \(weekly goal already hit\)/);
    assert.equal(weekWindow(Date.parse(engine.store.getPost(draft.post.id).scheduled_at), ZONE).week_start, "2026-12-28");
  } finally {
    await desk.stop();
    await engine.oauth.stop();
    rmSync(home, { recursive: true, force: true });
  }
});

test("Approve All rolls excess drafts into next week and the owner banner says so", async () => {
  const home = mkdtempSync(join(tmpdir(), "postpath-goal-rollover-http-"));
  const env = { SOCIAL_MCP_OAUTH_PORT: "0", SOCIAL_MCP_DESK_PORT: "0", POSTPATH_NO_BROWSER: "1" };
  const engine = createEngine({ home, env, now: () => NOW });
  const desk = createDeskServer({ engine, env, port: 0 });
  try {
    await engine.upsertProfile({ id: "acme", name: "Acme", timezone: ZONE });
    engine.store.saveConnection({ profile_id: "acme", platform: "facebook", account_label: "Acme" }, { page_access_token: "t" });
    fillWeek(engine, { count: 7, weekStartIso: "2026-12-21T16:00:00.000Z" });
    const first = await engine.createDraft({
      profile_id: "acme",
      platform: "facebook",
      caption: "First extra Facebook draft after the weekly goal is already full.",
    });
    const second = await engine.createDraft({
      profile_id: "acme",
      platform: "facebook",
      caption: "Second extra Facebook draft after the weekly goal is already full.",
    });
    const { url } = await desk.start({ open: false });
    const owner = await fetch(`${url}owner`).then((res) => res.text());
    assert.match(owner, /once a platform hits its daily or weekly goal/);

    const listed = engine.listPendingApprovals().items.filter((item) => item.kind === "post");
    assert.equal(listed.length, 2);
    const body = new URLSearchParams({ item_count: String(listed.length) });
    listed.forEach((item, index) => {
      body.set(`kind_${index}`, item.kind);
      body.set(`id_${index}`, item.id);
      body.set(`hash_${index}`, item.content_hash);
    });
    const approveAll = await fetch(`${url}owner/approve-all`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
      redirect: "manual",
    });
    assert.equal(approveAll.status, 303);
    const location = approveAll.headers.get("location");
    assert.match(location, /approved=2/);
    assert.match(location, /rolled_week=2/);
    const html = await fetch(`${url}${location.replace(/^\//, "")}`).then((res) => res.text());
    assert.match(html, /2 approved · 2 rolled into next week \(weekly goal already hit\)/);
    assert.equal(weekWindow(Date.parse(engine.store.getPost(first.post.id).scheduled_at), ZONE).week_start, "2026-12-28");
    assert.equal(weekWindow(Date.parse(engine.store.getPost(second.post.id).scheduled_at), ZONE).week_start, "2026-12-28");
  } finally {
    await desk.stop();
    await engine.oauth.stop();
    rmSync(home, { recursive: true, force: true });
  }
});
