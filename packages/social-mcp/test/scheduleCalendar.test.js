import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createEngine } from "../src/engine.js";
import { createDeskServer } from "../src/desk/server.js";
import { approvalIsValid } from "../src/approval.js";
import { scheduleSnapshot, selectSchedule, weekDays } from "../src/desk/public/scheduleModel.js";

const clock = Date.parse("2030-05-06T12:00:00Z");
const when = "2030-05-07T15:00:00.000Z";
async function seed(engine) {
  for (const [id, name, account] of [["alpha", "Alpha Studio", "alpha-ig"], ["beta", "Beta Books", "beta-ig"]]) {
    await engine.upsertProfile({ id, name });
    engine.store.saveConnection({ profile_id: id, platform: "instagram", account_label: `@${id}`, instagram_id: account }, { page_access_token: "fixture-only" });
  }
  engine.store.saveConnection({ profile_id: "alpha", platform: "youtube", account_label: "Alpha Clips", channel_id: "alpha-yt" }, {});
  const ids = [];
  for (const [brand, platform] of [["alpha", "instagram"], ["beta", "instagram"], ["alpha", "youtube"]]) {
    const { post } = await engine.createDraft({ profile_id: brand, platform, title: `${brand} ${platform}`, caption: "Fixture caption" });
    await engine.schedulePost({ post_id: post.id, scheduled_at: when });
    ids.push(post.id);
  }
  // A disconnected target must never inherit another brand's account.
  const missing = await engine.createDraft({ profile_id: "beta", platform: "youtube", title: "Unmapped channel" });
  await engine.schedulePost({ post_id: missing.post.id, scheduled_at: when });
  ids.push(missing.post.id);
  for (const status of ["draft", "failed", "cancelled", "published", "publishing", "handed_off"]) {
    const { post } = await engine.createDraft({ profile_id: "alpha", platform: "instagram", title: `Excluded ${status}` });
    engine.store.savePost({ ...post, status, scheduled_at: when });
  }
  return ids;
}

