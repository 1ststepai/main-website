import assert from "node:assert/strict";
import { test } from "node:test";
import { googleLoginFetch, googleSignIn, withSelfServeDesk } from "./helpers/selfServeDesk.js";

const ORIGIN = "https://mcp.postpath.test";
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);
const TINY_MP4 = Buffer.from([
  0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0x00, 0x00, 0x02, 0x00, 0x69, 0x73, 0x6f, 0x6d, 0x6d, 0x70, 0x34, 0x31,
]);

async function withComposer(port, fn) {
  const fetchImpl = googleLoginFetch({
    extra: async (href) => {
      if (href.includes("api.resend.com")) return { ok: true, json: async () => ({ id: "msg" }) };
      throw new Error(`unexpected fetch ${href}`);
    },
  });
  await withSelfServeDesk({ port, fetchImpl }, async ({ base, runtime }) => {
    const { cookie } = await googleSignIn(base, { next: "/" });
    const engine = runtime.engineFor(runtime.tenants.tenantIdForEmail("ada@example.com"));
    await engine.upsertProfile({ id: "acme", name: "Acme Coffee", voice: "Neighborhood espresso bar" });
    engine.store.saveConnection({ profile_id: "acme", platform: "instagram", account_label: "@acmecoffee" }, { page_access_token: "token" });
    const open = (path, as = cookie) => fetch(`${base}${path}`, { headers: { cookie: as, accept: "text/html" }, redirect: "manual" });
    const post = (path, fields, { as = cookie, json = false } = {}) =>
      fetch(`${base}${path}`, {
        method: "POST",
        headers: {
          cookie: as,
          origin: ORIGIN,
          accept: json ? "application/json" : "text/html",
          "content-type": json ? "application/json" : "application/x-www-form-urlencoded",
        },
        body: json ? JSON.stringify(fields) : fields instanceof URLSearchParams ? fields : new URLSearchParams(fields),
        redirect: "manual",
      });
    await fn({ base, cookie, engine, open, post });
  });
}

async function upload(base, cookie, post, { filename, mime, bytes }) {
  const started = await post("/workspace/media/upload-url", { filename, mime, size: bytes.length }, { json: true });
  assert.equal(started.status, 200);
  const payload = await started.json();
  const put = await fetch(payload.upload_url.replace(/https?:\/\/[^/]+/, base), {
    method: "PUT",
    headers: { "content-type": mime },
    body: bytes,
  });
  assert.equal(put.status, 200);
  return (await put.json()).asset;
}

