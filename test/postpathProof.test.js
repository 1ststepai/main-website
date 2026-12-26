import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { POSTPATH_HOST_REWRITES, config } from "../middleware.js";
import { cardTitle, checkedAgo, ledgerRows, liveStatus, publishedMeta, withClientRef } from "../postpath/proof.js";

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

test("before the check loads, no page claims a result", async () => {
  const proof = await source("postpath/proof/index.html");
  const home = await source("postpath/index.html");
  for (const html of [proof, home]) {
    assert.match(html, /data-mcp-strip/);
    assert.match(html, /Real posts from our own account/);
    assert.doesNotMatch(html, /Verified live|Checked \d/);
  }
  assert.match(proof, /Live ledger unlocks automatically once 3\+ PostPath posts have completed the full AI-draft → 1-tap-approve → publish trail\./);
  assert.match(proof, /data-ledger-locked hidden/);
  assert.match(home, /data-ledger="preview" hidden/);
  assert.match(home, /ledger-cards/);
  assert.equal(cardTitle("Upload a short neighborhood espresso note for Saturday service founders", 60), "Upload a short neighborhood espresso note for Saturday…");
  assert.doesNotMatch(cardTitle("Upload a short neighborhood espresso note for Saturday service founders", 60), /founder|service f/);
  assert.equal(publishedMeta({ published_at: "2026-12-26T15:00:00.000Z" }).includes("1-tap approved"), true);
  assert.ok(home.indexOf("data-mcp-strip") > home.indexOf('id="try-demo"') && home.indexOf("data-mcp-strip") < home.indexOf('id="demo-video-stage"'));
});