test("persisted schedule separates overlapping brands and accounts, refreshes reschedules and cancellation", async () => {
  const home = mkdtempSync(join(tmpdir(), "postpath-calendar-"));
  const env = { CURSOR_MCP_CONFIG: join(home, "fixture-mcp.json"), POSTPATH_NO_BROWSER: "1", POSTPATH_OWNER_PIN: "fixture-pin", SOCIAL_MCP_DESK_PORT: "48451", SOCIAL_MCP_OAUTH_PORT: "48452" };
  const engine = createEngine({ home, env, now: () => clock });
  const desk = createDeskServer({ engine, env, port: 48451 });
  try {
    const ids = await seed(engine);
    const { url } = await desk.start({ open: false });
    desk.stopDueLoop();
    assert.equal((await fetch(`${url}api/schedule`)).status, 401);
    assert.equal((await fetch(`${url}api/status`)).status, 401);
    assert.equal((await fetch(`${url}owner/distribution?brand=alpha`)).status, 401);
    assert.equal((await fetch(`${url}owner/get-started`)).status, 401);
    assert.equal((await fetch(`${url}api/profile`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: "unauthorized", name: "Must not exist" }) })).status, 401);
    assert.equal(engine.store.getProfile("unauthorized"), null);
    assert.equal((await fetch(`${url}api/cancel-scheduled`, { method: "POST", headers: { origin: url.slice(0, -1), "content-type": "application/json" }, body: JSON.stringify({ post_id: ids[0] }) })).status, 401);
    const signIn = await fetch(`${url}owner/session?next=%2F`).then((r) => r.text());
    const csrf = /name="csrf" value="([^"]+)"/.exec(signIn)?.[1];
    assert.ok(csrf);
    const login = await fetch(`${url}owner/session`, { method: "POST", redirect: "manual",
      headers: { origin: url.slice(0, -1), "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ next: "/", csrf, owner_pin: "fixture-pin" }) });
    assert.equal(login.status, 302);
    const cookie = login.headers.get("set-cookie").split(";")[0];
    const onboarding = await fetch(`${url}owner/get-started`, { headers: { cookie } });
    assert.equal(onboarding.status, 200);
    assert.match(await onboarding.text(), /Start with one brand/);
    const distribution = await fetch(`${url}owner/distribution?brand=alpha`, { headers: { cookie } });
    assert.equal(distribution.status, 200);
    assert.equal(distribution.headers.get("cache-control"), "no-store");
    const readinessHtml = await distribution.text();
    assert.match(readinessHtml, /alpha-ig|@alpha/);
    assert.doesNotMatch(readinessHtml, /beta-ig|@beta|fixture-only/);
    assert.match(readinessHtml, /UNSUPPORTED/);
    const homeEvidence = await fetch(`${url}api/owner-home`, { headers: { cookie } }).then(r => r.json());
    assert.deepEqual(new Set(homeEvidence.readiness.map(r => r.profile_id)), new Set(["alpha", "beta"]));
    assert.ok(homeEvidence.readiness.every(row => row.operations.every(op => op.status !== "READY" && !op.live_verified)));
    assert.ok(homeEvidence.readiness.find(row => row.profile_id === "alpha").operations.every(op => op.account_id !== "beta-ig"));
    assert.match(readinessHtml, /ADAPTER_ACCEPTED_UNVERIFIED/);
    assert.equal((await fetch(`${url}owner/distribution?brand=outside-workspace`, { headers: { cookie } })).status, 404);
    const read = async () => {
      const response = await fetch(`${url}api/schedule`, { headers: { cookie } });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("cache-control"), "no-store");
      return response.json();
    };
    let data = await read();
    assert.equal(data.items.length, 4);
    assert.deepEqual(new Set(data.items.map((i) => i.id)), new Set(ids));
    assert.ok(!JSON.stringify(data).includes("fixture-only"));
    assert.ok(!JSON.stringify(data).includes("media_path"));
    const alpha = selectSchedule(data.items, { brand: "alpha", platform: "instagram", now: clock });
    assert.equal(alpha.length, 1);
    assert.equal(alpha[0].account_id, "alpha-ig");
    const beta = data.items.find((i) => i.id === ids[1]);
    assert.equal(beta.account_id, "beta-ig");
    assert.equal(selectSchedule(data.items, { brand: "alpha", account: beta.account_key, now: clock }).length, 0);
    assert.equal(selectSchedule(data.items, { platform: "instagram", account: beta.account_key, now: clock }).length, 1);
    assert.equal(data.items.find((i) => i.id === ids[3]).account_id, "unmapped");
    assert.equal(alpha[0].readiness, "Owner approval required");
    await engine.setTrustMode({ profile_id: "beta", mode: "full_auto_post" });
    assert.equal((await read()).items.find((i) => i.id === ids[1]).readiness, "Auto-post enabled");
    await engine.ownerDecide({ post_id: ids[0], decision: "approve", scheduled_at: "2030-05-08T17:00:00Z" });
    assert.equal(approvalIsValid(engine.store.getPost(ids[0])), true);
    data = await read();
    assert.equal(data.items.find((i) => i.id === ids[0]).scheduled_at, "2030-05-08T17:00:00.000Z");
    assert.equal(data.items.find((i) => i.id === ids[0]).readiness, "Approved");
    await engine.schedulePost({ post_id: ids[0], scheduled_at: "2030-05-09T17:00:00Z" });
    assert.equal(approvalIsValid(engine.store.getPost(ids[0])), false);
    await engine.cancelScheduledPost({ post_id: ids[1] });
    data = await read();
    assert.ok(!data.items.some((i) => i.id === ids[1]));
    assert.equal(selectSchedule(data.items, { brand: "beta", platform: "instagram", now: clock }).length, 0);
    // Reload the persisted store through a fresh engine; this is not in-memory demo data.
    const reloaded = createEngine({ home, env, now: () => clock });
    assert.equal(scheduleSnapshot(reloaded.store.exportPublic()).length, 3);
    const html = await fetch(url).then((r) => r.text());
    assert.match(html, /id="schedule-calendar"/);
    for (const asset of ["scheduleCalendar.js", "scheduleModel.js"]) assert.equal((await fetch(`${url}${asset}`)).status, 200);
  } finally {
    await desk.stop();
    rmSync(home, { recursive: true, force: true });
  }
});

