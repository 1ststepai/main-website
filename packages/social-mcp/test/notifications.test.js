import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createEngine } from "../src/engine.js";
import {
  notificationPrefs,
  sendPostNotifications,
  workspaceActivitySummary,
} from "../src/notifications.js";

function tempHome() {
  return mkdtempSync(join(tmpdir(), "postpath-notify-"));
}

function mailer() {
  const sent = [];
  return {
    sent,
    async send(message) {
      sent.push(message);
      return { ok: true };
    },
  };
}

async function withEngine(fn) {
  const home = tempHome();
  const engine = createEngine({ home, env: { POSTPATH_NO_BROWSER: "1" } });
  try {
    await engine.upsertProfile({ id: "acme", name: "Acme" });
    await fn(engine);
  } finally {
    await engine.oauth.stop();
    rmSync(home, { recursive: true, force: true });
  }
}

test("notification defaults keep problem mail and daily recap on, instant mail off", () => {
  assert.deepEqual(notificationPrefs({}), {
    problems: true,
    daily_recap: true,
    approvals: false,
    published: false,
  });
  assert.deepEqual(notificationPrefs({ notifications: {} }), {
    problems: true,
    daily_recap: true,
    approvals: false,
    published: false,
  });
});

test("explicit notification overrides win over the new defaults", () => {
  assert.deepEqual(
    notificationPrefs({
      notifications: { problems: false, daily_recap: false, approvals: true, published: true },
    }),
    { problems: false, daily_recap: false, approvals: true, published: true },
  );
  assert.deepEqual(
    notificationPrefs({ notifications: { approvals: true, published: false } }),
    { problems: true, daily_recap: true, approvals: true, published: false },
  );
});

