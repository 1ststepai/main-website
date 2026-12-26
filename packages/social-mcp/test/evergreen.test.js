import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createEngine } from "../src/engine.js";
import { applyHookVariation } from "../src/evergreen.js";
import { evergreenEligible } from "../src/evergreenStore.js";
import { minGapHours } from "../src/scheduleGuard.js";

const NOW = Date.parse("2026-12-23T15:00:00.000Z");

async function withEngine(fn, now = NOW) {
  const home = mkdtempSync(join(tmpdir(), "postpath-evergreen-"));
  let clock = now;
  const engine = createEngine({ home, env: { POSTPATH_NO_BROWSER: "1" }, now: () => clock, tenantId: "tenant-a" });
  try {
    await engine.upsertProfile({ id: "acme", name: "Acme Coffee", timezone: "America/New_York" });
    engine.store.saveConnection({ profile_id: "acme", platform: "facebook", account_label: "Acme" }, { page_access_token: "t" });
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

test("evergreen vault CRUD is scoped to tenant, brand, and platform", async () => {
  await withEngine(async (engine) => {
    const draft = await engine.createDraft({
      profile_id: "acme",
      platform: "facebook",
      caption: "Saturday espresso flight is ready for the neighborhood regulars this weekend.",
    });
    const saved = await engine.saveEvergreen({
      post_id: draft.post.id,
      evergreen_hooks: ["Need a quiet Saturday coffee?", "The espresso bar is open early."],
      evergreen_cooldown_days: 30,
    });
    assert.equal(saved.item.tenant_id, "tenant-a");
    assert.equal(saved.item.profile_id, "acme");
    assert.equal(saved.item.platform, "facebook");
    assert.equal(saved.item.evergreen_hooks.length, 2);
    const listed = engine.listEvergreen({ profile_id: "acme", platform: "facebook" });
    assert.equal(listed.items.length, 1);
    assert.equal(listed.items[0].id, saved.item.id);
    await engine.saveEvergreen({ post_id: draft.post.id, evergreen: false });
    assert.equal(engine.listEvergreen({ profile_id: "acme" }).items.length, 0);
  });
});

test("cooldown blocks a second recycle of the same item", async () => {
  await withEngine(async (engine, clock) => {
    const saved = await engine.saveEvergreen({
      profile_id: "acme",
      platform: "facebook",
      caption: "The pastry case is stocked for the first wave of regulars today.",
      evergreen_cooldown_days: 30,
    });
    const first = await engine.recycleEvergreen({ evergreen_id: saved.item.id });
    assert.equal(first.post.status, "draft");
    assert.equal(first.review, true);
    await assert.rejects(() => engine.recycleEvergreen({ evergreen_id: saved.item.id }), /cooldown/i);
    clock.advance(31 * 24 * 60 * 60 * 1000);
    const again = engine.store.evergreen.get(saved.item.id);
    assert.equal(evergreenEligible(again, engine.now()), true);
  });
});

test("hook rotation uses the next saved opening", () => {
  const first = applyHookVariation("Old body line.\nKeep the details.", ["Hook A", "Hook B"], 0);
  const second = applyHookVariation("Old body line.\nKeep the details.", ["Hook A", "Hook B"], 1);
  assert.equal(first.caption.startsWith("Hook A"), true);
  assert.equal(second.caption.startsWith("Hook B"), true);
  assert.match(second.caption, /Keep the details/);
  const single = applyHookVariation("One line caption stays intact.", ["Fresh hook"], 0);
  assert.equal(single.caption, "Fresh hook\n\nOne line caption stays intact.");
});

test("fillCadenceFromEvergreen skips unconnected networks and respects spacing", async () => {
  await withEngine(async (engine) => {
    engine.store.saveConnection({ profile_id: "acme", platform: "instagram", account_label: "@acme" }, { page_access_token: "t" });
    engine.store.markConnectionStatus("acme", "instagram", { status: "needs_reconnect" });
    await engine.saveEvergreen({
      profile_id: "acme",
      platform: "facebook",
      caption: "Morning espresso is ready for the first wave of regulars today.",
    });
    await engine.saveEvergreen({
      profile_id: "acme",
      platform: "instagram",
      caption: "Latte art on the bar this morning. #coffee #latte #local",
    });
    const filled = await engine.fillCadenceFromEvergreen({ brand_id: "acme" });
    assert.equal(filled.filled.some((row) => row.platform === "facebook"), true);
    assert.equal(filled.skipped.some((row) => row.platform === "instagram" && row.reason === "unconnected"), true);
    const facebook = filled.filled.find((row) => row.platform === "facebook");
    const post = engine.store.getPost(facebook.post_id);
    assert.equal(post.status, "draft");
    assert.ok(post.scheduled_at);
    assert.equal(minGapHours("facebook"), 4);
    const again = await engine.fillCadenceFromEvergreen({ brand_id: "acme" });
    assert.equal(again.filled.length, 0);
  });
});

test("Review mode keeps recycled posts as drafts; Auto-post still needs a 90+ score", async () => {
  await withEngine(async (engine) => {
    await engine.saveEvergreen({
      profile_id: "acme",
      platform: "facebook",
      caption: "Short.",
    });
    const review = await engine.fillCadenceFromEvergreen({ brand_id: "acme" });
    assert.equal(review.filled[0].review, true);
    assert.equal(engine.store.getPost(review.filled[0].post_id).status, "draft");

    await engine.setTrustMode({ profile_id: "acme", mode: "auto_post" });
    const item = engine.listEvergreen({ profile_id: "acme" }).items[0];
    engine.store.evergreen.markRecycled(item.id, { at: "2026-01-01T00:00:00.000Z" });
    const auto = await engine.recycleEvergreen({ evergreen_id: item.id });
    if ((auto.quality_score?.total || 0) < 90) {
      assert.equal(auto.auto_posted, false);
      assert.equal(auto.post.status, "draft");
    } else {
      assert.equal(auto.auto_posted, true);
    }
  });
});
