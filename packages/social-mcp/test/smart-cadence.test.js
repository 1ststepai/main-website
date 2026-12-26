import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createEngine } from "../src/engine.js";
import { createDeskServer } from "../src/desk/server.js";
import {
  DEFAULT_PLATFORM_CADENCE,
  detectBrandQueueConflicts,
  nextOpenCadenceSlot,
  planBrandRespace,
} from "../src/brandCadence.js";
import { minGapHours } from "../src/scheduleGuard.js";

const NOW = Date.parse("2026-12-23T15:00:00.000Z");

async function withEngine(fn, { now = NOW, fetchImpl } = {}) {
  const home = mkdtempSync(join(tmpdir(), "postpath-smart-cadence-"));
  let clock = now;
  const engine = createEngine({
    home,
    env: { POSTPATH_NO_BROWSER: "1" },
    now: () => clock,
    fetchImpl,
  });
  try {
    await engine.upsertProfile({ id: "acme", name: "Acme", timezone: "America/New_York" });
    await fn(engine, {
      advance(ms) {
        clock += ms;
      },
    });
  } finally {
    await engine.oauth.stop();
    rmSync(home, { recursive: true, force: true });
  }
}

function scheduledPost(engine, { id, platform, at, caption }) {
  const stamp = new Date(NOW).toISOString();
  engine.store.savePost({
    id,
    profile_id: "acme",
    platform,
    status: "scheduled",
    caption,
    title: caption,
    description: caption,
    scheduled_at: at,
    created_at: stamp,
    updated_at: stamp,
    sample_only: false,
  });
}

test("out-of-the-box cadence defaults match the platform table", () => {
  assert.deepEqual(
    Object.fromEntries(Object.entries(DEFAULT_PLATFORM_CADENCE).map(([platform, row]) => [platform, [row.max_per_day, row.min_gap_hours]])),
    {
      instagram: [2, 6],
      facebook: [2, 6],
      linkedin: [1, 18],
      youtube: [1, 18],
      tiktok: [2, 4],
      pinterest: [4, 2],
      x: [4, 2],
    },
  );
  assert.equal(minGapHours("instagram"), 6);
  assert.equal(minGapHours("x"), 2);
});

test("brand cadence settings persist and change the next open slot", async () => {
  await withEngine(async (engine) => {
    const before = engine.getBrandCadence({ profile_id: "acme" });
    assert.equal(before.brands[0].cadence.facebook.max_per_day, 2);
    engine.updateBrandCadence({
      profile_id: "acme",
      cadence: { facebook: { max_per_day: 1, min_gap_hours: 8 } },
    });
    const after = engine.getBrandCadence({ profile_id: "acme" });
    assert.equal(after.brands[0].cadence.facebook.max_per_day, 1);
    assert.equal(after.brands[0].cadence.facebook.min_gap_hours, 8);
    await engine.upsertProfile({ id: "acme", name: "Acme Coffee" });
    assert.equal(engine.store.getProfile("acme").cadence.facebook.max_per_day, 1);
  });
});

test("createDraft auto-slots a second Facebook post past the daily gap", async () => {
  await withEngine(async (engine) => {
    const when = "2026-12-24T17:00:00.000Z";
    const first = await engine.createDraft({
      profile_id: "acme",
      platform: "facebook",
      caption: "Morning espresso is ready for the first wave of regulars today.",
      scheduled_at: when,
    });
    const second = await engine.createDraft({
      profile_id: "acme",
      platform: "facebook",
      caption: "Afternoon pastry case is stocked for the second wave of regulars today.",
      scheduled_at: when,
    });
    const gap = Math.abs(Date.parse(second.post.scheduled_at) - Date.parse(first.post.scheduled_at)) / 36e5;
    assert.ok(gap >= 6, `gap was ${gap}`);
  });
});

