import test from "node:test";
import assert from "node:assert/strict";
import { readFile, access } from "node:fs/promises";
import { constants } from "node:fs";

const root = new URL("../", import.meta.url);
const source = (path) => readFile(new URL(path, root), "utf8");
const exists = async (path) => {
  try {
    await access(new URL(path, root), constants.F_OK);
    return true;
  } catch {
    return false;
  }
};

test("PostPath marketing page carries product identity and conversion hooks", async () => {
  const html = await source("postpath/index.html");
  assert.match(html, /rel="canonical" href="https:\/\/postpath\.1ststep\.ai\/"/);
  assert.match(html, /PostPath/);
  assert.match(html, /1stStep\.ai/);
  assert.match(html, /Don’t get banned running browser bots on your socials/);
  assert.match(html, /Connect PostPath via MCP to any AI/);
  assert.match(html, /Grok Bot, Claude, ChatGPT, Gemini, or Muse/);
  assert.match(html, /Connect via MCP/);
  assert.match(html, /https:\/\/www\.1ststep\.ai\/book\//);
  assert.match(html, /id="features"/);
  assert.match(html, /id="compare"/);
  assert.match(html, /id="how"/);
  assert.match(html, /id="roadmap"/);
  assert.match(html, /id="faq"/);
  assert.match(html, /PostPath vs\. Traditional Social Schedulers/);
  assert.doesNotMatch(html, new RegExp(["metri", "cool"].join(""), "i"));
  assert.match(html, /Roadmap — Coming Soon/);
  assert.match(html, /Illustrative/);
  assert.match(html, /mailto:evan@1ststep\.ai/);
  assert.match(html, /assets\/postpath\/postpath-mark-3d\.png|assets\/postpath\/postpath-mark\.svg/);
  assert.match(html, /SoftwareApplication/);
  assert.match(html, /FAQPage/);
  assert.doesNotMatch(html, /epancis12@gmail\.com/);
  assert.doesNotMatch(html, /guaranteed revenue|fake review|#1 social tool/i);
  assert.doesNotMatch(html, /#D4FF3A|#d4ff3a/);
});

test("PostPath landing keeps the product palette", async () => {
  const css = await source("postpath/postpath.css");
  const js = await source("postpath/postpath.js");
  assert.match(css, /#0B1020/);
  assert.match(css, /#3B82F6/);
  assert.match(css, /#8B5CF6/);
  assert.doesNotMatch(css, /#D4FF3A|#d4ff3a/);
  const banned = new RegExp(["metri", "cool"].join(""), "i");
  assert.doesNotMatch(css, banned);
  assert.doesNotMatch(js, banned);
});

test("PostPath logo assets exist", async () => {
  assert.equal(await exists("public/assets/postpath/postpath-mark.svg"), true);
  assert.equal(await exists("public/assets/postpath/postpath-mark-on-dark.svg"), true);
  assert.equal(await exists("public/assets/postpath/postpath-lockup.svg"), true);
  assert.equal(await exists("public/assets/postpath/postpath-mark-3d.png"), true);
  assert.equal(await exists("public/assets/postpath/postpath-hero-banner.png"), true);
  assert.equal(await exists("public/assets/postpath/postpath-brand-board.png"), true);
  const mark = await source("public/assets/postpath/postpath-mark.svg");
  assert.match(mark, /#3b82f6|#8b5cf6/i);
  assert.match(mark, /PostPath/);
});

test("Vercel maps postpath host and www path", async () => {
  const vercel = JSON.parse(await source("vercel.json"));
  const rewrites = vercel.rewrites.map((row) => JSON.stringify(row));
  const redirects = (vercel.redirects || []).map((row) => JSON.stringify(row));
  assert.ok(
    redirects.some((row) => row.includes("postpath.1ststep.ai") && row.includes("/postpath/")),
    "host root should redirect to /postpath/ before filesystem index.html",
  );
  assert.ok(rewrites.some((row) => row.includes("postpath.1ststep.ai") && row.includes("/postpath")));
  assert.ok(rewrites.some((row) => row.includes('"/postpath/"')));
});