test("daily recap skips quiet days, waits out a brand-new workspace, and batches once per 24h", async () => {
  await withEngine(async (engine) => {
    const inbox = mailer();
    const tenant = { id: "t1" };
    const baselineAt = Date.parse("2026-12-24T14:50:00.000Z");
    let nowMs = Date.parse("2026-12-24T15:00:00.000Z");
    const send = () =>
      sendPostNotifications({
        engine,
        tenant,
        email: "owner@example.com",
        mailer: inbox,
        baseUrl: "https://mcp.postpath.test",
        baselineAt,
        now: () => nowMs,
        quietMs: 0,
      });

    await send();
    assert.equal(inbox.sent.length, 0, "quiet day sends nothing");

    nowMs = Date.parse("2026-12-24T15:00:30.000Z");
    const draft = await engine.createDraft({
      profile_id: "acme",
      platform: "instagram",
      caption: "Fresh beans today",
      media_url: "https://cdn.example.com/a.jpg",
    });
    await send();
    assert.equal(inbox.sent.length, 0, "brand-new workspace does not recap in the first minute");

    nowMs = Date.parse("2026-12-24T15:02:00.000Z");
    await send();
    assert.equal(inbox.sent.length, 1);
    assert.match(inbox.sent[0].subject, /daily recap/);
    assert.match(inbox.sent[0].text, /1 draft is waiting for your approval/);
    assert.match(inbox.sent[0].text, /Acme on Instagram: "Fresh beans today"/);
    assert.match(inbox.sent[0].text, /https:\/\/mcp\.postpath\.test\/owner/);
    assert.deepEqual(inbox.sent[0].cta, { label: "Review in Approval Queue", url: "https://mcp.postpath.test/owner" });
    assert.equal(inbox.sent[0].idempotencyKey, "t1:daily_recap:2026-12-24");

    nowMs = Date.parse("2026-12-24T18:00:00.000Z");
    await send();
    assert.equal(inbox.sent.length, 1, "same 24h window does not send a second recap");

    engine.store.savePost({
      ...engine.store.getPost(draft.post.id),
      status: "published",
      published_at: "2026-12-25T14:10:00.000Z",
      published_url: "https://www.instagram.com/p/abc/",
      updated_at: "2026-12-25T14:10:00.000Z",
    });
    nowMs = Date.parse("2026-12-25T15:03:00.000Z");
    await send();
    assert.equal(inbox.sent.length, 2);
    assert.match(inbox.sent[1].text, /went out in the last 24 hours/);
    assert.match(inbox.sent[1].text, /https:\/\/www\.instagram\.com\/p\/abc\//);
  });
});

test("instant approval and published mail stay off unless the owner opts in", async () => {
  await withEngine(async (engine) => {
    const inbox = mailer();
    const nowMs = Date.parse("2026-12-24T10:00:00.000Z");
    await engine.createDraft({
      profile_id: "acme",
      platform: "instagram",
      caption: "Needs a look",
      media_url: "https://cdn.example.com/a.jpg",
    });
    await sendPostNotifications({
      engine,
      tenant: { id: "t1" },
      email: "owner@example.com",
      mailer: inbox,
      baseUrl: "https://mcp.postpath.test",
      baselineAt: nowMs - 120_000,
      now: () => nowMs,
      quietMs: 0,
    });
    assert.equal(inbox.sent.length, 0);

    await sendPostNotifications({
      engine,
      tenant: { id: "t1", notifications: { approvals: true, daily_recap: false } },
      email: "owner@example.com",
      mailer: inbox,
      baseUrl: "https://mcp.postpath.test",
      baselineAt: nowMs - 120_000,
      now: () => nowMs,
      quietMs: 0,
    });
    assert.equal(inbox.sent.length, 0, "turning approvals on later does not replay drafts already marked while it was off");
  });
});

test("problem mail still sends by default", async () => {
  await withEngine(async (engine) => {
    const inbox = mailer();
    const nowMs = Date.parse("2026-12-24T10:00:00.000Z");
    const draft = await engine.createDraft({
      profile_id: "acme",
      platform: "facebook",
      caption: "Did not go out",
      media_url: "https://cdn.example.com/a.jpg",
    });
    engine.store.savePost({
      ...engine.store.getPost(draft.post.id),
      status: "failed",
      error: { code: "publish_failed", message: "The network did not accept the post." },
      updated_at: new Date(nowMs).toISOString(),
    });
    await sendPostNotifications({
      engine,
      tenant: { id: "t1", notifications: { daily_recap: false } },
      email: "owner@example.com",
      mailer: inbox,
      baseUrl: "https://mcp.postpath.test",
      baselineAt: nowMs - 120_000,
      now: () => nowMs,
      quietMs: 0,
    });
    assert.equal(inbox.sent.length, 1);
    assert.equal(inbox.sent[0].subject, "Acme: a post did not go out");
  });
});

test("MCP status surfaces live activity and problems without filesystem paths", async () => {
  await withEngine(async (engine) => {
    const draft = await engine.createDraft({
      profile_id: "acme",
      platform: "youtube",
      caption: "Studio tour",
      media_url: "https://cdn.example.com/clip.mp4",
    });
    engine.store.savePost({
      id: "post_published_1",
      profile_id: "acme",
      platform: "instagram",
      caption: "Already live",
      status: "published",
      published_at: new Date().toISOString(),
      published_url: "https://www.instagram.com/p/live/",
      updated_at: new Date().toISOString(),
    });
    engine.store.savePost({
      id: "post_failed_1",
      profile_id: "acme",
      platform: "facebook",
      caption: "Broken post",
      status: "failed",
      error: { code: "auth_failed", message: "token dead" },
      updated_at: new Date().toISOString(),
    });
    engine.store.saveConnection(
      {
        profile_id: "acme",
        platform: "facebook",
        account_label: "Acme Page",
        status: "needs_reconnect",
        status_changed_at: new Date().toISOString(),
      },
      { page_access_token: "dead" },
    );

    const status = engine.publicStatus();
    const summary = workspaceActivitySummary(engine);
    assert.equal(status.recent_activity.pending_approvals.count, 1);
    assert.equal(status.recent_activity.pending_approvals.items[0].id, draft.post.id);
    assert.equal(status.recent_activity.pending_approvals.items[0].brand, "Acme");
    assert.equal(status.recent_activity.published_last_24h.count, 1);
    assert.equal(status.recent_activity.published_last_24h.items[0].published_url, "https://www.instagram.com/p/live/");
    assert.equal(status.alerts.failed_posts[0].id, "post_failed_1");
    assert.equal(status.alerts.disconnected_accounts[0].platform, "facebook");
    assert.deepEqual(status.recent_activity, summary.recent_activity);
    const dumped = JSON.stringify(status);
    assert.doesNotMatch(dumped, /media_dir|SOCIAL_MCP_HOME|\/tmp\/|\\\\/);
    assert.equal("home" in status, false);
    assert.equal("media_dir" in status, false);
  });
});

test("TikTok inbox handoffs are not counted as published in recap or status summary", async () => {
  await withEngine(async (engine) => {
    engine.store.savePost({
      id: "post_live_1",
      profile_id: "acme",
      platform: "instagram",
      caption: "Already live",
      status: "published",
      published_at: new Date().toISOString(),
      published_url: "https://www.instagram.com/p/live/",
      updated_at: new Date().toISOString(),
    });
    engine.store.savePost({
      id: "post_tiktok_inbox",
      profile_id: "acme",
      platform: "tiktok",
      caption: "Finish in the TikTok app",
      status: "handed_off",
      published_at: new Date().toISOString(),
      published_url: null,
      tiktok_publish_mode: "inbox",
      handoff: "tiktok_inbox",
      updated_at: new Date().toISOString(),
    });
    engine.store.savePost({
      id: "post_tiktok_legacy",
      profile_id: "acme",
      platform: "tiktok",
      caption: "Legacy inbox row",
      status: "published",
      published_at: new Date().toISOString(),
      published_url: null,
      tiktok_publish_mode: "inbox",
      updated_at: new Date().toISOString(),
    });

    const summary = workspaceActivitySummary(engine);
    assert.equal(summary.recent_activity.published_last_24h.count, 1);
    assert.equal(summary.recent_activity.published_last_24h.items[0].id, "post_live_1");
    assert.equal(engine.publicStatus().recent_activity.published_last_24h.count, 1);
  });
});
