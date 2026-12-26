import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { test } from "node:test";
import { buildCommandCenterBrief } from "../src/commandCenter.js";
import { commandCenterBody, commandCenterState } from "../src/commandCenterPage.js";
import { createEngine } from "../src/engine.js";
import { readPortfolio } from "../src/portfolio.js";
import { tempHome } from "./helpers/selfServeDesk.js";

const NOW = Date.parse("2026-12-25T15:00:00.000Z");
const DAY = 24 * 3_600_000;
const at = (ms) => new Date(NOW + ms).toISOString();

async function withEngine(fn) {
  const home = tempHome("postpath-cc-cards-");
  const engine = createEngine({ home, env: { POSTPATH_NO_BROWSER: "1" }, now: () => NOW });
  try {
    await fn(engine);
  } finally {
    await engine.oauth.stop();
    rmSync(home, { recursive: true, force: true });
  }
}

function connect(engine, profile_id, platform, status = "connected") {
  engine.store.saveConnection(
    { profile_id, platform, account_id: `${profile_id}-${platform}`, account_label: profile_id, status: "connected" },
    { access_token: "secret-access-token", page_access_token: "secret-access-token" },
  );
  if (status !== "connected") engine.store.markConnectionStatus(profile_id, platform, { status, reason: "expired" });
}

async function addPost(engine, profile_id, { platform = "facebook", caption = "Hello", approved = false, ...patch } = {}) {
  const { post } = await engine.createDraft({ profile_id, platform, caption, ...(patch.scheduled_at && Date.parse(patch.scheduled_at) > NOW ? { scheduled_at: patch.scheduled_at } : {}) });
  const saved = engine.store.savePost({ ...engine.store.getPost(post.id), ...patch });
  if (approved) await engine.ownerDecide({ post_id: saved.id, decision: "approve", ...(saved.scheduled_at ? { scheduled_at: saved.scheduled_at } : {}) });
  return engine.store.getPost(saved.id);
}

function render(engine, access = { manage: true, approve: true }) {
  const brief = buildCommandCenterBrief(engine, { max_attention: Infinity, max_upcoming: 60, with_performance: false });
  const portfolio = readPortfolio({ sqlite: engine.store.sqlite, now: engine.now(), brands: brief.brands, range: "30d" });
  const state = commandCenterState(new URLSearchParams({ range: "30d" }));
  return { brief, html: commandCenterBody({ brief, portfolio, brands: engine.store.listProfiles(), state, access }) };
}

test("Next Post uses a local-time stamp and includes pending scheduled drafts", async () => {
  await withEngine(async (engine) => {
    await engine.upsertProfile({ id: "harbor", name: "Harbor" });
    connect(engine, "harbor", "facebook");
    await addPost(engine, "harbor", { caption: "Needs a look", scheduled_at: at(12 * DAY) });
    const { brief, html } = render(engine);
    assert.equal(brief.brands[0].next_scheduled_at, at(12 * DAY));
    assert.equal(brief.scheduled_this_week, 0);
    assert.match(html, /<time datetime="2027-01-06T15:00:00.000Z" data-local-time>[^<]*Jan 6[^<]*<\/time>/);
    assert.match(html, /Waiting on approval/);
    assert.doesNotMatch(html, /<b>None<\/b><span>Next Post<\/span>/);
  });
});

test("card priority keeps reconnect, failed posts, approvals, on track, and quiet brands distinct", async () => {
  await withEngine(async (engine) => {
    await engine.upsertProfile({ id: "reconnect", name: "Reconnect Brand" });
    await engine.upsertProfile({ id: "failed", name: "Failed Brand" });
    await engine.upsertProfile({ id: "drafts", name: "Draft Brand" });
    await engine.upsertProfile({ id: "track", name: "Track Brand" });
    await engine.upsertProfile({ id: "quiet", name: "Quiet Brand" });
    connect(engine, "reconnect", "facebook", "needs_reconnect");
    connect(engine, "failed", "facebook");
    connect(engine, "drafts", "facebook");
    connect(engine, "track", "facebook");
    connect(engine, "quiet", "facebook");
    await addPost(engine, "failed", { approved: true, status: "failed", error: { code: "upload_failed", message: "stopped" } });
    await addPost(engine, "drafts", { caption: "Please approve", scheduled_at: at(DAY) });
    await addPost(engine, "track", { approved: true, status: "scheduled", scheduled_at: at(2 * DAY) });
    const { html } = render(engine);
    assert.match(html, /Reconnect Brand[\s\S]*Needs attention[\s\S]*Reconnect account/);
    assert.match(html, /Failed Brand[\s\S]*Needs attention[\s\S]*View failed post/);
    assert.match(html, /Draft Brand[\s\S]*Waiting on approval[\s\S]*Review 1 draft/);
    assert.match(html, /href="\/owner\?brand=drafts"/);
    assert.match(html, /Track Brand[\s\S]*On track[\s\S]*Open brand/);
    assert.match(html, /Quiet Brand[\s\S]*No posts lately[\s\S]*Open Calendar/);
    assert.doesNotMatch(html, /Quiet Brand[\s\S]{0,400}Needs attention/);
  });
});

test("account-change approvals are not counted as drafts, and approvers can review", async () => {
  await withEngine(async (engine) => {
    await engine.upsertProfile({ id: "harbor", name: "Harbor" });
    connect(engine, "harbor", "facebook");
    engine.store.saveAccountAction({
      id: "act_1",
      profile_id: "harbor",
      platform: "facebook",
      kind: "rename",
      summary: "Rename the Page",
      status: "pending",
      created_at: at(0),
    });
    const owner = render(engine, { manage: true, approve: true }).html;
    assert.match(owner, /1 account change is waiting for review/);
    assert.doesNotMatch(owner, /1 draft is waiting/);
    const approver = render(engine, { manage: false, approve: true }).html;
    assert.match(approver, /Ask the workspace owner/);
    await addPost(engine, "harbor", { caption: "Draft for approver", scheduled_at: at(DAY) });
    const review = render(engine, { manage: false, approve: true }).html;
    assert.match(review, /Review 1 draft/);
    assert.match(review, /href="\/owner\?brand=harbor"/);
    assert.doesNotMatch(review, /Ask the workspace owner/);
  });
});

test("workspace average quality is weighted by scored posts, and brand names link to the brand page", async () => {
  await withEngine(async (engine) => {
    await engine.upsertProfile({ id: "many", name: "Many Posts" });
    await engine.upsertProfile({ id: "one", name: "One Post" });
    connect(engine, "many", "facebook");
    connect(engine, "one", "facebook");
    const first = await addPost(engine, "many", { caption: "A" });
    const second = await addPost(engine, "many", { caption: "B" });
    const third = await addPost(engine, "one", { caption: "C" });
    engine.store.savePost({ ...first, quality_score: { total: 90 } });
    engine.store.savePost({ ...second, quality_score: { total: 90 } });
    engine.store.savePost({ ...third, quality_score: { total: 30 } });
    const { brief, html } = render(engine);
    assert.equal(brief.brands.find((brand) => brand.profile_id === "many").avg_quality_score, 90);
    assert.equal(brief.brands.find((brand) => brand.profile_id === "one").avg_quality_score, 30);
    assert.equal(brief.avg_quality_score, 70);
    assert.match(html, /<h3><a href="\/\?tab=command-center&amp;brand=many&amp;range=30d">Many Posts<\/a><\/h3>/);
    assert.match(html, /Review 2 drafts/);
  });
});
