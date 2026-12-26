import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createEngine } from "../src/engine.js";
import { minGapHours, spaceScheduledAt, findDuplicateWarning } from "../src/scheduleGuard.js";

const NOW = Date.parse("2026-12-23T12:00:00.000Z");

async function withEngine(fn) {
  const home = mkdtempSync(join(tmpdir(), "postpath-space-"));
  const engine = createEngine({ home, env: { POSTPATH_NO_BROWSER: "1" }, now: () => NOW });
  try {
    await engine.upsertProfile({ id: "acme", name: "Acme", timezone: "America/New_York" });
    await fn(engine);
  } finally {
    await engine.oauth.stop();
    rmSync(home, { recursive: true, force: true });
  }
}

test("two Facebook posts requested for the same hour space at least 4 hours apart", async () => {
  await withEngine(async (engine) => {
    const when = "2026-12-24T17:00:00.000Z";
    const first = await engine.createDraft({ profile_id: "acme", platform: "facebook", caption: "Morning espresso is ready for the first wave of regulars today.", scheduled_at: when });
    const second = await engine.createDraft({ profile_id: "acme", platform: "facebook", caption: "Afternoon pastry case is stocked for the second wave of regulars today.", scheduled_at: when });
    const gap = Math.abs(Date.parse(second.post.scheduled_at) - Date.parse(first.post.scheduled_at)) / 36e5;
    assert.ok(gap >= 4, `gap was ${gap}`);
    if (second.schedule_adjusted) {
      assert.equal(second.schedule_adjusted.min_gap_hours, 4);
      assert.equal(second.schedule_adjusted.original_scheduled_at, new Date(when).toISOString());
    }
  });
});

test("LinkedIn, YouTube, and Pinterest enforce their own minimum gaps", () => {
  assert.equal(minGapHours("linkedin"), 18);
  assert.equal(minGapHours("youtube"), 12);
  assert.equal(minGapHours("pinterest"), 2);
  const posts = [
    { id: "a", profile_id: "acme", platform: "linkedin", status: "scheduled", scheduled_at: "2026-12-24T15:00:00.000Z" },
  ];
  const linkedin = spaceScheduledAt({
    posts,
    profile: { id: "acme", timezone: "America/New_York" },
    platform: "linkedin",
    scheduledAt: "2026-12-24T16:00:00.000Z",
    now: NOW,
  });
  assert.ok(linkedin.schedule_adjusted);
  assert.ok(Math.abs(Date.parse(linkedin.scheduled_at) - Date.parse(posts[0].scheduled_at)) >= 18 * 36e5);

  const youtube = spaceScheduledAt({
    posts: [{ id: "y", profile_id: "acme", platform: "youtube", status: "draft", scheduled_at: "2026-12-24T19:00:00.000Z" }],
    profile: { id: "acme", timezone: "America/New_York" },
    platform: "youtube",
    format: "video",
    scheduledAt: "2026-12-24T20:00:00.000Z",
    now: NOW,
  });
  assert.ok(Math.abs(Date.parse(youtube.scheduled_at) - Date.parse("2026-12-24T19:00:00.000Z")) >= 12 * 36e5);

  const pin = spaceScheduledAt({
    posts: [{ id: "p", profile_id: "acme", platform: "pinterest", status: "scheduled", scheduled_at: "2026-12-24T15:00:00.000Z" }],
    profile: { id: "acme", timezone: "America/New_York" },
    platform: "pinterest",
    scheduledAt: "2026-12-24T16:00:00.000Z",
    now: NOW,
  });
  assert.ok(Math.abs(Date.parse(pin.scheduled_at) - Date.parse("2026-12-24T15:00:00.000Z")) >= 2 * 36e5);
});

test("duplicate captions on the same brand and platform are flagged", async () => {
  await withEngine(async (engine) => {
    const first = await engine.createDraft({
      profile_id: "acme",
      platform: "facebook",
      caption: "Saturday espresso flight is ready for the neighborhood regulars this weekend.",
    });
    const warning = findDuplicateWarning({
      posts: engine.store.listPosts(),
      post: {
        id: "new",
        profile_id: "acme",
        platform: "facebook",
        caption: first.post.caption,
        status: "draft",
      },
      now: NOW,
    });
    assert.ok(warning);
    assert.match(warning.reason, /repeat/i);
  });
});
