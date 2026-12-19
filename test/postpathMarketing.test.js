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
  assert.match(html, /rel="canonical" href="https:\/\/postpath\.dev\/"/);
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
  assert.match(html, /Auto-post is live/);
  assert.match(html, /per-brand Auto-post/);
  assert.match(html, /href="\/postpath\/privacy\/"/);
  assert.match(html, /href="\/postpath\/terms\/"/);
  assert.doesNotMatch(html, /Auto-post[\s\S]{0,80}Roadmap — Coming Soon/);
  assert.match(html, /Illustrative/);
  assert.match(html, /mailto:evan@1ststep\.ai/);
  assert.match(html, /assets\/postpath\/postpath-mark-3d\.png|assets\/postpath\/postpath-mark\.svg/);
  assert.match(html, /SoftwareApplication/);
  assert.match(html, /FAQPage/);
  assert.match(html, /HowTo/);
  assert.match(html, /BreadcrumbList/);
  assert.match(html, /rel="alternate" type="text\/markdown" href="\/postpath\/llms\.txt"/);
  assert.match(html, /\/\.well-known\/mcp\/server-card\.json/);
  assert.match(html, /https:\/\/mcp\.postpath\.dev\/mcp/);
  assert.match(html, /https:\/\/postpath-mcp\.1ststep\.ai\/mcp/);
  assert.match(html, /data-mode="agent"/);
  assert.match(html, /Copy prompt/);
  assert.match(html, /Three steps/);
  assert.match(html, /Connected · 1 account/);
  assert.match(html, /PostPath Hosted/);
  assert.match(html, /Add account/);
  assert.match(html, /postpath-mark-on-dark\.svg/);
  assert.match(html, /create_draft/);
  assert.match(html, /Connect PostPath MCP at https:\/\/mcp\.postpath\.dev\/mcp and list my connected social profiles\./);
  assert.match(html, /Approve &amp; Publish/);
  assert.match(html, /Assistants can never raise their own trust level/);
  assert.match(html, /Multi-Brand Founders/);
  assert.match(html, /data-walk="Codex \/ Cursor"/);
  assert.match(html, /WebAPI/);
  assert.match(html, /Connect in any AI/);
  assert.match(html, /name="twitter:title"/);
  assert.match(html, /name="twitter:description"/);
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

test("PostPath discovery files describe the hosted MCP server without competitor names", async () => {
  const llms = await source("public/postpath/llms.txt");
  const card = JSON.parse(await source("public/.well-known/mcp/server-card.json"));
  const manifest = JSON.parse(await source("public/postpath/server.json"));
  const banned = new RegExp(["metri", "cool"].join(""), "i");
  assert.match(llms, /https:\/\/mcp\.postpath\.dev\/mcp/);
  assert.match(llms, /https:\/\/postpath-mcp\.1ststep\.ai\/mcp/);
  assert.match(llms, /OAuth 2\.1/);
  assert.match(llms, /connect_socials/);
  assert.match(llms, /per-brand Auto-post/);
  assert.match(llms, /https:\/\/postpath\.dev\/privacy/);
  assert.match(llms, /https:\/\/postpath\.dev\/terms/);
  assert.match(llms, /Roadmap, coming soon/);
  assert.doesNotMatch(llms, banned);
  assert.equal(card.websiteUrl, "https://postpath.dev/");
  assert.equal(card.transport.url, "https://mcp.postpath.dev/mcp");
  assert.equal(card.transport.liveFallbackUrl, "https://postpath-mcp.1ststep.ai/mcp");
  assert.equal(card.authentication.pkce, "S256");
  assert.equal(manifest.websiteUrl, "https://postpath.dev/");
  assert.equal(manifest.remotes[0].url, "https://mcp.postpath.dev/mcp");
  assert.equal(manifest.remotes[0].type, "streamable-http");
  assert.doesNotMatch(JSON.stringify(card), banned);
  assert.doesNotMatch(JSON.stringify(manifest), banned);
});

test("robots.txt names the requested AI crawlers", async () => {
  const robots = await source("public/robots.txt");
  for (const agent of [
    "OAI-SearchBot",
    "ChatGPT-User",
    "GPTBot",
    "ClaudeBot",
    "Claude-SearchBot",
    "Claude-User",
    "PerplexityBot",
    "Google-Extended",
    "Applebot-Extended",
    "anthropic-ai",
    "GrokBot",
    "xAI-Bot",
  ]) {
    assert.match(robots, new RegExp(`User-agent: ${agent}`));
  }
});

