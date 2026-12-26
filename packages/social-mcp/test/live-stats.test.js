import assert from "node:assert/strict";
import { test } from "node:test";
import { LIVE_STATS_KEYS, VIRAL_CRITERIA, collectLiveStats, isViralMilestone } from "../src/liveStats.js";
import { workspacePage } from "../src/pages.js";
import { ORIGIN, withTeamDesk } from "./helpers/teamDesk.js";

const DAY = 24 * 60 * 60 * 1000;

function publishedPost({ id, profile_id = "acme", platform = "facebook", daysAgo = 1, caption = "Secret caption" }) {
  const at = new Date(Date.now() - daysAgo * DAY).toISOString();
  return {
    id,
    profile_id,
    platform,
    status: "published",
    caption,
    created_at: at,
    published_at: at,
    published_url: `https://www.facebook.com/secret/${id}`,
  };
}

function saveMetrics(engine, { profile_id = "acme", post_id, platform = "facebook", views = 0, reach = 0 }) {
  const published_at = Date.now() - DAY;
  engine.store.sqlite
    .prepare(
      `INSERT INTO post_metrics(profile_id, post_id, platform, format, published_at, views, reach, likes, comments, shares, saves, measured_at, attempted_at)
       VALUES (?, ?, ?, 'text', ?, ?, ?, 1, 0, 0, 0, ?, ?)`,
    )
    .run(profile_id, post_id, platform, published_at, views, reach, Date.now(), Date.now());
}

async function readStats(desk, origin = "https://postpath.dev") {
  const res = await desk.open("/api/public/live-stats", "", { origin, accept: "application/json" });
  return { res, body: JSON.parse(await res.text()) };
}

test("viral milestone math uses 10k views or 10x channel baseline and never YouTube", () => {
  assert.equal(isViralMilestone({ platform: "facebook", post_id: "a", views: 10_000, reach: 100 }, []), true);
  assert.equal(isViralMilestone({ platform: "instagram", post_id: "b", views: 200, reach: 12_000 }, []), true);
  assert.equal(isViralMilestone({ platform: "youtube", post_id: "c", views: 50_000, reach: 50_000 }, []), false);
  const channel = [
    { post_id: "1", views: 100 },
    { post_id: "2", views: 120 },
    { post_id: "3", views: 80 },
    { post_id: "hot", views: 1_200 },
  ];
  assert.equal(isViralMilestone({ platform: "facebook", post_id: "hot", views: 1_200, reach: 900 }, channel), true);
  assert.equal(isViralMilestone({ platform: "facebook", post_id: "1", views: 100, reach: 90 }, channel), false);
});

