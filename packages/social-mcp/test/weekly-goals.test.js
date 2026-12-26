import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createEngine } from "../src/engine.js";
import { createDeskServer } from "../src/desk/server.js";
import { createSocialMcpServer } from "../src/mcp/tools.js";
import { gateEngineForExternal } from "../src/mcp/youtubeGate.js";
import { workspacePage, esc } from "../src/pages.js";
import {
  WEEKLY_GOAL_DEFAULTS,
  computeWeeklyGoals,
  weekWindow,
  WEEKLY_GOAL_RULE,
  weeklyGoalsCardHtml,
  weeklyGoalsFromEngine,
  weeklyTargetFor,
} from "../src/weeklyGoals.js";

const NOW = Date.parse("2026-12-23T15:00:00.000Z"); // Wednesday 10:00 in America/New_York

function post(fields) {
  return {
    id: fields.id,
    profile_id: fields.profile_id || "acme",
    platform: fields.platform,
    status: fields.status,
    caption: fields.caption || "Hello",
    published_at: fields.published_at || null,
    scheduled_at: fields.scheduled_at || null,
    sample_only: Boolean(fields.sample_only),
    tiktok_publish_mode: fields.tiktok_publish_mode,
    published_url: fields.published_url,
    updated_at: fields.updated_at || fields.published_at || fields.scheduled_at || new Date(NOW).toISOString(),
  };
}

test("week window is Monday 00:00 through Sunday 23:59 in the workspace time zone", () => {
  const window = weekWindow(NOW, "America/New_York");
  assert.equal(window.week_start, "2026-12-21");
  assert.equal(window.week_end, "2026-12-27");
  assert.equal(window.start_iso, "2026-12-21T05:00:00.000Z");
  assert.equal(new Date(window.end).toISOString(), "2026-12-28T05:00:00.000Z");
  assert.equal(window.end_iso, "2026-12-28T04:59:59.999Z");
});

test("timezone boundaries keep Sunday night in the previous week", () => {
  const window = weekWindow(NOW, "America/New_York");
  const sundayNight = Date.parse("2026-12-21T04:59:59.000Z");
  const mondayMorning = Date.parse("2026-12-21T05:00:00.000Z");
  assert.equal(sundayNight < window.start, true);
  assert.equal(mondayMorning >= window.start && mondayMorning < window.end, true);

  const auckland = weekWindow(NOW, "Pacific/Auckland");
  assert.equal(auckland.week_start, "2026-12-21");
  assert.notEqual(auckland.start_iso, window.start_iso);
});

test("platform defaults and cadence weekly overrides set the target", () => {
  assert.equal(WEEKLY_GOAL_DEFAULTS.instagram, 7);
  assert.equal(WEEKLY_GOAL_DEFAULTS.facebook, 7);
  assert.equal(WEEKLY_GOAL_DEFAULTS.youtube, 3);
  assert.equal(WEEKLY_GOAL_DEFAULTS.linkedin, 5);
  assert.equal(WEEKLY_GOAL_DEFAULTS.pinterest, 10);
  assert.equal(WEEKLY_GOAL_DEFAULTS.x, 14);
  assert.equal(WEEKLY_GOAL_DEFAULTS.tiktok, 5);
  assert.equal(weeklyTargetFor("facebook", { cadence: { facebook: { weekly: 4 } } }), 4);
});

test("published and scheduled posts fill covered_count and remaining gaps", () => {
  const report = computeWeeklyGoals({
    now: NOW,
    timeZone: "America/New_York",
    profiles: [{ id: "acme", name: "Acme", timezone: "America/New_York" }],
    connections: [
      { profile_id: "acme", platform: "facebook", status: "connected" },
      { profile_id: "acme", platform: "instagram", status: "connected" },
    ],
    posts: [
      post({ id: "p1", platform: "facebook", status: "published", published_at: "2026-12-22T15:00:00.000Z" }),
      post({ id: "p2", platform: "facebook", status: "published", published_at: "2026-12-23T12:00:00.000Z" }),
      post({ id: "s1", platform: "facebook", status: "scheduled", scheduled_at: "2026-12-24T16:00:00.000Z" }),
      post({ id: "d1", platform: "facebook", status: "draft", scheduled_at: "2026-12-24T18:00:00.000Z" }),
      post({ id: "old", platform: "facebook", status: "published", published_at: "2026-12-21T04:59:00.000Z" }),
      post({ id: "ig1", platform: "instagram", status: "published", published_at: "2026-12-22T18:00:00.000Z" }),
    ],
  });
  const facebook = report.goals.find((row) => row.platform === "facebook");
  const instagram = report.goals.find((row) => row.platform === "instagram");
  assert.equal(facebook.weekly_target, 7);
  assert.equal(facebook.published_count, 2);
  assert.equal(facebook.scheduled_count, 1);
  assert.equal(facebook.covered_count, 3);
  assert.equal(facebook.remaining_count, 4);
  assert.equal(facebook.status, "on_track");
  assert.equal(instagram.published_count, 1);
  assert.equal(instagram.remaining_count, 6);
  assert.equal(report.summary.hit, 0);
  assert.equal(report.summary.remaining_posts, 10);
});

