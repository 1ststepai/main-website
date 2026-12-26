import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { applyHelpHtml, loadHelpKnowledgeBase, renderHelpArticles } from "../scripts/postpath-help.mjs";
import { POSTPATH_HOST_REWRITES, config } from "../middleware.js";

const root = new URL("../", import.meta.url);
const source = (path) => readFile(new URL(path, root), "utf8");

const REQUIRED_IDS = [
  "first-brand",
  "brand-memory",
  "connect-ai",
  "built-in-credits",
  "connect-instagram",
  "connect-facebook",
  "connect-youtube",
  "tiktok-availability",
  "linkedin-availability",
  "pinterest-availability",
  "one-tap-approve",
  "quality-score",
  "reject-draft",
  "client-approval-links",
  "brand-timezone",
  "platform-spacing",
  "handling-bursts",
  "csv-evergreen",
  "instagram-missing-media",
  "reconnect-oauth",
  "delivery-uncertain",
  "tiktok-awaiting-approval",
  "plans-and-credits",
  "credit-topups",
  "byok-advanced",
  "platform-formatting-specs",
];

test("PostPath help knowledge base is structured for the Help Center and a later support chatbot", async () => {
  const kb = loadHelpKnowledgeBase();
  assert.equal(kb.canonical, "https://postpath.dev/help");
  assert.ok(Array.isArray(kb.categories) && kb.categories.length >= 6);
  assert.ok(Array.isArray(kb.articles) && kb.articles.length >= REQUIRED_IDS.length);
  const ids = kb.articles.map((article) => article.id);
  assert.deepEqual(ids, [...new Set(ids)]);
  for (const id of REQUIRED_IDS) assert.ok(ids.includes(id), id);
  for (const article of kb.articles) {
    for (const field of ["id", "category", "title", "keywords", "summary", "answer"]) {
      assert.ok(article[field], `${article.id} missing ${field}`);
    }
    assert.ok(Array.isArray(article.keywords) && article.keywords.length > 0, article.id);
    assert.ok(kb.categories.some((category) => category.id === article.category), article.id);
  }
  const specs = kb.articles.find((article) => article.id === "platform-formatting-specs");
  for (const network of ["Instagram", "Facebook", "LinkedIn", "YouTube", "TikTok", "Pinterest"]) {
    assert.match(specs.answer, new RegExp(network));
  }
  const blob = JSON.stringify(kb);
  assert.match(blob, /TikTok Drafts to Inbox is live now/);
  assert.match(blob, /Public Direct Post is waiting on TikTok/);
  assert.match(blob, /LinkedIn is coming soon/);
  assert.match(blob, /Company Pages are in review/);
  assert.match(blob, /Pinterest is coming soon, waiting on Pinterest Trial Access approval/);
  assert.match(blob, /CSV import and the Evergreen Vault are shipping next/);
  assert.doesNotMatch(blob, /by 1stStep\.ai|1stStep\.ai puts you on the PostPath|LinkedIn is live|Pinterest is live|Direct Post is live/);
});

test("PostPath Help Center page renders searchable articles, hash anchors, and FAQ schema", async () => {
  const html = applyHelpHtml(await source("postpath/help/index.html"));
  const description = html.match(/<meta name="description" content="([^"]+)"/)?.[1] || "";
  assert.equal(description.length >= 140 && description.length <= 155, true, `description is ${description.length} chars`);
  assert.match(html, /rel="canonical" href="https:\/\/postpath\.dev\/help"/);
  assert.match(html, /id="help-query"/);
  assert.match(html, /data-help-article/);
  assert.match(html, /id="connect-instagram"/);
  assert.match(html, /id="platform-formatting-specs"/);
  assert.match(html, /id="delivery-uncertain"/);
  assert.match(html, /"@type":"FAQPage"/);
  assert.match(html, /"@type":"WebPage"/);
  assert.match(html, /<!--postpath:site-footer-->/);
  assert.match(await source("src/partials/postpath-site-footer.html"), /Pancis Financial Consulting LLC d\/b\/a PostPath/);
  assert.doesNotMatch(html, /by 1stStep\.ai|1stStep\.ai puts you on the PostPath/);
  assert.match(html, /src="\/postpath\/help\.js"/);
  const rendered = renderHelpArticles(loadHelpKnowledgeBase());
  assert.match(rendered, /data-search="/);
  assert.match(await source("src/partials/postpath-site-footer.html"), /data-help-link/);
  assert.match(await source("postpath/guide/index.html"), /data-help-link/);
  assert.match(await source("public/postpath/sitemap.xml"), /https:\/\/postpath\.dev\/help</);
});

test("PostPath /help is rewritten on every PostPath host", async () => {
  assert.equal(POSTPATH_HOST_REWRITES["/help"], "/postpath/help/index.html");
  assert.equal(POSTPATH_HOST_REWRITES["/help/"], "/postpath/help/index.html");
  assert.equal(POSTPATH_HOST_REWRITES["/help-articles.json"], "/postpath/help-articles.json");
  for (const path of ["/help", "/help/", "/help-articles.json"]) {
    assert.ok(config.matcher.includes(path), path);
  }
  const vercel = JSON.parse(await source("vercel.json"));
  for (const host of ["postpath.dev", "www.postpath.dev", "postpath.1ststep.ai"]) {
    assert.ok(
      vercel.rewrites.some((row) => row.source === "/help" && row.has?.[0]?.value === host && row.destination === "/postpath/help/index.html"),
      `${host} /help`,
    );
  }
  assert.ok(vercel.rewrites.some((row) => row.source === "/postpath/help/" && row.destination === "/postpath/help/index.html"));
});
