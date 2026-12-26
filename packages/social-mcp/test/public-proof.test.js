import assert from "node:assert/strict";
import { test } from "node:test";
import { createPublicProof, dogfoodLedger, previewToken, wholeWord } from "../src/publicProof.js";
import { writeAssetFile } from "../src/mediaAssets.js";
import { PNG } from "./helpers/teamDesk.js";
import { withTeamDesk } from "./helpers/teamDesk.js";

const HOSTS = ["Claude", "ChatGPT", "Grok", "Gemini", "Cursor"];
let made = 0;
const published = (fields = {}) => {
  made += 1;
  const day = String(1 + (made % 27)).padStart(2, "0");
  return {
    id: `post_${made}`,
    profile_id: "postpath",
    platform: "facebook",
    status: "published",
    caption: `Our post ${made}`,
    created_at: `2026-12-${day}T10:00:00.000Z`,
    approval: { status: "approved", at: `2026-12-${day}T11:00:00.000Z`, by: "client", reason: "secret-reason" },
    published_at: `2026-12-${day}T12:00:00.000Z`,
    published_url: `https://www.facebook.com/postpath/posts/${made}`,
    page_id: "secret-page",
    privacy_status: "public",
    ...fields,
  };
};
const storeOf = (rows) => ({ listPosts: ({ profileId, status }) => rows.filter((row) => row.profile_id === profileId && row.status === status) });

test("the public ledger reads only the owner workspace's postpath brand", async () => {
  await withTeamDesk(49981, async (desk) => {
    const ownerStore = desk.runtime.ownerEngine.store;
    const customer = await desk.workspace("maker@example.com", { brand: "Customer Secret", id: "postpath" });
    for (let i = 0; i < 4; i += 1) customer.engine.store.savePost(published({ caption: "customer-secret" }));
    for (let i = 0; i < 4; i += 1) ownerStore.savePost(published({ profile_id: "skillsprout", caption: "other-brand" }));
    ownerStore.savePost(published());
    ownerStore.savePost(published());

    const res = await desk.open("/public/proof", customer.cookie, { origin: "https://postpath.dev" });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("access-control-allow-origin"), "https://postpath.dev");
    assert.match(res.headers.get("vary"), /Origin/);
    assert.deepEqual(res.headers.getSetCookie(), []);
    const text = await res.text();
    assert.doesNotMatch(text, /secret|other-brand|skillsprout|example\.com|post_\d/i);
    const { dogfoodPosts, mcpStatus } = JSON.parse(text);
    assert.equal(dogfoodPosts.posts.length, 2);
    assert.equal(dogfoodPosts.eligible, false);
    assert.equal(dogfoodPosts.threshold, 3);
    assert.equal(dogfoodPosts.label, "Our own account");
    assert.deepEqual(Object.keys(dogfoodPosts.posts[0]).sort(), ["approved_at", "drafted_at", "platform", "preview_url", "published_at", "published_url", "quality_score", "short_title", "title"]);
    assert.equal(typeof dogfoodPosts.posts[0].quality_score, "number");
    assert.ok(dogfoodPosts.posts[0].quality_score >= 0 && dogfoodPosts.posts[0].quality_score <= 100);
    assert.equal(typeof dogfoodPosts.avg_quality_score, "number");

    assert.equal(mcpStatus.healthy, true, "the real server passed its own check");
    assert.deepEqual(mcpStatus.hosts, HOSTS);
    assert.equal(mcpStatus.toolsCount, 29);
    assert.ok(Math.abs(Date.now() - Date.parse(mcpStatus.lastCheckedAt)) < 60_000);

    const stranger = await desk.open("/public/proof", "", { origin: "https://evil.example" });
    assert.equal(stranger.headers.get("access-control-allow-origin"), null);
    assert.equal(JSON.parse(await stranger.text()).mcpStatus.lastCheckedAt, mcpStatus.lastCheckedAt, "a second visit reuses the check");
    assert.equal((await desk.post("/public/proof")).status >= 400, true, "it is read-only");

    for (const path of ["/guide", "/workspace"]) assert.match(await (await desk.open(path)).text(), /data-mcp-strip[\s\S]*Claude · ChatGPT · Grok · Gemini · Cursor/);
  });
});

