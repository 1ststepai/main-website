import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createEngine } from "../src/engine.js";
import { createSocialMcpServer } from "../src/mcp/tools.js";
import { approvalPage, workspacePage } from "../src/pages.js";
import { viralNote } from "../../../postpath/live-stats.js";
import { withTeamDesk } from "./helpers/teamDesk.js";

async function withEngine(fn) {
  const home = mkdtempSync(join(tmpdir(), "postpath-reject-"));
  const engine = createEngine({ home, env: { POSTPATH_NO_BROWSER: "1" } });
  try {
    await engine.upsertProfile({ id: "acme", name: "Acme Coffee" });
    await fn(engine);
  } finally {
    await engine.oauth.stop();
    rmSync(home, { recursive: true, force: true });
  }
}

test("rejecting a scheduled post clears the queue time and stores feedback for the drafting AI", async () => {
  await withEngine(async (engine) => {
    const created = await engine.createDraft({
      profile_id: "acme",
      platform: "facebook",
      caption: "Saturday espresso flight is ready for the neighborhood regulars this weekend.",
      drafted_by: { source: "mcp", client: "Claude" },
    });
    await engine.ownerDecide({ post_id: created.post.id, decision: "approve", scheduled_at: new Date(Date.now() + 36e5).toISOString() });
    assert.equal(engine.store.getPost(created.post.id).status, "scheduled");
    const rejected = await engine.ownerDecide({
      post_id: created.post.id,
      decision: "reject",
      reason: "quality_too_low",
      note: "Open with the drink, not the weather.",
    });
    assert.equal(rejected.post.status, "draft");
    assert.equal(rejected.post.scheduled_at, null);
    assert.equal(rejected.post.approval.status, "rejected");
    assert.equal(rejected.post.approval.reason, "quality_too_low");
    assert.equal(rejected.post.approval.feedback_note, "Open with the drink, not the weather.");
    const listed = await engine.listPosts({ status: "needs_revision" });
    assert.equal(listed.posts.length, 1);
    assert.equal(listed.posts[0].drafted_by.client, "Claude");
    assert.equal(listed.posts[0].feedback_note, "Open with the drink, not the weather.");
    assert.match(listed.posts[0].rewrite_prompt, /Post ID:/);
    assert.match(listed.posts[0].rewrite_prompt, /Claude/);
    const events = engine.store.sqlite.prepare("SELECT decision, reason FROM brand_events WHERE post_id = ?").all(created.post.id);
    assert.equal(events[0].decision, "rejected");
    assert.equal(events[0].reason, "quality_too_low");
  });
});

test("duplicate captions and reused music return actionable AI hints", async () => {
  await withEngine(async (engine) => {
    const first = await engine.createDraft({
      profile_id: "acme",
      platform: "facebook",
      caption: "Saturday espresso flight is ready for the neighborhood regulars this weekend.",
      music_track: "Night Drive",
    });
    await assert.rejects(
      () =>
        engine.createDraft({
          profile_id: "acme",
          platform: "facebook",
          caption: "Saturday espresso flight is ready for the neighborhood regulars this weekend.",
        }),
      (error) => {
        assert.equal(error.code, "duplicate_post");
        assert.equal(error.statusCode, 409);
        assert.equal(error.conflicting_post_id, first.post.id);
        assert.match(error.match_reason, /caption/);
        return true;
      },
    );
    const allowed = await engine.createDraft({
      profile_id: "acme",
      platform: "facebook",
      caption: "Saturday espresso flight is ready for the neighborhood regulars this weekend.",
      allow_duplicate: true,
    });
    assert.notEqual(allowed.post.id, first.post.id);
    const music = await engine.createDraft({
      profile_id: "acme",
      platform: "instagram",
      caption: "A totally different reel about the pastry case this morning.",
      music_track: "Night Drive",
    });
    assert.ok((music.fix_hints || []).some((hint) => hint.includes("Rotate the background music track") && hint.includes(first.post.id)));
    const scored = await engine.scoreDraftPost({
      profile_id: "acme",
      platform: "facebook",
      caption: "Saturday espresso flight is ready for a fresh Saturday crowd downtown.",
      music_track: "Night Drive",
    });
    assert.ok(scored.fix_hints.some((hint) => /Hook is too close|Rotate the background music/.test(hint)));
    const brief = (await engine.listAccounts("acme")).profiles.find((row) => row.id === "acme").brand_brief;
    assert.ok((brief.reuse_notes || []).some((note) => /music track|reused media/i.test(note)));
  });
});

