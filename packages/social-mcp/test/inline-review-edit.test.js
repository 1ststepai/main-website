import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { approvalIsValid, awaitsApproval, signApprovalToken } from "../src/approval.js";
import { createEngine } from "../src/engine.js";
import { createSocialMcpServer } from "../src/mcp/tools.js";
import { createStore } from "../src/store.js";
import { googleLoginFetch, googleSignIn, tempHome, withSelfServeDesk } from "./helpers/selfServeDesk.js";

const ORIGIN = "https://mcp.postpath.test";
const HOUR = 3_600_000;
const NOW = Date.parse("2026-01-05T15:00:00.000Z");
const LATER = "2026-01-08T14:30:00.000Z";
const jsonResponse = (payload, status = 200) => ({ ok: status < 400, status, json: async () => payload, text: async () => JSON.stringify(payload) });

async function withEngine(fn, options = {}) {
  const home = tempHome("postpath-inline-edit-");
  const clock = { now: NOW };
  const engine = createEngine({ home, env: { POSTPATH_NO_BROWSER: "1" }, now: () => clock.now, ...options });
  try {
    await engine.upsertProfile({ id: "acme", name: "Acme Coffee" });
    await fn(engine, { home, clock });
  } finally {
    await engine.oauth.stop();
    rmSync(home, { recursive: true, force: true });
  }
}

const draft = async (engine, fields = {}) =>
  (await engine.createDraft({ profile_id: "acme", platform: "facebook", caption: "Fresh beens today", ...fields })).post;
const brandEvents = (engine) => engine.store.sqlite.prepare("SELECT * FROM brand_events").all();
const soon = (hours) => new Date(Math.floor((Date.now() + hours * HOUR) / 60_000) * 60_000).toISOString();

/** A signed-in workspace with one brand, a connected Facebook Page, and a record of what would have been posted. */
async function withReview(port, fn) {
  const sent = [];
  let person = { email: "maker@example.com", id: "gid-maker" };
  const extra = async (href, opts) => {
    if (href.includes("api.resend.com")) return jsonResponse({ id: "msg" });
    if (href.includes("/me?")) return jsonResponse({ id: "page1" });
    if (href.includes("/feed")) {
      sent.push(new URLSearchParams(String(opts.body)).get("message") ?? JSON.parse(String(opts.body)).message);
      return jsonResponse({ id: `page1_${sent.length}` });
    }
    if (href.includes("graph.facebook.com")) return jsonResponse({ permalink_url: "https://www.facebook.com/p/1" });
    throw new Error(`unexpected fetch ${href}`);
  };
  const fetchImpl = (url, opts) => googleLoginFetch({ ...person, extra })(url, opts);
  await withSelfServeDesk({ port, fetchImpl, envExtra: { SOCIAL_MCP_DUE_INTERVAL_MS: String(HOUR) } }, async ({ base, runtime }) => {
    const signIn = async (who) => {
      person = who;
      const { cookie } = await googleSignIn(base, { next: "/" });
      return { cookie, engine: runtime.engineFor(runtime.tenants.tenantIdForEmail(who.email)) };
    };
    const { cookie, engine } = await signIn(person);
    await engine.upsertProfile({ id: "acme", name: "Acme Coffee" });
    engine.store.saveConnection({ profile_id: "acme", platform: "facebook", account_label: "Acme Coffee", page_id: "page1" }, { page_access_token: "token" });
    const open = (path, as = cookie) => fetch(`${base}${path}`, { headers: { cookie: as, accept: "text/html" }, redirect: "manual" });
    const post = (path, fields, { as = cookie, headers = {} } = {}) =>
      fetch(`${base}${path}`, {
        method: "POST",
        headers: { cookie: as, origin: ORIGIN, accept: "text/html", "content-type": "application/x-www-form-urlencoded", ...headers },
        body: new URLSearchParams(fields),
        redirect: "manual",
      });
    const link = (row) => new URL(engine.approvalFields(engine.store.getPost(row.id)).approval_url).pathname;
    const waitFor = async (check) => {
      for (let tries = 0; tries < 200 && !check(); tries += 1) await new Promise((done) => setTimeout(done, 10));
      assert.ok(check(), "timed out");
    };
    await fn({ engine, cookie, open, post, link, sent, signIn, waitFor, saved: (row) => engine.store.getPost(row.id) });
  });
}

