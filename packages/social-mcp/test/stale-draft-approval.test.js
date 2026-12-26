import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { awaitsApproval, signApprovalToken } from "../src/approval.js";
import { messagePage } from "../src/pages.js";
import { withTeamDesk } from "./helpers/teamDesk.js";

const here = dirname(fileURLToPath(import.meta.url));
const formAction = (html) => /<form method="post" action="(\/approve\/[^"]+)"/.exec(html)?.[1];
const seenHash = (html) => /name="seen_hash" value="([^"]*)"/.exec(html)?.[1];

test("an older approval link shows the latest draft and never approves on GET", async () => {
  await withTeamDesk(0, async ({ open, post, workspace }) => {
    const owner = await workspace("owner@acme.com");
    const row = await owner.draft({ caption: "Original caption" });
    const stale = owner.reviewPath(row);
    await owner.engine.updateDraft({ post_id: row.id, caption: "Logo swapped in", media_url: "https://cdn.example.com/logo-v2.png" });

    const page = await open(stale, owner.cookie);
    assert.equal(page.status, 200);
    const html = await page.text();
    assert.match(html, /Logo swapped in/);
    assert.match(html, /Updated to latest version — meets your criteria and ready to approve/);
    assert.equal(owner.saved(row).approval, null, "GET never approves");
    assert.ok(awaitsApproval(owner.saved(row)));

    const approve = await post(formAction(html), { decision: "approve" }, owner.cookie);
    assert.equal(approve.status, 200);
    assert.equal(owner.saved(row).approval?.status, "approved");
    assert.equal(owner.saved(row).caption, "Logo swapped in");
  });
});

test("a stale review POST refreshes to the latest draft instead of dead-ending", async () => {
  await withTeamDesk(0, async ({ open, post, workspace }) => {
    const owner = await workspace("owner@acme.com");
    const row = await owner.draft({ caption: "First cut" });
    const stale = owner.reviewPath(row);
    await owner.engine.updateDraft({ post_id: row.id, caption: "Music track updated", music_track: "late-night-piano" });

    const bounced = await post(stale, { decision: "approve" }, owner.cookie);
    assert.equal(bounced.status, 303);
    assert.match(bounced.headers.get("location"), /\/approve\/.+\?updated=1/);
    assert.equal(owner.saved(row).approval, null);

    const latest = await (await open(bounced.headers.get("location"), owner.cookie)).text();
    assert.match(latest, /Music track updated/);
    assert.match(latest, /Updated to latest version — meets your criteria and ready to approve/);
    assert.equal((await post(formAction(latest), { decision: "approve" }, owner.cookie)).status, 200);
    assert.equal(owner.saved(row).approval?.status, "approved");
  });
});

test("a stale Queue Approve refreshes the card, and a card already showing the latest version can approve", async () => {
  await withTeamDesk(0, async ({ open, post, workspace }) => {
    const owner = await workspace("owner@acme.com");
    const row = await owner.draft({ caption: "Queue caption" });
    const queue = await (await open("/owner", owner.cookie)).text();
    const card = queue.slice(queue.indexOf(`id="post-${row.id}"`));
    const staleAction = formAction(card);
    const staleHash = seenHash(card);
    await owner.engine.updateDraft({ post_id: row.id, caption: "Queue caption, revised" });

    const refreshed = await post(staleAction, { from: "queue", decision: "approve", seen_hash: staleHash, text: "Queue caption", when: "now" }, owner.cookie);
    assert.equal(refreshed.status, 303);
    assert.equal(refreshed.headers.get("location"), `/owner?updated=${row.id}#post-${row.id}`);
    assert.equal(owner.saved(row).approval, null);

    const latestQueue = await (await open(refreshed.headers.get("location"), owner.cookie)).text();
    assert.match(latestQueue, /Updated to latest — tap Approve/);
    assert.match(latestQueue, /Queue caption, revised/);
    const latestCard = latestQueue.slice(latestQueue.indexOf(`id="post-${row.id}"`));
    assert.equal((await post(formAction(latestCard), { from: "queue", decision: "approve", seen_hash: seenHash(latestCard), text: "Queue caption, revised", when: "now" }, owner.cookie)).status, 200);
    assert.equal(owner.saved(row).approval?.status, "approved");

    const viewing = await owner.draft({ caption: "Already current" });
    const oldLink = owner.reviewPath(viewing);
    await owner.engine.updateDraft({ post_id: viewing.id, caption: "Already current, with new art", media_url: "https://cdn.example.com/art.png" });
    const currentHash = owner.engine.approvalFields(owner.saved(viewing)).content_hash;
    const bound = await post(oldLink, { from: "queue", decision: "approve", seen_hash: currentHash, text: "Already current, with new art", when: "now" }, owner.cookie);
    assert.equal(bound.status, 200);
    assert.equal(owner.saved(viewing).approval?.status, "approved");
  });
});

