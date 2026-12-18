import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createEngine } from "../src/engine.js";
import { createSocialMcpServer } from "../src/mcp/server.js";
import { setNetworkAutoPost } from "../src/autoPost.js";
import { zonedParts, zonedTimeToUtc } from "../src/insights/tz.js";
import { allowedBatchRoots } from "../src/insights/batch.js";

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

async function setup(fetchImpl) {
  const home = mkdtempSync(path.join(tmpdir(), "postpath-insights-"));
  const calls = [];
  const engine = createEngine({
    home,
    env: { ANTHROPIC_API_KEY: "" },
    fetchImpl: async (url, init) => {
      calls.push({ url: String(url), auth: init?.headers?.authorization || null });
      if (!fetchImpl) throw new Error("unexpected network call " + url);
      return fetchImpl(String(url), init);
    },
    publishers: {
      youtube: async () => ({ platform_post_id: "x" }),
      facebook: async () => ({ platform_post_id: "x" }),
      instagram: async () => ({ platform_post_id: "x" }),
    },
  });
  engine.store.upsertProfile({ id: "acme", name: "Acme" });
  engine.store.upsertProfile({ id: "other", name: "Other" });
  const { server } = createSocialMcpServer({ engine, env: {}, auth: null });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "t", version: "0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  return {
    engine,
    calls,
    home,
    async call(name, args = {}) {
      const res = await client.callTool({ name, arguments: args });
      const text = res.content?.[0]?.text || "{}";
      return { isError: Boolean(res.isError), body: JSON.parse(text) };
    },
    async tools() {
      return (await client.listTools()).tools.map((t) => t.name);
    },
    cleanup() {
      rmSync(home, { recursive: true, force: true });
    },
  };
}

function connectYouTube(engine, scope = "https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly https://www.googleapis.com/auth/youtube.force-ssl") {
  engine.store.saveConnection(
    { profile_id: "acme", platform: "youtube", account_label: "@acme", channel_id: "UC1" },
    { access_token: "YT_SECRET", refresh_token: "RT", expires_at: new Date(Date.now() + 3600_000).toISOString(), scope },
  );
}
function connectMeta(engine, platform) {
  engine.store.saveConnection(
    { profile_id: "acme", platform, account_label: "acme", page_id: "PAGE1", instagram_id: "IG1" },
    { page_access_token: "META_SECRET", expires_at: new Date(Date.now() + 86400_000).toISOString() },
  );
}

const ytFetch = async (url) => {
  if (url.includes("/channels?")) {
    return json({ items: [{ id: "UC1", snippet: { title: "Acme" }, statistics: { subscriberCount: "120", viewCount: "5000", videoCount: "9" }, contentDetails: { relatedPlaylists: { uploads: "UU1" } } }] });
  }
  if (url.includes("/playlistItems?")) return json({ items: [{ contentDetails: { videoId: "v1" } }, { contentDetails: { videoId: "v2" } }] });
  if (url.includes("/videos?")) {
    return json({
      items: [
        { id: "v1", snippet: { title: "One", publishedAt: "2026-12-01T23:00:00Z" }, statistics: { viewCount: "100", likeCount: "10", commentCount: "2" }, contentDetails: { duration: "PT45S" } },
        { id: "v2", snippet: { title: "Two", publishedAt: "2026-11-01T15:00:00Z" }, statistics: { viewCount: "50", likeCount: "5", commentCount: "1" }, contentDetails: { duration: "PT10M" } },
      ],
    });
  }
  return json({ error: { message: "unexpected " + url } }, 404);
};

test("new analytics, best-time, and batch tools are registered", async () => {
  const ctx = await setup();
  try {
    const names = await ctx.tools();
    for (const n of ["get_analytics", "get_post_metrics", "get_best_time_to_post", "batch_schedule_folder"]) assert.ok(names.includes(n), n);
  } finally {
    ctx.cleanup();
  }
});