test("PostPath FAQ JSON-LD matches the visible FAQ answers", async () => {
  const html = await source("postpath/index.html");
  const faq = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)]
    .map((match) => JSON.parse(match[1]))
    .find((block) => block["@type"] === "FAQPage");
  assert.ok(faq);
  for (const item of faq.mainEntity) {
    assert.match(html, new RegExp(`<summary>${item.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}</summary>`));
    assert.match(html, new RegExp(item.acceptedAnswer.text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  }
});

test("PostPath privacy and terms pages name the operator and live controls", async () => {
  const privacy = await source("postpath/privacy/index.html");
  const terms = await source("postpath/terms/index.html");
  const header = await source("src/partials/postpath-legal-header.html");
  const footer = await source("src/partials/postpath-legal-footer.html");
  const banned = new RegExp(["metri", "cool"].join(""), "i");
  for (const html of [privacy, terms]) {
    assert.match(html, /Pancis Financial Consulting LLC/);
    assert.match(html, /Morris Plains, NJ/);
    assert.match(html, /evan@1ststep\.ai/);
    assert.match(html, /<!--postpath-legal:header-->/);
    assert.match(html, /<!--postpath-legal:footer-->/);
    assert.match(html, /Review/);
    assert.match(html, /Auto-post/);
    assert.match(html, /href="\/postpath\/postpath\.css"/);
    assert.doesNotMatch(html, banned);
    assert.doesNotMatch(html, /privacy\.html|terms\.html/);
  }
  assert.match(header, /href="https:\/\/postpath\.dev\/"/);
  assert.match(header, /postpath-mark-3d\.png/);
  assert.match(header, /Back to PostPath/);
  assert.match(footer, /href="https:\/\/postpath\.dev\/"/);
  assert.match(footer, /href="\/postpath\/privacy\/"/);
  assert.match(footer, /href="\/postpath\/terms\/"/);
  assert.match(await source("vite.config.js"), /postpath-legal-chrome/);
  assert.match(privacy, /rel="canonical" href="https:\/\/postpath\.dev\/privacy"/);
  assert.match(privacy, /OAuth tokens/);
  assert.match(privacy, /media metadata/);
  assert.match(privacy, /audit and approval logs/i);
  assert.match(privacy, /does not sell user data/i);
  assert.match(privacy, /browser-bot/);
  assert.match(privacy, /data deletion|delete/i);
  assert.match(terms, /rel="canonical" href="https:\/\/postpath\.dev\/terms"/);
  assert.match(terms, /official platform APIs/);
  assert.equal(await exists("privacy.html"), true);
  assert.equal(await exists("terms.html"), true);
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
  assert.ok(rewrites.some((row) => row.includes("postpath.dev") && row.includes("/postpath")));
  assert.ok(rewrites.some((row) => row.includes("www.postpath.dev") && row.includes("/postpath")));
  assert.ok(rewrites.some((row) => row.includes('"/postpath/"')));
  for (const host of ["postpath.dev", "www.postpath.dev"]) {
    assert.ok(
      vercel.rewrites.some((row) => row.source === "/privacy" && row.has?.[0]?.value === host && row.destination === "/postpath/privacy/index.html"),
      `${host} /privacy should serve the PostPath privacy page`,
    );
    assert.ok(
      vercel.rewrites.some((row) => row.source === "/terms" && row.has?.[0]?.value === host && row.destination === "/postpath/terms/index.html"),
      `${host} /terms should serve the PostPath terms page`,
    );
  }
  assert.ok(rewrites.some((row) => row.includes('"/postpath/privacy/"')));
  assert.ok(rewrites.some((row) => row.includes('"/postpath/terms/"')));
  const oneStStepPrivacy = await source("privacy.html");
  const oneStStepTerms = await source("terms.html");
  assert.match(oneStStepPrivacy, /Privacy Policy \| 1stStep\.ai/);
  assert.match(oneStStepTerms, /Terms of Service \| 1stStep\.ai/);
});
