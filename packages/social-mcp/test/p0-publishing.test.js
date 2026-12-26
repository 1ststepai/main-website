import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import https from "node:https";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough, Readable } from "node:stream";
import { gzipSync } from "node:zlib";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createEngine } from "../src/engine.js";
import { createSocialMcpServer } from "../src/mcp/tools.js";
import { fetchHardenedHttps } from "../src/mediaAssets.js";
import { publishMetaReel } from "../src/publish/meta.js";
import { validateDraftForPublish } from "../src/publish/validate.js";

const HOUR = 60 * 60 * 1000;
const json = (body, status = 200) => ({ ok: status < 400, status, headers: { get: () => "" }, text: async () => JSON.stringify(body) });

/** Answers Meta Graph calls and keeps the POSTs so a test can read exactly what was sent. */
function graph(reply = () => json({ id: "123_456" })) {
  const sent = [];
  const fetchImpl = async (url, init = {}) => {
    if (init.method !== "POST") return json({ id: "123", name: "Acme" });
    sent.push({ path: new URL(String(url)).pathname, body: Object.fromEntries(init.body) });
    return reply();
  };
  return { sent, fetchImpl };
}

async function withEngine(fn, { fetchImpl = graph().fetchImpl } = {}) {
  const home = mkdtempSync(join(tmpdir(), "postpath-publishing-"));
  const clock = { now: Date.parse("2026-12-25T12:00:00.000Z") };
  const engines = [];
  const open = () => {
    const engine = createEngine({ home, env: { POSTPATH_NO_BROWSER: "1" }, fetchImpl, now: () => clock.now });
    engines.push(engine);
    return engine;
  };
  try {
    const engine = open();
    await engine.upsertProfile({ id: "acme", name: "Acme" });
    engine.store.saveConnection({ profile_id: "acme", platform: "facebook", page_id: "123" }, { page_access_token: "page-token" });
    await fn(engine, { home, clock, open });
  } finally {
    for (const engine of engines) await engine.oauth.stop();
    rmSync(home, { recursive: true, force: true });
  }
}

const facebookDraft = async (engine, fields = {}) => (await engine.createDraft({ profile_id: "acme", platform: "facebook", caption: "Open late tonight", ...fields })).post;

async function connectAssistant(engine, mode) {
  const { server } = createSocialMcpServer({ engine, env: { POSTPATH_MCP_TOOLS: mode || "" } });
  const client = new Client({ name: "test", version: "0" });
  const [near, far] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(far), client.connect(near)]);
  const call = async (name, args = {}) => {
    const result = await client.callTool({ name, arguments: args });
    return { result, text: result.content.map((row) => row.text).join("\n") };
  };
  return { client, call };
}

test("a Facebook post is valid with text alone, and still refuses media it cannot send", () => {
  assert.deepEqual(validateDraftForPublish({ platform: "facebook", caption: "Open late tonight" }), { ok: true, warnings: [], errors: [] });
  assert.equal(validateDraftForPublish({ platform: "facebook", caption: "  " }).ok, false);
  assert.equal(validateDraftForPublish({ platform: "facebook", caption: "hi", media_url: "https://cdn.example.com/a.jpg" }).ok, true);
  for (const media of [{ media_path: "/vault/a.jpg" }, { media_url: "http://cdn.example.com/a.jpg" }, { media: ["asset_1"] }]) {
    assert.match(validateDraftForPublish({ platform: "facebook", caption: "hi", ...media }).errors.join(" "), /https media_url/);
  }
  assert.equal(validateDraftForPublish({ platform: "instagram", caption: "hi" }).ok, false);
});

test("an approved text-only Facebook post goes to the Page feed", async () => {
  const { sent, fetchImpl } = graph();
  await withEngine(async (engine) => {
    const post = await facebookDraft(engine);
    await engine.ownerDecide({ post_id: post.id, decision: "approve" });
    const result = await engine.publishPost({ post_id: post.id });
    assert.equal(result.post.status, "published");
    assert.equal(result.post.published_url, "https://www.facebook.com/123_456");
    assert.deepEqual(sent, [{ path: "/v22.0/123/feed", body: { message: "Open late tonight", access_token: "page-token" } }]);
  }, { fetchImpl });
});

