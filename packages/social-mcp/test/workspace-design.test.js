import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { brandLogoPath, loadBrandLogo, monogramSvg } from "../src/brandLogo.js";
import { createDeskServer } from "../src/desk/server.js";
import { createEngine } from "../src/engine.js";
import { buildCalendarModel } from "../src/calendar.js";
import { calendarBody } from "../src/calendarPage.js";
import { approvalPage, beginnerGuidePage, workspacePage } from "../src/pages.js";
import { contentType, upcomingPosts } from "../src/postView.js";

const here = dirname(fileURLToPath(import.meta.url));
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const PUBLIC_LOGO = "https://93.184.216.34/logo.png";
const later = (hours) => new Date(Date.now() + hours * 3600_000).toISOString();
const acme = { id: "acme", name: "Acme Coffee" };

function workspace(tab, extra = {}) {
  const calendar =
    tab === "calendar"
      ? {
          body: calendarBody({
            model: buildCalendarModel({ profiles: [acme], posts: [], params: "month=2026-12", now: Date.parse("2026-12-25T15:00:00.000Z") }),
            profiles: [acme],
          }),
        }
      : null;
  return workspacePage({ tab, profiles: [acme], connections: [], userEmail: "ada@example.com", notifications: { email: "ada@example.com", prefs: { problems: true, daily_recap: true } }, trial: { plan: "free", max_brands: 1 }, calendar, ...extra });
}

test("every workspace screen works under the strict CSP", () => {
  const pages = ["start", "accounts", "socials", "ai", "queue", "calendar", "billing", "settings", "developer"].map((tab) => workspace(tab));
  pages.push(beginnerGuidePage({}));
  for (const html of pages) {
    assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)/);
    assert.doesNotMatch(html, /\son[a-z]+=/i);
    assert.doesNotMatch(html, /(?:src|href)="https?:\/\/[^"]+\.(?:css|js|woff2|png|svg)/);
  }
});

test("pages only load files from paths the production proxy lets through", async () => {
  // The proxy in front of mcp.postpath.dev answers 404 for any path it does not know, so new files belong in /assets/.
  const home = mkdtempSync(join(tmpdir(), "postpath-files-"));
  const env = { POSTPATH_NO_BROWSER: "1", SOCIAL_MCP_DESK_PORT: "0", SOCIAL_MCP_OAUTH_PORT: "0" };
  const engine = createEngine({ home, env });
  const desk = createDeskServer({ engine, env, port: 0 });
  try {
    await desk.start({ open: false });
    const files = new Set([...`${workspace("start")}${beginnerGuidePage({})}`.matchAll(/(?:href|src)="(\/[^"]+\.(?:css|js|svg|png|ico|woff2)[^"]*)"/g)].map((match) => match[1]));
    assert.ok([...files].some((file) => file.startsWith("/assets/workspace.css")));
    for (const file of files) {
      assert.match(file, /^\/(?:assets\/|workspace\.js)/);
      assert.equal((await fetch(`http://127.0.0.1:${desk.port}${file}`)).status, 200, file);
    }
  } finally {
    await desk.stop?.();
    rmSync(home, { recursive: true, force: true });
  }
});