test("a platform that meets its weekly target is hit", () => {
  const posts = Array.from({ length: 7 }, (_, index) =>
    post({
      id: `fb${index}`,
      platform: "facebook",
      status: "published",
      published_at: `2026-12-2${index + 1}T16:00:00.000Z`,
    }),
  );
  const report = computeWeeklyGoals({
    now: NOW,
    timeZone: "America/New_York",
    profiles: [{ id: "acme", name: "Acme", timezone: "America/New_York" }],
    connections: [{ profile_id: "acme", platform: "facebook", status: "connected" }],
    posts,
  });
  assert.equal(report.goals[0].status, "hit");
  assert.equal(report.goals[0].remaining_count, 0);
  assert.equal(report.summary.all_hit, true);
});

test("TikTok inbox handoffs do not count as published", () => {
  const report = computeWeeklyGoals({
    now: NOW,
    timeZone: "America/New_York",
    profiles: [{ id: "acme", name: "Acme", timezone: "America/New_York" }],
    connections: [{ profile_id: "acme", platform: "tiktok", status: "connected" }],
    posts: [
      post({
        id: "inbox",
        platform: "tiktok",
        status: "handed_off",
        tiktok_publish_mode: "inbox",
        published_at: "2026-12-22T16:00:00.000Z",
      }),
      post({
        id: "live",
        platform: "tiktok",
        status: "published",
        published_url: "https://www.tiktok.com/@acme/video/1",
        published_at: "2026-12-23T16:00:00.000Z",
      }),
    ],
  });
  assert.equal(report.goals[0].published_count, 1);
  assert.equal(report.goals[0].remaining_count, 4);
});

test("engine weekly goals honor brand timezone and cadence override", async () => {
  const home = mkdtempSync(join(tmpdir(), "postpath-weekly-goals-"));
  const engine = createEngine({ home, env: { POSTPATH_NO_BROWSER: "1" }, now: () => NOW });
  try {
    await engine.upsertProfile({ id: "acme", name: "Acme", timezone: "America/New_York" });
    engine.store.saveConnection({ profile_id: "acme", platform: "facebook", account_label: "Acme" }, { page_access_token: "t" });
    engine.updateBrandCadence({ profile_id: "acme", cadence: { facebook: { weekly: 3, max_per_day: 2, min_gap_hours: 6 } } });
    engine.store.savePost(post({ id: "p1", platform: "facebook", status: "published", published_at: "2026-12-22T15:00:00.000Z" }));
    engine.store.savePost(post({ id: "s1", platform: "facebook", status: "scheduled", scheduled_at: "2026-12-25T15:00:00.000Z" }));
    const report = engine.weeklyGoals();
    assert.equal(report.time_zone, "America/New_York");
    assert.equal(report.goals[0].weekly_target, 3);
    assert.equal(report.goals[0].covered_count, 2);
    assert.equal(report.goals[0].remaining_count, 1);
    assert.equal(weeklyGoalsFromEngine(engine).goals[0].remaining_count, 1);
  } finally {
    await engine.oauth.stop();
    rmSync(home, { recursive: true, force: true });
  }
});

