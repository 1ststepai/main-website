import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createEngine } from "../src/engine.js";
import { createDeskServer } from "../src/desk/server.js";
import { applyHookVariation } from "../src/evergreen.js";
import { parseCsv } from "../src/csvImport.js";

const NOW = Date.parse("2026-12-23T15:00:00.000Z");

async function withEngine(fn) {
  const home = mkdtempSync(join(tmpdir(), "postpath-council-"));
  const engine = createEngine({ home, env: { POSTPATH_NO_BROWSER: "1" }, now: () => NOW, tenantId: "tenant-a" });
  try {
    await engine.upsertProfile({ id: "acme", name: "Acme Coffee", timezone: "America/New_York" });
    await engine.upsertProfile({ id: "beta", name: "Beta Brand", timezone: "America/New_York" });
    engine.store.saveConnection({ profile_id: "acme", platform: "facebook", account_label: "Acme" }, { page_access_token: "t" });
    engine.store.saveConnection({ profile_id: "acme", platform: "youtube", account_label: "Acme YT", channel_id: "chan" }, { refresh_token: "r", access_token: "a" });
    engine.store.saveConnection({ profile_id: "acme", platform: "tiktok", account_label: "Acme TT", open_id: "oid" }, { access_token: "t" });
    await fn(engine);
  } finally {
    await engine.oauth.stop();
    rmSync(home, { recursive: true, force: true });
  }
}

test("P0 YouTube evergreen recycle never auto-schedules", async () => {
  await withEngine(async (engine) => {
    await engine.setTrustMode({ profile_id: "acme", mode: "auto_post" });
    const saved = await engine.saveEvergreen({
      profile_id: "acme",
      platform: "youtube",
      title: "How to brew a better Saturday espresso at home",
      caption: "A practical Saturday espresso walkthrough for home brewers.",
      description: "A practical Saturday espresso walkthrough for home brewers.",
    });
    const recycled = await engine.recycleEvergreen({ evergreen_id: saved.item.id, allowSchedule: true });
    assert.equal(recycled.auto_posted, false);
    assert.equal(recycled.review, true);
    assert.equal(recycled.post.status, "draft");
    assert.equal(recycled.scheduled, false);
  });
});

test("P0 MCP evergreen tools reject or hide YouTube", async () => {
  await withEngine(async (engine) => {
    const saved = await engine.saveEvergreen({
      profile_id: "acme",
      platform: "youtube",
      title: "How to brew a better Saturday espresso at home",
      caption: "A practical Saturday espresso walkthrough for home brewers.",
    });
    await engine.saveEvergreen({
      profile_id: "acme",
      platform: "facebook",
      caption: "Saturday espresso flight is ready for the neighborhood regulars this weekend.",
    });
    await assert.rejects(() => engine.saveEvergreen({ profile_id: "acme", platform: "youtube", caption: "Nope", mcp: true }), (error) => error.code === "YOUTUBE_WEB_ONLY");
    const listed = engine.listEvergreen({ mcp: true });
    assert.equal(listed.items.some((item) => item.platform === "youtube"), false);
    assert.equal(listed.items.some((item) => item.platform === "facebook"), true);
    await assert.rejects(() => engine.recycleEvergreen({ evergreen_id: saved.item.id, mcp: true }), (error) => error.code === "YOUTUBE_WEB_ONLY");
    const web = engine.listEvergreen({ platform: "youtube" });
    assert.equal(web.items.length, 1);
  });
});

test("P1 TikTok is skipped by cadence fill and warned in CSV preview", async () => {
  await withEngine(async (engine) => {
    await engine.saveEvergreen({
      profile_id: "acme",
      platform: "tiktok",
      caption: "Morning espresso pour for the first wave of regulars today.",
    });
    const filled = await engine.fillCadenceFromEvergreen({ brand_id: "acme" });
    assert.equal(filled.skipped.some((row) => row.platform === "tiktok" && row.reason === "tiktok_audit_hold"), true);
    assert.equal(filled.filled.some((row) => row.platform === "tiktok"), false);
    const preview = engine.previewCsvImport("brand,platform,caption\nAcme Coffee,tiktok,Morning espresso pour for the first wave of regulars today.\n");
    if (preview.rows[0].platform === "tiktok") {
      assert.equal(preview.rows[0].valid, false);
      assert.match(`${preview.rows[0].errors.join(" ")} ${preview.rows[0].warnings.join(" ")}`, /TikTok|live yet|cannot draft/i);
    }
  });
});