test("a refused text post reports Meta's reason, and an image post still uses the photo endpoint", async () => {
  const send = (post, fetchImpl) =>
    publishMetaReel({ post, platform: "facebook", connection: { page_id: "123" }, secrets: { page_access_token: "t" }, fetchImpl });
  const refused = graph(() => json({ error: { message: "Page is restricted" } }, 400));
  await assert.rejects(send({ caption: "hi" }, refused.fetchImpl), /Page is restricted/);
  const photo = graph();
  await send({ caption: "hi", media_url: "https://cdn.example.com/a.jpg" }, photo.fetchImpl);
  assert.equal(photo.sent[0].path, "/v22.0/123/photos");
  const lost = graph();
  await assert.rejects(send({ caption: "hi", media_path: "/vault/a.jpg" }, lost.fetchImpl), { code: "media_url_required" });
  assert.equal(lost.sent.length, 0, "a post that lost its image must not go out as bare text");
});

/** Stands in for node:https, so the real pinned request code runs without a network. */
async function withHttps(respond, fn) {
  const attempts = [];
  mock.method(https, "request", (options, onResponse) => {
    const req = new EventEmitter();
    req.setTimeout = () => req;
    req.destroy = (error) => queueMicrotask(() => { if (error) req.emit("error", error); req.emit("close"); });
    req.end = () =>
      options.lookup(options.hostname, {}, (_error, address) => {
        attempts.push({ address, agent: options.agent });
        queueMicrotask(() => {
          const outcome = respond(address);
          if (outcome instanceof Error) return req.destroy(outcome);
          const socket = Object.assign(new EventEmitter(), { connecting: false, remoteAddress: outcome.remote ?? address });
          req.emit("socket", socket);
          onResponse(Object.assign(outcome.body || Readable.from([Buffer.from("ok")]), { statusCode: outcome.status || 200, headers: outcome.headers || {}, socket }));
          req.emit("close");
        });
      });
    return req;
  });
  syncBuiltinESMExports();
  try {
    await fn(attempts);
  } finally {
    mock.restoreAll();
    syncBuiltinESMExports();
  }
}

const lookupImpl = async () => [{ address: "2606:4700::1111" }, { address: "1.1.1.1" }];
const load = () => fetchHardenedHttps("https://cdn.example.com/logo.png", fetch, { lookupImpl });

test("media downloads never reuse a pooled socket, and try the next public address when one fails", async () => {
  await withHttps(
    (address) => (address === "1.1.1.1" ? { status: 200 } : Object.assign(new Error("unreachable"), { code: "ENETUNREACH" })),
    async (attempts) => {
      assert.equal((await load()).bytes.toString(), "ok");
      assert.deepEqual(attempts, [{ address: "2606:4700::1111", agent: false }, { address: "1.1.1.1", agent: false }]);
    },
  );
});

test("a socket on a private address stops the download, and an HTTP error is not retried", async () => {
  await withHttps(() => ({ remote: "10.0.0.5" }), async (attempts) => {
    await assert.rejects(load(), /private hosts/);
    assert.equal(attempts.length, 1);
  });
  await withHttps(() => ({ status: 404 }), async (attempts) => {
    assert.equal(await load(), null);
    assert.equal(attempts.length, 1);
  });
  await withHttps(() => new Error("refused"), async (attempts) => {
    await assert.rejects(load(), /refused/);
    assert.equal(attempts.length, 2);
  });
});

test("a compressed download that breaks off fails instead of waiting forever", { timeout: 5000 }, async () => {
  const packed = gzipSync("hello");
  await withHttps(() => ({ headers: { "content-encoding": "gzip" }, body: Readable.from([packed]) }), async () => {
    assert.equal((await load()).bytes.toString(), "hello");
  });
  const broken = () => {
    const body = new PassThrough();
    body.write(packed.subarray(0, 8));
    setImmediate(() => body.destroy(new Error("connection lost")));
    return { headers: { "content-encoding": "gzip" }, body };
  };
  await withHttps(broken, async () => {
    await assert.rejects(load());
  });
});

test("a socket that closed early is a download problem, not a private host", async () => {
  await withHttps(() => ({ remote: "" }), async () => {
    await assert.rejects(load(), { code: "media_fetch_failed" });
  });
});

test("assistants can only draft for Facebook, Instagram, and YouTube", async () => {
  await withEngine(async (engine) => {
    const { client, call } = await connectAssistant(engine);
    const { tools } = await client.listTools();
    const schema = tools.find((row) => row.name === "create_draft").inputSchema;
    assert.deepEqual([...schema.properties.platform.enum].sort(), ["facebook", "instagram"]);
    assert.equal(schema.properties.made_for_kids, undefined);
    assert.equal(schema.properties.youtube_category_id, undefined);
    for (const platform of ["youtube", "tiktok", "linkedin", "x", "whatsapp", "snapchat", "threads", "pinterest"]) {
      const { result } = await call("create_draft", { profile_id: "acme", platform, caption: "hi" });
      assert.equal(result.isError, true, platform);
      if (platform !== "youtube") {
        await assert.rejects(engine.createDraft({ profile_id: "acme", platform, caption: "hi" }), { code: "invalid_platform" });
      }
    }
    assert.equal(engine.store.listPosts({}).length, 0);
    for (const platform of ["facebook", "instagram", "youtube"]) {
      assert.equal((await engine.createDraft({ profile_id: "acme", platform, caption: "hi" })).post.platform, platform);
    }
    assert.deepEqual([...engine.publicStatus().platforms].sort(), ["facebook", "instagram", "youtube"]);
  });
});

