import assert from "node:assert/strict";
import { test } from "node:test";
import { draftContentHash } from "../src/approval.js";
import {
  BEST_TIME_PLATFORMS,
  OPEN_GAP_DAYS,
  bucketPostsByDay,
  buildCalendarModel,
  calendarHref,
  collectCalendarPosts,
  volumeSummary,
  learnedBestTimes,
  monthGridDays,
  openSlotNudges,
  parseCalendarState,
  parseMonth,
  parseWeekStart,
  shiftMonth,
  utcDayKey,
  weekGridDays,
} from "../src/calendar.js";
import { calendarBody } from "../src/calendarPage.js";
import { withTeamDesk, soon } from "./helpers/teamDesk.js";

const NOW = Date.parse("2026-12-25T15:00:00.000Z");
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const at = (ms) => new Date(NOW + ms).toISOString();

function approved(post) {
  return { ...post, approval: { status: "approved", content_hash: draftContentHash(post) } };
}

test("month and week parsing stay on the calendar grid", () => {
  assert.deepEqual(parseMonth("2026-12", NOW), { year: 2026, month: 12 });
  assert.deepEqual(parseMonth("bad", NOW), { year: 2026, month: 12 });
  assert.deepEqual(shiftMonth({ year: 2026, month: 12 }, 1), { year: 2027, month: 1 });
  // 2026-12-25 is Friday; ISO week starts Monday 2026-12-21.
  assert.equal(parseWeekStart("2026-12-25", NOW), "2026-12-21");
  assert.equal(utcDayKey(NOW), "2026-12-25");
  const month = monthGridDays({ year: 2026, month: 12 });
  assert.equal(month[0].key, "2026-11-29");
  assert.equal(month.find((day) => day.key === "2026-12-01").inMonth, true);
  assert.equal(month.at(-1).key, "2027-01-02");
  assert.equal(month.length % 7, 0);
  const week = weekGridDays("2026-12-21");
  assert.deepEqual(
    week.map((day) => day.key),
    ["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25", "2026-12-26", "2026-12-27"],
  );
});

test("calendarHref keeps view, brand, platform, and period in the address", () => {
  assert.equal(calendarHref({ view: "month", month: { year: 2026, month: 12 } }), "/?tab=calendar&month=2026-12");
  assert.equal(
    calendarHref({ view: "week", brandId: "acme", platform: "instagram", week: "2026-12-21" }),
    "/?tab=calendar&view=week&brand=acme&platform=instagram&week=2026-12-21",
  );
  assert.equal(
    calendarHref({ view: "agenda", brandId: "harbor", month: { year: 2026, month: 12 } }),
    "/?tab=calendar&view=agenda&brand=harbor&month=2026-12",
  );
});

test("parseCalendarState filters brand and platform against known values", () => {
  const state = parseCalendarState(new URLSearchParams("view=week&brand=acme&platform=youtube&week=2026-12-25&month=2026-12"), {
    now: NOW,
    brandIds: ["acme", "harbor"],
  });
  assert.equal(state.view, "week");
  assert.equal(state.brandId, "acme");
  assert.equal(state.platform, "youtube");
  assert.equal(state.week, "2026-12-21");
  const thisWeek = parseCalendarState(new URLSearchParams("view=week"), { now: NOW, brandIds: ["acme"] });
  assert.equal(thisWeek.week, "2026-12-21", "week view defaults to the week that contains now");
  const unknown = parseCalendarState(new URLSearchParams("brand=rival&platform=snapchat"), { now: NOW, brandIds: ["acme"] });
  assert.equal(unknown.brandId, "");
  assert.equal(unknown.platform, "all");
  const tiktok = parseCalendarState(new URLSearchParams("platform=tiktok"), { now: NOW, brandIds: ["acme"] });
  assert.equal(tiktok.platform, "tiktok");
  const agenda = parseCalendarState(new URLSearchParams("view=agenda&month=2026-12"), { now: NOW, brandIds: ["acme"] });
  assert.equal(agenda.view, "agenda");
  assert.deepEqual(agenda.month, { year: 2026, month: 12 });
});