const formAction = (html) => /<form method="post" action="(\/approve\/[^"]+)"/.exec(html)?.[1];

test("saving a caption gives a link that approves right away, and the edited words are what goes out", async () => {
  await withReview(49401, async ({ engine, open, post, link, sent, saved, waitFor }) => {
    const row = await draft(engine);
    const before = link(row);
    const page = await (await open(before)).text();
    assert.match(page, /Fresh beens today<\/textarea>/);
    assert.match(page, /<b data-count>17<\/b> \/ 2,200/);
    assert.match(page, /value="save"[^>]*><span data-label>Save changes</);
    assert.match(page, /value="save_approve"[^>]*>.*Save &amp; Approve/);
    assert.doesNotMatch(page, /<script(?![^>]*\ssrc=)|\son[a-z]+="/, "the page runs under script-src 'self'");

    const res = await post(formAction(page), { decision: "save", text: "Fresh beans today\r\n\r\nSee you at 9", when: "now" });
    assert.equal(res.status, 303);
    const next = res.headers.get("location");
    assert.match(next, /^\/approve\/[^?]+\?saved=1$/);
    assert.equal(saved(row).caption, "Fresh beans today\n\nSee you at 9");
    assert.equal(saved(row).status, "draft");
    assert.ok(awaitsApproval(saved(row)), "a save is not an approval");
    assert.equal(sent.length, 0);

    const staleApprove = await post(before, { decision: "approve" });
    assert.equal(staleApprove.status, 303, "an older review link shows the latest draft instead of approving unseen words");
    assert.match(staleApprove.headers.get("location"), /updated=1/);
    assert.equal(saved(row).approval, null);
    const after = await (await open(next)).text();
    assert.match(after, /role="status">.*Saved\. Approve it when you are ready\./);
    const approved = await post(formAction(after), { decision: "approve" });
    assert.equal(approved.status, 200);
    assert.match(await approved.text(), /sending now/);
    await waitFor(() => saved(row).status === "published");
    assert.deepEqual(sent, ["Fresh beans today\n\nSee you at 9"]);
  });
});

test("the review page approves the version it shows, even from a link issued before the last edit", async () => {
  await withReview(49403, async ({ engine, open, post, link, saved }) => {
    const row = await draft(engine);
    const old = link(row);
    await engine.updateDraft({ post_id: row.id, caption: "Rewritten by the assistant", scheduled_at: soon(48) });
    const page = await (await open(old)).text();
    assert.match(page, /Rewritten by the assistant<\/textarea>/);
    assert.match(page, /Updated to latest version — meets your criteria and ready to approve/);
    assert.equal(saved(row).approval, null, "opening an older link never approves");
    assert.equal((await post(formAction(page), { decision: "approve" })).status, 200);
    assert.equal(saved(row).status, "scheduled");
    assert.ok(approvalIsValid(saved(row)));
  });
});

test("Save & Approve edits, approves, and sends in one step", async () => {
  await withReview(49405, async ({ engine, post, link, sent, saved, waitFor }) => {
    const row = await draft(engine);
    const res = await post(link(row), { decision: "save_approve", text: "Fresh beans today", when: "now" });
    assert.match(await res.text(), /sending now/);
    await waitFor(() => saved(row).status === "published");
    assert.deepEqual(sent, ["Fresh beans today"]);
    assert.equal(brandEvents(engine)[0].edited_before_approve, 1);

    const typed = await draft(engine, { caption: "Second beens" });
    engine.store.savePost({ ...saved(typed), cadence_override: true });
    await post(link(typed), { decision: "approve", text: "Second beans", when: "now" });
    await waitFor(() => saved(typed).status === "published");
    assert.equal(sent[1], "Second beans", "words typed on the page are never dropped by a plain Approve");
  });
});

test("a time picked on the page is saved in UTC, approved with the post, and kept until it is due", async () => {
  await withReview(49407, async ({ engine, open, post, link, sent, saved }) => {
    const row = await draft(engine);
    const at = soon(72);
    const res = await post(link(row), { decision: "save", text: row.caption, when: "later", local_time: "2020-01-01T09:00", utc_at: at });
    assert.equal(res.status, 303);
    assert.equal(saved(row).scheduled_at, at, "the instant from the viewer's time zone wins over the wall-clock field");
    assert.equal(saved(row).status, "draft", "a new time still needs an approval");

    const page = await (await open(res.headers.get("location"))).text();
    assert.match(page, new RegExp(`data-utc="${at}"`));
    assert.match(page, /Scheduled: <time/);
    assert.match(await (await post(formAction(page), { decision: "approve", when: "later", utc_at: at })).text(), /Approved and scheduled/);
    assert.equal(saved(row).status, "scheduled");
    assert.ok(approvalIsValid(saved(row)));
    assert.deepEqual((await engine.publishDue()).results, []);
    assert.equal(sent.length, 0);

    const moved = soon(100);
    assert.equal((await post(link(row), { decision: "save_approve", when: "later", utc_at: moved })).status, 200);
    assert.equal(saved(row).scheduled_at, moved, "an approved post can be moved and approved again in one step");
    assert.equal(saved(row).status, "scheduled");
    assert.ok(approvalIsValid(saved(row)));

    const noScript = await draft(engine, { caption: "No script here" });
    const wall = soon(110);
    await post(link(noScript), { decision: "save_approve", text: noScript.caption, when: "later", local_time: wall.slice(0, 16), utc_at: "" });
    assert.equal(saved(noScript).scheduled_at, wall, "without JavaScript the field is UTC, as labelled");
    assert.equal(saved(noScript).status, "scheduled");
  });
});

test("switching a scheduled draft to publish immediately sends it as soon as it is approved", async () => {
  await withReview(49409, async ({ engine, post, link, sent, saved, waitFor }) => {
    const row = await draft(engine, { scheduled_at: soon(72) });
    engine.store.savePost({ ...saved(row), cadence_override: true });
    await post(link(row), { decision: "save_approve", text: row.caption, when: "now" });
    await waitFor(() => saved(row).status !== "scheduled" && saved(row).status !== "publishing");
    assert.equal(saved(row).status, "published", saved(row).error?.message);
    assert.equal(sent.length, 1);

    const cleared = await draft(engine, { caption: "Time cleared by the assistant", scheduled_at: soon(72) });
    await engine.updateDraft({ post_id: cleared.id, scheduled_at: null });
    engine.store.savePost({ ...saved(cleared), cadence_override: true });
    await post(link(cleared), { decision: "approve" });
    await waitFor(() => saved(cleared).status !== "scheduled" && saved(cleared).status !== "publishing");
    assert.equal(saved(cleared).status, "published", saved(cleared).error?.message);
  });
});

test("a caption or time that cannot be used saves nothing and keeps what the owner typed", async () => {
  await withReview(49411, async ({ engine, open, post, link, sent, saved }) => {
    const row = await draft(engine);
    const hash = engine.approvalFields(saved(row)).content_hash;
    const long = `Kept ${"x".repeat(2200)}`;
    const tries = [
      [{ text: "  \r\n ", when: "now" }, /The caption is empty/, null],
      [{ text: long, when: "now" }, /The caption is 2205 characters\. The limit is 2200\./, long],
      [{ text: "Typed words", when: "later", utc_at: "2020-01-01T09:00:00.000Z" }, /That time has already passed/, "Typed words"],
      [{ text: "Typed words", when: "later", utc_at: "", local_time: "" }, /Pick a date and time/, "Typed words"],
      [{ text: "Typed <b>words</b>", when: "later", utc_at: "soon" }, /Pick a date and time/, "Typed &lt;b&gt;words&lt;/b&gt;"],
    ];
    for (const decision of ["save", "save_approve"]) {
      for (const [fields, message, kept] of tries) {
        const res = await post(link(row), { decision, ...fields });
        assert.equal(res.status, 400);
        const html = await res.text();
        assert.match(html, message);
        assert.match(html, /aria-invalid="true"/);
        assert.match(html, /data-unsaved/);
        if (kept) assert.ok(html.includes(`${kept}</textarea>`), "typed text is still in the box");
        assert.equal(engine.approvalFields(saved(row)).content_hash, hash);
        assert.equal(saved(row).approval, null);
      }
    }
    assert.equal(sent.length, 0);

    const retry = await (await post(link(row), { decision: "save", text: long, when: "now" })).text();
    assert.equal((await post(formAction(retry), { decision: "save", text: "Short", when: "now" })).status, 303);
    assert.equal(saved(row).caption, "Short");
    assert.equal((await post(link(row), { decision: "save_everything", text: "Sneaky" })).status, 400);
    assert.equal(saved(row).caption, "Short", "an unknown decision changes nothing");
    assert.equal((await open(link(row))).status, 200);
  });
});

test("a draft that changed, or a page left open too long, asks again without losing the typed words", async () => {
  await withReview(49413, async ({ engine, post, link, saved }) => {
    const row = await draft(engine);
    const stale = link(row);
    await engine.updateDraft({ post_id: row.id, caption: "Newer words from the assistant" });
    for (const decision of ["approve", "reject"]) {
      const staleDecision = await post(stale, { decision, text: "Mine" });
      assert.equal(staleDecision.status, 303);
      assert.match(staleDecision.headers.get("location"), /updated=1/);
      assert.equal(saved(row).approval, null);
      assert.equal(saved(row).caption, "Newer words from the assistant");
    }
    const res = await post(stale, { decision: "save_approve", text: "Mine", when: "now" });
    assert.equal(res.status, 409);
    const html = await res.text();
    assert.match(html, /changed while you were editing, so nothing was saved/);
    assert.match(html, /class="saved-text">Newer words from the assistant</);
    assert.ok(html.includes("Mine</textarea>"));
    assert.equal(saved(row).caption, "Newer words from the assistant");
    assert.equal(saved(row).approval, null);
    assert.equal((await post(formAction(html), { decision: "save", text: "Mine", when: "now" })).status, 303);
    assert.equal(saved(row).caption, "Mine");

    const expired = `/approve/${encodeURIComponent(signApprovalToken({ post_id: row.id, content_hash: engine.approvalFields(saved(row)).content_hash, exp: Date.now() - 1000 }, engine.store.key))}`;
    assert.equal((await post(expired, { decision: "approve" })).status, 410);
    const late = await post(expired, { decision: "save_approve", text: "Late edit", when: "now" });
    assert.equal(late.status, 410);
    assert.ok((await late.text()).includes("Late edit</textarea>"));
    assert.equal(saved(row).caption, "Mine");
    assert.equal((await post(expired, { decision: "save", text: "Late edit" }, { as: "" })).status, 401, "a signed-out browser gets no fresh link");
  });
});

test("the queue edits in place, and Approve all holds a draft edited after the page loaded", async () => {
  await withReview(0, async ({ engine, open, post, saved }) => {
    const row = await draft(engine);
    const other = await draft(engine, { caption: "Another draft", scheduled_at: soon(48) });
    const queue = await (await open("/owner")).text();
    assert.equal(queue.match(/ data-editable/g).length, 2);
    const forms = queue.match(/<form[\s>]|<\/form>/g);
    forms.reduce((depth, tag) => {
      const next = tag === "</form>" ? depth - 1 : depth + 1;
      assert.ok(next === 0 || next === 1, "forms are never nested");
      return next;
    }, 0);
    assert.match(queue, new RegExp(`form="approve-all" name="id_0" value="${other.id}"|form="approve-all" name="id_1" value="${other.id}"`));

    const card = queue.slice(queue.indexOf(`id="post-${row.id}"`));
    const res = await post(formAction(card), { from: "queue", decision: "save", text: "Fresh beans today", when: "now" });
    assert.equal(res.status, 303);
    assert.equal(res.headers.get("location"), `/owner?saved=1#post-${row.id}`);
    const reloaded = await (await open("/owner?saved=1")).text();
    assert.match(reloaded, /Saved\. The draft is still waiting for your approval\./);

    const stale = await post("/owner/approve-all", {
      item_count: "2",
      kind_0: "post", id_0: row.id, hash_0: row.content_hash,
      kind_1: "post", id_1: other.id, hash_1: engine.approvalFields(saved(other)).content_hash,
    });
    assert.equal(stale.status, 303);
    assert.match(stale.headers.get("location"), /^\/owner\?approved=1/);
    assert.match(stale.headers.get("location"), /held=1/);
    assert.match(await (await open(stale.headers.get("location"))).text(), /1 approved · 1 draft updated after page load — review it below/);
    assert.equal(saved(row).approval, null, "Approve all holds a draft edited after the page loaded");
    assert.equal(saved(row).caption, "Fresh beans today");
    assert.equal(saved(other).approval?.status, "approved");
  });
});

test("only the signed-in owner, from this site, can edit, and only in their own workspace", async () => {
  await withReview(49417, async ({ engine, cookie, open, post, link, saved, signIn }) => {
    const row = await draft(engine);
    const path = link(row);
    const edit = { decision: "save_approve", text: "Hijacked", when: "now" };
    for (const headers of [{ origin: "https://evil.example" }, { origin: "null" }, { origin: "https://evil.example", "sec-fetch-site": "cross-site" }]) {
      assert.equal((await post(path, edit, { headers })).status, 403, JSON.stringify(headers));
    }
    assert.ok([401, 403].includes((await post(path, edit, { as: "" })).status));

    const rival = await signIn({ email: "rival@example.com", id: "gid-rival" });
    await rival.engine.upsertProfile({ id: "acme", name: "Rival" });
    const theirs = await draft(rival.engine, { caption: "Rival words" });
    assert.notEqual(rival.engine.store.key, engine.store.key);
    assert.equal((await open(path, rival.cookie)).status, 400, "a link is signed with its own workspace's key");
    assert.equal((await post(path, edit, { as: rival.cookie })).status, 400);
    const forged = `/approve/${encodeURIComponent(signApprovalToken({ post_id: row.id, content_hash: row.content_hash }, rival.engine.store.key))}`;
    assert.equal((await post(forged, edit, { as: rival.cookie })).status, 404, "a workspace cannot name another workspace's post");
    assert.equal((await post(forged, edit)).status, 400);

    assert.equal(saved(row).caption, "Fresh beens today");
    assert.equal(saved(row).approval, null);
    assert.equal(rival.engine.store.getPost(theirs.id).caption, "Rival words");
    assert.equal((await post(path, { decision: "save", text: "Mine", when: "now" }, { as: cookie })).status, 303);
    assert.equal(saved(row).caption, "Mine");
  });
});

test("Reject ignores anything typed on the page", async () => {
  await withReview(49419, async ({ engine, post, link, saved }) => {
    const row = await draft(engine);
    assert.equal((await post(link(row), { decision: "reject", reason: "wrong_tone", text: "", when: "later", utc_at: "bad" })).status, 200);
    assert.equal(saved(row).caption, "Fresh beens today");
    assert.equal(saved(row).approval.status, "rejected");
    assert.equal(brandEvents(engine)[0].edited_before_approve, 0);
  });
});

test("a YouTube edit changes the title and description that are published", async () => {
  await withEngine(async (engine) => {
    const post = await draft(engine, { platform: "youtube", title: "Old title", description: "Old words", caption: "Old words", media_url: "https://cdn.example.com/a.mp4" });
    const { changed } = await engine.ownerEditDraft({ post_id: post.id, title: "New title", text: "New words" });
    assert.deepEqual(changed, ["caption", "title"]);
    const row = engine.store.getPost(post.id);
    assert.deepEqual([row.title, row.description, row.caption], ["New title", "New words", "New words"], "a matching copy follows the edit");

    const apart = await draft(engine, { platform: "youtube", title: "T", description: "Published", caption: "Notes", media_url: "https://cdn.example.com/b.mp4" });
    await engine.ownerEditDraft({ post_id: apart.id, text: "x".repeat(5000) });
    assert.equal(engine.store.getPost(apart.id).description.length, 5000);
    assert.equal(engine.store.getPost(apart.id).caption, "Notes");
    await assert.rejects(engine.ownerEditDraft({ post_id: apart.id, title: " " }), { code: "invalid_edit", field: "title" });
    await assert.rejects(engine.ownerEditDraft({ post_id: apart.id, title: "x".repeat(101) }), { code: "invalid_edit", field: "title" });
  });
});

test("an edit checks everything before it changes anything, and an unchanged save keeps the approval", async () => {
  await withEngine(async (engine, { clock }) => {
    const post = await draft(engine, { scheduled_at: LATER });
    await engine.ownerDecide({ post_id: post.id, decision: "approve", scheduled_at: LATER });
    const same = await engine.ownerEditDraft({ post_id: post.id, text: `${post.caption}\r\n`, scheduled_at: "2026-01-08T14:30:59.000Z" });
    assert.deepEqual(same.changed, []);
    assert.ok(same.approval_valid);

    await assert.rejects(engine.ownerEditDraft({ post_id: post.id, text: "New words", scheduled_at: "2020-01-01T00:00:00Z" }), { code: "invalid_edit", field: "time" });
    assert.equal(engine.store.getPost(post.id).caption, post.caption);
    assert.ok(approvalIsValid(engine.store.getPost(post.id)));

    const edited = await engine.ownerEditDraft({ post_id: post.id, text: "New words" });
    assert.equal(edited.approval_valid, false);
    assert.equal(edited.post.scheduled_at, LATER, "fixing a typo does not lose the time");
    assert.equal(edited.post.status, "draft");
    assert.ok(!edited.post.approval_removed, "the owner is not warned about their own edit");

    clock.now = Date.parse(LATER) + HOUR;
    assert.deepEqual((await engine.ownerEditDraft({ post_id: post.id, scheduled_at: null })).changed, [], "a time in the past already means now");
  });
});

test("practice posts, sent posts, and read-only brands cannot be edited", async () => {
  await withEngine(async (engine) => {
    const { id } = await draft(engine);
    const set = (fields) => engine.store.savePost({ ...engine.store.getPost(id), ...fields });
    const refuses = (code) => assert.rejects(engine.ownerEditDraft({ post_id: id, text: "Changed" }), { code });
    set({ sample_only: true });
    await refuses("sample_only");
    set({ sample_only: false });
    for (const status of ["publishing", "published", "handed_off", "delivery_uncertain"]) {
      set({ status });
      await refuses("already_sent");
    }
    set({ status: "draft" });
    engine.store.assertProfileWritable = () => {
      throw Object.assign(new Error("read-only"), { code: "brand_read_only" });
    };
    await refuses("brand_read_only");
    assert.equal(engine.store.getPost(id).caption, "Fresh beens today");
  });
});

test("no MCP tool can make an owner edit or set the edited signal", async () => {
  await withEngine(async (engine) => {
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "test", version: "1.0.0" });
    const { server } = createSocialMcpServer({ engine, env: { POSTPATH_MCP_TOOLS: "full" } });
    await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
    const { tools } = await client.listTools();
    assert.ok(!tools.some((tool) => /owner_?edit/i.test(tool.name)));
    const row = await draft(engine);
    await client.callTool({ name: "update_draft", arguments: { post_id: row.id, caption: "From the assistant", edited_before_approve: true } });
    assert.ok(!engine.store.getPost(row.id).edited_before_approve);
    await client.close();
  });
});

