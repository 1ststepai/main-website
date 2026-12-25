import assert from "node:assert/strict";
import { existsSync, readdirSync, utimesSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { AI_GUIDES, cursorInstallLink } from "../src/aiGuides.js";
import { workspacePage } from "../src/pages.js";
import { PNG, soon, withTeamDesk } from "./helpers/teamDesk.js";

const ELSEWHERE = { origin: "https://evil.example" };
const png = () => new Response(Buffer.from(PNG, "base64"), { headers: { "content-type": "image/png" } });

/** What an AI app leaves behind after someone approves it. */
function connectApp(runtime, { tenantId, name, memberId = "", id = name }) {
  runtime.mcpStore().withMcpAuth((auth) => {
    auth.grants[`grant-${id}`] = { tenant_id: tenantId, client_name: name, ...(memberId ? { member_id: memberId } : {}) };
    auth.tokens[`hash-${id}`] = { kind: "refresh", grant_id: `grant-${id}`, expires_at: Date.now() + 86_400_000 };
  });
}

test("each AI app gets its own two steps", () => {
  assert.deepEqual(AI_GUIDES.map((app) => app.name), ["Claude", "ChatGPT", "Grok", "Cursor", "Gemini"]);
  const html = workspacePage({ tab: "ai", mcpUrl: "https://mcp.postpath.test/mcp" });
  for (const app of AI_GUIDES) {
    assert.equal(app.steps.length, 2, app.name);
    const panel = html.slice(html.indexOf(`id="steps-${app.id}"`)).split("</ol>")[0];
    assert.equal(panel.match(/<li>/g).length, 2);
    assert.match(panel, /same Google account or email you use for PostPath/);
    assert.doesNotMatch(panel, /\*\*/);
    assert.ok(html.includes(`href="${app.help}"`));
  }
  assert.equal(new Set(AI_GUIDES.map((app) => app.steps[0])).size, 5);
  const link = new URL(cursorInstallLink("https://mcp.postpath.test/mcp"));
  assert.deepEqual(JSON.parse(Buffer.from(link.searchParams.get("config"), "base64")), { url: "https://mcp.postpath.test/mcp" });
  assert.ok(html.includes("cursor://anysphere.cursor-deeplink/mcp/install"));
  assert.doesNotMatch(html, /go to Connectors|manual JSON|PostPath owner/);
});

test("deleting a post removes it, its files, and any client link, and only the owner can", async () => {
  await withTeamDesk(49891, async ({ open, post, workspace, join: joinTeam }) => {
    const owner = await workspace("owner@acme.com");
    const editor = await joinTeam(owner, "ed@acme.com", "editor");
    const row = await owner.draft();
    const queue = await (await open("/owner", owner.cookie)).text();
    assert.match(queue, new RegExp(`form="delete-${row.id}" data-confirm="Delete this draft\\? This can&#39;t be undone\\."`));
    assert.match(queue, new RegExp(`id="delete-${row.id}"`));
    assert.doesNotMatch(await (await open("/owner", editor.cookie)).text(), /post\/delete/);

    const review = await (await open(owner.reviewPath(row), owner.cookie)).text();
    const version = /name="version" value="([^"]+)"/.exec(review)[1];
    const ready = await (await post("/owner/client-link", { post_id: row.id, version, days: "7" }, owner.cookie)).text();
    const clientPath = new URL(/https:\/\/\S+\/client-approve\/[^<"\s]+/.exec(ready)[0]).pathname;
    assert.match(await (await open(clientPath)).text(), /Approve/);

    assert.equal((await post("/owner/post/delete", { post_id: row.id }, owner.cookie, ELSEWHERE)).status, 403);
    assert.equal((await post("/owner/post/delete", { post_id: row.id }, editor.cookie)).status, 403);
    assert.ok(owner.saved(row));

    const gone = await post("/owner/post/delete", { post_id: row.id }, owner.cookie);
    assert.equal(gone.headers.get("location"), "/owner?done=post");
    assert.equal(owner.saved(row) ?? null, null);
    assert.match(await (await open("/owner?done=post", owner.cookie)).text(), /Post deleted/);
    assert.doesNotMatch(await (await open(clientPath)).text(), /value="approve"/);
    assert.equal((await post("/owner/post/delete", { post_id: row.id }, owner.cookie)).status, 404, "a second click is harmless");
  });
});

test("deleting a brand takes its posts and accounts, and leaves other brands alone", async () => {
  await withTeamDesk(49893, async ({ open, post, workspace, join: joinTeam }) => {
    const owner = await workspace("owner@acme.com");
    const editor = await joinTeam(owner, "ed@acme.com", "editor");
    await owner.draft();
    await owner.engine.upsertProfile({ id: "harbor", name: "Harbor" });
    const socials = await (await open("/?tab=socials&brand=acme", owner.cookie)).text();
    assert.match(socials, /data-confirm="Delete Acme Coffee and its 1 post\? This can&#39;t be undone\."/);
    assert.equal((await post("/workspace/brand/delete", { profile_id: "acme" }, owner.cookie, ELSEWHERE)).status, 403);
    assert.equal((await post("/workspace/brand/delete", { profile_id: "acme" }, editor.cookie)).status, 403);

    const gone = await post("/workspace/brand/delete", { profile_id: "acme" }, owner.cookie);
    assert.equal(gone.headers.get("location"), "/?tab=socials&done=brand");
    const { store } = owner.engine;
    assert.deepEqual([store.listProfiles().map((row) => row.id), store.listPosts(), store.listConnections()], [["harbor"], [], []]);
    assert.match(await (await open("/?tab=socials&done=brand", owner.cookie)).text(), /Brand deleted/);
  });
});

test("the owner sees every connected AI app and can cut one off", async () => {
  await withTeamDesk(49895, async ({ open, post, workspace, join: joinTeam, runtime }) => {
    const owner = await workspace("owner@acme.com");
    const editor = await joinTeam(owner, "ed@acme.com", "editor");
    const stranger = await workspace("other@else.com", { id: "else", brand: "Else" });
    connectApp(runtime, { tenantId: owner.tenantId, name: "Claude" });
    connectApp(runtime, { tenantId: owner.tenantId, name: "Cursor", memberId: editor.member.id });
    connectApp(runtime, { tenantId: stranger.tenantId, name: "Secret app" });

    const page = await (await open("/?tab=ai", owner.cookie)).text();
    assert.match(page, /Connected AI apps/);
    assert.match(page, /Cursor<\/strong><span class="note">Connected by ed@acme\.com/);
    assert.doesNotMatch(page, /Secret app/);
    assert.doesNotMatch(await (await open("/?tab=ai", editor.cookie)).text(), /Connected AI apps/);

    const id = /name="app_id" value="([^"]+)" \/><button[^>]+>Disconnect<span class="sr-only"> Claude/.exec(page)[1];
    const grants = () => Object.keys(runtime.mcpStore().readMcpAuth().grants);
    assert.equal((await post("/workspace/ai/disconnect", { app_id: id }, owner.cookie, ELSEWHERE)).status, 403);
    assert.equal((await post("/workspace/ai/disconnect", { app_id: id }, editor.cookie)).status, 403);
    await post("/workspace/ai/disconnect", { app_id: id }, stranger.cookie);
    assert.ok(grants().includes("grant-Claude"), "another workspace cannot disconnect it");

    assert.equal((await post("/workspace/ai/disconnect", { app_id: id }, owner.cookie)).headers.get("location"), "/?tab=ai&done=ai#connected-apps");
    assert.deepEqual(grants().sort(), ["grant-Cursor", "grant-Secret app"]);
    assert.equal(runtime.mcpStore().readMcpAuth().tokens["hash-Claude"], undefined);
  });
});