test("YouTube analytics and post metrics use the Data API with a bearer token, and cache results", async () => {
  const ctx = await setup(ytFetch);
  try {
    connectYouTube(ctx.engine);
    const acc = await ctx.call("get_analytics", { profile_id: "acme", platform: "youtube", start_date: "2026-11-15", end_date: "2026-12-10" });
    assert.equal(acc.body.status, "ok");
    assert.equal(acc.body.account.subscribers, 120);
    assert.equal(acc.body.account.views, 5000);
    assert.equal(acc.body.cached, false);
    assert.ok(acc.body.notes.some((n) => n.includes("yt-analytics.readonly")), "notes missing analytics scope");
    assert.ok(ctx.calls.every((c) => c.auth === "Bearer YT_SECRET" && !c.url.includes("YT_SECRET")));

    const before = ctx.calls.length;
    const again = await ctx.call("get_analytics", { profile_id: "acme", platform: "youtube", start_date: "2026-11-15", end_date: "2026-12-10" });
    assert.equal(again.body.cached, true);
    assert.equal(ctx.calls.length, before, "cached query must not call the API");
    const refreshed = await ctx.call("get_analytics", { profile_id: "acme", platform: "youtube", start_date: "2026-11-15", end_date: "2026-12-10", refresh: true });
    assert.equal(refreshed.body.cached, false);
    assert.ok(ctx.calls.length > before);

    const posts = await ctx.call("get_post_metrics", { profile_id: "acme", platform: "youtube", start_date: "2026-11-15", end_date: "2026-12-10" });
    assert.equal(posts.body.status, "ok");
    assert.equal(posts.body.posts.length, 1, "date range filters out the November video");
    assert.deepEqual(posts.body.posts[0].metrics, { views: 100, likes: 10, comments: 2 });
    assert.equal(posts.body.posts[0].content_type, "short");
    assert.ok(!JSON.stringify(posts.body).includes("YT_SECRET"));
  } finally {
    ctx.cleanup();
  }
});

test("YouTube missing read scope returns missing_scopes naming the scope", async () => {
  const ctx = await setup(ytFetch);
  try {
    connectYouTube(ctx.engine, "https://www.googleapis.com/auth/youtube.upload");
    const res = await ctx.call("get_analytics", { profile_id: "acme", platform: "youtube" });
    assert.equal(res.body.status, "missing_scopes");
    assert.deepEqual(res.body.missing_scopes, ["https://www.googleapis.com/auth/youtube.readonly"]);
    assert.match(res.body.message, /Reconnect/);
    assert.equal(ctx.calls.length, 0);
  } finally {
    ctx.cleanup();
  }
});

test("Instagram account and media insights are read from the Graph API", async () => {
  const ctx = await setup(async (url) => {
    if (/\/IG1\?fields=/.test(url)) return json({ username: "acme", followers_count: 300, follows_count: 50, media_count: 12 });
    if (url.includes("/IG1/insights")) {
      const metric = new URL(url).searchParams.get("metric");
      return json({ data: [{ name: metric, total_value: { value: 42 } }] });
    }
    if (url.includes("/IG1/media")) {
      return json({ data: [{ id: "m1", caption: "Reel", media_product_type: "REELS", timestamp: "2026-12-02T18:00:00+0000", permalink: "https://instagram.com/p/m1", like_count: 20, comments_count: 3 }] });
    }
    if (url.includes("/m1/insights")) {
      return json({ data: [{ name: "reach", values: [{ value: 900 }] }, { name: "views", values: [{ value: 1200 }] }, { name: "shares", values: [{ value: 4 }] }, { name: "saved", values: [{ value: 7 }] }] });
    }
    return json({ error: { message: "unexpected" } }, 404);
  });
  try {
    connectMeta(ctx.engine, "instagram");
    const acc = await ctx.call("get_analytics", { profile_id: "acme", platform: "instagram" });
    assert.equal(acc.body.status, "ok");
    assert.equal(acc.body.account.followers, 300);
    assert.equal(acc.body.period.reach, 42);
    const posts = await ctx.call("get_post_metrics", { profile_id: "acme", platform: "instagram", start_date: "2026-12-01", end_date: "2026-12-10" });
    assert.equal(posts.body.posts.length, 1);
    assert.equal(posts.body.posts[0].metrics.views, 1200);
    assert.equal(posts.body.posts[0].metrics.saves, 7);
    assert.equal(posts.body.posts[0].metrics.likes, 20);
    assert.ok(ctx.calls.every((c) => c.auth === "Bearer META_SECRET" && !c.url.includes("META_SECRET")));
  } finally {
    ctx.cleanup();
  }
});

