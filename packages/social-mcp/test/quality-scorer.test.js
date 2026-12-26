import assert from "node:assert/strict";
import { test } from "node:test";
import { encodePng } from "../src/imageDecode.js";
import {
  PLATFORM_WEIGHTS,
  YOUTUBE_WEIGHTS,
  autoPolishDraft,
  nextBestSlotIso,
  scoreDraft,
  scoreThumbnail,
  scoreTiming,
} from "../src/qualityScorer.js";

function contrastThumb() {
  return encodePng({
    width: 1280,
    height: 720,
    paint: (x, y) => (x < 640 ? [12, 18, 40] : y < 360 ? [250, 204, 21] : [34, 211, 238]),
  });
}

test("YouTube weights stay 45/45/3/2/5 and overall uses those shares", () => {
  assert.deepEqual(YOUTUBE_WEIGHTS, { title: 0.45, thumbnail: 0.45, description: 0.03, tags: 0.02, timing: 0.05 });
  const sum = Object.values(YOUTUBE_WEIGHTS).reduce((total, value) => total + value, 0);
  assert.equal(Math.round(sum * 1000) / 1000, 1);
  for (const weights of Object.values(PLATFORM_WEIGHTS)) {
    const total = Object.values(weights).reduce((sum, value) => sum + value, 0);
    assert.equal(Math.round(total * 1000) / 1000, 1);
  }
});

test("thumbnail overlay longer than 5 words and a repeated title lose points", () => {
  const bytes = contrastThumb();
  const clean = scoreThumbnail({ bytes, overlay: "Ship faster", title: "How to ship a first version" });
  const long = scoreThumbnail({ bytes, overlay: "This overlay has way too many words here", title: "How to ship a first version" });
  const dup = scoreThumbnail({ bytes, overlay: "How to ship a first version", title: "How to ship a first version" });
  assert.ok(clean.total > long.total);
  assert.ok(clean.total > dup.total);
  assert.equal(clean.checklist.high_res_16x9, true);
});

test("blank tiny thumbnails score poorly", () => {
  const blank = encodePng({ width: 32, height: 32, paint: () => [240, 240, 240] });
  const scored = scoreThumbnail({ bytes: blank, title: "Launch" });
  assert.ok(scored.total < 70);
});

test("tripled keywords and 5 tags lift the YouTube tag subscore", () => {
  const weak = scoreDraft({
    platform: "youtube",
    title: "Notes",
    description: "Short",
    tags: ["a"],
  });
  const strong = scoreDraft({
    platform: "youtube",
    title: "How to ship espresso systems in 7 days",
    description:
      "Espresso systems for neighborhood shops. This first 150 characters names the keyword and the outcome.\n\n0:00 Start\n0:40 Setup\n\nRead more at https://example.com/start\n" +
      "A practical walkthrough of the weekly espresso checklist, the handoff, and the follow-up that keeps the shop moving without extra busywork.",
    tags: ["espresso", "systems", "howto", "shops", "checklist"],
    youtube_category_id: "27",
  });
  assert.equal(strong.checklist.tripled_keywords, true);
  assert.equal(strong.checklist.five_plus_tags, true);
  assert.ok(strong.tags_score > weak.tags_score);
});

test("each of the 6 platforms returns a 0-100 quality score", () => {
  for (const platform of ["youtube", "instagram", "facebook", "linkedin", "tiktok", "pinterest"]) {
    const score = scoreDraft({
      platform,
      title: "Neighborhood espresso systems that keep Saturday service moving",
      caption: "Saturday espresso is ready. What should we pour next? #espresso #coffee #weekend",
      description: "Neighborhood espresso systems for Saturday service, with a clear next step and a useful keyword.",
      tags: ["espresso", "coffee", "weekend", "howto", "shops"],
      media_content_type: platform === "pinterest" ? "image/png" : "video/mp4",
    });
    assert.equal(score.platform, platform);
    assert.ok(score.total >= 0 && score.total <= 100);
    assert.ok(score.subscores.timing);
    assert.ok(score.subscores.timing.recommended_next_slot);
  }
});