test("queue conflicts detect daily cap, min gap, and identical timestamps", () => {
  const profile = { id: "acme", name: "Acme", timezone: "America/New_York" };
  const posts = [
    { id: "a", profile_id: "acme", platform: "facebook", status: "scheduled", scheduled_at: "2026-12-24T15:00:00.000Z" },
    { id: "b", profile_id: "acme", platform: "facebook", status: "scheduled", scheduled_at: "2026-12-24T15:00:00.000Z" },
    { id: "c", profile_id: "acme", platform: "facebook", status: "scheduled", scheduled_at: "2026-12-24T18:00:00.000Z" },
  ];
  const report = detectBrandQueueConflicts({ posts, profile, now: NOW });
  assert.equal(report.conflict, true);
  assert.ok(report.conflicts[0].reasons.includes("identical_timestamps"));
  assert.ok(report.conflicts[0].reasons.includes("daily_cap"));
  assert.ok(report.conflicts[0].reasons.includes("min_gap"));
});

test("respaceQueue clears a bunched scheduled queue", async () => {
  await withEngine(async (engine) => {
    scheduledPost(engine, { id: "post_aaa11111", platform: "facebook", at: "2026-12-24T15:00:00.000Z", caption: "One" });
    scheduledPost(engine, { id: "post_bbb22222", platform: "facebook", at: "2026-12-24T15:00:00.000Z", caption: "Two" });
    scheduledPost(engine, { id: "post_ccc33333", platform: "facebook", at: "2026-12-24T16:00:00.000Z", caption: "Three" });
    assert.equal(engine.queueCadenceConflicts().conflict, true);
    const result = engine.respaceQueue({ profile_id: "acme" });
    assert.ok(result.respaced >= 2);
    assert.equal(engine.queueCadenceConflicts().conflict, false);
    const times = engine.store.listPosts({ status: "scheduled" }).map((post) => Date.parse(post.scheduled_at)).sort((a, b) => a - b);
    assert.ok(times[1] - times[0] >= 6 * 36e5);
  });
});

test("clean queues do not report a conflict", async () => {
  await withEngine(async (engine) => {
    scheduledPost(engine, { id: "post_clean111", platform: "facebook", at: "2026-12-24T15:00:00.000Z", caption: "One" });
    scheduledPost(engine, { id: "post_clean222", platform: "pinterest", at: "2026-12-24T15:00:00.000Z", caption: "Pin" });
    assert.equal(engine.queueCadenceConflicts().conflict, false);
  });
});

test("allow_cadence_override keeps a requested colliding time", async () => {
  await withEngine(async (engine) => {
    scheduledPost(engine, { id: "post_keep1111", platform: "facebook", at: "2026-12-24T15:00:00.000Z", caption: "Held" });
    const draft = await engine.createDraft({
      profile_id: "acme",
      platform: "facebook",
      caption: "A second Facebook note for the same afternoon window on this brand.",
    });
    const kept = await engine.schedulePost({
      post_id: draft.post.id,
      scheduled_at: "2026-12-24T16:00:00.000Z",
      allow_cadence_override: true,
    });
    assert.equal(kept.post.scheduled_at, "2026-12-24T16:00:00.000Z");
  });
});

test("status stays quiet until a conflict is an hour old, then points at respace_queue", async () => {
  await withEngine(async (engine, clock) => {
    scheduledPost(engine, { id: "post_esc11111", platform: "instagram", at: "2026-12-24T15:00:00.000Z", caption: "One" });
    scheduledPost(engine, { id: "post_esc22222", platform: "instagram", at: "2026-12-24T16:00:00.000Z", caption: "Two" });
    engine.queueCadenceConflicts();
    assert.equal(engine.publicStatus().cadence_conflicts.length, 0);
    clock.advance(60 * 60 * 1000);
    const alerts = engine.publicStatus().cadence_conflicts;
    assert.equal(alerts.length, 1);
    assert.equal(alerts[0].kind, "queue_cadence_conflict");
    assert.equal(alerts[0].next_tool.name, "respace_queue");
    assert.deepEqual(alerts[0].post_ids.sort(), ["post_esc11111", "post_esc22222"]);
  });
});