test("email alerts are switches with the quiet defaults on", () => {
  const html = workspace("settings");
  assert.equal((html.match(/role="switch"/g) || []).length, 5);
  assert.match(html, /Share anonymized viral milestones on PostPath's live chart/);
  assert.doesNotMatch(html, /name="share_public_viral_stats"[^>]*checked/);
  assert.match(html, /name="problems" value="1" checked/);
  assert.match(html, /name="daily_recap" value="1" checked/);
  assert.doesNotMatch(html, /name="(?:approvals|published)" value="1" checked/);
});

test("Socials rows use the brand logo when a channel has no picture", () => {
  const html = workspacePage({
    tab: "socials",
    profiles: [{ id: "acme", name: "Acme Coffee", logo_path: "/brand-logo/acme?v=logo" }],
    connections: [{ profile_id: "acme", platform: "facebook", account_label: "Acme Page", status: "connected", avatar: "https://cdn.example.com/page.jpg" }],
    selectedBrandId: "acme",
  });
  assert.match(html, /src="\/brand-logo\/acme\?channel=facebook&amp;v=[^"]+"/);
  assert.match(html, /data-avatar-fallback="\/brand-logo\/acme\?v=logo"/);
  assert.match(html, /src="\/brand-logo\/acme\?v=logo"/);
  assert.doesNotMatch(html, /https:\/\/cdn\.example\.com/);
  assert.doesNotMatch(html, /\son[a-z]+=/i);
});

test("only the live networks have connect cards", () => {
  const html = workspace("socials");
  assert.deepEqual([...new Set([...html.matchAll(/\/assets\/brands\/([a-z]+)\.svg/g)].map((match) => match[1]))].sort(), ["facebook", "instagram", "youtube"]);
});

test("empty queue has its own message", () => {
  assert.match(workspace("queue"), /All caught up/);
});

test("content type follows the media, the platform, and an explicit type", () => {
  const label = (post) => contentType(post).label;
  assert.equal(label({ platform: "facebook" }), "Text post");
  assert.equal(label({ platform: "facebook", media: ["a"], media_content_type: "image/png" }), "Photo");
  assert.equal(label({ platform: "instagram", media_url: "https://cdn.example.com/reel.mp4" }), "Video / Reel");
  assert.equal(label({ platform: "instagram", media: ["a", "b"], media_content_type: "image/png" }), "Carousel");
  assert.equal(label({ platform: "youtube", title: "Quick tip #Shorts", media: ["a"] }), "YouTube Short");
  assert.equal(label({ platform: "youtube", type: "short", media: ["a"] }), "YouTube Short");
  assert.equal(label({ platform: "youtube", title: "Full class", media: ["a"] }), "YouTube video");
  assert.equal(label({ platform: "instagram", media_url: "https://cdn.example.com/asset/42" }), "Photo or video");
});

test("upcoming posts are only approved, real, future posts, soonest first", () => {
  const row = (id, extra) => ({ id, profile_id: "acme", platform: "facebook", status: "scheduled", scheduled_at: later(5), ...extra });
  const posts = [
    row("late", { scheduled_at: later(9) }),
    row("soon"),
    row("waiting"),
    row("practice", { sample_only: true }),
    row("past", { scheduled_at: later(-1) }),
    row("other", { profile_id: "harbor" }),
    row("draft", { status: "draft" }),
  ];
  assert.deepEqual(upcomingPosts({ posts, pendingItems: [{ id: "waiting" }], profileId: "acme" }).map((post) => post.id), ["soon", "late"]);
});

test("queue cards show the brand logo, content type, exact time, and what is already scheduled", () => {
  const at = "2099-12-25T09:00:00.000Z";
  const html = workspacePage({
    tab: "queue",
    ownerSignedIn: true,
    profiles: [{ ...acme, logo_path: "/brand-logo/acme?v=1" }],
    pendingItems: [{ kind: "post", id: "p1", content_hash: "h", profile_id: "acme", platform: "instagram", text: "Hi", content_type: { id: "carousel", label: "Carousel" }, scheduled_at: at, connected: true, publishing_on: true, approval_url: "/approve/x" }],
    posts: [{ id: "p2", profile_id: "acme", platform: "facebook", status: "scheduled", caption: "Next", scheduled_at: at }],
  });
  const card = html.slice(html.indexOf('class="queue-card'));
  assert.match(card, /<img src="\/brand-logo\/acme\?v=1" alt=""[^>]*>/);
  assert.match(card, /Carousel<\/span>/);
  assert.match(card, /Scheduled: <time datetime="2099-12-25T09:00:00\.000Z" data-local-time>Fri, Dec 25, 2099 · 9:00 AM UTC<\/time>/);
  assert.match(html, /1 already scheduled<\/strong><span class="note">1 × Text post/);
});

test("posts on hold are called out instead of reading as nothing scheduled", () => {
  const posts = [{ id: "p1", profile_id: "acme", platform: "facebook", status: "on_hold", caption: "Hi", scheduled_at: later(5) }];
  for (const tab of ["queue", "socials"]) {
    const html = workspace(tab, { posts });
    assert.match(html, /1 scheduled post is on hold\. Reconnect the account in Accounts to send it\./);
    assert.doesNotMatch(html, /Nothing scheduled yet/);
  }
});

test("the review page is about one post and says each thing once", () => {
  const html = approvalPage({
    post: { id: "p1", profile_id: "acme", platform: "instagram" },
    item: { id: "p1", platform: "instagram", text: "Hello", account_label: "@acmecoffee", connected: true, publishing_on: true, sample_only: true, content_type: { id: "photo", label: "Photo" } },
    profiles: [acme, { id: "harbor", name: "Harbor Fitness" }],
    token: "tok",
    ownerSignedIn: true,
  });
  const count = (text) => html.split(text).length - 1;
  assert.equal(count("Back to Queue"), 1);
  assert.equal(count("@acmecoffee"), 1);
  assert.equal(count("Practice post"), 1);
  assert.equal(count("Publishes right after you tap Approve"), 0, "a practice post never claims it will publish");
  assert.doesNotMatch(html, /Harbor Fitness|\/owner\/trust|Auto-post/);
});

test("brand logo prefers the owner's link, then a connected avatar", () => {
  const rows = [
    { profile_id: "acme", platform: "youtube", avatar: "https://yt.example/a.png" },
    { profile_id: "acme", platform: "facebook", avatar: "https://fb.example/a.png" },
    { profile_id: "harbor", platform: "facebook", avatar: "https://fb.example/h.png" },
  ];
  assert.equal(brandLogoPath(acme, []), "");
  assert.equal(brandLogoPath(acme, [{ profile_id: "acme", platform: "facebook", avatar: "javascript:alert(1)" }]), "");
  const avatar = brandLogoPath(acme, rows);
  assert.equal(avatar, brandLogoPath(acme, [rows[1]]));
  assert.notEqual(brandLogoPath({ ...acme, logo_url: PUBLIC_LOGO }, rows), avatar);
});

test("brand logo is fetched once, kept on disk, and must be a public raster image", async () => {
  const mediaDir = mkdtempSync(join(tmpdir(), "postpath-logo-"));
  let calls = 0;
  const serve = (bytes) => async () => {
    calls += 1;
    return { ok: true, status: 200, headers: new Headers(), arrayBuffer: async () => bytes };
  };
  const load = (logo_url, fetchImpl) => loadBrandLogo({ mediaDir, profile: { ...acme, logo_url }, connections: [], fetchImpl });
  try {
    const both = await Promise.all([load(PUBLIC_LOGO, serve(PNG)), load(PUBLIC_LOGO, serve(PNG))]);
    assert.equal(both[0].mime, "image/png");
    assert.equal(calls, 1);
    assert.deepEqual((await load(PUBLIC_LOGO, serve(PNG))).bytes, PNG);
    assert.equal(calls, 1);

    assert.equal(await load("https://93.184.216.34/logo.svg", serve(Buffer.from("<svg onload=alert(1)>"))), null);
    calls = 0;
    assert.equal(await load("https://127.0.0.1/logo.png", serve(PNG)), null);
    assert.equal(await load("https://169.254.169.254/logo.png", serve(PNG)), null);
    assert.equal(calls, 0, "private hosts are never requested");
  } finally {
    rmSync(mediaDir, { recursive: true, force: true });
  }
  assert.doesNotMatch(monogramSvg({ id: "x", name: "<script>" }), /<script|><</);
});

test("brand logo form saves https links, survives a rename, and rejects private links", async () => {
  const home = mkdtempSync(join(tmpdir(), "postpath-brandlogo-"));
  const env = { POSTPATH_NO_BROWSER: "1", SOCIAL_MCP_DESK_PORT: "0", SOCIAL_MCP_OAUTH_PORT: "0" };
  const fetchImpl = async () => ({ ok: true, status: 200, headers: new Headers(), arrayBuffer: async () => PNG });
  const engine = createEngine({ home, env, fetchImpl });
  const desk = createDeskServer({ engine, env, port: 0, fetchImpl });
  let base = "";
  const save = (logo_url) =>
    fetch(`${base}/workspace/brand/logo`, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ profile_id: "acme", logo_url }) });
  try {
    await desk.start({ open: false });
    base = `http://127.0.0.1:${desk.port}`;
    await engine.upsertProfile({ id: "acme", name: "Acme Coffee" });

    assert.equal((await save("http://93.184.216.34/logo.png")).status, 400);
    assert.equal((await save("https://localhost/logo.png")).status, 400);
    assert.equal(engine.store.getProfile("acme").logo_url, undefined);

    assert.equal((await save(PUBLIC_LOGO)).status, 303);
    await engine.upsertProfile({ id: "acme", name: "Acme Roasters" });
    assert.equal(engine.store.getProfile("acme").logo_url, PUBLIC_LOGO);

    const page = await fetch(`${base}/?tab=socials&brand=acme`).then((res) => res.text());
    const src = /src="(\/brand-logo\/acme[^"]+)"/.exec(page)[1];
    const image = await fetch(`${base}${src}`);
    assert.equal(image.headers.get("content-type"), "image/png");
    assert.match(image.headers.get("content-security-policy"), /sandbox/);
    assert.equal((await fetch(`${base}/brand-logo/nobody`)).status, 404);

    assert.equal((await save("")).status, 303);
    assert.equal(engine.store.getProfile("acme").logo_url, undefined);
  } finally {
    await desk.stop?.();
    rmSync(home, { recursive: true, force: true });
  }
});