test("compact queue HTML shows weekly goals without jargon", () => {
  const report = computeWeeklyGoals({
    now: NOW,
    timeZone: "America/New_York",
    profiles: [{ id: "acme", name: "Acme", timezone: "America/New_York" }],
    connections: [
      { profile_id: "acme", platform: "facebook", status: "connected" },
      { profile_id: "acme", platform: "instagram", status: "connected" },
    ],
    posts: [
      ...Array.from({ length: 7 }, (_, index) =>
        post({ id: `ig${index}`, platform: "instagram", status: "published", published_at: "2026-12-22T16:00:00.000Z" }),
      ),
      post({ id: "fb1", platform: "facebook", status: "published", published_at: "2026-12-22T16:00:00.000Z" }),
    ],
  });
  const html = weeklyGoalsCardHtml(report, { esc });
  assert.match(html, /This week's goals/);
  assert.match(html, new RegExp(WEEKLY_GOAL_RULE.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.match(html, /This week: 1 of 2 platform goals hit · 6 posts left to fill the week/);
  assert.match(html, /Instagram: 7\/7 · Goal hit/);
  assert.match(html, /Facebook: 1\/7 · 6 more needed/);
  assert.doesNotMatch(html, /weekly_target|covered_count|profile_id/);

  const page = workspacePage({
    tab: "queue",
    profiles: [{ id: "acme", name: "Acme", timezone: "America/New_York" }],
    connections: [
      { profile_id: "acme", platform: "facebook", status: "connected" },
      { profile_id: "acme", platform: "instagram", status: "connected" },
    ],
    posts: report.goals.length
      ? [
          ...Array.from({ length: 7 }, (_, index) =>
            post({ id: `ig${index}`, platform: "instagram", status: "published", published_at: "2026-12-22T16:00:00.000Z" }),
          ),
          post({ id: "fb1", platform: "facebook", status: "published", published_at: "2026-12-22T16:00:00.000Z" }),
        ]
      : [],
    pendingItems: [
      {
        kind: "post",
        id: "draft1",
        profile_id: "acme",
        platform: "facebook",
        caption: "Draft",
        content_hash: "abc",
      },
    ],
    ownerSignedIn: true,
  });
  assert.match(page, /data-weekly-goals/);
  assert.match(page, /This week's goals/);
  assert.match(page, /once a platform hits its daily or weekly goal/);
  const goalsAt = page.indexOf("data-weekly-goals");
  const approveAt = page.indexOf("Approve all");
  assert.equal(goalsAt > 0 && approveAt > goalsAt, true);
});

test("owner snapshot and queue page expose weekly goals", async () => {
  const home = mkdtempSync(join(tmpdir(), "postpath-weekly-http-"));
  const env = { SOCIAL_MCP_OAUTH_PORT: "0", SOCIAL_MCP_DESK_PORT: "0", POSTPATH_NO_BROWSER: "1" };
  const engine = createEngine({ home, env, now: () => NOW });
  const desk = createDeskServer({ engine, env, port: 0 });
  try {
    await engine.upsertProfile({ id: "acme", name: "Acme", timezone: "America/New_York" });
    engine.store.saveConnection({ profile_id: "acme", platform: "facebook", account_label: "Acme" }, { page_access_token: "t" });
    engine.store.savePost(post({ id: "p1", platform: "facebook", status: "published", published_at: "2026-12-22T15:00:00.000Z" }));
    const { url } = await desk.start({ open: false });
    const status = await fetch(`${url}api/status`).then((res) => res.json());
    assert.equal(status.ok, true);
    assert.equal(status.weekly_goals.goals[0].platform, "facebook");
    assert.equal(status.weekly_goals.goals[0].published_count, 1);
    assert.equal(status.weekly_goals.goals[0].remaining_count, 6);
    const html = await fetch(`${url}owner`).then((res) => res.text());
    assert.match(html, /This week's goals/);
    assert.match(html, /once a platform hits its daily or weekly goal/);
    assert.match(html, /Facebook: 1\/7 · 6 more needed/);
  } finally {
    await desk.stop();
    await engine.oauth.stop();
    rmSync(home, { recursive: true, force: true });
  }
});

test("MCP get_weekly_goals is read-only and hides YouTube from external callers", async () => {
  const home = mkdtempSync(join(tmpdir(), "postpath-weekly-mcp-"));
  const engine = createEngine({ home, env: { POSTPATH_NO_BROWSER: "1" }, now: () => NOW });
  try {
    await engine.upsertProfile({ id: "acme", name: "Acme", timezone: "America/New_York" });
    engine.store.saveConnection({ profile_id: "acme", platform: "facebook", account_label: "Acme" }, { page_access_token: "t" });
    engine.store.saveConnection({ profile_id: "acme", platform: "youtube", account_label: "Acme YT" }, { refresh_token: "t" });
    engine.store.savePost(post({ id: "yt1", platform: "youtube", status: "published", published_at: "2026-12-22T15:00:00.000Z" }));
    const web = engine.weeklyGoals();
    assert.equal(web.goals.some((row) => row.platform === "youtube"), true);

    const gated = gateEngineForExternal(engine).weeklyGoals();
    assert.equal(gated.goals.some((row) => row.platform === "youtube"), false);
    assert.equal(gated.goals.some((row) => row.platform === "facebook"), true);

    const { server } = createSocialMcpServer({ engine });
    const client = new Client({ name: "weekly-goals-test", version: "0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);
    const listed = await client.listTools();
    const tool = listed.tools.find((row) => row.name === "get_weekly_goals");
    assert.ok(tool);
    assert.equal(tool.annotations?.readOnlyHint, true);
    const result = await client.callTool({ name: "get_weekly_goals", arguments: { profile_id: "acme" } });
    const payload = JSON.parse(result.content[0].text);
    assert.equal(payload.goals.some((row) => row.platform === "youtube"), false);
    assert.equal(payload.goals.some((row) => row.platform === "facebook"), true);
    await client.close();
  } finally {
    await engine.oauth.stop();
    rmSync(home, { recursive: true, force: true });
  }
});