test("escalation webhook fires once after the configured wait", async () => {
  const calls = [];
  await withEngine(
    async (engine, clock) => {
      engine.saveCadenceWorkspaceSettings({ webhook_url: "https://hooks.example.com/cadence", escalation_minutes: 60 });
      scheduledPost(engine, { id: "post_hook1111", platform: "x", at: "2026-12-24T15:00:00.000Z", caption: "One" });
      scheduledPost(engine, { id: "post_hook2222", platform: "x", at: "2026-12-24T15:30:00.000Z", caption: "Two" });
      engine.queueCadenceConflicts();
      clock.advance(59 * 60 * 1000);
      assert.equal((await engine.tickCadenceEscalation()).emitted.length, 0);
      clock.advance(2 * 60 * 1000);
      const first = await engine.tickCadenceEscalation();
      assert.equal(first.emitted.length, 1);
      assert.equal(first.emitted[0].event, "queue_cadence_conflict");
      const second = await engine.tickCadenceEscalation();
      assert.equal(second.emitted.length, 0);
      assert.equal(calls.length, 1);
      assert.equal(JSON.parse(calls[0].body).event, "queue_cadence_conflict");
    },
    {
      fetchImpl: async (url, options) => {
        calls.push({ url, body: options.body });
        return { ok: true, status: 200 };
      },
    },
  );
});

test("Re-space Queue stays hidden on a clean calendar and appears when the queue conflicts", async () => {
  const home = mkdtempSync(join(tmpdir(), "postpath-cadence-ui-"));
  const engine = createEngine({ home, env: { POSTPATH_NO_BROWSER: "1" }, now: () => NOW });
  const desk = createDeskServer({ engine, env: { POSTPATH_NO_BROWSER: "1" }, port: 0 });
  try {
    await engine.upsertProfile({ id: "acme", name: "Acme", timezone: "America/New_York" });
    await desk.start({ open: false });
    const cleanCalendar = await fetch(`http://127.0.0.1:${desk.port}/?tab=calendar`).then((res) => res.text());
    const cleanQueue = await fetch(`http://127.0.0.1:${desk.port}/owner`).then((res) => res.text());
    assert.equal(cleanCalendar.includes("Re-space Queue"), false);
    assert.equal(cleanQueue.includes("Re-space Queue"), false);
    assert.equal(cleanCalendar.includes("data-cadence-conflict"), false);

    scheduledPost(engine, { id: "post_ui111111", platform: "facebook", at: "2026-12-24T15:00:00.000Z", caption: "One" });
    scheduledPost(engine, { id: "post_ui222222", platform: "facebook", at: "2026-12-24T15:10:00.000Z", caption: "Two" });
    const busyCalendar = await fetch(`http://127.0.0.1:${desk.port}/?tab=calendar`).then((res) => res.text());
    const busyQueue = await fetch(`http://127.0.0.1:${desk.port}/owner`).then((res) => res.text());
    assert.match(busyCalendar, /Re-space Queue/);
    assert.match(busyQueue, /Re-space Queue/);
    assert.match(busyQueue, /data-cadence-conflict/);
  } finally {
    await desk.stop();
    await engine.oauth.stop();
    rmSync(home, { recursive: true, force: true });
  }
});

test("nextOpenCadenceSlot prefers a LinkedIn weekday", () => {
  const saturday = Date.parse("2026-12-26T15:00:00.000Z");
  const slot = nextOpenCadenceSlot({
    posts: [],
    profile: { id: "acme", timezone: "America/New_York" },
    platform: "linkedin",
    from: saturday,
    now: saturday,
  });
  const weekday = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short" }).format(new Date(slot));
  assert.notEqual(weekday, "Sat");
  assert.notEqual(weekday, "Sun");
});

test("planBrandRespace keeps posts on the same brand apart", () => {
  const profile = { id: "acme", timezone: "America/New_York" };
  const posts = [
    { id: "a", profile_id: "acme", platform: "tiktok", status: "scheduled", scheduled_at: "2026-12-24T15:00:00.000Z", created_at: "2026-12-23T10:00:00.000Z" },
    { id: "b", profile_id: "acme", platform: "tiktok", status: "scheduled", scheduled_at: "2026-12-24T15:30:00.000Z", created_at: "2026-12-23T11:00:00.000Z" },
  ];
  const planned = planBrandRespace({ posts, profile, now: NOW });
  assert.ok(Math.abs(Date.parse(planned[1].to) - Date.parse(planned[0].to)) >= 4 * 36e5);
});
