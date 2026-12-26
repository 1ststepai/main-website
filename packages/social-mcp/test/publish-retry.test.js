import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createEngine } from "../src/engine.js";
import { providerError } from "../src/publish/providerError.js";

const MINUTE = 60_000;
const START = Date.parse("2026-12-25T15:00:00.000Z");
const reply = (status, body = {}) => ({ ok: status < 400, status, text: async () => (typeof body === "string" ? body : JSON.stringify(body)) });
const healthy = () => reply(200, { id: "1", name: "Page" });
const busy = () => reply(429, { error: { message: "Too many calls", code: 4 } });

async function withPage(answer, fn, options = {}) {
  const home = mkdtempSync(join(tmpdir(), "postpath-retry-"));
  const clock = { now: START };
  const calls = [];
  const engine = createEngine({
    home,
    env: { POSTPATH_NO_BROWSER: "1" },
    now: () => clock.now,
    fetchImpl: async (url, init = {}) => {
      const method = init.method || "GET";
      calls.push(`${method} ${new URL(String(url)).pathname}`);
      return method === "GET" ? healthy() : answer(String(url), init);
    },
    ...options,
  });
  for (const id of ["acme", "beta"]) {
    await engine.upsertProfile({ id, name: id });
    engine.store.saveConnection({ profile_id: id, platform: "facebook", page_id: `page_${id}`, account_label: id }, { page_access_token: "t" });
  }
  const due = async (caption, fields = {}) => {
    const { post } = await engine.createDraft({ profile_id: "acme", platform: "facebook", caption, allow_duplicate: true, ...fields });
    await engine.ownerDecide({ post_id: post.id, decision: "approve", scheduled_at: new Date(clock.now).toISOString() });
    engine.store.savePost({ ...engine.store.getPost(post.id), cadence_override: true, scheduled_at: new Date(clock.now).toISOString(), status: "scheduled" });
    return post.id;
  };
  const sends = () => calls.filter((call) => call.startsWith("POST")).length;
  try {
    await fn({ engine, clock, calls, due, sends, read: (id) => engine.store.getPost(id) });
  } finally {
    await engine.oauth.stop();
    rmSync(home, { recursive: true, force: true });
  }
}

test("nothing due means no calls to any network", async () => {
  await withPage(busy, async ({ engine, calls }) => {
    const { post } = await engine.createDraft({ profile_id: "acme", platform: "facebook", caption: "Later" });
    await engine.ownerDecide({ post_id: post.id, decision: "approve", scheduled_at: new Date(START + 60 * MINUTE).toISOString() });
    for (let tick = 0; tick < 5; tick += 1) assert.deepEqual(await engine.publishDue(), { count: 0, results: [] });
    assert.deepEqual(calls, []);
  });
});

test("only the account a due post uses is checked, once", async () => {
  await withPage(() => reply(200, { id: "fb_1" }), async ({ engine, due, calls }) => {
    engine.store.saveConnection({ profile_id: "acme", platform: "instagram", instagram_id: "ig_1" }, { page_access_token: "t" });
    await due("Hello");
    await engine.publishDue();
    assert.deepEqual(calls, ["GET /v22.0/page_acme", "POST /v22.0/page_acme/feed"]);
  });
});

test("a busy network is tried again after 2, 10, and 30 minutes, then the post is marked failed", async () => {
  await withPage(busy, async ({ engine, clock, due, sends, read }) => {
    const id = await due("Busy");
    const scheduledAt = read(id).scheduled_at;
    for (const [index, wait] of [2, 10, 30].entries()) {
      const { results } = await engine.publishDue();
      assert.equal(results[0].retry_at, new Date(clock.now + wait * MINUTE).toISOString());
      assert.deepEqual([read(id).status, read(id).scheduled_at, read(id).publish_retry.attempts], ["scheduled", scheduledAt, index + 1]);
      clock.now += wait * MINUTE - 1000;
      assert.equal((await engine.publishDue()).count, 0, "not before its time");
      assert.equal(sends(), index + 1);
      clock.now += 1000;
    }
    await engine.publishDue();
    assert.deepEqual([read(id).status, read(id).publish_retry, sends()], ["failed", undefined, 4]);
    clock.now += 24 * 60 * MINUTE;
    assert.equal((await engine.publishDue()).count, 0);
    assert.equal(engine.store.readCounter("owner", "publishes", "2026-12-25"), 1, "tries of one post count once");
  });
});

test("a post waiting to retry never holds up another brand or uses up the batch", async () => {
  await withPage((url) => (url.includes("page_acme") ? busy() : reply(200, { id: "fb_2" })), async ({ engine, clock, due, read }) => {
    const waiting = [];
    for (let index = 0; index < 5; index += 1) waiting.push(await due(`Busy ${index}`));
    await engine.publishDue();
    const other = await due("Fine", { profile_id: "beta" });
    clock.now += 1000;
    await engine.publishDue();
    assert.equal(read(other).status, "published");
    assert.ok(waiting.every((id) => read(id).publish_retry.attempts === 1));
  });
});