test("Brand Memory counts edited drafts without storing their words", async () => {
  await withEngine(async (engine) => {
    for (let index = 0; index < 6; index += 1) {
      const post = await draft(engine, { caption: `Draft ${index} original` });
      if (index < 2) await engine.ownerEditDraft({ post_id: post.id, text: `Secret wording ${index}` });
      if (index === 2) await engine.ownerEditDraft({ post_id: post.id, scheduled_at: LATER });
      await engine.ownerDecide({ post_id: post.id, decision: "approve", scheduled_at: engine.store.getPost(post.id).scheduled_at });
    }
    const events = brandEvents(engine);
    assert.equal(events.filter((event) => event.edited_before_approve === 1).length, 2, "changing only the time is not a caption edit");
    assert.doesNotMatch(JSON.stringify(events), /Secret|original/);
    const audit = JSON.stringify(engine.store.listAudit?.() ?? engine.store.sqlite.prepare("SELECT v FROM kv WHERE k = 'db'").get().v);
    assert.match(audit, /owner_edited/);
    const { brand_brief: brief } = (await engine.getPostingPermissions("acme")).brands[0];
    assert.equal(brief.observed.facebook.edited_before_approve, 2);
    assert.doesNotMatch(JSON.stringify(brief), /Secret|original/);
    assert.ok(JSON.stringify(brief).length <= 600);

    await engine.updateBrandMemory({ profile_id: "acme", action: "pause" });
    const paused = await draft(engine);
    await engine.ownerEditDraft({ post_id: paused.id, text: "While paused" });
    await engine.ownerDecide({ post_id: paused.id, decision: "approve" });
    assert.equal(brandEvents(engine).length, 6, "a paused memory learns nothing");
    await engine.updateBrandMemory({ profile_id: "acme", action: "reset" });
    assert.equal(brandEvents(engine).length, 0);
  });
});