test("Facebook page insights and post metrics; permission errors name missing scopes", async () => {
  let deny = false;
  const ctx = await setup(async (url) => {
    if (deny) return json({ error: { message: "(#10) Requires read_insights permission", code: 10 } }, 403);
    if (/\/PAGE1\?fields=/.test(url)) return json({ name: "Acme Page", followers_count: 80, fan_count: 75 });
    if (url.includes("/PAGE1/insights")) {
      const metric = new URL(url).searchParams.get("metric");
      return json({ data: [{ name: metric, values: [{ value: 10 }, { value: 15 }] }] });
    }
    if (url.includes("/PAGE1/posts")) {
      return json({ data: [{ id: "PAGE1_1", message: "Hello", created_time: "2026-12-03T14:00:00+0000", shares: { count: 2 }, comments: { summary: { total_count: 5 } }, reactions: { summary: { total_count: 11 } }, attachments: { data: [{ media_type: "video" }] } }] });
    }
    if (url.includes("/PAGE1_1/insights")) return json({ data: [{ name: "post_impressions", values: [{ value: 400 }] }, { name: "post_impressions_unique", values: [{ value: 350 }] }] });
    return json({ error: { message: "unexpected" } }, 404);
  });
  try {
    connectMeta(ctx.engine, "facebook");
    const acc = await ctx.call("get_analytics", { profile_id: "acme", platform: "facebook" });
    assert.equal(acc.body.status, "ok");
    assert.equal(acc.body.period.page_impressions, 25);
    const posts = await ctx.call("get_post_metrics", { profile_id: "acme", platform: "facebook", start_date: "2026-12-01", end_date: "2026-12-10" });
    assert.deepEqual(posts.body.posts[0].metrics, { reactions: 11, comments: 5, shares: 2, impressions: 400, reach: 350 });

    deny = true;
    const refused = await ctx.call("get_analytics", { profile_id: "acme", platform: "facebook", refresh: true });
    assert.equal(refused.body.status, "missing_scopes");
    assert.ok(refused.body.missing_scopes.includes("read_insights"));
    assert.match(refused.body.reconnect, /PostPath desk/);
  } finally {
    ctx.cleanup();
  }
});

test("disconnected, other-brand, and not-yet-implemented networks return structured statuses without API calls", async () => {
  const ctx = await setup();
  try {
    connectYouTube(ctx.engine);
    const other = await ctx.call("get_analytics", { profile_id: "other", platform: "youtube" });
    assert.equal(other.body.status, "not_connected", "brand isolation: other brand cannot use acme's connection");
    const fb = await ctx.call("get_post_metrics", { profile_id: "acme", platform: "facebook" });
    assert.equal(fb.body.status, "not_connected");
    const tiktok = await ctx.call("get_analytics", { profile_id: "acme", platform: "tiktok" });
    assert.equal(tiktok.body.status, "adapter_not_implemented");
    const unknown = await ctx.call("get_analytics", { profile_id: "nope", platform: "youtube" });
    assert.equal(unknown.isError, true);
    assert.equal(ctx.calls.length, 0);
  } finally {
    ctx.cleanup();
  }
});

function seedPosts(engine, platform, rows) {
  engine.store.updateSection("analyticsCache", (data) => {
    data.posts = data.posts || {};
    data.posts["acme:" + platform] = Object.fromEntries(rows.map((r, i) => ["p" + i, { id: "p" + i, ...r }]));
    return true;
  });
}