test("peak windows score 100 and 2 AM scores as off-peak", () => {
  const peak = scoreTiming({
    platform: "linkedin",
    format: "organic",
    scheduledAt: "2026-12-23T15:00:00.000Z", // Wed 10:00 AM ET
    timeZone: "America/New_York",
  });
  const dead = scoreTiming({
    platform: "linkedin",
    format: "organic",
    scheduledAt: "2026-12-26T15:00:00.000Z", // Sat 10:00 AM ET
    timeZone: "America/New_York",
  });
  assert.equal(peak.band, "peak");
  assert.equal(peak.total, 100);
  assert.equal(dead.band, "offpeak");
  assert.equal(dead.total, 20);
});

test("unscheduled drafts keep full timing credit and still get a next slot", () => {
  const timing = scoreTiming({ platform: "youtube", format: "video", now: Date.parse("2026-12-23T07:00:00.000Z") });
  assert.equal(timing.band, "unscheduled");
  assert.equal(timing.total, 100);
  assert.ok(timing.next_best_slot_iso);
});

test("Instagram Reels and Feed use different peak windows", () => {
  const reel = scoreTiming({
    platform: "instagram",
    format: "reel",
    scheduledAt: "2026-12-24T00:00:00.000Z", // Wed 7:00 PM ET
    timeZone: "America/New_York",
  });
  const feedAtReelPeak = scoreTiming({
    platform: "instagram",
    format: "feed",
    scheduledAt: "2026-12-24T00:00:00.000Z",
    timeZone: "America/New_York",
  });
  assert.equal(reel.band, "peak");
  assert.notEqual(feedAtReelPeak.band, "peak");
});

test("nextBestSlotIso lands on a future peak hour", () => {
  const iso = nextBestSlotIso({
    platform: "youtube",
    format: "video",
    now: Date.parse("2026-12-23T07:00:00.000Z"),
    timeZone: "America/New_York",
  });
  const again = scoreTiming({
    platform: "youtube",
    format: videoFormat(),
    scheduledAt: iso,
    timeZone: "America/New_York",
  });
  assert.equal(again.band, "peak");
});

function videoFormat() {
  return "video";
}

test("text-only Facebook and LinkedIn posts do not get a thumbnail score", () => {
  const facebook = scoreDraft({
    platform: "facebook",
    caption: "Saturday hours are 8 to 2. What should we pour first?",
  });
  const linkedin = scoreDraft({
    platform: "linkedin",
    caption: "Saturday service stays on time when the handoff is written down. What would you add?",
  });
  const photo = scoreDraft({
    platform: "facebook",
    caption: "Saturday hours are 8 to 2. What should we pour first?",
    media_content_type: "image/png",
    media_path: "latte.png",
  });
  assert.equal(facebook.thumbnail_score, undefined);
  assert.equal(linkedin.thumbnail_score, undefined);
  assert.equal(photo.thumbnail_score, undefined);
  assert.doesNotMatch(JSON.stringify(facebook.improvements || []), /1280/);
  assert.ok(facebook.total > 50);
});

test("autoPolishDraft lifts a sub-85 Facebook draft to at least 85", () => {
  const weak = {
    platform: "facebook",
    caption: "Open",
    scheduled_at: "2026-12-26T07:00:00.000Z",
  };
  const before = scoreDraft(weak, { now: Date.parse("2026-12-23T12:00:00.000Z"), brand: { timezone: "America/New_York" } });
  assert.ok(before.total < 85);
  const polished = autoPolishDraft(weak, { now: Date.parse("2026-12-23T12:00:00.000Z"), brand: { timezone: "America/New_York" } });
  assert.ok(polished.score.total >= 85, `polished score was ${polished.score.total}`);
});