test("Approve all holds drafts edited after page load, keeps YouTube individual, and returns to the queue with a banner", async () => {
  await withTeamDesk(0, async ({ open, post, workspace }) => {
    const owner = await workspace("owner@acme.com");
    const first = await owner.draft({ caption: "One" });
    const second = await owner.draft({ caption: "Two" });
    const youtube = (await owner.engine.createDraft({ profile_id: "acme", platform: "youtube", title: "Clip", description: "Body", caption: "Body", media_url: "https://cdn.example.com/clip.mp4" })).post;
    const listed = owner.engine.listPendingApprovals().items;
    await owner.engine.updateDraft({ post_id: first.id, caption: "One revised" });

    const body = { item_count: String(listed.length) };
    listed.forEach((item, index) => {
      body[`kind_${index}`] = item.kind;
      body[`id_${index}`] = item.id;
      body[`hash_${index}`] = item.content_hash;
    });
    const approveAll = await post("/owner/approve-all", body, owner.cookie);
    assert.equal(approveAll.status, 303);
    const location = approveAll.headers.get("location");
    assert.match(location, /^\/owner\?approved=1/);
    assert.match(location, /held=1/);
    const queue = await (await open(location, owner.cookie)).text();
    assert.match(queue, /1 approved · 1 draft updated after page load — review it below/);
    assert.match(queue, /Pending approvals/);
    assert.match(queue, /One revised/);
    assert.doesNotMatch(queue, /Back to Queue/);
    if (location.includes("scheduled=")) assert.match(queue, /scheduled into open cadence windows/);
    assert.equal(owner.saved(first).approval, null);
    assert.equal(owner.saved(first).caption, "One revised");
    assert.equal(owner.saved(second).approval?.status, "approved");
    assert.equal(owner.engine.store.getPost(youtube.id).approval, null);
  });
});

test("forged, expired, and editor approvals stay blocked", async () => {
  await withTeamDesk(0, async ({ open, post, workspace, join }) => {
    const owner = await workspace("owner@acme.com");
    const editor = await join(owner, "ed@example.com", "editor");
    const row = await owner.draft();
    const path = owner.reviewPath(row);
    await owner.engine.updateDraft({ post_id: row.id, caption: "Still waiting" });

    assert.equal((await open(`${path}x`, owner.cookie)).status, 400);
    const expired = `/approve/${encodeURIComponent(signApprovalToken({ post_id: row.id, content_hash: owner.engine.approvalFields(owner.saved(row)).content_hash, exp: Date.now() - 1000 }, owner.engine.store.key))}`;
    assert.equal((await post(expired, { decision: "approve" }, owner.cookie)).status, 410);
    assert.equal((await post(path, { decision: "approve" }, editor.cookie)).status, 403);
    assert.equal(owner.saved(row).approval, null);
  });
});

test("message pages keep Back to Queue tappable above the background", () => {
  const html = messagePage({ title: "Approved", heading: "Approved", body: "Done.", actionHref: "/owner", actionLabel: "Back to Queue" });
  assert.match(html, /<a class="btn yes big block" href="\/owner">Back to Queue<\/a>/);
  assert.match(html, /<div class="bg" aria-hidden="true"><\/div>/);
  const css = readFileSync(join(here, "../src/desk/public/assets/workspace.css"), "utf8");
  assert.match(css, /\.bg \{[^}]*pointer-events: none;/);
  assert.match(css, /a\.btn\.yes\.big\.block \{[^}]*position: relative;[^}]*z-index: 2;[^}]*pointer-events: auto;[^}]*touch-action: manipulation;/);
});