test("best time ranks measured windows by day and hour in the timezone", async () => {
  const ctx = await setup();
  try {
    // 23:00Z on Tuesdays is 18:00 America/New_York (EST); strong. Others weak.
    const rows = [];
    for (let i = 0; i < 6; i += 1) rows.push({ published_at: "2026-12-0" + (1 + (i % 1)) + "T23:00:00Z", metrics: { views: 1000, likes: 50 } });
    // Dec 1 2026 is a Tuesday. Add other weekdays with low views.
    rows.length = 0;
    for (const d of ["2026-12-01", "2026-12-08", "2026-12-15", "2026-11-24", "2026-11-17", "2026-11-10"]) rows.push({ published_at: d + "T23:00:00Z", metrics: { views: 1000, likes: 50 } });
    for (const d of ["2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06", "2026-12-07", "2026-12-09"]) rows.push({ published_at: d + "T14:00:00Z", metrics: { views: 100, likes: 2 } });
    seedPosts(ctx.engine, "facebook", rows);
    const res = await ctx.call("get_best_time_to_post", { profile_id: "acme", platform: "facebook" });
    assert.equal(res.body.source, "measured");
    assert.equal(res.body.timezone, "America/New_York");
    assert.equal(res.body.posts_with_metrics, 12);
    assert.equal(res.body.windows[0].day_of_week, "Tuesday");
    assert.equal(res.body.windows[0].hour, 18);
    assert.equal(res.body.windows[0].sample_count, 6);
    assert.ok(["high", "medium", "low"].includes(res.body.windows[0].confidence));
    const utc = await ctx.call("get_best_time_to_post", { profile_id: "acme", platform: "facebook", timezone: "UTC" });
    assert.equal(utc.body.windows[0].hour, 23);
  } finally {
    ctx.cleanup();
  }
});

test("best time with sparse data returns clearly labeled fallback windows", async () => {
  const ctx = await setup();
  try {
    seedPosts(ctx.engine, "tiktok", [{ published_at: "2026-12-01T23:00:00Z", metrics: { views: 10 } }]);
    const res = await ctx.call("get_best_time_to_post", { profile_id: "acme", platform: "tiktok" });
    assert.equal(res.body.source, "fallback");
    assert.equal(res.body.confidence, "low");
    assert.match(res.body.note, /generic defaults/);
    assert.ok(res.body.windows.length > 0);
    assert.ok(res.body.windows.every((w) => w.source === "fallback" && w.confidence === "low" && w.score === null));
    const bad = await ctx.call("get_best_time_to_post", { profile_id: "acme", platform: "tiktok", timezone: "Mars/Base" });
    assert.equal(bad.isError, true);
  } finally {
    ctx.cleanup();
  }
});

test("timezone conversion handles EST and EDT", () => {
  assert.equal(new Date(zonedTimeToUtc({ year: 2026, month: 12, day: 18, hour: 18 }, "America/New_York")).toISOString(), "2026-12-18T23:00:00.000Z");
  assert.equal(new Date(zonedTimeToUtc({ year: 2026, month: 7, day: 1, hour: 18 }, "America/New_York")).toISOString(), "2026-07-01T22:00:00.000Z");
  assert.equal(zonedParts("2026-12-02T03:00:00Z", "America/New_York").weekday, 2);
});

function makeFolder() {
  const dir = mkdtempSync(path.join(tmpdir(), "postpath-clips-"));
  writeFileSync(path.join(dir, "01_intro.mp4"), Buffer.alloc(4096, 1));
  writeFileSync(path.join(dir, "02_tip.mov"), Buffer.alloc(4096, 2));
  writeFileSync(path.join(dir, "03_card.png"), Buffer.alloc(2048, 3));
  writeFileSync(path.join(dir, "notes.pdf"), "ignored");
  writeFileSync(path.join(dir, "01_intro.json"), JSON.stringify({ title: "Intro clip", caption: "Welcome to Acme", hashtags: ["acme", "#tips"] }));
  writeFileSync(path.join(dir, "02_tip.txt"), "A quick tip from the sidecar text");
  return dir;
}