test("the ledger opens at three complete posts and lists the ten newest", () => {
  const two = [published(), published()];
  assert.equal(dogfoodLedger(storeOf(two)).eligible, false);
  assert.equal(dogfoodLedger(storeOf([...two, published()])).eligible, true);
  const many = dogfoodLedger(storeOf(Array.from({ length: 12 }, () => published())));
  assert.equal(many.posts.length, 10);
  const dates = many.posts.map((row) => row.published_at);
  assert.deepEqual(dates, [...dates].sort().reverse());
  assert.deepEqual(dogfoodLedger(storeOf([])), { threshold: 3, eligible: false, label: "Our own account", avg_quality_score: null, posts: [] });
});

test("a post missing any real step never counts", () => {
  const youtube = { platform: "youtube", title: "Demo", published_url: "https://www.youtube.com/watch?v=abc" };
  const bad = {
    draft: { status: "draft" },
    sample: { sample_only: true },
    "auto-post, never approved": { approval: null },
    rejected: { approval: { status: "rejected", at: "2026-12-01T11:00:00.000Z" } },
    practice: { approval: { ...published().approval, practice: true } },
    "no link": { published_url: null },
    "link to another site": { published_url: "https://facebook.com.evil.example/p/1" },
    "unsafe link": { published_url: "javascript:alert(1)" },
    "unknown network": { platform: "constructor" },
    "no draft time": { created_at: null },
    "steps out of order": { created_at: "2027-01-01T00:00:00.000Z" },
    "private video": { ...youtube, privacy_status: "private", published_privacy_status: "private" },
    "video YouTube kept private": { ...youtube, published_privacy_status: "private" },
    "video with no answer from YouTube": youtube,
  };
  for (const [why, fields] of Object.entries(bad)) assert.equal(dogfoodLedger(storeOf([published(fields)])).posts.length, 0, why);
  assert.equal(dogfoodLedger(storeOf([published({ ...youtube, published_privacy_status: "public" })])).posts.length, 1);
});

test("the answer is kept five minutes, shared by everyone asking, and a failed check is tried sooner", async () => {
  const clock = { now: Date.parse("2026-12-25T12:00:00Z") };
  let healthy = true;
  let checks = 0;
  const proof = createPublicProof({
    engine: { store: storeOf([]) },
    env: {},
    port: 1,
    now: () => clock.now,
    check: async () => {
      checks += 1;
      return { healthy, lastCheckedAt: new Date(clock.now).toISOString() };
    },
  });
  await Promise.all([proof.read(), proof.read(), proof.read()]);
  assert.equal(checks, 1);
  clock.now += 299_000;
  await proof.read();
  assert.equal(checks, 1);
  healthy = false;
  clock.now += 1_000;
  assert.equal((await proof.read()).mcpStatus.healthy, false);
  clock.now += 30_000;
  await proof.read();
  assert.equal(checks, 3);
});

test("titles stop on a whole word, and short_title stays within 32 characters", () => {
  assert.equal(wholeWord("Just shipped in PostPath Room 1: Video Cover Studio, a 0-100 Draft Quality Gate, and Per-Brand Cadence Health. Upload a photograph tonight", 120), "Just shipped in PostPath Room 1: Video Cover Studio, a 0-100 Draft Quality Gate, and Per-Brand Cadence Health. Upload a");
  assert.equal(wholeWord("Short title", 32), "Short title");
  const long = dogfoodLedger(storeOf([published({ caption: "Just shipped in PostPath Room 1: Video Cover Studio today" })]));
  assert.equal(long.posts[0].title.endsWith("Upload"), false);
  assert.ok(long.posts[0].short_title.length <= 32);
  assert.equal(long.posts[0].short_title, wholeWord(long.posts[0].title, 32));
  assert.equal(long.posts[0].title.includes("Cover Studio"), true);
  const cut = "Upload a photograph from the new studio tonight please";
  assert.equal(wholeWord(cut, 32), "Upload a photograph from the new");
  assert.ok(!wholeWord(cut, 32).endsWith("stud"));
});