test("a retry that works publishes once and clears its state", async () => {
  let down = true;
  await withPage(() => (down ? reply(503, { error: { message: "Service unavailable", code: 2 } }) : reply(200, { id: "fb_3" })), async ({ engine, clock, due, sends, read }) => {
    const id = await due("Down");
    await engine.publishDue();
    down = false;
    clock.now += 2 * MINUTE;
    await engine.publishDue();
    assert.deepEqual([read(id).status, read(id).publish_retry, sends()], ["published", undefined, 2]);
  });
});

test("an edited or rescheduled post starts its tries over", async () => {
  await withPage(busy, async ({ engine, clock, due, read }) => {
    const id = await due("Busy");
    await engine.publishDue();
    await engine.ownerEditDraft({ post_id: id, text: "New words" });
    await engine.ownerDecide({ post_id: id, decision: "approve", scheduled_at: new Date(clock.now).toISOString() });
    await engine.publishDue();
    assert.equal(read(id).publish_retry.attempts, 1, "tried straight away, as a first try");
  });
});

test("a send that may have gone out is never repeated", async () => {
  const dropped = () => {
    throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET" } });
  };
  for (const answer of [dropped, () => reply(502, "<html>Bad gateway</html>")]) {
    await withPage(answer, async ({ engine, clock, due, sends, read }) => {
      const id = await due("Unsure");
      await engine.publishDue();
      assert.equal(read(id).status, "delivery_uncertain");
      clock.now += 60 * MINUTE;
      await engine.publishDue();
      assert.equal(sends(), 1);
    });
  }
});

test("Instagram retries before the post exists, and never after its last step", async () => {
  let failAt = "/media";
  const answer = (url) => (new URL(url).pathname.endsWith(failAt) ? reply(500, { error: { message: "Try later", code: 2, is_transient: true } }) : reply(200, { id: "c1", status_code: "FINISHED" }));
  await withPage(answer, async ({ engine, clock, read }) => {
    engine.store.saveConnection({ profile_id: "acme", platform: "instagram", instagram_id: "ig_1", page_id: "page_acme" }, { page_access_token: "t" });
    const { post } = await engine.createDraft({ profile_id: "acme", platform: "instagram", caption: "Photo", media_url: "https://cdn.example.com/a.jpg" });
    await engine.ownerDecide({ post_id: post.id, decision: "approve", scheduled_at: new Date(clock.now).toISOString() });
    await engine.publishDue();
    assert.equal(read(post.id).publish_retry.attempts, 1);
    failAt = "/media_publish";
    clock.now += 2 * MINUTE;
    await engine.publishDue();
    assert.equal(read(post.id).status, "delivery_uncertain");
  }, {
    fetchImpl: async (url, init = {}) => ((init.method || "GET") === "GET" ? reply(200, { id: "1", status_code: "FINISHED" }) : answer(String(url))),
  });
});

test("a limit or temporary error on Instagram's last step is never tried again", () => {
  const refuse = (status, error, creates) => providerError("x", "x", { response: { status }, payload: { error }, creates });
  for (const [status, error] of [[429, {}], [400, { code: 4 }], [403, { code: 80002 }], [400, { code: 2 }], [400, { code: 9, is_transient: true }], [500, {}]]) {
    const last = refuse(status, error, "unsure");
    assert.deepEqual([last.unconfirmed, last.retryable], [true, undefined], JSON.stringify([status, error]));
    assert.equal(refuse(status, error, "nothing").retryable, true);
  }
  const refused = refuse(400, { code: 100 }, "unsure");
  assert.deepEqual([refused.unconfirmed, refused.retryable], [undefined, undefined]);
});

test("a due post that was edited, moved, or deleted while another was sending does not go out", async () => {
  let during = () => {};
  const bodies = [];
  await withPage(async (_url, init) => {
    bodies.push(String(init.body));
    await during();
    return reply(200, { id: `fb_${bodies.length}` });
  }, async ({ engine, clock, due, read }) => {
    const [first, edited, moved, deleted, untouched] = [await due("First"), await due("Edited"), await due("Moved"), await due("Deleted"), await due("Untouched")];
    during = async () => {
      during = () => {};
      await engine.ownerEditDraft({ post_id: edited, text: "Not approved yet" });
      engine.store.savePost({ ...read(moved), scheduled_at: new Date(clock.now + 60 * MINUTE).toISOString() });
      await engine.deletePost({ post_id: deleted });
    };
    await engine.publishDue();
    assert.deepEqual([read(first).status, read(untouched).status, read(moved).status, read(deleted)], ["published", "published", "scheduled", null]);
    assert.notEqual(read(edited).status, "published");
    assert.equal(bodies.length, 2);
  });
});

test("a post edited while its account is being checked is not sent by hand", async () => {
  let editing;
  const sendsOf = [];
  await withPage(() => reply(200, { id: "fb_1" }), async ({ engine, due, read }) => {
    const id = await due("Before");
    editing = () => engine.updateDraft({ post_id: id, caption: "After" });
    await assert.rejects(() => engine.publishPost({ post_id: id, force: true }), { code: "post_changed" });
    assert.equal(sendsOf.length, 0);
    assert.equal(read(id).caption, "After");
  }, {
    fetchImpl: async (_url, init = {}) => {
      if ((init.method || "GET") !== "GET") sendsOf.push(1);
      else if (editing) {
        const edit = editing;
        editing = null;
        await edit();
      }
      return healthy();
    },
  });
});