test("collectCalendarPosts buckets scheduled, pending, published, and held posts without inventing rows", () => {
  const posts = [
    approved({ id: "s1", profile_id: "acme", platform: "facebook", status: "scheduled", caption: "Later", scheduled_at: at(2 * DAY), sample_only: false }),
    {
      id: "p1",
      profile_id: "acme",
      platform: "instagram",
      status: "draft",
      caption: "Needs you",
      scheduled_at: at(DAY),
      approval: null,
      sample_only: false,
    },
    {
      id: "done",
      profile_id: "harbor",
      platform: "facebook",
      status: "published",
      caption: "Went live",
      published_at: at(-DAY),
      published_url: "https://facebook.com/1",
      sample_only: false,
    },
    { id: "held", profile_id: "acme", platform: "youtube", status: "on_hold", caption: "Held", scheduled_at: at(3 * DAY), sample_only: false },
    { id: "sample", profile_id: "acme", platform: "facebook", status: "scheduled", caption: "Practice", scheduled_at: at(DAY), sample_only: true },
    { id: "other", profile_id: "rival", platform: "facebook", status: "scheduled", caption: "Other tenant", scheduled_at: at(DAY), sample_only: false },
  ];
  const all = collectCalendarPosts({ posts, now: NOW, rangeStart: NOW - 10 * DAY, rangeEnd: NOW + 10 * DAY });
  // Tenant isolation is the caller's job; this helper only filters brand/platform when asked.
  assert.deepEqual(
    all.map((row) => row.id),
    ["done", "other", "p1", "s1", "held"],
  );
  assert.equal(all.find((row) => row.id === "p1").status, "pending");
  assert.equal(all.find((row) => row.id === "s1").status, "scheduled");
  assert.equal(all.find((row) => row.id === "done").status, "published");
  assert.equal(all.find((row) => row.id === "held").status, "held");

  const brand = collectCalendarPosts({ posts, brandId: "acme", now: NOW, rangeStart: NOW - 10 * DAY, rangeEnd: NOW + 10 * DAY });
  assert.deepEqual(
    brand.map((row) => row.id),
    ["p1", "s1", "held"],
  );
  const ig = collectCalendarPosts({ posts, platform: "instagram", now: NOW, rangeStart: NOW - 10 * DAY, rangeEnd: NOW + 10 * DAY });
  assert.deepEqual(
    ig.map((row) => row.id),
    ["p1"],
  );
  const byDay = bucketPostsByDay(brand);
  assert.equal(byDay.get(utcDayKey(NOW + DAY)).length, 1);
});

test("learned best times skip YouTube and never invent windows", () => {
  assert.ok(!BEST_TIME_PLATFORMS.includes("youtube"));
  const empty = learnedBestTimes({
    brands: [{ id: "acme", name: "Acme" }],
    performanceOf: () => ({ networks: [{ platform: "youtube", n: 20, totals: { views: 100 } }] }),
    memoryOf: () => ({ observed: [{ platform: "youtube", n: 20, slots: [{ weekday: 2, hour: 15 }] }] }),
  });
  assert.deepEqual(empty, []);

  const windows = learnedBestTimes({
    brands: [{ id: "acme", name: "Acme" }],
    performanceOf: () => ({
      networks: [
        { platform: "instagram", n: 8, best_slot: { weekday: 2, hour: 15 } },
        { platform: "youtube", n: 8, best_slot: { weekday: 1, hour: 12 } },
      ],
    }),
    memoryOf: () => ({
      observed: [
        { platform: "facebook", n: 5, slots: [{ weekday: 4, hour: 18 }] },
        { platform: "instagram", n: 2, slots: [{ weekday: 3, hour: 9 }] },
      ],
    }),
  });
  assert.deepEqual(
    windows.map((row) => [row.platform, row.weekday, row.hour, row.source]),
    [
      ["instagram", 2, 15, "performance"],
      ["facebook", 4, 18, "memory"],
    ],
  );
});