test("ledger posts publish a 0-100 quality_score and a rounded average", () => {
  const persisted = dogfoodLedger(storeOf([published({ quality_score: { total: 91.4 } }), published({ quality_score: 80 }), published({ quality_score: 70 })]));
  assert.deepEqual(persisted.posts.map((row) => row.quality_score).sort((a, b) => a - b), [70, 80, 91]);
  assert.equal(persisted.avg_quality_score, 80);
  const scored = dogfoodLedger(storeOf([published({ caption: "Saturday morning roast. Fresh drip is on." })]));
  assert.equal(Number.isInteger(scored.posts[0].quality_score), true);
  assert.ok(scored.posts[0].quality_score >= 0 && scored.posts[0].quality_score <= 100);
  assert.equal(scored.avg_quality_score, scored.posts[0].quality_score);
});

test("preview_url is only set for ledger posts that have an image, and the preview route stays private otherwise", async () => {
  await withTeamDesk(49984, async (desk) => {
    const ownerStore = desk.runtime.ownerEngine.store;
    const mediaDir = ownerStore.homePaths.mediaDir;
    const saved = writeAssetFile(mediaDir, "cover.png", Buffer.from(PNG, "base64"));
    ownerStore.saveAsset({ id: "asset_cover", media_path: saved.path, mime: "image/png", filename: "cover.png" });
    const pictured = published({ media: ["asset_cover"], media_content_type: "image/png" });
    ownerStore.savePost(pictured);
    ownerStore.savePost(published());
    ownerStore.savePost(published());
    const customer = await desk.workspace("maker@example.com", { brand: "Customer Secret", id: "postpath" });
    customer.engine.store.savePost(published({ caption: "customer-secret", media: ["asset_cover"] }));

    const ledger = dogfoodLedger(ownerStore, { previewBase: "https://mcp.postpath.test" });
    const picturedRow = ledger.posts.find((row) => row.preview_url);
    assert.ok(picturedRow);
    assert.match(picturedRow.preview_url, /^https:\/\/mcp\.postpath\.test\/public\/proof\/preview\/[a-f0-9]{20}$/);
    assert.equal(ledger.posts.filter((row) => !row.preview_url).length, 2);

    const token = previewToken(pictured.published_url);
    const image = await desk.open(`/public/proof/preview/${token}`);
    assert.equal(image.status, 200);
    assert.equal(image.headers.get("content-type"), "image/png");
    const missing = await desk.open("/public/proof/preview/aaaaaaaaaaaaaaaaaaaa");
    assert.equal(missing.status, 404);
    const textOnly = previewToken(ledger.posts.find((row) => !row.preview_url).published_url);
    assert.equal((await desk.open(`/public/proof/preview/${textOnly}`)).status, 404);
  });
});

test("the check fails when the server is down or answers wrongly", async (t) => {
  t.mock.method(console, "error", () => {});
  const { checkMcp } = await import("../src/publicProof.js");
  await withTeamDesk(49983, async (desk) => {
    const base = { engine: desk.runtime.ownerEngine, env: { POSTPATH_PUBLIC_BASE_URL: "https://mcp.postpath.test" }, port: desk.port };
    assert.equal((await checkMcp(base)).healthy, true);
    const open = await checkMcp({ ...base, fetchImpl: (url, init) => (url.endsWith("/mcp") ? Promise.resolve(new Response("{}", { status: 200 })) : fetch(url, init)) });
    assert.equal(open.healthy, false, "an endpoint that lets strangers in is not healthy");
    const down = await checkMcp({ ...base, fetchImpl: async () => Promise.reject(new Error("down")) });
    assert.equal(down.healthy, false);
    assert.ok(Date.parse(down.lastCheckedAt));
    const wrongHost = await checkMcp({ ...base, env: { POSTPATH_PUBLIC_BASE_URL: "https://other.example" } });
    assert.equal(wrongHost.healthy, false);
  });
});
