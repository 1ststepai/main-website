import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { POSTPATH_HOST_REWRITES, config } from "../middleware.js";
import {
  buildRecentlyShipped,
  buildRoadmapData,
  detectPasses,
  parseDecisionLog,
  resolveItemStatus,
  writeRoadmapArtifacts,
} from "../scripts/postpath-roadmap.mjs";

const source = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

test("roadmap status prefers overrideStatus, then public live markers", () => {
  assert.equal(resolveItemStatus({ id: "a", stage: "next", publicLive: true, detect: { file: "package.json" } }).status, "live");
  assert.equal(resolveItemStatus({ id: "b", stage: "next", publicLive: false, detect: { file: "package.json" } }).status, "next");
  assert.equal(resolveItemStatus({ id: "c", stage: "next", publicLive: true, detect: { file: "packages/social-mcp/src/missing-feature.js" } }).status, "next");
  assert.equal(resolveItemStatus({ id: "hub", stage: "next", publicLive: true, detect: { file: "packages/social-mcp/src/accountsHub.js" } }).status, "live");
  assert.equal(resolveItemStatus({ id: "d", stage: "live", publicLive: true, detect: { file: "missing-file.js" } }).status, "next");
  assert.equal(resolveItemStatus({ id: "e", stage: "next", overrideStatus: "live" }).status, "live");
  assert.equal(detectPasses({ file: "postpath/roadmap.json" }), true);
});

test("recently shipped keeps optional demo and update links only when present", () => {
  const rows = buildRecentlyShipped({
    decisionLog: [{ title: "Calendar shipped", summary: "A calendar landed.", date: "2026-12-25", pr: 162, room: 1, phase: "Room 1" }],
    gitEntries: [],
    annotations: [
      { matchPr: 162, demoUrl: "https://postpath.dev/assets/postpath/postpath-demo.mp4", updateUrl: "https://postpath.dev/proof" },
      { matchTitle: "No links", demoUrl: "javascript:alert(1)" },
    ],
  });
  assert.equal(rows[0].demoUrl, "https://postpath.dev/assets/postpath/postpath-demo.mp4");
  assert.equal(rows[0].updateUrl, "https://postpath.dev/proof");
  const bare = buildRecentlyShipped({
    decisionLog: [{ title: "No links", summary: "Plain.", date: "2026-12-24", pr: null, room: 1, phase: "Room 1" }],
    annotations: [{ matchTitle: "No links", demoUrl: "javascript:alert(1)" }],
  });
  assert.equal(bare[0].demoUrl, undefined);
  assert.equal(bare[0].updateUrl, undefined);
});

test("decision log parsing keeps PostPath titles, dates, and plain summaries", () => {
  const entries = parseDecisionLog(`## 2026-12-26: PostPath marketing copy names TikTok Drafts as live\n\n- **Decision:** TikTok Drafts to Inbox is live now.\n`);
  assert.equal(entries[0].date, "2026-12-26");
  assert.match(entries[0].summary, /TikTok Drafts to Inbox is live now/);
});

test("generated roadmap data stays honest and publishes the shared JSON", async () => {
  const data = writeRoadmapArtifacts();
  const disk = JSON.parse(await source("public/postpath/roadmap-data.json"));
  assert.equal(disk.lastUpdated, data.lastUpdated);
  assert.equal(disk.dataUrl, "https://postpath.dev/roadmap-data.json");
  const live = disk.items.filter((item) => item.stage === "live").map((item) => item.id);
  const next = disk.items.filter((item) => item.stage === "next").map((item) => item.id);
  assert.ok(live.includes("official-publishing"));
  assert.ok(live.includes("brand-memory"));
  assert.ok(live.includes("web-media-upload"));
  assert.ok(live.includes("accounts-hub"));
  assert.equal(live.includes("linkedin"), false);
  assert.equal(live.includes("tiktok-direct-post"), false);
  assert.equal(live.includes("pinterest"), false);
  assert.equal(next.includes("web-media-upload"), false);
  assert.equal(next.includes("accounts-hub"), false);
  assert.ok(disk.items.some((item) => item.id === "chatgpt-ads" && item.stage === "phase2" && item.room === 5));
  assert.ok(disk.recentlyShipped.length > 0);
  assert.ok(disk.recentlyShipped.every((entry) => entry.title && entry.summary && entry.date && "pr" in entry && entry.phase));
  const annotated = disk.recentlyShipped.find((entry) => entry.title === "TikTok Drafts to Inbox");
  assert.equal(annotated.updateUrl, "https://postpath.dev/guide");
  assert.equal(annotated.demoUrl, "https://postpath.dev/");
  assert.equal(disk.recentlyShipped.some((entry) => /roadmap\.json|build script/i.test(entry.summary)), false);
  const rebuilt = buildRoadmapData();
  assert.equal(rebuilt.items.find((item) => item.id === "web-media-upload").stage, "live");
});