test("a linked image shows as a thumbnail from PostPath, and falls back to its link", async () => {
  const asked = [];
  const network = async (href) => {
    asked.push(String(href));
    return String(href).includes("missing") ? new Response("no", { status: 404 }) : png();
  };
  await withTeamDesk(49897, async ({ open, workspace }) => {
    const { cookie, engine } = await workspace("owner@acme.com");
    const other = await workspace("other@else.com", { id: "else", brand: "Else" });
    const save = (id, media_url) => {
      engine.store.savePost({ id, profile_id: "acme", platform: "facebook", caption: id, media_url, status: "draft", created_at: new Date().toISOString(), updated_at: new Date().toISOString() });
      return id;
    };
    save("post_pic", "https://93.184.216.34/pic.png");
    save("post_missing", "https://93.184.216.34/missing.png");
    save("post_clip", "https://93.184.216.34/clip.mp4");
    const page = await (await open("/owner", cookie)).text();
    const src = /src="(\/media\/preview\/post_pic\?v=[0-9a-f]+)"/.exec(page)?.[1];
    assert.ok(src, "the card shows the picture");
    assert.match(page, /href="https:\/\/93\.184\.216\.34\/pic\.png"[^>]*>Open the attached image</);
    assert.doesNotMatch(page, /media\/preview\/post_clip/, "a video stays a link");

    const image = await open(src, cookie);
    assert.deepEqual([image.status, image.headers.get("content-type")], [200, "image/png"]);
    assert.deepEqual(Buffer.from(await image.arrayBuffer()), Buffer.from(PNG, "base64"));
    await open(src, cookie);
    assert.equal(asked.filter((href) => href.includes("pic.png")).length, 1, "it is fetched once");
    const folder = join(engine.store.homePaths.mediaDir, "post-thumbnails");
    const hourAgo = Date.now() / 1000 - 3600;
    utimesSync(join(folder, readdirSync(folder)[0]), hourAgo, hourAgo);
    await open(src, cookie);
    assert.equal(asked.filter((href) => href.includes("pic.png")).length, 2, "an old copy is fetched again, since the link may show something new");
    assert.equal((await open("/media/preview/post_missing", cookie)).status, 204);
    assert.equal((await open("/media/preview/post_clip", cookie)).status, 204);
    assert.equal((await open("/media/preview/post_none", cookie)).status, 404);
    assert.equal((await open(src, other.cookie)).status, 404, "another workspace cannot see it");
    assert.notEqual((await open(src)).headers.get("content-type"), "image/png", "nor can someone signed out");

    assert.equal(readdirSync(folder).length, 1);
    await engine.deletePost({ post_id: "post_pic" });
    assert.ok(!existsSync(folder) || readdirSync(folder).length === 0, "its thumbnail goes with it");
  }, { network });
});