test("P1 CSV _row header cannot overwrite the internal row index", () => {
  const parsed = parseCsv('_row,brand,platform,caption\n<script>alert(1)</script>,Acme Coffee,facebook,Hello regulars of the shop today.\n');
  assert.equal(parsed.records[0]._row, 2);
  assert.equal(parsed.records[0].caption, "Hello regulars of the shop today.");
  const composer = readFileSync(new URL("../src/desk/public/assets/composer.js", import.meta.url), "utf8");
  assert.match(composer, /escapeHtml\(row\.row\)/);
  assert.doesNotMatch(composer, /<td>\$\{row\.row\}<\/td>/);
});

test("P1 saving a post to evergreen cannot retarget another brand", async () => {
  await withEngine(async (engine) => {
    const draft = await engine.createDraft({
      profile_id: "acme",
      platform: "facebook",
      caption: "Saturday espresso flight is ready for the neighborhood regulars this weekend.",
    });
    await assert.rejects(
      () => engine.saveEvergreen({ post_id: draft.post.id, profile_id: "beta", platform: "facebook" }),
      /another brand/,
    );
    const saved = await engine.saveEvergreen({ post_id: draft.post.id, profile_id: "acme" });
    assert.equal(saved.item.profile_id, "acme");
    assert.equal(saved.item.platform, "facebook");
  });
});

test("P1 one-line captions keep their body when a hook rotates", () => {
  const rotated = applyHookVariation("Keep this original sentence.", ["New opening"], 0);
  assert.equal(rotated.caption, "New opening\n\nKeep this original sentence.");
});

test("P1 recycle without schedule permission stays a Review draft", async () => {
  await withEngine(async (engine) => {
    await engine.setTrustMode({ profile_id: "acme", mode: "auto_post" });
    const saved = await engine.saveEvergreen({
      profile_id: "acme",
      platform: "facebook",
      caption: "Saturday espresso flight is ready for the neighborhood regulars this weekend.",
    });
    const recycled = await engine.recycleEvergreen({ evergreen_id: saved.item.id, allowSchedule: false });
    assert.equal(recycled.post.status, "draft");
    assert.equal(recycled.auto_posted, false);
  });
});

test("P1 concurrent recycles cannot claim the same evergreen item twice", async () => {
  await withEngine(async (engine) => {
    const saved = await engine.saveEvergreen({
      profile_id: "acme",
      platform: "facebook",
      caption: "The pastry case is stocked for the first wave of regulars today.",
    });
    const first = engine.store.evergreen.claimRecycle(saved.item.id, { now: NOW });
    const second = engine.store.evergreen.claimRecycle(saved.item.id, { now: NOW });
    assert.ok(first);
    assert.equal(second, null);
  });
});

test("P1 evergreen return path rejects open redirects and fill errors do not block publishDue", async () => {
  const home = mkdtempSync(join(tmpdir(), "postpath-council-desk-"));
  const env = { POSTPATH_NO_BROWSER: "1", SOCIAL_MCP_DESK_PORT: "47983", SOCIAL_MCP_OAUTH_PORT: "47984" };
  const engine = createEngine({ home, env, now: () => NOW });
  const desk = createDeskServer({ engine, env, port: 47983 });
  try {
    await desk.start({ open: false });
    await engine.upsertProfile({ id: "acme", name: "Acme Coffee" });
    const draft = await engine.createDraft({
      profile_id: "acme",
      platform: "facebook",
      caption: "Saturday espresso flight is ready for the neighborhood regulars this weekend.",
    });
    const redirected = await fetch("http://127.0.0.1:47983/workspace/compose/evergreen", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "text/html" },
      body: new URLSearchParams({ post_id: draft.post.id, evergreen: "1", return: "https://evil.example/phish" }),
      redirect: "manual",
    });
    assert.equal(redirected.status, 303);
    assert.equal(redirected.headers.get("location"), "/workspace/compose");

    let published = false;
    engine.fillCadenceFromEvergreen = async () => {
      throw new Error("vault unavailable");
    };
    engine.publishDue = async () => {
      published = true;
      return { count: 0, results: [] };
    };
    await desk.runPublishDue();
    assert.equal(published, true);
  } finally {
    await desk.stop();
    await engine.oauth.stop();
    rmSync(home, { recursive: true, force: true });
  }
});

test("P1 standalone PostPath branding on the touched llms lines", () => {
  const llms = readFileSync(new URL("../../../public/llms.txt", import.meta.url), "utf8");
  const full = readFileSync(new URL("../../../public/llms-full.txt", import.meta.url), "utf8");
  assert.match(llms, /MCP-first social publishing\./);
  assert.doesNotMatch(llms, /MCP-first social publishing by 1stStep\.ai/);
  assert.match(full, /MCP-first social publishing\./);
  assert.doesNotMatch(full, /MCP-first social publishing by 1stStep\.ai/);
});