test("review and queue pages offer send-back chips, a note, and a rewrite prompt", () => {
  const html = approvalPage({
    post: { id: "p1", profile_id: "acme", platform: "facebook" },
    item: { id: "p1", platform: "facebook", text: "Hi", connected: true, publishing_on: true },
    token: "tok",
    ownerSignedIn: true,
  });
  assert.match(html, /Send back to AI/);
  assert.match(html, /Quality too low/);
  assert.match(html, /Repeat music/);
  assert.match(html, /Tell your AI what to change \(optional\)/);
  const queue = workspacePage({
    tab: "queue",
    ownerSignedIn: true,
    pendingItems: [{ kind: "post", id: "p1", profile_id: "acme", platform: "facebook", text: "Hi", approval_url: "https://mcp.postpath.test/approve/tok", connected: true, publishing_on: true }],
    profiles: [{ id: "acme", name: "Acme Coffee" }],
    posts: [
      {
        id: "p2",
        profile_id: "acme",
        platform: "facebook",
        status: "draft",
        caption: "Needs work",
        drafted_by: { source: "mcp", client: "Cursor" },
        approval: { status: "rejected", reason: "off_brand", feedback_note: "Make it warmer." },
      },
    ],
  });
  assert.match(queue, /Needs revision/);
  assert.match(queue, /Copy rewrite prompt/);
  assert.match(queue, /Cursor/);
});

test("viral note copy follows opt-in and viral counts", () => {
  assert.equal(viralNote({ viralPostsCount: 0, optedInWorkspacesCount: 0 }), "Opt in from Settings to count your viral wins");
  assert.equal(viralNote({ viralPostsCount: 0, optedInWorkspacesCount: 1 }), "From 1 opted-in workspace, excluding YouTube");
  assert.equal(viralNote({ viralPostsCount: 0, optedInWorkspacesCount: 3 }), "From 3 opted-in workspaces, excluding YouTube");
  assert.equal(viralNote({ viralPostsCount: 2, optedInWorkspacesCount: 3 }), "From 3 opted-in workspaces, excluding YouTube");
});

test("editors cannot send a post back, and approvers can", async () => {
  await withTeamDesk(0, async (desk) => {
    const owner = await desk.workspace("maker@example.com");
    const editor = await desk.join(owner, "ed@example.com", "editor");
    const approver = await desk.join(owner, "ann@example.com", "approver");
    const row = await owner.draft({ caption: "Queue this for later", scheduled_at: new Date(Date.now() + 72e5).toISOString() });
    assert.equal((await desk.post(owner.reviewPath(row), { decision: "approve" }, owner.cookie)).status, 200);
    assert.equal(owner.saved(row).status, "scheduled");
    assert.equal((await desk.post("/owner/posts/send-back", { post_id: row.id, reason: "repeat_music", note: "Use a new track." }, editor.cookie)).status, 403);
    assert.equal(owner.saved(row).status, "scheduled");
    assert.equal((await desk.post("/owner/posts/send-back", { post_id: row.id, reason: "repeat_music", note: "Use a new track." }, approver.cookie)).status, 303);
    assert.equal(owner.saved(row).status, "draft");
    assert.equal(owner.saved(row).scheduled_at, null);
    assert.equal(owner.saved(row).approval.feedback_note, "Use a new track.");
  });
});

test("MCP list_posts can filter rejected drafts and score_draft returns fix hints", async () => {
  await withEngine(async (engine) => {
    const { server } = createSocialMcpServer({ engine });
    const create = server._registeredTools.create_draft;
    const list = server._registeredTools.list_posts;
    const score = server._registeredTools.score_draft;
    assert.ok(create && list && score);
    const drafted = JSON.parse((await create.handler({ profile_id: "acme", platform: "facebook", caption: "Morning buns are out of the oven for the early crowd today." })).content[0].text);
    await engine.ownerDecide({ post_id: drafted.post.id, decision: "reject", reason: "wrong_info", note: "We open at 7, not 6." });
    const listed = JSON.parse((await list.handler({ status: "rejected" })).content[0].text);
    assert.equal(listed.posts[0].approval.reason, "wrong_info");
    assert.equal(listed.posts[0].approval.note, "We open at 7, not 6.");
    const scored = JSON.parse((await score.handler({ profile_id: "acme", platform: "facebook", caption: "Morning buns are out of the oven for the early crowd today." })).content[0].text);
    assert.ok(Array.isArray(scored.fix_hints));
  });
});