test("schedule cannot resurrect published, in-flight or handed-off posts", async () => {
  const home = mkdtempSync(join(tmpdir(), "postpath-schedule-state-"));
  const engine = createEngine({ home, env: {}, now: () => clock });
  try {
    await engine.upsertProfile({ id: "alpha", name: "Alpha" });
    for (const status of ["published", "publishing", "handed_off", "cancelled"]) {
      const { post } = await engine.createDraft({ profile_id: "alpha", platform: "instagram" });
      engine.store.savePost({ ...post, status });
      await assert.rejects(engine.schedulePost({ post_id: post.id, scheduled_at: when }), { code: "invalid_status" });
      await assert.rejects(engine.ownerDecide({ post_id: post.id, decision: "approve", scheduled_at: when }), { code: "invalid_status" });
      assert.equal(engine.store.getPost(post.id).status, status);
    }
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("calendar uses local week boundaries, hides past by default and handles empty/invalid data", () => {
  const anchor = new Date(2030, 4, 8, 10);
  const days = weekDays(anchor);
  assert.equal(days[0].getDay(), 1);
  assert.equal(days[0].getHours(), 0);
  assert.equal(days[7].getDate() - days[0].getDate(), 7);
  const item = { id: "one", status: "scheduled", scheduled_at: when };
  assert.equal(selectSchedule([item], { now: Date.parse(when) + 1 }).length, 0);
  assert.equal(selectSchedule([item], { now: Date.parse(when), start: Date.parse(when), end: Date.parse(when) + 1 }).length, 1);
  assert.equal(selectSchedule([item], { now: clock, end: Date.parse(when) }).length, 0);
  assert.deepEqual(selectSchedule([], {}), []);
  assert.deepEqual(scheduleSnapshot({ profiles: [{ id: "alpha", name: "Alpha" }], posts: [
    { ...item, profile_id: "alpha", scheduled_at: "bad" },
    { ...item, profile_id: "other-workspace" },
    { ...item, profile_id: "alpha", status: "draft" },
  ] }), []);
});


test("desktop due checker blocks unapproved Review schedules, then honors an owner approval", async () => {
  const home = mkdtempSync(join(tmpdir(), "postpath-review-due-"));
  let now = clock;
  let calls = 0;
  const engine = createEngine({ home, env: {}, now: () => now, fetchImpl: async () => { calls++; throw new Error("fixture network blocked"); } });
  try {
    await engine.upsertProfile({ id: "alpha", name: "Alpha" });
    engine.store.saveConnection({ profile_id: "alpha", platform: "x", account_label: "@alpha" }, { access_token: "fixture-token" });
    const { post } = await engine.createDraft({ profile_id: "alpha", platform: "x", caption: "Review me" });
    await engine.schedulePost({ post_id: post.id, scheduled_at: when });
    now = Date.parse(when) + 1;
    const blocked = await engine.publishDue();
    assert.equal(blocked.results[0].error.code, "approval_required");
    assert.equal(calls, 0);
    assert.equal(engine.store.getPost(post.id).status, "scheduled");
    await engine.ownerDecide({ post_id: post.id, decision: "approve" });
    await engine.publishDue();
    assert.equal(calls, 1);
    assert.equal(engine.store.getPost(post.id).status, "failed");
  } finally { rmSync(home, { recursive: true, force: true }); }
});