test("/roadmap and /roadmap-data.json are served on every PostPath host", async () => {
  writeRoadmapArtifacts();
  const vercel = JSON.parse(await source("vercel.json"));
  for (const path of ["/roadmap", "/roadmap/"]) {
    assert.equal(POSTPATH_HOST_REWRITES[path], "/postpath/roadmap/index.html");
    assert.ok(config.matcher.includes(path));
    for (const host of ["postpath.dev", "www.postpath.dev", "postpath.1ststep.ai"]) {
      const rule = vercel.rewrites.find((item) => item.has?.[0]?.value === host && (item.source === path || item.source === "/:path*"));
      assert.equal(rule.destination, "/postpath/roadmap/index.html", `${host}${path} comes before the catch-all`);
    }
  }
  assert.equal(POSTPATH_HOST_REWRITES["/roadmap-data.json"], "/postpath/roadmap-data.json");
  assert.match(await source("public/postpath/sitemap.xml"), /https:\/\/postpath\.dev\/roadmap</);
  assert.match(await source("vite.config.js"), /postpathRoadmap: "postpath\/roadmap\/index\.html"/);
});

test("the roadmap page is visual, honest, and uses the shared footer pattern", async () => {
  writeRoadmapArtifacts();
  const html = await source("postpath/roadmap/index.html");
  const live = html.match(/<section class="roadmap-stage roadmap-stage-live"[\s\S]*?<\/section>/)?.[0] || "";
  const next = html.match(/<section class="roadmap-stage roadmap-stage-next"[\s\S]*?<\/section>/)?.[0] || "";
  assert.match(html, /PostPath is being built as an AI Brand Operating System/);
  assert.match(html, /PostPath is the posting desk for founders and small agencies running multiple brands/);
  assert.match(html, /PostPath keeps every brand in its own lane/);
  assert.doesNotMatch(html, /1stStep\.ai puts you on the PostPath|1stStep\.ai gets you in the door|1stStep\.ai gets you set up and puts you on the PostPath/);
  assert.match(html, /Shared Brand Memory \+ 1-Tap Human Approvals/);
  assert.match(html, /Room 1/);
  assert.match(html, /Lead Inbox/);
  assert.match(html, /SMS Automation/);
  assert.match(html, /Email Marketing/);
  assert.match(html, /Programmatic Ads/);
  assert.match(html, /Brand Command Center/);
  assert.match(html, /Northside Coffee · sample/);
  assert.match(html, />Approve</);
  assert.match(html, /Live Now/);
  assert.match(html, /Shipping Next &amp; In Review/);
  assert.match(html, /data-cta="Log in" data-placement="roadmap-nav">Log in</);
  assert.match(html, /Start free with Room 1/);
  assert.match(html, /Room 1 is live today/);
  assert.match(html, /roadmap-hero-preview/);
  assert.doesNotMatch(html, /See the live \/proof ledger|data-proof-link/);
  assert.match(html, /\$250 one-time/);
  assert.match(html, /© 2026 PostPath/);
  assert.match(html, /Google API Services User Data Policy/);
  assert.match(html, />Watch demo</);
  assert.match(html, />Product update</);
  assert.match(html, /Recently shipped/);
  assert.match(html, /Room 1 Live · Updated automatically from main/);
  assert.match(html, /data-filter="all"/);
  assert.match(html, /data-filter="live"/);
  assert.match(html, /data-filter="next"/);
  assert.match(html, /data-filter="phase2"/);
  assert.match(html, /data-filter="phase3"/);
  assert.match(html, /What this means for you/);
  assert.match(html, /id="room-preview"/);
  assert.match(html, /roadmap-flow-line is-live/);
  assert.match(html, /\/postpath\/roadmap\.css/);
  assert.match(html, /\/postpath\/roadmap\.js/);
  assert.match(html, /<nav class="links" aria-label="Primary">[\s\S]*data-roadmap-link[^>]*>Roadmap</);
  assert.match(live, /drag-and-drop and file-picker web media upload/);
  assert.doesNotMatch(next, /drag-and-drop and file-picker web media upload/);
  assert.match(html, /ChatGPT Ads/);
  assert.match(next, /In Review/);
  assert.doesNotMatch(html, /LinkedIn is live|Pinterest is live|Direct Post is live/);
  assert.match(await source("src/partials/postpath-site-footer.html"), /data-roadmap-link/);
  assert.match(await source("postpath/index.html"), /data-roadmap-link/);
  assert.match(await source("postpath/roadmap.css"), /prefers-reduced-motion: reduce/);
});

test("PostPath primary nav includes Roadmap on marketing pages", async () => {
  writeRoadmapArtifacts();
  const pages = [
    "postpath/index.html",
    "postpath/about/index.html",
    "postpath/guide/index.html",
    "postpath/pricing/index.html",
    "postpath/proof/index.html",
    "postpath/roadmap/index.html",
    "postpath/developers/index.html",
    "postpath/docs/index.html",
  ];
  for (const file of pages) {
    const html = await source(file);
    const nav = html.match(/<nav class="links" aria-label="Primary">[\s\S]*?<\/nav>/)?.[0] || "";
    assert.match(nav, /data-roadmap-link[^>]*>Roadmap</, file);
  }
  const home = await source("postpath/index.html");
  assert.match(home, /data-pricing-link>Pricing<\/a>\s*<a href="\/postpath\/roadmap\/" data-roadmap-link>Roadmap<\/a>\s*<a class="dev-link"/);
  assert.doesNotMatch(home, /data-proof-link/);
});

test("a temp detect file can promote Accounts Hub without editing the public page by hand", async () => {
  const dir = await mkdtemp(join(tmpdir(), "postpath-roadmap-"));
  await writeFile(join(dir, "roadmap.json"), "{}\n");
  assert.equal(detectPasses({ file: "nope.js" }, dir), false);
});