test("a post stuck at publishing after a restart is marked uncertain, never sent again", async () => {
  const { sent, fetchImpl } = graph();
  await withEngine(async (engine, { clock, open }) => {
    const stick = async (caption) => {
      const post = await facebookDraft(engine, { caption });
      await engine.ownerDecide({ post_id: post.id, decision: "approve" });
      engine.store.savePost({ ...engine.store.getPost(post.id), status: "publishing", updated_at: new Date(clock.now).toISOString() });
      return post.id;
    };
    const old = await stick("Old one");
    clock.now += HOUR;
    const recent = await stick("Still sending");

    const restarted = open();
    const row = restarted.store.getPost(old);
    assert.equal(row.status, "delivery_uncertain");
    assert.equal(row.error.code, "delivery_uncertain");
    assert.equal(restarted.store.getPost(recent).status, "publishing", "another process may still be sending it");

    clock.now += HOUR;
    await restarted.publishDue();
    assert.equal(restarted.store.getPost(recent).status, "delivery_uncertain");
    assert.equal(sent.length, 0);
  }, { fetchImpl });
});

test("the same words can be drafted again after the owner rejected them", async () => {
  await withEngine(async (engine) => {
    const first = await facebookDraft(engine);
    await assert.rejects(() => engine.createDraft({ profile_id: "acme", platform: "facebook", caption: "Open late tonight" }), { code: "duplicate_post" });
    await engine.ownerDecide({ post_id: first.id, decision: "reject" });

    const again = await engine.createDraft({ profile_id: "acme", platform: "facebook", caption: "Open late tonight" });
    assert.notEqual(again.post.id, first.id);
    assert.equal(again.deduped, undefined);
    assert.equal(again.post.approval, null);
    await assert.rejects(() => facebookDraft(engine), { code: "duplicate_post" });

    const keyed = { caption: "Keyed", idempotency_key: "retry-1" };
    const one = await facebookDraft(engine, keyed);
    await engine.ownerDecide({ post_id: one.id, decision: "reject" });
    assert.notEqual((await facebookDraft(engine, keyed)).id, one.id);
  });
});

test("tool results and errors never tell an assistant where files are stored", async () => {
  await withEngine(async (engine, { home }) => {
    const { call } = await connectAssistant(engine, "full");
    const file = (name) => {
      const path = join(engine.store.homePaths.mediaDir, name);
      writeFileSync(path, "video");
      return path;
    };
    const answers = [];
    const ask = async (name, args) => {
      const { text } = await call(name, args);
      answers.push(text);
      return text;
    };
    const drafted = await engine.createDraft({ profile_id: "acme", platform: "facebook", caption: "Tour", media_path: file("one.mp4") });
    const created = { post: drafted.post };
    assert.equal(engine.store.getPost(created.post.id).media_path.endsWith("one.mp4"), true, "the file stays attached");
    await engine.ownerDecide({ post_id: created.post.id, decision: "approve" });
    const edited = JSON.parse(await ask("update_draft", { post_id: created.post.id, media_path: file("two.mp4") }));
    assert.deepEqual(edited.post.approval_diff.find((row) => row.field === "media"), { field: "media", from: "one.mp4", to: "two.mp4" });
    await ask("list_posts", {});
    await ask("get_post_status", { post_id: created.post.id });
    await ask("stage_media", { filename: "a.png", bytes_base64: Buffer.from("89504e470d0a1a0a0000000d49484452", "hex").toString("base64"), mime: "image/png" });
    assert.match(await ask("create_draft", { profile_id: "acme", platform: "facebook", media_path: "/etc/passwd" }), /invalid_media/);
    assert.match(await ask("create_draft", { profile_id: "acme", platform: "youtube", title: "Tour", media_path: file("one.mp4") }), /youtube|YOUTUBE_WEB_ONLY|Invalid|invalid/i);

    engine.getPostStatus = async () => {
      throw new Error(`ENOENT: no such file, open '${join(home, "media", "one.mp4")}'`);
    };
    assert.match(await ask("get_post_status", { post_id: created.post.id }), /open 'one\.mp4'/);

    for (const text of answers) {
      assert.ok(!text.includes(home), text);
      assert.doesNotMatch(text, /"media_path":/);
    }
  });
});