test("a refused post and a post sent by hand fail right away", async () => {
  await withPage(() => reply(400, { error: { message: "Invalid parameter", code: 100 } }), async ({ engine, due, read }) => {
    const id = await due("Refused");
    await engine.publishDue();
    assert.equal(read(id).status, "failed");
  });
  await withPage(busy, async ({ engine, due, read }) => {
    const id = await due("By hand");
    await assert.rejects(() => engine.publishPost({ post_id: id, force: true }));
    assert.equal(read(id).status, "failed", "the person pressing the button sees the result");
  });
});

test("a YouTube video needs a title before it can be approved or sent", async () => {
  await withPage(busy, async ({ engine }) => {
    const created = await engine.createDraft({ profile_id: "acme", platform: "youtube", description: "Body" });
    assert.match(created.title_note, /need a title/);
    await assert.rejects(() => engine.ownerDecide({ post_id: created.post.id, decision: "approve" }), { code: "title_required" });
    await engine.ownerEditDraft({ post_id: created.post.id, title: "A real title" });
    assert.equal((await engine.ownerDecide({ post_id: created.post.id, decision: "approve" })).approval_valid, true);
  });
});

test("deleting a post or a brand removes what was stored for it and nothing else", async () => {
  await withPage(busy, async ({ engine, due, read }) => {
    const stage = async () => (await engine.stageMedia({ filename: "a.png", mime: "image/png", bytes_base64: PNG })).asset;
    const [shared, own] = [await stage(), await stage()];
    const fileOf = (asset) => engine.store.getAsset(asset.id)?.media_path;
    const files = { shared: fileOf(shared), own: fileOf(own) };
    const one = await due("One", { media: [own.id] });
    const two = await due("Two", { media: [shared.id] });
    const three = await due("Three", { profile_id: "beta", media: [shared.id] });

    await engine.deletePost({ post_id: one });
    assert.deepEqual([read(one), existsSync(files.own), existsSync(files.shared)], [null, false, true]);
    await assert.rejects(() => engine.deletePost({ post_id: one }), { code: "not_found" });

    const sending = read(two);
    engine.store.savePost({ ...sending, status: "publishing" });
    await assert.rejects(() => engine.deletePost({ post_id: two }), { code: "publish_in_progress" });
    await assert.rejects(() => engine.deleteProfile({ profile_id: "acme" }), { code: "publish_in_progress" });
    engine.store.savePost(sending);

    writeFileSync(`${engine.store.homePaths.dbFile}.migrated`, "{}");
    await engine.updateBrandMemory({ profile_id: "acme", action: "add_rule", kind: "do", text: "Say hello" });
    await engine.deleteProfile({ profile_id: "acme" });
    assert.equal(engine.store.getProfile("acme"), null);
    assert.deepEqual([read(two), read(three).id, existsSync(files.shared)], [null, three, true]);
    assert.deepEqual(engine.store.listConnections().map((row) => row.profile_id), ["beta"]);
    assert.equal(existsSync(`${engine.store.homePaths.dbFile}.migrated`), false);
    for (const table of ["brand_events", "brand_rules", "post_metrics"]) {
      assert.equal(engine.store.sqlite.prepare(`SELECT count(*) AS n FROM ${table} WHERE profile_id = 'acme'`).get().n, 0, table);
    }
    await engine.upsertProfile({ id: "acme", name: "Acme again" });
    assert.equal(engine.store.listPosts({ profileId: "acme" }).length, 0);
    assert.ok((await engine.createDraft({ profile_id: "acme", platform: "facebook", caption: "Two" })).post.id);
  });
});

test("uploads with one name in the same millisecond stay separate files", async () => {
  await withPage(busy, async ({ engine }) => {
    const assets = await Promise.all(Array.from({ length: 20 }, () => engine.stageMedia({ filename: "logo.png", mime: "image/png", bytes_base64: PNG })));
    assert.equal(new Set(assets.map(({ asset }) => engine.store.getAsset(asset.id).media_path)).size, 20);
  });
});

test("deleting a post keeps an image another post could restore or only points to", async () => {
  await withPage(busy, async ({ engine, due, read }) => {
    const stage = async () => (await engine.stageMedia({ filename: "a.png", mime: "image/png", bytes_base64: PNG })).asset;
    for (const link of [(asset) => ({ approved_snapshot: { media: [asset.id] } }), (asset) => ({ media_path: engine.store.getAsset(asset.id).media_path })]) {
      const asset = await stage();
      const file = engine.store.getAsset(asset.id).media_path;
      const [gone, kept] = [await due("Gone", { media: [asset.id] }), await due("Kept")];
      engine.store.savePost({ ...read(kept), ...link(asset) });
      await engine.deletePost({ post_id: gone });
      assert.equal(existsSync(file), true);
      await engine.deletePost({ post_id: kept });
    }
  });
});

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