test("batch folder stages clips with sidecars into the approval queue, is idempotent, and supports dry_run", async () => {
  const ctx = await setup();
  const dir = makeFolder();
  try {
    connectMeta(ctx.engine, "facebook");
    const dry = await ctx.call("batch_schedule_folder", { profile_id: "acme", folder_path: dir, platforms: ["facebook", "instagram"], dry_run: true, start_date: "2027-01-04" });
    assert.equal(dry.body.dry_run, true);
    assert.equal(dry.body.counts.staged, 3);
    assert.equal(ctx.engine.store.listPosts().length, 0, "dry run writes nothing");
    assert.equal(readdirSync(ctx.engine.store.homePaths.mediaDir).length, 0);

    const res = await ctx.call("batch_schedule_folder", { profile_id: "acme", folder_path: dir, platforms: ["facebook", "instagram"], start_date: "2027-01-04", hashtags: ["#extra"] });
    assert.equal(res.isError, false, JSON.stringify(res.body));
    assert.equal(res.body.counts.staged, 3);
    assert.equal(res.body.files_found, 3);
    const posts = ctx.engine.store.listPosts({ profileId: "acme" });
    assert.equal(posts.length, 6);
    assert.ok(posts.every((p) => p.status === "draft"), "review mode keeps everything as drafts");
    assert.ok(posts.every((p) => p.scheduled_at === null && p.proposed_time), "drafts carry a proposed time, not a live schedule");
    const intro = posts.find((p) => p.batch.file === "01_intro.mp4");
    assert.equal(intro.title, "Intro clip");
    assert.ok(intro.caption.includes("Welcome to Acme"));
    assert.deepEqual(intro.tags, ["#acme", "#tips", "#extra"]);
    const tip = posts.find((p) => p.batch.file === "02_tip.mov");
    assert.equal(tip.caption, "A quick tip from the sidecar text");
    assert.ok(posts.every((p) => p.media_path && p.media_path.includes("batch-")));
    const times = [...new Set(posts.map((p) => p.proposed_time))].sort();
    assert.equal(times.length, 3, "one slot per clip");
    assert.ok(posts.every((n) => n.profile_id === "acme"));
    const queue = ctx.engine.listQueue().queue;
    assert.ok(queue.length >= 3, "items appear in the approval queue");

    const again = await ctx.call("batch_schedule_folder", { profile_id: "acme", folder_path: dir, platforms: ["facebook", "instagram"], start_date: "2027-01-04" });
    assert.equal(again.body.counts.staged, 0);
    assert.equal(again.body.counts.skipped, 3);
    assert.equal(ctx.engine.store.listPosts().length, 6);

    const forced = await ctx.call("batch_schedule_folder", { profile_id: "acme", folder_path: dir, platforms: ["facebook"], start_date: "2027-01-04", force: true });
    assert.equal(forced.body.counts.staged, 3);
    assert.equal(ctx.engine.store.listPosts().length, 9);

    // Another brand has its own ledger.
    const otherBrand = await ctx.call("batch_schedule_folder", { profile_id: "other", folder_path: dir, platforms: ["facebook"], dry_run: true });
    assert.equal(otherBrand.body.counts.staged, 3);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    ctx.cleanup();
  }
});

test("batch folder schedules only networks where the owner enabled auto-post", async () => {
  const ctx = await setup();
  const dir = makeFolder();
  try {
    setNetworkAutoPost(ctx.engine.store, { profile_id: "acme", platform: "facebook", enabled: true, enabled_by: "desk" });
    const res = await ctx.call("batch_schedule_folder", { profile_id: "acme", folder_path: dir, platforms: ["facebook", "instagram"], start_date: "2027-01-04" });
    assert.equal(res.isError, false, JSON.stringify(res.body));
    const posts = ctx.engine.store.listPosts({ profileId: "acme" });
    const fb = posts.filter((p) => p.platform === "facebook");
    const ig = posts.filter((p) => p.platform === "instagram");
    assert.ok(fb.every((p) => p.status === "scheduled" && p.scheduled_at === p.proposed_time));
    assert.ok(ig.every((p) => p.status === "draft" && p.scheduled_at === null && p.proposed_time));
    assert.equal(res.body.counts.scheduled_auto_post, 3);
    assert.equal(res.body.counts.in_approval_queue, 3);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    ctx.cleanup();
  }
});