const BRANDS = [{ id: "a", name: "Acme" }, { id: "b", name: "Borealis" }];
const LINKED = [{ profile_id: "a", platform: "facebook", status: "connected" }];
const draftItem = (id, profile_id, extra = {}) => ({ kind: "post", id, content_hash: "h", profile_id, platform: "facebook", title: id, text: id, approval_url: `https://x.test/approve/${id}`, connected: true, editable: true, ...extra });
const access = { role: "owner", manage: true, approve: true, connectAi: true, commandCenter: true, workspaces: [] };

test("Approve all asks first, and says how many posts and brands", () => {
  const ask = (items) => /data-confirm="([^"]+)"><svg[^]*?Approve all/.exec(workspacePage({ tab: "queue", profiles: BRANDS, pendingItems: items, ownerSignedIn: true, access }))[1];
  assert.equal(ask([draftItem("p1", "a")]), "Publish 1 post to 1 brand?");
  assert.equal(ask([draftItem("p1", "a"), draftItem("p2", "b"), draftItem("p3", "b", { scheduled_at: soon(3) })]), "Publish 3 posts to 2 brands? Posts with a later time go out then.");
});

test("the Queue leads with drafts and leaves out brands with nothing scheduled", () => {
  const html = workspacePage({
    tab: "queue",
    profiles: BRANDS,
    pendingItems: [draftItem("p1", "b")],
    posts: [{ id: "s1", profile_id: "a", platform: "facebook", caption: "Later", status: "scheduled", scheduled_at: soon(5) }],
    ownerSignedIn: true,
    access,
  });
  assert.ok(html.indexOf('id="post-p1"') < html.indexOf("Already scheduled"));
  assert.doesNotMatch(html, /Nothing scheduled yet/);
  assert.match(html, /Approve &amp; publish<span class="sr-only"> to Borealis<\/span>/);
});

test("a post waiting for a busy network says when it is tried again", () => {
  const next_at = soon(1);
  const html = workspacePage({ tab: "queue", profiles: BRANDS, connections: LINKED, posts: [{ id: "s1", profile_id: "a", platform: "facebook", caption: "Hi", status: "scheduled", scheduled_at: soon(-1), publish_retry: { attempts: 1, next_at } }], ownerSignedIn: true, access });
  assert.match(html, new RegExp(`Facebook was busy\\. PostPath tries again at <time datetime="${next_at}"`));
  assert.doesNotMatch(html, /Sending now/);
});

test("Getting Started steps disappear once all three are done", () => {
  const page = (posts) => workspacePage({ tab: "start", profiles: [BRANDS[0]], connections: LINKED, posts, access });
  assert.match(page([{ id: "d", profile_id: "a", platform: "facebook", status: "draft" }]), /Step 3 of 3/);
  const done = page([{ id: "d", profile_id: "a", platform: "facebook", status: "published" }]);
  assert.doesNotMatch(done, /Step \d of 3|Setup progress/);
  assert.match(done, /<h1>You're all set<\/h1>/);
});

test("the workspace uses plain words for posting settings and setup", () => {
  for (const tab of ["start", "socials", "ai", "queue", "developer"]) {
    const html = workspacePage({ tab, profiles: BRANDS, connections: LINKED, ownerSignedIn: true, access });
    assert.doesNotMatch(html, /trust mode|raise trust|manual JSON|ask the operator|Save mapping|PostPath owner/i, tab);
  }
  const socials = workspacePage({ tab: "socials", profiles: BRANDS, connections: LINKED, access });
  assert.match(socials, /<span class="note">Posting<\/span>/);
  assert.match(socials, />Reconnect<span class="sr-only"> Facebook &amp; Instagram for Acme<\/span>/);
});