test("repeat and concurrent Approve submissions stay idempotent and never double-publish", async () => {
  await withTeamDesk(0, async ({ post, workspace, waitFor, sent }) => {
    const owner = await workspace("owner@acme.com");
    const row = await owner.draft({ caption: "Approve once" });
    const path = owner.reviewPath(row);
    const first = await post(path, { decision: "approve" }, owner.cookie);
    assert.equal(first.status, 200);
    await waitFor(() => owner.saved(row).status === "published");
    const publishedAt = owner.saved(row).scheduled_at;
    const approvalAt = owner.saved(row).approval.at;

    const repeat = await post(path, { decision: "approve" }, owner.cookie);
    assert.equal(repeat.status, 303);
    assert.match(repeat.headers.get("location"), /^\/owner/);
    assert.equal(owner.saved(row).status, "published");
    assert.equal(owner.saved(row).approval.at, approvalAt);
    assert.equal(owner.saved(row).scheduled_at, publishedAt);
    assert.equal(sent.length, 1);

    const later = await owner.draft({ caption: "Queue once", scheduled_at: new Date(Date.now() + 48 * 3_600_000).toISOString() });
    const laterPath = owner.reviewPath(later);
    assert.equal((await post(laterPath, { from: "queue", decision: "approve", seen_hash: owner.engine.approvalFields(owner.saved(later)).content_hash }, owner.cookie)).status, 200);
    const slotted = owner.saved(later).scheduled_at;
    const queuedAt = owner.saved(later).publish_queued_at;
    const again = await post(laterPath, { from: "queue", decision: "approve" }, owner.cookie);
    assert.equal(again.status, 303);
    assert.equal(owner.saved(later).scheduled_at, slotted);
    assert.equal(owner.saved(later).publish_queued_at, queuedAt);

    const twin = await owner.draft({ caption: "Concurrent approve" });
    owner.engine.store.savePost({ ...owner.saved(twin), cadence_override: true });
    const twinPath = owner.reviewPath(twin);
    const [left, right] = await Promise.all([
      post(twinPath, { decision: "approve" }, owner.cookie),
      post(twinPath, { decision: "approve" }, owner.cookie),
    ]);
    for (const res of [left, right]) assert.ok([200, 303].includes(res.status), String(res.status));
    await waitFor(() => owner.saved(twin).status === "published");
    assert.equal(owner.saved(twin).approval?.status, "approved");
    assert.equal(sent.filter((body) => new URLSearchParams(String(body)).get("message") === "Concurrent approve").length, 1);
  });
});

test("repeat and concurrent Approve All submissions stay idempotent", async () => {
  await withTeamDesk(0, async ({ open, post, workspace, sent, waitFor }) => {
    const owner = await workspace("owner@acme.com");
    const first = await owner.draft({ caption: "Batch one" });
    const second = await owner.draft({ caption: "Batch two" });
    const listed = owner.engine.listPendingApprovals().items.filter((item) => item.kind === "post");
    const body = { item_count: String(listed.length) };
    listed.forEach((item, index) => {
      body[`kind_${index}`] = item.kind;
      body[`id_${index}`] = item.id;
      body[`hash_${index}`] = item.content_hash;
    });

    const once = await post("/owner/approve-all", body, owner.cookie);
    assert.equal(once.status, 303);
    assert.match(once.headers.get("location"), /^\/owner\?approved=2/);
    await waitFor(() => owner.saved(first).status === "published" || owner.saved(first).status === "scheduled");
    const firstSlot = owner.saved(first).scheduled_at;
    const secondSlot = owner.saved(second).scheduled_at;
    const firstQueued = owner.saved(first).publish_queued_at;
    const secondQueued = owner.saved(second).publish_queued_at;

    const twice = await post("/owner/approve-all", body, owner.cookie);
    assert.equal(twice.status, 303);
    assert.match(twice.headers.get("location"), /^\/owner\?approved=2/);
    const banner = await (await open(twice.headers.get("location"), owner.cookie)).text();
    assert.match(banner, /2 approved/);
    assert.doesNotMatch(banner, /not approved|Something went wrong|changed/);
    assert.equal(owner.saved(first).scheduled_at, firstSlot);
    assert.equal(owner.saved(second).scheduled_at, secondSlot);
    assert.equal(owner.saved(first).publish_queued_at, firstQueued);
    assert.equal(owner.saved(second).publish_queued_at, secondQueued);

    const [left, right] = await Promise.all([
      post("/owner/approve-all", body, owner.cookie),
      post("/owner/approve-all", body, owner.cookie),
    ]);
    assert.equal(left.status, 303);
    assert.equal(right.status, 303);
    await waitFor(() => ["published", "scheduled"].includes(owner.saved(first).status) && ["published", "scheduled"].includes(owner.saved(second).status));
    assert.ok(sent.filter((row) => new URLSearchParams(String(row)).get("message") === "Batch one").length <= 1);
    assert.ok(sent.filter((row) => new URLSearchParams(String(row)).get("message") === "Batch two").length <= 1);
  });
});

test("Approve all shows the official PostPath mark overlay and clears it on pageshow", () => {
  const js = readFileSync(join(here, "../src/desk/public/workspace.js"), "utf8");
  const css = readFileSync(join(here, "../src/desk/public/assets/workspace.css"), "utf8");
  assert.match(js, /form\.id === "approve-all"\) showApproveOverlay\(form\)/);
  assert.match(js, /logo\.src = "\/assets\/postpath-mark\.svg"/);
  assert.match(js, /Approving \$\{count\} posts & slotting into your cadence/);
  assert.doesNotMatch(js, /innerHTML/);
  assert.match(js, /pageshow[\s\S]*hideApproveOverlay/);
  assert.match(css, /\.approve-overlay \{[\s\S]*backdrop-filter: blur\(18px\);/);
  assert.match(css, /safe-area-inset-top/);
  assert.match(css, /@keyframes approve-spin/);
  assert.match(css, /prefers-reduced-motion: reduce[\s\S]*\.approve-overlay-mark \{ animation: approve-pulse/);
});