test("the settings toggle is off by default and hidden from teammates who cannot manage", () => {
  const owner = workspacePage({
    tab: "settings",
    profiles: [{ id: "acme", name: "Acme" }],
    userEmail: "ada@example.com",
    notifications: { email: "ada@example.com", prefs: { problems: true } },
  });
  assert.match(owner, /Share anonymized viral milestones on PostPath's live chart/);
  assert.match(owner, /never shares brand names, handles, or post content/);
  assert.match(owner, /YouTube data is never included/);
  assert.doesNotMatch(owner, /name="share_public_viral_stats"[^>]*checked/);

  const editor = workspacePage({
    tab: "settings",
    profiles: [{ id: "acme", name: "Acme" }],
    userEmail: "ed@example.com",
    access: { role: "editor", roleLabel: "Editor", manage: false, approve: false, connectAi: false, commandCenter: false, member: true, email: "ed@example.com", workspaces: [] },
  });
  assert.doesNotMatch(editor, /share_public_viral_stats/);
});

test("opt-in defaults off, persists, and rejects unsigned or non-owner writes", async () => {
  await withTeamDesk(50191, async (desk) => {
    const owner = await desk.workspace("owner-live@example.com", { brand: "Northside Coffee", id: "acme" });
    assert.equal(owner.engine.store.workspaceSettings.sharePublicViralStats(), false);

    const settings = await (await desk.open("/?tab=settings", owner.cookie)).text();
    assert.match(settings, /Share anonymized viral milestones on PostPath's live chart/);
    assert.doesNotMatch(settings, /name="share_public_viral_stats"[^>]*checked/);

    const unsigned = await desk.post("/workspace/viral-stats", { share_public_viral_stats: "1" });
    assert.equal(unsigned.status, 401);

    const editor = await desk.join(owner, "editor-live@example.com", "editor");
    const forbidden = await desk.post("/workspace/viral-stats", { share_public_viral_stats: "1" }, editor.cookie);
    assert.equal(forbidden.status, 403);
    assert.equal(owner.engine.store.workspaceSettings.sharePublicViralStats(), false);

    const saved = await desk.post("/workspace/viral-stats", { share_public_viral_stats: "1" }, owner.cookie);
    assert.equal(saved.status, 303);
    assert.equal(saved.headers.get("location"), "/?tab=settings&saved=1&done=viral_on");
    assert.equal(owner.engine.store.workspaceSettings.sharePublicViralStats(), true);
    assert.match(await (await desk.open("/?tab=settings", owner.cookie)).text(), /name="share_public_viral_stats"[^>]*checked/);

    const read = await desk.open("/api/workspace/viral-stats", owner.cookie, { accept: "application/json" });
    assert.equal(read.status, 200);
    assert.deepEqual(await read.json(), { ok: true, share_public_viral_stats: true });

    const jsonOff = await fetch(`${desk.base}/api/workspace/viral-stats`, {
      method: "POST",
      headers: { cookie: owner.cookie, origin: ORIGIN, accept: "application/json", "content-type": "application/json" },
      body: JSON.stringify({ share_public_viral_stats: false }),
    });
    assert.equal(jsonOff.status, 200);
    assert.deepEqual(await jsonOff.json(), { ok: true, share_public_viral_stats: false });
    assert.equal(owner.engine.store.workspaceSettings.sharePublicViralStats(), false);

    const noOrigin = await fetch(`${desk.base}/api/workspace/viral-stats`, {
      method: "POST",
      headers: { cookie: owner.cookie, accept: "application/json", "content-type": "application/json" },
      body: JSON.stringify({ share_public_viral_stats: true }),
    });
    assert.equal(noOrigin.status, 403);
  });
});

test("public live stats stay anonymized, honor opt-in, exclude YouTube, cache, and set CORS", async () => {
  await withTeamDesk(50192, async (desk) => {
    const opted = await desk.workspace("opted@example.com", { brand: "Secret Bakery", id: "bakery" });
    const quiet = await desk.workspace("quiet@example.com", { brand: "Hidden Gym", id: "gym" });

    opted.engine.store.savePost(publishedPost({ id: "opt_fb", profile_id: "bakery", platform: "facebook", daysAgo: 2, caption: "opted-secret-caption" }));
    opted.engine.store.savePost(publishedPost({ id: "opt_yt", profile_id: "bakery", platform: "youtube", daysAgo: 1, caption: "youtube-secret" }));
    quiet.engine.store.savePost(publishedPost({ id: "quiet_fb", profile_id: "gym", platform: "facebook", daysAgo: 3, caption: "quiet-secret-caption" }));
    saveMetrics(opted.engine, { profile_id: "bakery", post_id: "opt_fb", platform: "facebook", views: 25_000, reach: 20_000 });
    saveMetrics(opted.engine, { profile_id: "bakery", post_id: "opt_yt", platform: "youtube", views: 90_000, reach: 90_000 });
    saveMetrics(quiet.engine, { profile_id: "gym", post_id: "quiet_fb", platform: "facebook", views: 40_000, reach: 30_000 });

    const first = await readStats(desk);
    assert.equal(first.res.status, 200);
    assert.equal(first.res.headers.get("access-control-allow-origin"), "https://postpath.dev");
    assert.match(first.res.headers.get("vary"), /Origin/);
    assert.equal(first.res.headers.get("cache-control"), "public, max-age=60");
    assert.deepEqual(Object.keys(first.body).sort(), [...LIVE_STATS_KEYS]);
    const dumped = JSON.stringify(first.body);
    assert.doesNotMatch(dumped, /Secret Bakery|Hidden Gym|opted@example.com|quiet@example.com|opted-secret|quiet-secret|youtube-secret|bakery|gym|tenant/i);
    assert.equal(first.body.viralPostsCount, 0, "viral stays 0 until a workspace opts in");
    assert.equal(first.body.optedInWorkspacesCount, 0);
    assert.equal(first.body.viralCriteria, VIRAL_CRITERIA);
    assert.ok(first.body.totalPostsAutomated >= 3);
    assert.equal(first.body.dailySeries.length, 30);
    assert.ok(first.body.dailySeries.every((row) => /^\d{4}-\d{2}-\d{2}$/.test(row.date) && Number.isInteger(row.count)));
    assert.equal(typeof first.body.updatedAt, "string");

    opted.engine.store.workspaceSettings.setSharePublicViralStats(true);
    const cached = await readStats(desk);
    assert.equal(cached.body.viralPostsCount, 0, "the 60-second cache still serves the previous aggregate");
    assert.equal(cached.body.optedInWorkspacesCount, 0);

    await new Promise((resolve) => setTimeout(resolve, 0));
    desk; // cache is process-local; force expiry by waiting past TTL in the dedicated cache assertion below

    const www = await desk.open("/api/public/live-stats", "", { origin: "https://www.postpath.dev", accept: "application/json" });
    assert.equal(www.headers.get("access-control-allow-origin"), "https://www.postpath.dev");
    const local = await desk.open("/api/public/live-stats", "", { origin: "http://127.0.0.1:5173", accept: "application/json" });
    assert.equal(local.headers.get("access-control-allow-origin"), "http://127.0.0.1:5173");
    const stranger = await desk.open("/api/public/live-stats", "", { origin: "https://evil.example", accept: "application/json" });
    assert.equal(stranger.headers.get("access-control-allow-origin"), null);

    const preflight = await fetch(`${desk.base}/api/public/live-stats`, {
      method: "OPTIONS",
      headers: { origin: "https://postpath.dev" },
    });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get("access-control-allow-origin"), "https://postpath.dev");

    const posted = await desk.post("/api/public/live-stats", {}, opted.cookie);
    assert.ok(posted.status >= 400);
  });
});

test("TikTok inbox handoffs are excluded from public live-stats published totals", async () => {
  await withTeamDesk(0, async (desk) => {
    const owner = await desk.workspace("inbox-stats@example.com", { brand: "Inbox Brand", id: "inbox" });
    const before = await collectLiveStats({ runtime: desk.runtime });
    owner.engine.store.savePost(publishedPost({ id: "live_fb", profile_id: "inbox", platform: "facebook", daysAgo: 1 }));
    owner.engine.store.savePost({
      id: "tt_inbox",
      profile_id: "inbox",
      platform: "tiktok",
      status: "handed_off",
      caption: "Inbox only",
      created_at: new Date(Date.now() - DAY).toISOString(),
      published_at: new Date(Date.now() - DAY).toISOString(),
      published_url: null,
      tiktok_publish_mode: "inbox",
      handoff: "tiktok_inbox",
    });
    owner.engine.store.savePost({
      id: "tt_legacy",
      profile_id: "inbox",
      platform: "tiktok",
      status: "published",
      caption: "Legacy inbox stored as published",
      created_at: new Date(Date.now() - DAY).toISOString(),
      published_at: new Date(Date.now() - DAY).toISOString(),
      published_url: null,
      tiktok_publish_mode: "inbox",
    });

    const after = await collectLiveStats({ runtime: desk.runtime });
    assert.equal(after.totalPostsAutomated, before.totalPostsAutomated + 1);
    assert.equal(
      after.dailySeries.reduce((sum, row) => sum + row.count, 0),
      before.dailySeries.reduce((sum, row) => sum + row.count, 0) + 1,
    );
    const stats = await readStats(desk);
    assert.equal(stats.body.totalPostsAutomated, after.totalPostsAutomated);
    assert.deepEqual(stats.body.dailySeries, after.dailySeries);
  });
});

test("after cache expiry, opted-in Facebook wins count and YouTube still does not", async () => {
  await withTeamDesk(50193, async (desk) => {
    const opted = await desk.workspace("viral@example.com", { brand: "Viral Brand", id: "viral" });
    opted.engine.store.savePost(publishedPost({ id: "fb1", profile_id: "viral", platform: "facebook", daysAgo: 1 }));
    opted.engine.store.savePost(publishedPost({ id: "yt1", profile_id: "viral", platform: "youtube", daysAgo: 1 }));
    saveMetrics(opted.engine, { profile_id: "viral", post_id: "fb1", platform: "facebook", views: 18_000, reach: 12_000 });
    saveMetrics(opted.engine, { profile_id: "viral", post_id: "yt1", platform: "youtube", views: 80_000, reach: 80_000 });

    const before = await readStats(desk);
    assert.equal(before.body.viralPostsCount, 0);

    const saved = await desk.post("/workspace/viral-stats", { share_public_viral_stats: "1" }, opted.cookie);
    assert.equal(saved.status, 303);

    const after = await readStats(desk);
    assert.equal(after.body.optedInWorkspacesCount, 1);
    assert.equal(after.body.viralPostsCount, 1, "only the opted-in Facebook post counts");
    assert.doesNotMatch(JSON.stringify(after.body), /Viral Brand|viral@example.com|yt1|fb1/);
  });
});
