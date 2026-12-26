import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { POSTPATH_HOST_REWRITES, config } from "../middleware.js";
import { activityStatus, checkedAgo, ledgerRows, liveStatus, relativeTime, scoreTone, shortTitle, statusBarText, wholeWord, withClientRef } from "../postpath/proof.js";

const source = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const NOW = Date.parse("2026-12-25T12:00:00Z");
const ago = (minutes) => new Date(NOW - minutes * 60_000).toISOString();
const row = { platform: "facebook", published_url: "https://www.facebook.com/p/1", drafted_at: ago(9), approved_at: ago(8), published_at: ago(7) };

test("the strip says verified only for a passed check with a real time", () => {
  assert.equal(liveStatus({ healthy: true, lastCheckedAt: ago(4) }, NOW), "— Verified live · Checked 4m ago");
  assert.equal(checkedAgo(ago(0), NOW), "Checked just now");
  assert.equal(checkedAgo(ago(125), NOW), "Checked 2h ago");
  for (const status of [undefined, null, {}, { healthy: false, lastCheckedAt: ago(1) }, { healthy: "yes", lastCheckedAt: ago(1) }, { healthy: true }]) assert.equal(liveStatus(status, NOW), "");
});

test("the ledger shows no rows below the threshold", () => {
  assert.deepEqual(ledgerRows(undefined), []);
  assert.deepEqual(ledgerRows({ eligible: false, threshold: 3, posts: [row, row] }), []);
  assert.deepEqual(ledgerRows({ eligible: true, threshold: 3, posts: [row, row, { ...row, published_url: "javascript:alert(1)" }] }), []);
  assert.equal(ledgerRows({ eligible: true, threshold: 3, posts: Array(5).fill(row) }, 3).length, 3);
  assert.equal(ledgerRows({ eligible: true, threshold: 3, posts: Array(5).fill(row) }).length, 5);
});

test("only visitors from the client approval card carry its tag into the app", () => {
  const href = "https://mcp.postpath.dev/workspace?plan=growth";
  assert.equal(withClientRef(href, { utm_source: "client_approve", utm_medium: "product_loop" }), `${href}&utm_source=client_approve&utm_medium=product_loop`);
  assert.equal(withClientRef(href, { utm_source: "x", utm_medium: "product_loop" }), href);
  assert.equal(withClientRef(href, undefined), href);
});

test("/proof is served on every PostPath host and may read the live check", async () => {
  const vercel = JSON.parse(await source("vercel.json"));
  for (const path of ["/proof", "/proof/"]) {
    assert.equal(POSTPATH_HOST_REWRITES[path], "/postpath/proof/index.html");
    assert.ok(config.matcher.includes(path));
    for (const host of ["postpath.dev", "www.postpath.dev", "postpath.1ststep.ai"]) {
      const rule = vercel.rewrites.find((item) => item.has?.[0]?.value === host && (item.source === path || item.source === "/:path*"));
      assert.equal(rule.destination, "/postpath/proof/index.html", `${host}${path} comes before the catch-all`);
    }
  }
  const csp = vercel.headers[0].headers.find((header) => header.key === "Content-Security-Policy").value;
  assert.match(csp, /connect-src [^;]*https:\/\/mcp\.postpath\.dev/);
  assert.match(await source("public/postpath/sitemap.xml"), /https:\/\/postpath\.dev\/proof</);
  assert.match(await source("vite.config.js"), /postpathProof: "postpath\/proof\/index\.html"/);
});

test("short titles and ledger copy stay on whole words", () => {
  assert.equal(wholeWord("Upload a photograph from the new studio tonight please", 32), "Upload a photograph from the new");
  assert.equal(shortTitle({ title: "Just shipped in PostPath Room 1: Video Cover Studio" }), "Just shipped in PostPath Room 1:");
  assert.equal(statusBarText([row, { ...row, platform: "instagram" }, row], { healthy: true, lastCheckedAt: ago(4) }, NOW), "3 recent posts · 2 platforms · Server check passed, 4m ago");
  assert.equal(statusBarText([{ ...row, quality_score: 91 }, { ...row, platform: "instagram", quality_score: 91 }, { ...row, quality_score: 91 }], { healthy: true, lastCheckedAt: ago(4) }, NOW, 91), "3 recent posts · 2 platforms · Avg score 91/100 · Server check passed, 4m ago");
  assert.equal(scoreTone(91), "high");
  assert.equal(scoreTone(80), "mid");
});

test("live activity copy stays short and relative", () => {
  assert.equal(activityStatus({ platform: "instagram" }), "Instagram · Published via PostPath");
  assert.equal(relativeTime(ago(120), NOW), "2h ago");
  assert.equal(relativeTime(ago(30), NOW), "30m ago");
});

test("before the check loads, no page claims a result", async () => {
  const proof = await source("postpath/proof/index.html");
  const home = await source("postpath/index.html");
  for (const html of [proof, home]) {
    assert.match(html, /data-mcp-strip/);
    assert.doesNotMatch(html, /Verified live|Checked \d|Server check passed|0 recent posts/);
  }
  assert.match(home, /Live Activity/);
  assert.match(home, /data-live-activity hidden/);
  assert.doesNotMatch(home, /Run on PostPath|View all posts →|data-proof-link|Dogfooded on our own account/);
  assert.match(proof, /See PostPath working\./);
  assert.doesNotMatch(proof, /data-ledger|proof-grid|Customer posts never appear here/);
  assert.ok(home.indexOf("data-mcp-strip") > home.indexOf('id="try-demo"') && home.indexOf("data-mcp-strip") < home.indexOf('id="demo-video-stage"'));
});