test("desktop account dropdown stays anchored and the theme switcher keeps three equal columns", () => {
  const css = readFileSync(join(here, "../src/desk/public/assets/workspace.css"), "utf8");
  assert.match(css, /\.account-anchor \{ position: relative;/);
  assert.match(css, /\.account-anchor \.pop,\s*\.me \.pop \{\s*width: 288px;\s*min-width: 280px;/);
  assert.match(css, /\.pop\.right \{ left: auto; right: 0; \}/);
  assert.match(css, /\.pop \{\s*position: absolute;\s*top: calc\(100% \+ 8px\);/);
  assert.match(css, /\.pop \.theme-toggle \{\s*display: grid;\s*grid-template-columns: repeat\(3, minmax\(0, 1fr\)\);/);
  assert.match(css, /\.top \{ display: flex; align-items: center; flex-wrap: nowrap;/);
  assert.match(css, /@media \(max-width: 767px\) \{[\s\S]*\.phone-nav \{/);
});

test("mobile brand switcher popover matches the trigger and stacks above page cards", () => {
  const css = readFileSync(join(here, "../src/desk/public/assets/workspace.css"), "utf8");
  assert.match(css, /\.phone-brand \{ display: block; position: relative; z-index: 36;/);
  assert.match(css, /\.phone-brand \.pop \{[\s\S]*width: 100%;[\s\S]*max-width: none;/);
  assert.match(css, /html\.menu-open::before \{[\s\S]*position: fixed;/);
  const html = workspacePage({
    tab: "queue",
    profiles: [
      { id: "acme", name: "Acme Coffee" },
      { id: "north", name: "Northside" },
    ],
    pendingItems: [],
  });
  assert.match(html, /<\/header><div class="phone-brand phone-only">/);
  assert.match(html, /Brand: All brands\. Switch brand/);
  assert.match(html, /href="\/owner"[^>]*>[\s\S]*All brands/);
  assert.match(html, /href="\/owner\?brand=north"/);
  assert.match(css, /\.page-head\.reveal \{ animation: none; \}/);
  assert.match(css, /#approve-all \{[\s\S]*grid-template-columns: minmax\(0, 1fr\);/);
  assert.match(css, /\.phone-brand \.switcher \{ display: block;/);
  assert.match(css, /\.phone-brand \.pop a, \.phone-brand \.pop button \{[\s\S]*min-height: 48px;/);
});

test("a brand-filtered approval queue names that brand and hides the every-brand note", () => {
  const html = workspacePage({
    tab: "queue",
    selectedBrandId: "north",
    profiles: [
      { id: "acme", name: "Acme Coffee" },
      { id: "north", name: "Northside" },
    ],
    pendingItems: [
      { kind: "post", id: "p1", content_hash: "h1", profile_id: "acme", platform: "facebook", text: "Acme draft", approval_url: "/approve/a" },
      { kind: "post", id: "p2", content_hash: "h2", profile_id: "north", platform: "facebook", text: "North draft", approval_url: "/approve/n" },
    ],
  });
  assert.match(html, /Brand: Northside\. Switch brand/);
  assert.match(html, /Showing drafts for Northside/);
  assert.doesNotMatch(html, /Showing drafts for every brand/);
  assert.match(html, /North draft/);
  assert.doesNotMatch(html, /Acme draft/);
});

test("queue videos play inline and the phone queue keeps thumb-sized approval controls", () => {
  const html = workspacePage({
    tab: "queue",
    ownerSignedIn: true,
    pendingItems: [
      {
        kind: "post",
        id: "p-video",
        profile_id: "acme",
        platform: "facebook",
        text: "A long caption that should stay readable on a phone while the owner reviews the draft before it goes out.",
        approval_url: "https://mcp.postpath.test/approve/tok",
        connected: true,
        publishing_on: true,
        editable: true,
        quality_score: { total: 81, bracket: "amber" },
        previews: [{ url: "/media/assets/clip", type: "video" }],
      },
    ],
    profiles: [{ id: "acme", name: "Acme Coffee" }],
  });
  assert.match(html, /<video src="\/media\/assets\/clip" controls playsinline webkit-playsinline preload="metadata"><\/video>/);
  assert.match(html, /data-caption-toggle/);
  assert.match(html, /class="score-pill"/);
  assert.match(html, /Approve all &amp; publish · <span data-approve-count>1<\/span>/);
  const css = readFileSync(join(here, "../src/desk/public/assets/workspace.css"), "utf8");
  assert.match(css, /\.caption-wrap:not\(\.is-expanded\) \.caption \{[\s\S]*-webkit-line-clamp: 4;/);
  assert.match(css, /#approve-all \{[\s\S]*position: sticky;/);
});

test("Command Center platform cards keep words intact and use a spacious grid", () => {
  const css = readFileSync(join(here, "../src/desk/public/assets/workspace.css"), "utf8");
  assert.match(css, /\.net-strip \{ display: grid; grid-template-columns: repeat\(3, minmax\(0, 1fr\)\)/);
  assert.match(css, /@media \(max-width: 980px\) \{[\s\S]*\.net-strip \{ grid-template-columns: repeat\(2, minmax\(0, 1fr\)\); \}/);
  assert.match(css, /\.net-card dt, \.net-card dd, \.net-card \.none, \.net-card \.note, \.net-card small, \.net-card \.big-figure, \.by-channel span \{ word-break: normal; overflow-wrap: normal; \}/);
  assert.doesNotMatch(css, /\.net-card dd \{[^}]*overflow-wrap:\s*anywhere/);
});

test("the workspace and the marketing site ship the same logo", () => {
  const read = (path) => readFileSync(join(here, path));
  for (const name of ["postpath-mark.svg", "postpath-favicon.svg", "postpath-touch-180.png"]) {
    assert.deepEqual(read(`../src/desk/public/assets/${name}`), read(`../../../public/assets/postpath/${name}`), name);
  }
});
