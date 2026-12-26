import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { cadenceForChannel, cadenceStatus } from "../src/cadenceTracker.js";
import { createEngine } from "../src/engine.js";

const NOW = Date.parse("2026-12-23T15:00:00.000Z");

test("a brand that already hit the weekly LinkedIn target is on_track", () => {
  const profile = { id: "acme", name: "Acme", timezone: "America/New_York" };
  const posts = [0, 1, 2].map((n) => ({
    id: `p${n}`,
    profile_id: "acme",
    platform: "linkedin",
    status: "published",
    published_at: new Date(NOW - n * 36e5 * 30).toISOString(),
  }));
  const row = cadenceForChannel({
    profile,
    platform: "linkedin",
    posts,
    connection: { status: "connected" },
    now: NOW,
  });
  assert.equal(row.status, "on_track");
  assert.equal(row.counted, 3);
});

test("a connected channel below target with days left is behind", () => {
  const profile = { id: "acme", name: "Acme" };
  const row = cadenceForChannel({
    profile,
    platform: "linkedin",
    posts: [
      {
        id: "p1",
        profile_id: "acme",
        platform: "linkedin",
        status: "published",
        published_at: new Date(NOW - 30 * 36e5).toISOString(),
      },
    ],
    connection: { status: "connected" },
    now: NOW,
  });
  assert.equal(row.status, "behind");
  assert.match(row.suggestion, /1\/3/);
  assert.ok(row.recommended_next_post_at);
});

test("a long silence becomes a gap alert and next slot respects minimum spacing", () => {
  const profile = { id: "acme", name: "Acme", timezone: "America/New_York" };
  const last = NOW - 10 * 24 * 36e5;
  const row = cadenceForChannel({
    profile,
    platform: "facebook",
    posts: [
      {
        id: "p1",
        profile_id: "acme",
        platform: "facebook",
        status: "published",
        published_at: new Date(last).toISOString(),
      },
    ],
    connection: { status: "connected" },
    now: NOW,
  });
  assert.equal(row.status, "gap_alert");
  assert.ok(Date.parse(row.recommended_next_post_at) >= last + 20 * 36e5);
  assert.match(row.draft_href, /\/workspace\/compose\?brand=acme&platform=facebook/);
});

test("unconnected TikTok is reported cleanly", () => {
  const row = cadenceForChannel({
    profile: { id: "acme", name: "Acme" },
    platform: "tiktok",
    posts: [],
    connection: { status: "needs_reconnect" },
    now: NOW,
  });
  assert.equal(row.status, "unconnected");
});

test("engine cadenceStatus lists connected channels", async () => {
  const home = mkdtempSync(join(tmpdir(), "postpath-cadence-"));
  const engine = createEngine({ home, env: { POSTPATH_NO_BROWSER: "1" }, now: () => NOW });
  try {
    await engine.upsertProfile({ id: "acme", name: "Acme" });
    engine.store.saveConnection({ profile_id: "acme", platform: "facebook", account_label: "Acme" }, { page_access_token: "t" });
    const report = engine.cadenceStatus();
    assert.equal(report.channels.some((row) => row.platform === "facebook"), true);
    assert.equal(cadenceStatus(engine).channels.length, report.channels.length);
  } finally {
    await engine.oauth.stop();
    rmSync(home, { recursive: true, force: true });
  }
});
