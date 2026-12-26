import test from "node:test";
import assert from "node:assert/strict";
import { readFile, access } from "node:fs/promises";
import { constants } from "node:fs";
import { postpathAdminNotFound, postpathRewriteDestination } from "../middleware.js";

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

function pngSize(buffer) {
  assert.equal(buffer.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

test("homepage title, description, social links, and sameAs match the Dec 19 audit", async () => {
  const html = await source("index.html");
  const title = html.match(/<title>([^<]+)<\/title>/)?.[1].replaceAll("&amp;", "&");
  const description = html.match(/<meta name="description" content="([^"]+)"/)?.[1];
  assert.ok(title);
  assert.ok(description);
  assert.equal(title, "Websites, Automation & Apps for Small Business | 1ststep.ai");
  assert.ok(title.length <= 60, `title is ${title.length} chars`);
  assert.ok(description.length >= 145 && description.length <= 160, `description is ${description.length} chars`);
  assert.match(html, /aria-label="1stStep.ai social profiles"/);
  for (const href of [
    "https://github.com/1ststepai",
    "https://www.linkedin.com/company/1ststep-ai/",
    "https://www.instagram.com/1ststepdotai/",
    "https://x.com/1ststepai",
    "https://www.youtube.com/@1ststepdotai",
    "https://www.facebook.com/472124739310907",
  ]) {
    assert.match(html, new RegExp(`href="${href.replaceAll("/", "\\/")}"`));
  }
  const jsonLd = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  const org = jsonLd["@graph"].find((item) => item["@type"] === "Organization");
  for (const href of [
    "https://github.com/1ststepai",
    "https://www.linkedin.com/company/1ststep-ai/",
    "https://www.instagram.com/1ststepdotai/",
    "https://x.com/1ststepai",
    "https://www.youtube.com/@1ststepdotai",
    "https://www.facebook.com/472124739310907",
  ]) {
    assert.ok(org.sameAs.includes(href), href);
  }
  assert.doesNotMatch(html, /skillsprout\.1ststep\.ai/);
  assert.match(html, /https:\/\/skillsproutworksheets\.com\//);
  assert.doesNotMatch(html, /#D4FF3A|#d4ff3a/);
});

test("SkillSprout, llms.txt, and llms-full.txt use the current public URLs", async () => {
  const work = await source("work/index.html");
  const llms = await source("public/llms.txt");
  const llmsFull = await source("public/llms-full.txt");
  assert.match(work, /https:\/\/skillsproutworksheets\.com\//);
  assert.doesNotMatch(work, /skillsprout\.1ststep\.ai/);
  assert.match(llms, /X: https:\/\/x\.com\/1ststepai/);
  assert.match(llms, /https:\/\/skillsproutworksheets\.com\//);
  assert.doesNotMatch(llms, /skillsprout\.1ststep\.ai/);
  assert.match(llmsFull, /X: https:\/\/x\.com\/1ststepai/);
  assert.match(llmsFull, /https:\/\/www\.1ststep\.ai\/llms\.txt/);
  assert.equal(await exists("public/llms-full.txt"), true);
});

test("PostPath landing has one h1, indexable robots, schema, and a 1200x630 OG image", async () => {
  const html = await source("postpath/index.html");
  const docs = await source("postpath/docs/index.html");
  const developers = await source("postpath/developers/index.html");
  assert.equal((html.match(/<h1[\s>]/g) || []).length, 1);
  assert.equal((docs.match(/<h1[\s>]/g) || []).length, 1);
  assert.equal((developers.match(/<h1[\s>]/g) || []).length, 1);
  assert.match(docs, /<h2>PostPath machine-readable setup<\/h2>/);
  assert.match(html, /<meta name="robots" content="index, follow" \/>/);
  assert.match(html, /"@type":"Organization"/);
  assert.match(html, /"@type":"WebSite"/);
  assert.match(html, /https:\/\/www\.facebook\.com\/profile\.php\?id=61597651775266/);
  assert.match(html, /property="og:image" content="https:\/\/postpath\.dev\/assets\/postpath\/postpath-og-1200x630\.png"/);
  assert.match(html, /property="og:image:width" content="1200"/);
  assert.match(html, /property="og:image:height" content="630"/);
  assert.match(html, /name="twitter:image" content="https:\/\/postpath\.dev\/assets\/postpath\/postpath-og-1200x630\.png"/);
  const image = await readFile(new URL("public/assets/postpath/postpath-og-1200x630.png", root));
  assert.deepEqual(pngSize(image), { width: 1200, height: 630 });
});

test("PostPath discovery files stay on postpath.dev and host rewrites beat the 1stStep files", async () => {
  const sitemap = await source("public/postpath/sitemap.xml");
  const robots = await source("public/postpath/robots.txt");
  const llms = await source("public/postpath/llms.txt");
  assert.match(sitemap, /https:\/\/postpath\.dev\//);
  assert.doesNotMatch(sitemap, /1ststep\.ai/);
  assert.match(robots, /Sitemap: https:\/\/postpath\.dev\/sitemap\.xml/);
  for (const agent of ["GPTBot", "ClaudeBot", "PerplexityBot", "OAI-SearchBot", "Google-Extended", "Applebot-Extended"]) {
    assert.match(robots, new RegExp(`User-agent: ${agent}`));
  }
  assert.match(llms, /^# PostPath$/m);
  assert.doesNotMatch(llms, /1stStep\.ai puts you on the PostPath|1stStep\.ai gets you in the door/);
  assert.equal(postpathRewriteDestination("postpath.dev", "/"), "/postpath/index.html");
  assert.equal(postpathRewriteDestination("postpath.dev", "/about"), "/postpath/about/index.html");
  assert.equal(postpathRewriteDestination("postpath.dev", "/pricing"), "/postpath/pricing/index.html");
  assert.equal(postpathRewriteDestination("postpath.dev", "/data-deletion"), "/postpath/data-deletion/index.html");
  assert.equal(postpathAdminNotFound("postpath.dev", "/admin"), true);
  assert.equal(postpathAdminNotFound("www.1ststep.ai", "/admin"), false);
  assert.equal(postpathRewriteDestination("www.postpath.dev", "/about/"), "/postpath/about/index.html");
  assert.equal(postpathRewriteDestination("www.1ststep.ai", "/about"), null);
  assert.equal(postpathRewriteDestination("www.1ststep.ai", "/pricing"), null);
  assert.equal(postpathRewriteDestination("postpath.dev", "/llms.txt"), "/postpath/llms.txt");
  assert.equal(postpathRewriteDestination("postpath.dev", "/llms-full.txt"), "/postpath/llms-full.txt");
  assert.equal(postpathRewriteDestination("www.1ststep.ai", "/llms-full.txt"), null);
  assert.equal(postpathRewriteDestination("postpath.dev", "/sitemap.xml"), "/postpath/sitemap.xml");
  assert.equal(postpathRewriteDestination("www.postpath.dev", "/robots.txt"), "/postpath/robots.txt");
  assert.equal(postpathRewriteDestination("www.1ststep.ai", "/llms.txt"), null);
});

test("apex 1ststep.ai redirect is not defined in vercel.json", async () => {
  const vercel = JSON.parse(await source("vercel.json"));
  const redirects = vercel.redirects || [];
  assert.equal(
    redirects.some((row) => JSON.stringify(row).includes("1ststep.ai") && JSON.stringify(row).includes("www.1ststep.ai")),
    false,
  );
});
