import assert from "node:assert/strict";
import { test } from "node:test";
import {
  TIKTOK_AWAITING_PILL,
  TIKTOK_NOT_LIVE_REASON,
  assertPlatformCanQueue,
  composerPlatformChoices,
  getPlatformPublishStatus,
  publishablePlatforms,
  tiktokDirectPostApproved,
} from "../src/platformReadiness.js";

const TIKTOK_APP = {
  POSTPATH_TIKTOK_CLIENT_KEY: "tt-key",
  POSTPATH_TIKTOK_CLIENT_SECRET: "tt-secret",
};

test("TikTok stays offline until Direct Post is explicitly approved", () => {
  assert.equal(tiktokDirectPostApproved({}), false);
  assert.equal(tiktokDirectPostApproved({ TIKTOK_DIRECT_POST_APPROVED: "true" }), true);
  const pending = getPlatformPublishStatus("tiktok", { env: TIKTOK_APP });
  assert.equal(pending.live, false);
  assert.equal(pending.code, "platform_not_live");
  assert.equal(pending.reason, TIKTOK_NOT_LIVE_REASON);
  assert.equal(pending.pill, TIKTOK_AWAITING_PILL);
  const live = getPlatformPublishStatus("tiktok", { env: { ...TIKTOK_APP, TIKTOK_DIRECT_POST_APPROVED: "true" } });
  assert.equal(live.live, true);
});

test("Facebook, Instagram, and YouTube stay live", () => {
  for (const platform of ["facebook", "instagram", "youtube"]) {
    assert.equal(getPlatformPublishStatus(platform, { env: {} }).live, true);
  }
});

test("unlaunched networks are not live", () => {
  for (const platform of ["snapchat", "whatsapp", "x", "threads", "reddit", "google_business"]) {
    const status = getPlatformPublishStatus(platform, { env: {} });
    assert.equal(status.live, false, platform);
    assert.match(status.reason, /isn't live yet|not set up|Coming soon|isn't a PostPath/i);
  }
});

test("composer shows configured TikTok as awaiting approval and keeps it unselectable", () => {
  const choices = composerPlatformChoices(TIKTOK_APP);
  const tiktok = choices.find((choice) => choice.id === "tiktok");
  assert.ok(tiktok);
  assert.equal(tiktok.live, false);
  assert.equal(tiktok.pill, TIKTOK_AWAITING_PILL);
  assert.equal(publishablePlatforms(TIKTOK_APP).includes("tiktok"), false);
  assert.equal(publishablePlatforms({ ...TIKTOK_APP, TIKTOK_DIRECT_POST_APPROVED: "true" }).includes("tiktok"), true);
});

test("assertPlatformCanQueue rejects TikTok with a plain-English reason", () => {
  assert.throws(() => assertPlatformCanQueue("tiktok", TIKTOK_APP, "publish"), (error) => {
    assert.equal(error.code, "platform_not_live");
    assert.equal(error.message, TIKTOK_NOT_LIVE_REASON);
    return true;
  });
  assert.equal(assertPlatformCanQueue("facebook", {}, "publish").live, true);
  assert.equal(assertPlatformCanQueue("x", {}, "publish").platform, "x");
});