test("the audit entry for an edit names the fields, not the words", async () => {
  await withEngine(async (engine) => {
    const entries = [];
    const append = engine.store.appendAudit;
    engine.store.appendAudit = (entry) => {
      entries.push(entry);
      return append(entry);
    };
    const post = await draft(engine);
    await engine.ownerEditDraft({ post_id: post.id, text: "Secret wording", scheduled_at: LATER });
    const entry = entries.find((row) => row.action === "owner_edited");
    assert.equal(entry.detail, "caption, time");
    assert.doesNotMatch(JSON.stringify(entry), /Secret|beens/);
  });
});

test("a workspace created before inline editing gains the new column and keeps its history", async () => {
  const home = tempHome("postpath-inline-migrate-");
  try {
    const engine = createEngine({ home, env: { POSTPATH_NO_BROWSER: "1" }, now: () => NOW });
    await engine.upsertProfile({ id: "acme", name: "Acme Coffee" });
    const post = await draft(engine);
    await engine.ownerDecide({ post_id: post.id, decision: "approve" });
    engine.store.sqlite.exec("ALTER TABLE brand_events DROP COLUMN edited_before_approve");
    await engine.oauth.stop();
    engine.store.close();

    for (let opened = 0; opened < 2; opened += 1) {
      const store = createStore({ home });
      const rows = store.sqlite.prepare("SELECT post_id, edited_before_approve FROM brand_events").all();
      assert.deepEqual(rows.map((row) => ({ ...row })), [{ post_id: post.id, edited_before_approve: 0 }]);
      store.close();
    }
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
