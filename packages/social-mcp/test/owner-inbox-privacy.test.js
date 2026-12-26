import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createEngine } from "../src/engine.js";
import { createDeskServer } from "../src/desk/server.js";
import { createSocialMcpServer } from "../src/mcp/tools.js";
import { draftContentHash } from "../src/approval.js";

function tempHome() {
  return mkdtempSync(join(tmpdir(), "postpath-inbox-"));
}

async function withLocalDesk(fn) {
  const home = tempHome();
  const env = { POSTPATH_NO_BROWSER: "1", SOCIAL_MCP_DESK_PORT: "0", SOCIAL_MCP_OAUTH_PORT: "0" };
  const engine = createEngine({ home, env });
  const desk = createDeskServer({ engine, env, port: 0 });
  try {
    await desk.start({ open: false });
    await fn({ home, engine, desk, base: `http://127.0.0.1:${desk.port}` });
  } finally {
    await desk.stop();
    rmSync(home, { recursive: true, force: true });
  }
}

test("Facebook and Instagram drafts default to public and coerce private", async () => {
  const home = tempHome();
  const engine = createEngine({ home, env: { POSTPATH_NO_BROWSER: "1" } });
  try {
    await engine.upsertProfile({ id: "skillsprout", name: "SkillSprout" });
    const ig = await engine.createDraft({
      profile_id: "skillsprout",
      platform: "instagram",
      caption: "First Meta post",
      media_url: "https://cdn.example.com/reel.mp4",
    });
    assert.equal(ig.post.privacy_status, "public");

    const fb = await engine.createDraft({
      profile_id: "skillsprout",
      platform: "facebook",
      caption: "First Meta post",
      media_url: "https://cdn.example.com/reel.mp4",
      privacy_status: "private",
    });
    assert.equal(fb.post.privacy_status, "public");
    assert.match(fb.privacy_note, /public/);

    const yt = await engine.createDraft({
      profile_id: "skillsprout",
      platform: "youtube",
      title: "Private cut",
      privacy_status: "private",
    });
    assert.equal(yt.post.privacy_status, "private");
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("approving a coerced Instagram draft does not hit the private publish trap", async () => {
  const home = tempHome();
  const calls = [];
  const engine = createEngine({
    home,
    env: { POSTPATH_NO_BROWSER: "1" },
    fetchImpl: async (url, options = {}) => {
      calls.push({ url: String(url), body: String(options.body || "") });
      if (String(url).includes("/media_publish")) {
        return { ok: true, text: async () => JSON.stringify({ id: "ig_pub_1" }) };
      }
      if (String(url).includes("fields=status_code")) {
        return { ok: true, text: async () => JSON.stringify({ status_code: "FINISHED" }) };
      }
      return { ok: true, text: async () => JSON.stringify({ id: "ig_container_1" }) };
    },
  });
  try {
    await engine.upsertProfile({ id: "skillsprout", name: "SkillSprout" });
    engine.store.saveConnection(
      {
        profile_id: "skillsprout",
        platform: "instagram",
        account_label: "@skillsprout",
        instagram_id: "1789",
        page_id: "page1",
      },
      { page_access_token: "token" },
    );
    const created = await engine.createDraft({
      profile_id: "skillsprout",
      platform: "instagram",
      caption: "Public by default",
      media_url: "https://cdn.example.com/reel.mp4",
      privacy_status: "private",
    });
    assert.equal(created.post.privacy_status, "public");
    await engine.ownerDecide({ post_id: created.post.id, decision: "approve" });
    const published = await engine.publishPost({ post_id: created.post.id, force: true });
    assert.equal(published.post.status, "published");
    assert.equal(published.post.platform_post_id, "ig_pub_1");
    assert.ok(calls.some((call) => call.url.includes("/media_publish")));
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("unified pending inbox approve-all holds a draft edited after the page loaded", async () => {
  await withLocalDesk(async ({ engine, base }) => {
    await engine.upsertProfile({ id: "skillsprout", name: "SkillSprout" });
    const first = await engine.createDraft({
      profile_id: "skillsprout",
      platform: "instagram",
      caption: "One",
      media_url: "https://cdn.example.com/one.mp4",
    });
    const second = await engine.createDraft({
      profile_id: "skillsprout",
      platform: "facebook",
      caption: "Two",
      media_url: "https://cdn.example.com/two.mp4",
    });
    const action = await engine.queueAccountAction({
      profile_id: "skillsprout",
      platform: "facebook",
      kind: "page_update",
      summary: "Update Page bio",
      payload: { bio: "SkillSprout helps learners." },
    });

    const inbox = await fetch(`${base}/owner`).then((res) => res.text());
    assert.match(inbox, /Pending approvals/);
    assert.match(inbox, /Approve all/);
    assert.match(inbox, /Update Page bio/);
    assert.match(inbox, /<details class="setup">/);
    assert.ok(inbox.indexOf("Pending approvals") < inbox.indexOf("Setup"));

    const listed = engine.listPendingApprovals().items;
    assert.equal(listed.length, 3);
    await engine.updateDraft({ post_id: second.post.id, caption: "Two edited" });

    const body = new URLSearchParams({ item_count: String(listed.length) });
    listed.forEach((item, index) => {
      body.set(`kind_${index}`, item.kind);
      body.set(`id_${index}`, item.id);
      body.set(`hash_${index}`, item.content_hash);
    });
    const approveAll = await fetch(`${base}/owner/approve-all`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
      redirect: "manual",
    });
    assert.equal(approveAll.status, 303);
    assert.match(approveAll.headers.get("location"), /^\/owner\?approved=2/);
    assert.match(approveAll.headers.get("location"), /held=1/);
    const html = await fetch(`${base}${approveAll.headers.get("location")}`).then((res) => res.text());
    assert.match(html, /2 approved · 1 draft updated after page load — review it below/);

    const firstPost = engine.store.getPost(first.post.id);
    const secondPost = engine.store.getPost(second.post.id);
    const savedAction = engine.store.getAccountAction(action.action.id);
    assert.equal(firstPost.approval?.status, "approved");
    assert.equal(firstPost.approval.content_hash, draftContentHash(firstPost));
    assert.equal(secondPost.approval, null);
    assert.equal(secondPost.caption, "Two edited");
    assert.equal(savedAction.status, "approved");
  });
});

test("owner trust toggle stays owner-only and MCP cannot escalate", async () => {
  await withLocalDesk(async ({ engine, base }) => {
    await engine.upsertProfile({ id: "skillsprout", name: "SkillSprout" });
    const created = await engine.createDraft({
      profile_id: "skillsprout",
      platform: "instagram",
      caption: "Needs review",
      media_url: "https://cdn.example.com/reel.mp4",
    });
    const approvePath = new URL(created.approval_url).pathname;
    const page = await fetch(`${base}${approvePath}`).then((res) => res.text());
    assert.match(page, /Review this post/);
    assert.doesNotMatch(page, /owner\/trust|Auto-post/, "trust mode is set per brand in Socials, not while reviewing one post");
    const socials = await fetch(`${base}/?tab=socials&brand=skillsprout`).then((res) => res.text());
    assert.match(socials, /action="\/owner\/trust"/);

    const raised = await fetch(`${base}/owner/trust`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ profile_id: "skillsprout", mode: "auto_post" }),
    });
    assert.equal(raised.status, 200);
    const raisedHtml = await raised.text();
    assert.match(raisedHtml, /name="mode" value="auto_post" aria-pressed="true"/);
    assert.match(raisedHtml, /Auto-post lets a connected assistant publish/);
    assert.doesNotMatch(raisedHtml, /postpath\.local/);
    assert.doesNotMatch(raisedHtml, /http:\/\/postpath/);
    assert.equal(engine.store.getProfile("skillsprout").trust_mode, "full_auto_post");

    const bearer = await fetch(`${base}/owner/trust`, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        authorization: "Bearer pp_at_fake",
      },
      body: new URLSearchParams({ profile_id: "skillsprout", mode: "review" }),
    });
    assert.equal(bearer.status, 403);
    assert.equal(engine.store.getProfile("skillsprout").trust_mode, "full_auto_post");

    const { server } = createSocialMcpServer({ engine });
    const tools = server._registeredTools || {};
    assert.equal(tools.set_trust_mode, undefined);
    assert.equal(tools.approve_post, undefined);
    assert.equal(tools.approve_all, undefined);
  });
});