test("open-slot nudges need a real gap and best windows need stored data", () => {
  const days = weekGridDays("2026-12-21");
  const postsByDay = bucketPostsByDay([{ id: "old", profile_id: "acme", status: "published", day: "2026-12-20", at: NOW - 5 * DAY }]);
  const nudges = openSlotNudges({
    days,
    postsByDay,
    // Friday 2026-12-25 is weekday 5 and still upcoming at NOW.
    bestTimes: [{ profile_id: "acme", brand: "Acme", platform: "instagram", weekday: 5, hour: 15, label: "Fri 15:00 UTC", source: "performance" }],
    brands: [{ id: "acme", name: "Acme" }],
    now: NOW,
    gapDays: OPEN_GAP_DAYS,
  });
  assert.equal(nudges.get("2026-12-25")?.[0]?.kind, "best");
  assert.ok(nudges.get("2026-12-26")?.some((row) => row.kind === "open"));
  assert.equal([...nudges.values()].flat().filter((row) => row.kind === "open").length, 1);
  const quiet = openSlotNudges({
    days,
    postsByDay: new Map(),
    bestTimes: [],
    brands: [{ id: "acme", name: "Acme" }],
    now: NOW,
  });
  assert.equal(quiet.size, 0);
});

test("buildCalendarModel renders an empty month honestly and a dense month without dropping posts", () => {
  const profiles = [
    { id: "acme", name: "Acme Coffee" },
    { id: "harbor", name: "Harbor Fitness" },
  ];
  const empty = buildCalendarModel({ profiles, posts: [], params: "month=2026-12", now: NOW });
  assert.equal(empty.items.length, 0);
  assert.ok(empty.days.length >= 28);
  const html = calendarBody({ model: empty, profiles, access: { manage: true } });
  assert.match(html, /Nothing on the calendar yet/);
  assert.match(html, /No learned best-time windows yet/);
  assert.doesNotMatch(html, /cal-nudge best|fake engagement|guaranteed/i);

  const dense = [];
  for (let day = 1; day <= 31; day += 1) {
    for (const hour of [9, 15]) {
      const post = {
        id: `p${day}-${hour}`,
        profile_id: day % 2 ? "harbor" : "acme",
        platform: hour === 9 ? "instagram" : "facebook",
        status: "scheduled",
        caption: `Post ${day} at ${hour}`,
        scheduled_at: new Date(Date.UTC(2026, 11, day, hour, 0, 0)).toISOString(),
        sample_only: false,
      };
      dense.push(approved(post));
    }
  }
  const model = buildCalendarModel({
    profiles,
    posts: dense,
    params: "month=2026-12",
    now: NOW,
    performanceOf: () => ({ networks: [{ platform: "instagram", n: 8, best_slot: { weekday: 4, hour: 17 } }] }),
  });
  assert.equal(model.items.length, 62);
  const page = calendarBody({ model, profiles, access: { manage: true } });
  assert.match(page, /cal-grid/);
  assert.match(page, /href="\/\?tab=calendar(?:&amp;|&)view=week/);
  assert.match(page, /href="\/\?tab=calendar(?:&amp;|&)view=agenda/);
  assert.match(page, /Best window|Best windows use stored/);
  assert.match(page, /Total scheduled/);
  assert.match(page, /Needs review/);
  assert.match(page, /62 posts across 31 days/);
  assert.match(page, /cal-chip/);
  assert.match(page, /cal-volume/);
  assert.match(page, /cal-brand-pill/);
  assert.doesNotMatch(page, /<script>|onclick=/i);

  const overflow = [];
  for (let hour = 8; hour < 13; hour += 1) {
    overflow.push(
      approved({
        id: `busy-${hour}`,
        profile_id: "acme",
        platform: "instagram",
        status: "scheduled",
        caption: `Busy hour ${hour}`,
        scheduled_at: new Date(Date.UTC(2026, 11, 15, hour, 0, 0)).toISOString(),
        sample_only: false,
      }),
    );
  }
  const packed = buildCalendarModel({ profiles, posts: overflow, params: "month=2026-12", now: NOW });
  const packedPage = calendarBody({ model: packed, profiles, access: { manage: true, approve: true } });
  assert.equal(packed.volume.total, 5);
  assert.equal(packed.volume.scheduled, 5);
  assert.equal(packed.volume.covered, 1);
  assert.match(packedPage, /\+2 more/);
  assert.match(packedPage, /data-cal-open="busy-8"/);
  assert.match(packedPage, /id="cal-detail-busy-8"/);
  assert.match(packedPage, /id="cal-drawer"/);
  const summary = volumeSummary({
    items: packed.items,
    days: packed.days.filter((day) => day.inMonth),
    brands: packed.brands,
  });
  assert.equal(summary.byBrand.find((row) => row.id === "acme").count, 5);
  assert.equal(summary.empty, 30);
});

test("desk calendar tab is SQLite-only, filtered, and tenant-scoped", async () => {
  await withTeamDesk(48_401, async (desk) => {
    const owner = await desk.workspace("calendar-owner@example.com", { brand: "Acme Coffee", id: "acme" });
    await owner.engine.upsertProfile({ id: "harbor", name: "Harbor Fitness" });
    const rival = await desk.workspace("calendar-rival@example.com", { brand: "Rival Co", id: "rival" });

    const later = soon(48);
    const tomorrow = soon(24);
    const scheduled = await owner.draft({ caption: "Owner scheduled post", scheduled_at: later });
    await owner.engine.ownerDecide({ post_id: scheduled.id, decision: "approve", scheduled_at: later });
    await owner.engine.createDraft({
      profile_id: "harbor",
      platform: "instagram",
      caption: "Waiting on approval",
      scheduled_at: tomorrow,
    });
    await rival.draft({ caption: "Secret rival draft", scheduled_at: tomorrow });

    // Seed a real Instagram best_slot from stored metrics — no network calls.
    const publishedAt = Date.now() - 10 * DAY;
    for (let i = 0; i < 5; i += 1) {
      const id = `m${String(i).padStart(24, "0")}`;
      const when = new Date(publishedAt + i * DAY).toISOString();
      owner.engine.store.savePost({
        id,
        profile_id: "acme",
        platform: "instagram",
        status: "published",
        caption: `Measured ${i}`,
        published_at: when,
        created_at: when,
        updated_at: when,
        sample_only: false,
        media_url: i < 2 ? "https://cdn.example.com/a.mp4" : "https://cdn.example.com/a.jpg",
      });
      owner.engine.store.postMetrics.save(
        {
          id,
          profile_id: "acme",
          platform: "instagram",
          published_at: when,
          media_url: i < 2 ? "https://cdn.example.com/a.mp4" : "https://cdn.example.com/a.jpg",
        },
        { views: 100 + i * 10, likes: i < 2 ? 200 : 20, comments: i < 2 ? 20 : 1, shares: 1, saves: 2, reach: 200 },
      );
    }

    const page = async (path, cookie = owner.cookie) => {
      const res = await desk.open(path, cookie);
      assert.equal(res.status, 200, path);
      return res.text();
    };

    const month = await page("/?tab=calendar");
    assert.match(month, /href="\/\?tab=calendar"/);
    assert.match(month, /aria-current="page"/);
    assert.match(month, /Owner scheduled post|Waiting on approval/);
    assert.doesNotMatch(month, /Secret rival|Rival Co/);
    assert.match(month, /cal-grid|Agenda/);
    assert.doesNotMatch(month, /onclick=/i);

    const brand = await page("/?tab=calendar&brand=acme");
    assert.match(brand, /Owner scheduled post/);
    assert.doesNotMatch(brand, /Waiting on approval/);

    const platform = await page("/?tab=calendar&platform=instagram");
    assert.match(platform, /Waiting on approval/);
    assert.doesNotMatch(platform, /Owner scheduled post/);

    const week = await page("/?tab=calendar&view=week");
    assert.match(week, /view=week|Week/);
    assert.match(week, /cal-week|Agenda/);

    const agenda = await page("/?tab=calendar&view=agenda");
    assert.match(agenda, /view=agenda|Agenda/);
    assert.match(agenda, /cal-agenda|Owner scheduled post|Waiting on approval/);
    assert.match(agenda, /Total scheduled|Needs review/);

    const pill = await page("/?tab=calendar&brand=harbor");
    assert.match(pill, /Waiting on approval/);
    assert.doesNotMatch(pill, /Owner scheduled post/);
    assert.match(pill, /cal-brand-pill[^>]*aria-current="true"/);

    const rivalPage = await page("/?tab=calendar", rival.cookie);
    assert.match(rivalPage, /Secret rival|Rival Co/);
    assert.doesNotMatch(rivalPage, /Owner scheduled post|Waiting on approval|Acme Coffee/);

    const afterYt = await page("/?tab=calendar&brand=acme");
    assert.match(afterYt, /YouTube never gets a derived/);
    assert.doesNotMatch(afterYt, /Best window[\s\S]{0,120}YouTube|YouTube[\s\S]{0,120}Best window/);
  });
});

test("TikTok inbox handoffs are labeled Sent to TikTok Inbox and excluded from Published totals", () => {
  const posts = [
    {
      id: "live",
      profile_id: "acme",
      platform: "tiktok",
      status: "published",
      caption: "Went live",
      published_at: at(-DAY),
      published_url: "https://www.tiktok.com/@/video/1",
      sample_only: false,
    },
    {
      id: "inbox",
      profile_id: "acme",
      platform: "tiktok",
      status: "handed_off",
      caption: "Finish in TikTok",
      published_at: at(-DAY),
      published_url: null,
      tiktok_publish_mode: "inbox",
      handoff: "tiktok_inbox",
      sample_only: false,
    },
    {
      id: "legacy-inbox",
      profile_id: "acme",
      platform: "tiktok",
      status: "published",
      caption: "Legacy inbox row",
      published_at: at(-DAY),
      published_url: null,
      tiktok_publish_mode: "inbox",
      sample_only: false,
    },
  ];
  const items = collectCalendarPosts({ posts, now: NOW, rangeStart: NOW - 10 * DAY, rangeEnd: NOW + 10 * DAY });
  assert.equal(items.find((row) => row.id === "live").status, "published");
  assert.equal(items.find((row) => row.id === "inbox").status, "inbox_handoff");
  assert.equal(items.find((row) => row.id === "legacy-inbox").status, "inbox_handoff");

  const model = buildCalendarModel({
    profiles: [{ id: "acme", name: "Acme Coffee" }],
    posts,
    params: "view=agenda&month=2026-12",
    now: NOW,
  });
  assert.equal(model.volume.published, 1);
  const html = calendarBody({ model, profiles: [{ id: "acme", name: "Acme Coffee" }], access: { manage: true } });
  assert.match(html, /Sent to TikTok Inbox/);
  assert.match(html, /Finish in TikTok/);
  assert.doesNotMatch(html, /Finish in TikTok[\s\S]{0,80}Published|Legacy inbox row[\s\S]{0,80}Published/);
  assert.match(html, /<b>1<\/b><span>Published<\/span>/);
});

test("calendar stays available to non-owner members who can open the queue", async () => {
  await withTeamDesk(48_402, async (desk) => {
    const owner = await desk.workspace("cal-team-owner@example.com", { brand: "Sam Shop", id: "shop" });
    await owner.draft({ caption: "Team draft", scheduled_at: soon(30) });
    const editor = await desk.join(owner, "editor@example.com", "editor");
    const page = await (await desk.open("/?tab=calendar", editor.cookie)).text();
    assert.match(page, /Calendar/);
    assert.match(page, /Team draft|Sam Shop/);
    assert.match(page, /href="\/\?tab=calendar"/);
  });
});