test("batch folder rejects traversal, relative paths, missing folders, and bad sidecars are reported", async () => {
  const ctx = await setup();
  const dir = makeFolder();
  try {
    for (const folder_path of [dir + "/../" + path.basename(dir), "relative/folder", path.join(dir, "does-not-exist"), ctx.engine.store.homePaths.mediaDir]) {
      const res = await ctx.call("batch_schedule_folder", { profile_id: "acme", folder_path });
      assert.equal(res.isError, true, folder_path);
    }
    writeFileSync(path.join(dir, "03_card.json"), "{not json");
    const res = await ctx.call("batch_schedule_folder", { profile_id: "acme", folder_path: dir, platforms: ["facebook"], dry_run: true });
    assert.equal(res.body.counts.errored, 1);
    assert.equal(res.body.errored[0].file, "03_card.json".replace(".json", ".png"));
    const unknown = await ctx.call("batch_schedule_folder", { profile_id: "ghost", folder_path: dir });
    assert.equal(unknown.isError, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    ctx.cleanup();
  }
});

test("batch folder roots default to /workspace, home, and the temp dir, and can be overridden", () => {
  const roots = allowedBatchRoots({});
  assert.ok(roots.some((r) => r === "/workspace" || r.endsWith("/workspace")));
  assert.deepEqual(allowedBatchRoots({ POSTPATH_BATCH_ROOTS: "/workspace" + path.delimiter + "relative/path" }), ["/workspace"]);
});

test("batch folder rejects folders outside the allowed roots, including via symlink", async () => {
  const ctx = await setup();
  const outside = mkdtempSync("/var/tmp/postpath-outside-");
  const linkParent = mkdtempSync(path.join(tmpdir(), "postpath-link-"));
  try {
    writeFileSync(path.join(outside, "clip.mp4"), Buffer.alloc(1024, 1));
    const direct = await ctx.call("batch_schedule_folder", { profile_id: "acme", folder_path: outside, dry_run: true });
    assert.equal(direct.isError, true);
    assert.match(JSON.stringify(direct.body), /allowed folder/);
    const link = path.join(linkParent, "escape");
    symlinkSync(outside, link);
    const viaLink = await ctx.call("batch_schedule_folder", { profile_id: "acme", folder_path: link, dry_run: true });
    assert.equal(viaLink.isError, true);
    assert.match(JSON.stringify(viaLink.body), /allowed folders/);
    assert.equal(ctx.engine.store.listPosts().length, 0);
  } finally {
    rmSync(outside, { recursive: true, force: true });
    rmSync(linkParent, { recursive: true, force: true });
    ctx.cleanup();
  }
});

test("batch folder ignores symlinked media and symlinked sidecars", async () => {
  const ctx = await setup();
  const dir = makeFolder();
  const outside = mkdtempSync("/var/tmp/postpath-secret-");
  try {
    writeFileSync(path.join(outside, "secret.mp4"), Buffer.alloc(1024, 9));
    writeFileSync(path.join(outside, "secret.txt"), "do not read");
    symlinkSync(path.join(outside, "secret.mp4"), path.join(dir, "04_link.mp4"));
    rmSync(path.join(dir, "02_tip.txt"));
    symlinkSync(path.join(outside, "secret.txt"), path.join(dir, "02_tip.txt"));
    const res = await ctx.call("batch_schedule_folder", { profile_id: "acme", folder_path: dir, platforms: ["facebook"], start_date: "2027-01-04" });
    assert.equal(res.isError, false, JSON.stringify(res.body));
    assert.equal(res.body.files_found, 3, "symlinked media is not picked up");
    assert.ok(!res.body.staged.some((s) => s.file === "04_link.mp4"));
    const tip = ctx.engine.store.listPosts({ profileId: "acme" }).find((p) => p.batch.file === "02_tip.mov");
    assert.notEqual(tip.caption, "do not read", "symlinked sidecar is not read");
  } finally {
    rmSync(outside, { recursive: true, force: true });
    rmSync(dir, { recursive: true, force: true });
    ctx.cleanup();
  }
});