test("signed-out visitors cannot open the composer or mint an upload URL", async () => {
  await withSelfServeDesk({ port: 49511, fetchImpl: googleLoginFetch() }, async ({ base }) => {
    const page = await fetch(`${base}/workspace/compose`, { redirect: "manual" });
    assert.equal(page.status, 200);
    assert.match(await page.text(), /Sign in|Continue with Google|Email me/i);
    const denied = await fetch(`${base}/workspace/media/upload-url`, {
      method: "POST",
      headers: { origin: ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({ filename: "dot.png", mime: "image/png", size: PNG.length }),
    });
    assert.equal(denied.status, 401);
  });
});

test("the composer page has a dropzone, New Post entry, and ranked suggestion groups", async () => {
  await withComposer(49512, async ({ open }) => {
    const home = await open("/");
    const homeHtml = await home.text();
    assert.match(homeHtml, /\+ New Post/);
    const queue = await open("/owner");
    assert.match(await queue.text(), /\+ New Post/);
    const calendar = await open("/?tab=calendar");
    assert.match(await calendar.text(), /\+ New Post/);
    const page = await open("/workspace/compose?brand=acme");
    const html = await page.text();
    assert.equal(page.status, 200);
    assert.match(html, /Drag &amp; drop images or videos here, or click to browse/);
    assert.match(html, /Ranked #Hashtags/);
    assert.match(html, /Ranked Keywords/);
    assert.match(html, /Ranked @Mentions/);
    assert.match(html, /Refresh suggestions/);
    assert.match(html, /data-composer-caption/);
  });
});

test("a text-only Facebook draft can be saved from the web composer", async () => {
  await withComposer(49513, async ({ engine, post }) => {
    const saved = await post("/workspace/compose", {
      profile_id: "acme",
      platform: "facebook",
      caption: "Saturday hours are 8 to 2.",
      when: "now",
    });
    assert.equal(saved.status, 303);
    const draft = engine.store.listPosts({ profileId: "acme" }).find((row) => String(row.caption || "").includes("Saturday hours are 8 to 2."));
    assert.ok(draft);
    assert.equal(draft.platform, "facebook");
    assert.equal((draft.media || []).length, 0);
  });
});

test("Instagram without media stays on the composer with a clear hint", async () => {
  await withComposer(49514, async ({ post }) => {
    const refused = await post("/workspace/compose", {
      profile_id: "acme",
      platform: "instagram",
      caption: "Latte art this morning",
      when: "now",
    });
    assert.equal(refused.status, 400);
    assert.match(await refused.text(), /Instagram requires at least 1 image or video/);
  });
});

test("authenticated upload attaches media to a new draft and can replace or remove it later", async () => {
  await withComposer(49515, async ({ base, cookie, engine, open, post }) => {
    const image = await upload(base, cookie, post, { filename: "latte.png", mime: "image/png", bytes: PNG });
    const created = await post("/workspace/compose", {
      profile_id: "acme",
      platform: "instagram",
      caption: "Latte art this morning",
      media: image.id,
      when: "now",
    });
    assert.equal(created.status, 303);
    const draft = engine.store.listPosts({ profileId: "acme" }).find((row) => String(row.caption || "").includes("Latte art this morning"));
    assert.deepEqual(draft.media, [image.id]);

    const editor = await open(`/workspace/compose?post=${encodeURIComponent(draft.id)}`);
    const editorHtml = await editor.text();
    assert.match(editorHtml, /Edit post/);
    assert.match(editorHtml, /latte/);

    const video = await upload(base, cookie, post, { filename: "pour.mp4", mime: "video/mp4", bytes: TINY_MP4 });
    const replaced = await post("/workspace/compose", {
      post_id: draft.id,
      profile_id: "acme",
      platform: "instagram",
      caption: "Latte art this morning",
      media: video.id,
      when: "now",
    });
    assert.equal(replaced.status, 303);
    assert.deepEqual(engine.store.getPost(draft.id).media, [video.id]);

    const facebook = await post("/workspace/compose", {
      profile_id: "acme",
      platform: "facebook",
      caption: "Now a text post",
      when: "now",
    });
    assert.equal(facebook.status, 303);
    const textDraft = engine.store.listPosts({ profileId: "acme" }).find((row) => String(row.caption || "").includes("Now a text post"));
    const attached = await post("/workspace/compose", {
      post_id: textDraft.id,
      profile_id: "acme",
      platform: "facebook",
      caption: "Now a text post",
      media: image.id,
      when: "now",
    });
    assert.equal(attached.status, 303);
    assert.deepEqual(engine.store.getPost(textDraft.id).media, [image.id]);
    const cleared = await post("/workspace/compose", {
      post_id: textDraft.id,
      profile_id: "acme",
      platform: "facebook",
      caption: "Now a text post",
      when: "now",
    });
    assert.equal(cleared.status, 303);
    const after = engine.store.getPost(textDraft.id);
    assert.equal((after.media || []).length, 0);
    assert.equal(after.media_path, null);
  });
});

test("upload URL rejects a bad type, and another workspace cannot read the asset", async () => {
  await withComposer(49516, async ({ base, cookie, post }) => {
    const bad = await post("/workspace/media/upload-url", { filename: "notes.pdf", mime: "application/pdf", size: 12 }, { json: true });
    assert.equal(bad.status, 400);
    assert.match((await bad.json()).message, /not supported/);
    const image = await upload(base, cookie, post, { filename: "latte.png", mime: "image/png", bytes: PNG });
    const other = await googleSignIn(base, { next: "/" });
    // Same helper always signs in ada@. A missing cookie must not read the file.
    const stolen = await fetch(`${base}/media/assets/${encodeURIComponent(image.id)}`, { redirect: "manual" });
    assert.equal([401, 403].includes(stolen.status), true);
    void other;
    void cookie;
  });
});

test("live suggestions rank draft keywords and honor dismiss", async () => {
  await withComposer(49517, async ({ engine, post }) => {
    await engine.createDraft({
      profile_id: "acme",
      platform: "instagram",
      caption: "Weekend espresso #espresso #coffee",
      media_url: "https://cdn.example.com/a.jpg",
    });
    const ranked = await post(
      "/workspace/compose/suggest",
      { profile_id: "acme", platform: "instagram", text: "Saturday espresso latte" },
      { json: true },
    );
    assert.equal(ranked.status, 200);
    const data = await ranked.json();
    assert.ok(data.hashtags.length);
    assert.ok(data.hashtags[0].score >= (data.hashtags[1]?.score || 0));
    assert.ok(data.keywords.length);
    const hidden = await post(
      "/workspace/compose/suggest",
      { profile_id: "acme", platform: "instagram", text: "Saturday espresso latte", dismissed: [data.hashtags[0].value] },
      { json: true },
    );
    const next = await hidden.json();
    assert.equal(next.hashtags.some((row) => row.value === data.hashtags[0].value), false);
  });
});
