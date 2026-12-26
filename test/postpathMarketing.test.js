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
  const hero = html.match(/<section class="hero[\s\S]*?<\/section>/)?.[0] || "";
  assert.match(html, /rel="canonical" href="https:\/\/postpath\.dev\/"/);
  assert.match(html, /PostPath/);
  assert.match(html, /evan@1ststep\.ai/);
  assert.doesNotMatch(html, /href="https:\/\/www\.1ststep\.ai\/"/);
  assert.match(html, /<h1 id="hero-title">Ask AI to write a post\. You tap Approve\.<\/h1>/);
  assert.match(html, /<title>PostPath — Ask AI for a post\. Approve it\. Send it out\.<\/title>/);
  assert.doesNotMatch(html, /Approve once\. Queue every brand/);
  assert.match(html, /Start free with 1 brand/);
  assert.doesNotMatch(html, /<p class="eyebrow pill-eye">AI social posting desk<\/p>/);
  assert.match(html, /AI social posting desk/);
  assert.match(html, /PostPath keeps every brand in its own lane/);
  assert.match(html, /founders and small agencies managing multiple brands/);
  assert.match(html, /Live Activity/);
  assert.match(html, /Live on PostPath/);
  assert.match(html, /data-live-stats/);
  assert.match(html, /Opt-In Viral Wins/);
  assert.doesNotMatch(html, /by 1stStep\.ai/);
  assert.doesNotMatch(html, /data-proof-link|Run on PostPath/);
  assert.doesNotMatch(html, /PostPath by 1stStep\.ai/);
  assert.doesNotMatch(html, /1stStep\.ai puts you on the PostPath|1stStep\.ai gets you in the door|1stStep\.ai gets you set up and puts you on the PostPath/);
  assert.match(html, /AI social media scheduler/);
  assert.match(html, /For developers/);
  assert.match(html, /data-dev-link/);
  assert.doesNotMatch(html, /data-journey/);
  assert.doesNotMatch(html, /data-step-tab=/);
  assert.doesNotMatch(html, /1 · Prompt/);
  assert.match(html, /Try the live demo/);
  assert.match(html, /id="try-demo"/);
  assert.match(html, /data-sandbox/);
  assert.match(html, /data-sandbox-draft/);
  assert.match(html, /data-sandbox-approve/);
  assert.match(html, /id="demo-video-stage"/);
  assert.match(html, /<video\b[^>]*\bautoplay\b[^>]*\bmuted\b[^>]*\bloop\b[^>]*\bplaysinline\b[^>]*\bpreload="metadata"[^>]*\bposter="\/assets\/postpath\/postpath-demo-poster\.webp"/);
  assert.match(html, /<source src="\/assets\/postpath\/postpath-demo\.mp4" type="video\/mp4" \/>/);
  assert.match(html, /data-demo-mute/);
  assert.match(html, /data-demo-play/);
  assert.match(html, /data-demo-replay/);
  assert.match(html, /data-demo-fullscreen/);
  assert.match(html, /36-second demo · sample brands inside PostPath/);
  assert.match(html, /PostPath · 36-sec walkthrough/);
  assert.match(html, /Draft in your AI/);
  assert.match(html, /Claude, Cursor, ChatGPT, Grok, or Gemini writes the post/);
  assert.match(html, /Approve every post/);
  assert.match(html, /Drafts wait in your approval inbox until you tap Approve/);
  assert.match(html, /approval inbox/);
  assert.match(html, /Auto-post/);
  assert.doesNotMatch(html, /Nothing publishes until you click Approve/);
  assert.doesNotMatch(html, /Queue Draft/);
  assert.match(html, /Keep each brand apart/);
  assert.match(html, /Each brand stays in its own lane/);
  assert.match(html, /data-demo-beat="draft"/);
  assert.match(html, /data-demo-beat="approve"/);
  assert.match(html, /data-demo-beat="queue"/);
  assert.match(html, /id="story"/);
  assert.match(html, /The problem/);
  assert.match(html, /The relief/);
  assert.match(html, /The payoff/);
  assert.match(html, /Facebook, Instagram, YouTube, and TikTok are live now/);
  assert.match(html, /LinkedIn and Pinterest are coming soon/);
  assert.doesNotMatch(html, /13 platforms|LinkedIn is live|Pinterest is live/);
  assert.doesNotMatch(
    hero
      .replace(/pending LinkedIn API approval/g, "")
      .replace(/\/assets\/postpath\/mcp\//g, "/assets/postpath/clients/")
      .replace(/https:\/\/mcp\.postpath\.dev\/workspace(?:\?[^"]*)?/g, "/workspace"),
    /\bMCP\b|\bOAuth\b|\bAPI\b|tenant isolation/i,
  );
  assert.doesNotMatch(html, /Brand A/);
  assert.doesNotMatch(html, /Brand B/);
  assert.match(html, /Facebook, Instagram, YouTube, and TikTok are live now/);
  assert.doesNotMatch(html, /publish through official APIs\. Live today/);
  assert.doesNotMatch(html, /Connect Free/);
  assert.doesNotMatch(html, /Join Early Access/);
  assert.doesNotMatch(html, /Early Access/);
  assert.doesNotMatch(html, /owner pilot/);
  assert.doesNotMatch(html, /when checkout opens/);
  assert.doesNotMatch(html, /Join the waitlist/);
  assert.doesNotMatch(html, /vidIQ/);
  assert.doesNotMatch(html, /Postiz/);
  assert.doesNotMatch(html, /publish everywhere through official APIs/);
  assert.doesNotMatch(html, /LinkedIn · scheduled/);
  assert.match(html, /id="faq"/);
  assert.doesNotMatch(html, /postpath-hero-banner\.png/);
  assert.match(html, /assets\/postpath\/social\/instagram\.svg/);
  assert.match(html, /assets\/postpath\/social\/facebook\.svg/);
  assert.match(html, /assets\/postpath\/social\/youtube\.svg/);
  assert.doesNotMatch(html, /assets\/postpath\/social\/linkedin\.svg/);
  assert.match(html, /ChatGPT/);
  assert.match(html, /Claude/);
  assert.match(html, /Grok/);
  assert.match(html, /Gemini/);
  assert.match(html, /Cursor/);
  assert.match(html, /Claude/);
  assert.doesNotMatch(html, /Claude \(Anthropic\)/);
  assert.match(html, /assets\/postpath\/mcp\/claude\.svg" width="18" height="18"/);
  assert.match(html, /assets\/postpath\/mcp\/openai\.svg/);
  assert.match(html, /assets\/postpath\/mcp\/grok\.svg/);
  assert.match(html, /assets\/postpath\/mcp\/gemini\.svg/);
  assert.match(html, /assets\/postpath\/mcp\/cursor\.svg/);
  assert.doesNotMatch(html, /icon-chip/);
  assert.doesNotMatch(html, /Primary AI client/);
  assert.doesNotMatch(html, /name="primary_ai_client"/);
  assert.doesNotMatch(html, /name="use_case"/);
  assert.match(html, /id="pricing"/);
  assert.match(html, /data-plan="free" data-price="0" data-brands="1"/);
  assert.match(html, /data-plan="starter" data-price="29" data-brands="3"/);
  assert.match(html, /data-plan="growth" data-price="89" data-brands="15"/);
  assert.match(html, /data-plan="agency" data-price="199" data-brands="50"/);
  assert.match(html, /Starter/);
  assert.match(html, /Growth/);
  assert.match(html, /\$0<span>\/mo<\/span>/);
  assert.match(html, /\$29<span>\/mo<\/span>/);
  assert.match(html, /\$89<span>\/mo<\/span>/);
  assert.match(html, /\$199<span>\/mo<\/span>/);
  assert.match(html, /1 brand/);
  assert.match(html, /Up to 3 brands/);
  assert.match(html, /Up to 15 client brands/);
  assert.match(html, /Up to 50 client brands/);
  assert.match(html, /Brand Command Center \+ AI-readable Founder Brief: optional \+\$29\/mo/);
  assert.match(html, /Brand Command Center \+ Read &amp; Act AI Brief \(spot slow brands and queue drafts in one click\)/);
  assert.match(html, /data-plan="growth"[\s\S]*Popular/);
  assert.doesNotMatch(html, /data-plan="starter"[\s\S]{0,180}Popular/);
  assert.match(html, /id="founding"/);
  assert.match(html, /\$250 one-time/);
  assert.match(html, /Only 10 are for sale/);
  assert.doesNotMatch(html, /<span>\d+<\/span> Open/, "the page cannot know which spots are open");
  assert.match(html, /Founder Brief/);
  assert.match(html, /live Stripe billing/);
  assert.doesNotMatch(html, /final platform review|verification is finalizing/i);
  assert.doesNotMatch(html, /\$29–\$39|\$79–\$99|\$199–\$299|Multiple brands/);
  assert.ok(html.indexOf('id="story"') < html.indexOf('id="pricing"'), "Story must sit above pricing");
  assert.ok(html.indexOf('id="pricing"') < html.indexOf('id="start"'), "Pricing must sit above the signup CTA");
  assert.match(html, /© 2026 PostPath/);
  assert.match(html, /PostPath lets you connect your YouTube channel, prepare and approve videos, schedule approved uploads, and see views, likes, and comment counts\. These features are available only in your PostPath workspace\. Outside apps cannot access YouTube through PostPath\. PostPath strictly prohibits non-consensual intimate imagery \(NCII\), including AI-generated NCII, and complies with the Google API Services User Data Policy\./);
  assert.doesNotMatch(html, /PostPath is a registered alternate name of Pancis Financial Consulting LLC\. Built by Evan Pancis/);
  assert.match(html, /Pancis Financial Consulting LLC/);
  assert.match(html, /Start free with 1 brand/);
  assert.match(html, /No credit card required · Revoke access anytime · Official connections/);
  assert.match(html, /YouTube/);
  assert.match(html, /Northside Coffee/);
  assert.match(html, /Harbor Fitness/);
  assert.match(html, /Northside Coffee — Saturday roast/);
  assert.match(html, /Wrong brand/);
  assert.match(html, /evan@1ststep\.ai/);
  assert.doesNotMatch(html, /SkillSprout|Swing Trade Pros|DaySetGo|Parsippany Cleaning|North Jersey Water Damage|Lions Life|Lyons Life|Professor Node/);
  assert.doesNotMatch(html, /Velo Running|Apex Coffee|Northshore Studio/);
  assert.match(html, />Approve</);
  assert.match(html, /Northside Coffee · sample/);
  assert.match(html, /Harbor Fitness · sample/);
  assert.match(html, /Saturday morning roast/);
  assert.match(await source("postpath/postpath.js"), /Northside Coffee/);
  assert.match(await source("postpath/postpath.js"), /Harbor Fitness/);
  assert.doesNotMatch(await source("postpath/postpath.js"), /SkillSprout|Swing Trade Pros/);
  assert.match(await source("src/partials/postpath-faq.html"), /A Northside Coffee post can never go out on Harbor Fitness/);
  assert.match(await source("public/postpath/llms-full.txt"), /A Northside Coffee post can never go out on Harbor Fitness/);
  assert.match(await source("postpath/developers/index.html"), /A draft for Northside Coffee stays off Harbor Fitness/);
  assert.match(html, /href="\/privacy"/);
  assert.match(html, /href="\/terms"/);
  assert.match(html, /https:\/\/mcp\.postpath\.dev\/workspace/);
  assert.doesNotMatch(html, /mailto:evan@1ststep\.ai\?subject=PostPath%20Founding%20Spot/);
  assert.match(html, /assets\/postpath\/postpath-mark-3d\.png|assets\/postpath\/postpath-mark\.svg/);
  assert.match(html, /SoftwareApplication/);
  assert.match(html, /FAQPage/);
  assert.match(html, /HowTo/);
  assert.match(html, /BreadcrumbList/);
  assert.match(html, /rel="alternate" type="text\/markdown" href="\/postpath\/llms\.txt"/);
  assert.match(html, /\/\.well-known\/mcp\/server-card\.json/);
  assert.match(html, /\/src\/analytics\.js/);
  assert.doesNotMatch(html, /Ask your AI\. Approve the post/);
  assert.doesNotMatch(html, /Illustrative demo/);
  assert.doesNotMatch(html, /Inbox and analytics come later/);
  assert.doesNotMatch(html, /Illustrative GUI/);
  assert.doesNotMatch(html, /No marketplace listing is claimed/);
  assert.match(html, /OAuth 2\.1 authorization code with PKCE S256/);
  assert.doesNotMatch(html, /data-mode="agent"/);
  assert.doesNotMatch(html, /epancis12@gmail\.com/);
  assert.doesNotMatch(html, /guaranteed revenue|fake review|#1 social tool/i);
  assert.doesNotMatch(html, /#D4FF3A|#d4ff3a/);
  assert.match(html, /<!--postpath:faq-->/);
  assert.match(await source("src/partials/postpath-faq.html"), /Buffer, Hootsuite, or Metricool/);
});

test("PostPath developers page holds parked technical specs", async () => {
  const html = await source("postpath/developers/index.html");
  assert.match(html, /rel="canonical" href="https:\/\/postpath\.dev\/developers"/);
  assert.match(html, /MCP server setup/);
  assert.match(html, /OAuth 2\.1/);
  assert.match(html, /PKCE/);
  assert.match(html, /Brand-isolation architecture/);
  assert.match(html, /https:\/\/mcp\.postpath\.dev\/mcp/);
  assert.match(html, /Claude/);
  assert.match(html, /ChatGPT/);
  assert.match(html, /Grok/);
  assert.match(html, /Gemini/);
  assert.match(html, /Cursor/);
  assert.match(html, /Codex/);
  assert.doesNotMatch(html, /final platform review|verification is finalizing/i);
  assert.doesNotMatch(html, /owner pilot|Early Access|Join the waitlist/);
  assert.match(html, /LinkedIn is coming soon: personal profiles are ready, and Company Pages are in review/);
  assert.match(html, /JPEG, PNG, WebP, GIF, MP4, QuickTime, and WebM/);
  assert.match(html, /id="faq"/);
  assert.match(html, /<!--postpath:faq-->/);
  assert.match(html, /MCP tools/);
  assert.match(html, /<!--postpath:mcp-tools-->/);
  const tools = await source("src/partials/postpath-mcp-tools.html");
  const faq = await source("src/partials/postpath-faq.html");
  assert.match(tools, /create_draft/);
  assert.match(tools, /list_accounts/);
  assert.match(tools, /upsert_profile/);
  assert.match(tools, /upload_media/);
  assert.match(tools, /connect_socials/);
  assert.match(faq, /What is PostPath\?/);
  assert.match(html, /approval inbox/);
  assert.match(html, /upsert_profile/);
  assert.match(html, /upload_media/);
  assert.doesNotMatch(html, /Queue Draft/);
  assert.doesNotMatch(html, /stage_media|create_upload_url|import_media|postpath-mcp\.1ststep\.ai/);
  assert.doesNotMatch(html, /Connect Free|vidIQ|Postiz|publish everywhere through official APIs/);
});

test("PostPath about and pricing pages stay on-brand", async () => {
  const about = await source("postpath/about/index.html");
  const pricing = await source("postpath/pricing/index.html");
  const footer = await source("src/partials/postpath-site-footer.html");
  assert.match(footer, /© 2026 PostPath/);
  assert.doesNotMatch(footer, /registered alternate name of Pancis Financial Consulting LLC/);
  assert.doesNotMatch(footer, /Built by Evan Pancis/);
  for (const html of [about, pricing]) {
    assert.match(html, /PostPath/);
    assert.match(html, /Start free with 1 brand/);
    assert.match(html, /<!--postpath:site-footer-->/);
    assert.match(html, /<!--postpath:primary-nav-->/);
    assert.doesNotMatch(html, /1stStep\.ai at a glance|Free Bottleneck Call|GoHighLevel|vidIQ|Postiz/);
  }
  assert.match(await source("src/partials/postpath-primary-nav.html"), /data-about-link/);
  assert.match(await source("src/partials/postpath-primary-nav.html"), /data-pricing-link/);
  assert.match(about, /rel="canonical" href="https:\/\/postpath\.dev\/about"/);
  assert.match(about, /approval inbox/);
  assert.match(about, /Auto-post/);
  assert.match(about, /PostPath is built by Evan Pancis\./);
  assert.doesNotMatch(about, /1stStep\.ai/);
  assert.doesNotMatch(about, /Queue Draft/);
  assert.doesNotMatch(about, /Morris Plains/);
  assert.doesNotMatch(about, /Pancis Financial Consulting LLC/);
  assert.doesNotMatch(about, /registered alternate name/);
  assert.doesNotMatch(pricing, /Morris Plains/);
  assert.doesNotMatch(pricing, /Pancis Financial Consulting LLC/);
  assert.match(pricing, /rel="canonical" href="https:\/\/postpath\.dev\/pricing"/);
  assert.match(pricing, /id="founding"/);
  assert.match(pricing, /\$250 one-time/);
  assert.match(pricing, /Listed monthly prices/);
  assert.match(pricing, /twitter:card/);
  assert.match(pricing, /SoftwareApplication/);
  assert.match(pricing, /FAQPage/);
  assert.doesNotMatch(pricing, /Early Access|owner pilot|checkout opens/);
  assert.match(pricing, /LinkedIn is coming soon. Personal profiles are ready, and Company Pages are in review/);
  assert.match(pricing, /\$0<span>\/mo<\/span>/);
  assert.match(pricing, /\$29<span>\/mo<\/span>/);
  assert.match(pricing, /\$89<span>\/mo<\/span>/);
  assert.match(pricing, /\$199<span>\/mo<\/span>/);
  assert.match(pricing, /Starter/);
  assert.match(pricing, /Growth/);
  assert.match(pricing, /Agency/);
  assert.match(pricing, /https:\/\/mcp\.postpath\.dev\/workspace\?plan=starter/);
  assert.match(pricing, /https:\/\/mcp\.postpath\.dev\/workspace\?plan=growth/);
  assert.match(pricing, /https:\/\/mcp\.postpath\.dev\/workspace\?plan=agency/);
  assert.match(pricing, /https:\/\/mcp\.postpath\.dev\/workspace\?plan=founding/);
  assert.doesNotMatch(pricing, /mailto:evan@1ststep\.ai\?subject=PostPath%20Founding%20Spot/);
  assert.equal(await exists("about/index.html"), true);
  assert.equal(await exists("pricing/index.html"), true);
  assert.match(await source("about/index.html"), /1stStep\.ai at a glance/);
  assert.match(await source("pricing/index.html"), /Pricing \| 1ststep\.ai/);
});

test("PostPath docs page holds developer setup details", async () => {
  const html = await source("postpath/docs/index.html");
  assert.match(html, /rel="canonical" href="https:\/\/postpath\.dev\/docs"/);
  assert.match(html, /OAuth 2\.1/);
  assert.match(html, /PKCE/);
  assert.match(html, /data-mode="agent"/);
  assert.match(html, /MCP tools/);
  assert.match(html, /<!--postpath:mcp-tools-->/);
  const tools = await source("src/partials/postpath-mcp-tools.html");
  assert.match(tools, /create_draft/);
  assert.match(tools, /upsert_profile/);
  assert.match(tools, /upload_media/);
  assert.match(tools, /connect_socials/);
  assert.doesNotMatch(tools, /stage_media|connect_accounts|check_account_health/);
  assert.doesNotMatch(html, /stage_media|create_upload_url|import_media|postpath-mcp\.1ststep\.ai/);
  assert.match(html, /https:\/\/mcp\.postpath\.dev\/mcp/);
  assert.match(html, /upsert_profile/);
  assert.match(html, /POSTPATH_MCP_TOOLS=full/);
  assert.match(html, /Copy JSON/);
  assert.doesNotMatch(html, /final platform review|verification is finalizing/i);
  assert.match(html, /og:image/);
  assert.match(html, /twitter:card/);
  assert.match(html, /SoftwareApplication/);
  assert.match(html, /HowTo/);
  assert.match(html, /FAQPage/);
  assert.match(html, /MCP server for Facebook, Instagram, and TikTok/);
  assert.doesNotMatch(html, /owner pilot|Early Access/);
  assert.match(html, /LinkedIn is coming soon: personal profiles are ready, and Company Pages are in review/);
  assert.doesNotMatch(html, /Queue Draft/);
  assert.doesNotMatch(html, /Live today: Facebook Pages, Instagram, and YouTube/);
  assert.doesNotMatch(html, /Connect Free|vidIQ|publish everywhere through official APIs/);
});

test("PostPath landing keeps the product palette", async () => {
  const css = await source("postpath/postpath.css");
  const js = await source("postpath/postpath.js");
  const analytics = await source("src/analytics.js");
  assert.match(css, /#0B1020/);
  assert.match(css, /#3B82F6/);
  assert.match(css, /#8B5CF6/);
  assert.doesNotMatch(css, /icon-chip/);
  assert.doesNotMatch(css, /#D4FF3A|#d4ff3a/);
  assert.doesNotMatch(css, /vidIQ/);
  assert.doesNotMatch(js, /vidIQ/);
  assert.match(analytics, /VITE_POSTHOG_KEY/);
  assert.match(analytics, /VITE_CF_ANALYTICS_TOKEN/);
  assert.match(analytics, /waitlist_started|cta_clicked/);
  for (const file of [await source("postpath/index.html"), css, js]) assert.doesNotMatch(file, /waitlist/i);
  assert.match(js, /sessionStorage|getAttribution/);
  assert.doesNotMatch(js, /data-journey/);
  assert.doesNotMatch(js, /data-step-tab/);
  assert.match(js, /prefers-reduced-motion/);
  assert.match(js, /unmute:\s*true/);
  assert.match(js, /data-demo-beat/);
  assert.match(js, /data-sandbox/);
  assert.match(js, /currentTime/);
  assert.match(css, /\.start-card/);
  assert.match(css, /\.sandbox/);
  assert.match(css, /\.founding-facts/);
  assert.match(css, /\.demo-video-frame[\s\S]*aspect-ratio:\s*16\s*\/\s*9/);
  assert.match(css, /\.postpath-stage/);
  assert.match(css, /\.demo-beats/);
  assert.match(css, /\.story-grid/);
});

test("PostPath product demo video and poster remain published as assets", async () => {
  const html = await source("postpath/index.html");
  const video = html.match(/<video\b[\s\S]*?<\/video>/);
  assert.ok(video, "landing page should embed the product demo video in the hero");
  assert.match(video[0], /\bautoplay\b/);
  assert.match(video[0], /\bmuted\b/);
  assert.match(video[0], /\bloop\b/);
  assert.match(video[0], /\bplaysinline\b/);
  assert.equal(await exists("public/assets/postpath/postpath-demo.mp4"), true);
  assert.equal(await exists("public/assets/postpath/postpath-demo-poster.webp"), true);
  const mp4 = await readFile(new URL("public/assets/postpath/postpath-demo.mp4", root));
  const poster = await readFile(new URL("public/assets/postpath/postpath-demo-poster.webp", root));
  assert.ok(mp4.length > 5_000_000, "demo MP4 should be the approved 36-second recording");
  assert.equal(poster.subarray(0, 4).toString("ascii"), "RIFF");
  assert.equal(poster.subarray(8, 12).toString("ascii"), "WEBP");
});

test("PostPath logo assets exist", async () => {
  assert.equal(await exists("public/assets/postpath/mcp/claude.svg"), true);
  assert.equal(await exists("public/assets/postpath/mcp/openai.svg"), true);
  assert.equal(await exists("public/assets/postpath/mcp/grok.svg"), true);
  assert.equal(await exists("public/assets/postpath/mcp/gemini.svg"), true);
  assert.equal(await exists("public/assets/postpath/mcp/cursor.svg"), true);
  assert.equal(await exists("public/assets/postpath/postpath-mark.svg"), true);
  assert.equal(await exists("public/assets/postpath/postpath-mark-on-dark.svg"), true);
  assert.equal(await exists("public/assets/postpath/postpath-lockup.svg"), true);
  const lockup = await source("public/assets/postpath/postpath-lockup.svg");
  assert.match(lockup, /aria-label="PostPath"/);
  assert.match(lockup, /<title>PostPath<\/title>/);
  assert.doesNotMatch(lockup, /1stStep\.ai/);
  assert.doesNotMatch(lockup, /fill="#94A3B8"/);
  assert.equal(await exists("public/assets/postpath/postpath-mark-3d.png"), true);
  assert.equal(await exists("public/assets/postpath/postpath-hero-banner.png"), true);
  assert.equal(await exists("public/assets/postpath/postpath-brand-board.png"), true);
  assert.equal(await exists("public/assets/postpath/postpath-walkthrough.mp4"), true);
  assert.equal(await exists("public/assets/postpath/postpath-walkthrough-poster.png"), true);
  assert.equal(await exists("public/assets/postpath/skillsprout-worksheet.png"), true);
  assert.equal(await exists("public/assets/postpath/skillsprout-youtube.png"), true);
  assert.equal(await exists("public/assets/postpath/swingtradepros-chart.png"), true);
  assert.equal(await exists("public/assets/postpath/swingtradepros-youtube.png"), true);
  assert.equal(await exists("public/assets/postpath/firststep-desk.png"), true);
  assert.equal(await exists("public/assets/postpath/firststep-youtube.png"), true);
  assert.equal(await exists("public/assets/postpath/skillsprout-mark.png"), true);
  assert.equal(await exists("public/assets/postpath/swingtradepros-logo.png"), true);
  for (const page of ["", "about/", "pricing/", "guide/", "proof/", "roadmap/", "docs/", "developers/", "privacy/", "terms/", "data-deletion/"]) {
    const html = await source(`postpath/${page}index.html`);
    assert.match(html, /rel="icon" href="\/assets\/postpath\/postpath-favicon\.svg"/, page);
    assert.match(html, /rel="apple-touch-icon" href="\/assets\/postpath\/postpath-touch-180\.png"/, page);
    assert.doesNotMatch(html, /postpath-mark-3d\.png/, page);
    assert.doesNotMatch(html, /<em>by 1stStep\.ai<\/em>/, page);
    assert.doesNotMatch(html, /<title>[^<]*PostPath by 1stStep\.ai<\/title>/, page);
  }
  assert.doesNotMatch(await source("postpath/index.html"), /"alternateName":"PostPath by 1stStep\.ai"/);
  assert.match(await source("postpath/privacy/index.html"), /<title>Privacy Policy \| PostPath<\/title>/);
  assert.match(await source("postpath/terms/index.html"), /<title>Terms of Service \| PostPath<\/title>/);
  assert.match(await source("postpath/data-deletion/index.html"), /<title>Data deletion \| PostPath<\/title>/);
  assert.match(await source("postpath/index.html"), /Pancis Financial Consulting LLC d\/b\/a PostPath/);
  assert.doesNotMatch(await source("src/partials/postpath-site-footer.html"), /<em>by 1stStep\.ai<\/em>/);
  assert.match(await source("src/partials/postpath-site-footer.html"), /Pancis Financial Consulting LLC d\/b\/a PostPath/);
  assert.doesNotMatch(await source("src/partials/postpath-legal-header.html"), /<em>by 1stStep\.ai<\/em>/);
  assert.doesNotMatch(await source("src/partials/postpath-legal-footer.html"), /<em>by 1stStep\.ai<\/em>/);
  assert.match(await source("src/partials/postpath-legal-footer.html"), /Pancis Financial Consulting LLC d\/b\/a PostPath/);
  for (const name of ["postpath-favicon.svg", "postpath-favicon-32.png", "postpath-touch-180.png"]) {
    assert.equal(await exists(`public/assets/postpath/${name}`), true);
  }
  const mark = await source("public/assets/postpath/postpath-mark.svg");
  assert.match(mark, /#3b82f6|#8b5cf6/i);
  assert.match(mark, /PostPath/);
});

test("PostPath beginner guide is plain English and copy-paste ready", async () => {
  const html = await source("postpath/guide/index.html");
  assert.match(html, /How to use PostPath/);
  assert.match(html, /Prepare YouTube videos in your PostPath workspace and approve every upload yourself/);
  assert.match(html, /<strong>TikTok:<\/strong> live now for Drafts to Inbox/);
  assert.match(html, /<strong>LinkedIn:<\/strong> coming soon. Personal profiles are ready, and Company Pages are in review/);
  assert.match(html, /<strong>Pinterest:<\/strong> coming soon, waiting on Pinterest Trial Access approval/);
  assert.match(html, /Copy Link/);
  assert.match(html, /Copy Starter Prompt/);
  assert.match(html, /Your connected AI sees post status live/);
  assert.match(html, /one daily recap on active days/);
  assert.match(html, /same Google account or email you used here/);
  assert.match(html, /twitter:card/);
  assert.match(html, /HowTo/);
  assert.match(html, /FAQPage/);
  assert.match(html, /SoftwareApplication/);
  assert.match(html, /<!--postpath:ai-guides-->/);
  assert.doesNotMatch(html, /Grok Bot|go to Connectors/);
  assert.match(html, /ChatGPT/);
  assert.match(html, /Gemini/);
  assert.match(html, /Cursor/);
  assert.match(html, /Connect to my PostPath account at https:\/\/mcp\.postpath\.dev\/mcp/);
  assert.match(html, /Never publish without my approval/);
  assert.match(html, /Draft a short post for my brand and save it to PostPath for my approval/);
  assert.match(html, /© 2026 PostPath/);
  assert.doesNotMatch(html, /13 platforms/);
});

test("PostPath discovery files describe the hosted MCP server and live signup", async () => {
  const llms = await source("public/postpath/llms.txt");
  const llmsFull = await source("public/postpath/llms-full.txt");
  const card = JSON.parse(await source("public/.well-known/mcp/server-card.json"));
  const manifest = JSON.parse(await source("public/postpath/server.json"));
  assert.match(llms, /https:\/\/mcp\.postpath\.dev\/mcp/);
  assert.match(llms, /OAuth 2\.1/);
  assert.match(llms, /connect_socials/);
  assert.match(llms, /upsert_profile/);
  assert.match(llms, /upload_media/);
  assert.doesNotMatch(llms, /stage_media|connect_accounts|create_upload_url|import_media|postpath-mcp\.1ststep\.ai/);
  assert.doesNotMatch(llmsFull, /stage_media|connect_accounts|create_upload_url|import_media|postpath-mcp\.1ststep\.ai/);
  assert.equal(card.tools.includes("connect_socials"), true);
  assert.equal(card.tools.includes("upsert_profile"), true);
  assert.equal(card.tools.includes("upload_media"), true);
  assert.equal(card.tools.includes("create_upload_url"), false);
  assert.equal(card.tools.includes("import_media"), false);
  assert.equal(card.tools.includes("stage_media"), false);
  assert.equal(card.tools.includes("create_draft"), true);
  assert.equal(card.tools.length, 28);
  assert.match(llms, /per-brand Auto-post/);
  assert.match(llms, /https:\/\/postpath\.dev\/privacy/);
  assert.match(llms, /https:\/\/postpath\.dev\/terms/);
  assert.match(llms, /Roadmap:/);
  assert.doesNotMatch(`${llms}${llmsFull}`, /final platform review|verification is finalizing|command\.postpath\.dev/);
  assert.match(llms, /https:\/\/mcp\.postpath\.dev\/\?tab=command-center/);
  assert.doesNotMatch(llms, /owner pilot|Early Access|checkout opens|Join the waitlist/);
  assert.doesNotMatch(llmsFull, /owner pilot|Early Access|checkout opens|Join the waitlist/);
  assert.match(llms, /LinkedIn is coming soon: personal profiles are ready, and Company Pages are in review/);
  assert.match(llms, /Start free with 1 brand/);
  assert.match(llms, /https:\/\/postpath\.dev\/data-deletion/);
  assert.match(llms, /JPEG, PNG, WebP, GIF, MP4, QuickTime, WebM/);
  assert.match(llms, /OAuth 2\.1/);
  assert.match(llmsFull, /https:\/\/postpath\.dev\/llms\.txt/);
  assert.match(llmsFull, /Brand A can never publish to Brand B/);
  assert.match(llms, /YouTube is available only inside the PostPath workspace and always requires human approval/);
  assert.match(llms, /TikTok Drafts to Inbox is live now/);
  assert.match(llms, /Pinterest is coming soon, waiting on Pinterest Trial Access approval/);
  assert.match(llms, /X and Threads are not available yet/);
  assert.doesNotMatch(llms, /TikTok, X, Threads, and Pinterest are not available yet/);
  assert.doesNotMatch(llms, /publish safely across every network/);
  assert.doesNotMatch(llms, /Connect and publish paths exist for YouTube, Instagram, Facebook, TikTok, LinkedIn/);
  assert.doesNotMatch(llms, /vidIQ/);
  assert.equal(card.websiteUrl, "https://postpath.dev/");
  assert.equal(card.transport.url, "https://mcp.postpath.dev/mcp");
  assert.equal(card.transport.liveFallbackUrl, undefined);
  assert.equal(card.authentication.pkce, "S256");
  assert.equal(manifest.websiteUrl, "https://postpath.dev/");
  assert.equal(manifest.name, "dev.postpath/postpath");
  assert.equal(manifest.remotes[0].url, "https://mcp.postpath.dev/mcp");
  assert.equal(manifest.remotes[0].type, "streamable-http");
  assert.equal(card.name, "dev.postpath/postpath");
  assert.doesNotMatch(JSON.stringify(card), /vidIQ/);
  assert.doesNotMatch(JSON.stringify(manifest), /vidIQ/);
});

test("PostPath trial, pricing, and founding CTAs open hosted workspace checkout", async () => {
  const home = await source("postpath/index.html");
  const pricing = await source("postpath/pricing/index.html");
  for (const html of [home, pricing]) {
    assert.match(html, /href="https:\/\/mcp\.postpath\.dev\/workspace"/);
    assert.match(html, /href="https:\/\/mcp\.postpath\.dev\/workspace\?plan=starter"/);
    assert.match(html, /href="https:\/\/mcp\.postpath\.dev\/workspace\?plan=growth"/);
    assert.match(html, /href="https:\/\/mcp\.postpath\.dev\/workspace\?plan=agency"/);
    assert.match(html, /href="https:\/\/mcp\.postpath\.dev\/workspace\?plan=founding"/);
    assert.doesNotMatch(html, /mailto:evan@1ststep\.ai\?subject=PostPath%20Founding%20Spot/);
  }
  assert.match(home, /© 2026 PostPath/);
  assert.match(home, /PostPath lets you connect your YouTube channel, prepare and approve videos, schedule approved uploads, and see views, likes, and comment counts/);
  assert.match(await source("postpath/about/index.html"), /href="https:\/\/mcp\.postpath\.dev\/workspace"/);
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
  const home = await source("postpath/index.html");
  const developers = await source("postpath/developers/index.html");
  const faqHtml = await source("src/partials/postpath-faq.html");
  const faq = [...home.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)]
    .map((match) => JSON.parse(match[1]))
    .find((block) => block["@type"] === "FAQPage");
  assert.ok(faq);
  assert.match(home, /<!--postpath:faq-->/);
  assert.match(developers, /<!--postpath:faq-->/);
  const visible = [...faqHtml.matchAll(/<summary>([^<]+)<\/summary>\s*<p>([^<]+)<\/p>/g)].map((match) => ({
    name: match[1],
    text: match[2],
  }));
  assert.equal(visible.length, faq.mainEntity.length);
  assert.equal(visible.length, 14);
  for (const [index, item] of faq.mainEntity.entries()) {
    assert.equal(visible[index].name, item.name);
    assert.equal(visible[index].text, item.acceptedAnswer.text);
  }
});

test("PostPath FAQ stays compact by default and keeps every Q&A in the HTML", async () => {
  const faqHtml = await source("src/partials/postpath-faq.html");
  const css = await source("postpath/postpath.css");
  const js = await source("postpath/postpath.js");
  const home = await source("postpath/index.html");
  assert.match(faqHtml, /<details class="faq-more" id="faq-all">/);
  assert.match(faqHtml, /View all 14 questions/);
  assert.match(faqHtml, /Show fewer questions/);
  assert.match(faqHtml, /id="faq-what-is-postpath"/);
  assert.ok(faqHtml.indexOf('id="faq-brand-isolation"') < faqHtml.indexOf('id="faq-all"'));
  assert.ok(faqHtml.indexOf('id="faq-all"') < faqHtml.indexOf('id="faq-networks"'));
  assert.equal([...faqHtml.matchAll(/<details id="faq-/g)].length, 14);
  assert.equal([...faqHtml.matchAll(/<summary>[^<]+\?<\/summary>/g)].length, 14);
  assert.match(css, /\.faq-more > \.faq-more-toggle/);
  assert.match(css, /\.faq details\[open\] > summary::after/);
  assert.match(js, /details\.faq-more/);
  assert.match(home, /"@type":"FAQPage"/);
  assert.doesNotMatch(faqHtml, /display:\s*none/);
  assert.doesNotMatch(faqHtml, /\shidden(?:=|\s|>)/);
});

test("PostPath pricing FAQ states daily post limits in plain English", async () => {
  const limits = [
    "Free includes up to 5 publishes per day and 20 drafts per day.",
    "Paid plans have no monthly post caps.",
    "75 publishes per day on Starter, 375 per day on Growth, and 1,250 per day on Agency, subject to each social platform's own limits.",
  ];
  const home = await source("postpath/index.html");
  const pricing = await source("postpath/pricing/index.html");
  const faqHtml = await source("src/partials/postpath-faq.html");
  const llmsFull = await source("public/postpath/llms-full.txt");
  const homeFaq = [...home.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)]
    .map((match) => JSON.parse(match[1]))
    .find((block) => block["@type"] === "FAQPage");
  const pricingFaq = [...pricing.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)]
    .map((match) => JSON.parse(match[1]))
    .find((block) => block["@type"] === "FAQPage");
  const homeAnswer = homeFaq.mainEntity.find((item) => item.name === "How does pricing work?")?.acceptedAnswer.text || "";
  const pricingAnswer = pricingFaq.mainEntity.find((item) => item.name === "How does PostPath pricing work?")?.acceptedAnswer.text || "";
  for (const sentence of limits) {
    assert.ok(faqHtml.includes(sentence), `visible FAQ: ${sentence}`);
    assert.ok(homeAnswer.includes(sentence), `home JSON-LD: ${sentence}`);
    assert.ok(pricing.includes(sentence), `pricing HTML: ${sentence}`);
    assert.ok(pricingAnswer.includes(sentence), `pricing JSON-LD: ${sentence}`);
    assert.ok(llmsFull.includes(sentence), `llms-full: ${sentence}`);
  }
  assert.ok(pricing.includes(pricingAnswer), "pricing visible FAQ matches JSON-LD");
});

test("PostPath header nav CTA says Log in while page CTAs still start free", async () => {
  const pages = [
    ["postpath/index.html", "nav"],
    ["postpath/pricing/index.html", "pricing-nav"],
    ["postpath/about/index.html", "about-nav"],
    ["postpath/guide/index.html", "guide-nav"],
    ["postpath/docs/index.html", "docs-nav"],
    ["postpath/developers/index.html", "developers-nav"],
    ["postpath/proof/index.html", "proof-nav"],
    ["postpath/roadmap/index.html", "roadmap-nav"],
  ];
  for (const [file, placement] of pages) {
    const html = await source(file);
    const nav = html.match(/<div class="nav-actions">[\s\S]*?<\/div>/)?.[0] || "";
    assert.match(nav, new RegExp(`href="https://mcp\\.postpath\\.dev/workspace" data-cta="Log in" data-placement="${placement}">Log in</a>`), file);
    assert.doesNotMatch(nav, /Start free with 1 brand/, file);
    const links = html.match(/<nav class="links" aria-label="Primary">[\s\S]*?<\/nav>/)?.[0] || "";
    if (links.includes("<!--postpath:primary-nav-->")) {
      assert.match(await source("src/partials/postpath-primary-nav.html"), /data-roadmap-link[^>]*>Roadmap</, file);
    } else {
      assert.match(links, /data-roadmap-link[^>]*>Roadmap</, file);
    }
  }
  const home = await source("postpath/index.html");
  assert.match(home, /data-cta="Start free with 1 brand" data-placement="hero"/);
  assert.match(home, /data-cta="Start free with 1 brand" data-placement="features"/);
  assert.match(home, /data-cta="Start free with 1 brand" data-placement="pricing"/);
  assert.match(home, /data-cta="Start free with 1 brand" data-placement="footer-cta"/);
  assert.match(await source("postpath/pricing/index.html"), /data-cta="Start free with 1 brand" data-placement="pricing-page"/);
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
  assert.match(header, /postpath-mark\.svg/);
  assert.match(header, /Back to PostPath/);
  assert.match(footer, /href="https:\/\/postpath\.dev\/"/);
  assert.match(footer, /href="\/privacy"/);
  assert.match(footer, /href="\/terms"/);
  assert.match(footer, /Pancis Financial Consulting LLC d\/b\/a PostPath/);
  assert.match(await source("vite.config.js"), /postpath-legal-chrome/);
  assert.match(await source("vite.config.js"), /postpath-primary-nav/);
  assert.match(privacy, /rel="canonical" href="https:\/\/postpath\.dev\/privacy"/);
  assert.match(privacy, /OAuth tokens/);
  assert.match(privacy, /media metadata/);
  assert.match(privacy, /audit and approval logs/i);
  assert.match(privacy, /does not sell user data/i);
  assert.match(privacy, /Viral milestone counts are strictly opt-in/);
  assert.match(privacy, /never include YouTube data/);
  assert.match(privacy, /browser-bot/);
  assert.match(privacy, /data deletion|delete/i);
  assert.match(privacy, /Google API Services User Data Policy/);
  assert.match(privacy, /Limited Use requirements/);
  assert.match(privacy, /registered alternate name of/);
  const deletion = await source("postpath/data-deletion/index.html");
  assert.match(deletion, /rel="canonical" href="https:\/\/postpath\.dev\/data-deletion"/);
  assert.match(deletion, /PostPath data deletion/);
  assert.match(deletion, /<!--postpath-legal:header-->/);
  assert.equal(await exists("postpath/data-deletion/index.html"), true);
  assert.match(terms, /rel="canonical" href="https:\/\/postpath\.dev\/terms"/);
  assert.match(terms, /official platform APIs/);
  assert.equal(await exists("privacy.html"), true);
  assert.equal(await exists("terms.html"), true);
});

test("Vercel maps postpath host, docs, legal pages, and www path", async () => {
  const vercel = JSON.parse(await source("vercel.json"));
  const rewrites = vercel.rewrites.map((row) => JSON.stringify(row));
  const redirects = (vercel.redirects || []).map((row) => JSON.stringify(row));
  assert.equal(
    vercel.rewrites.some((row) => row.source === "/" && row.has?.[0]?.value === "postpath.dev" && row.destination === "/postpath/index.html"),
    true,
    "postpath.dev root should rewrite to the landing page",
  );
  assert.equal(
    (vercel.redirects || []).some((row) => row.source === "/" && String(row.has?.[0]?.value || "").includes("postpath")),
    false,
    "postpath.dev / should stay a rewrite, not a redirect",
  );
  assert.ok(rewrites.some((row) => row.includes("postpath.1ststep.ai") && row.includes("/postpath")));
  assert.ok(rewrites.some((row) => row.includes("postpath.dev") && row.includes("/postpath")));
  assert.ok(rewrites.some((row) => row.includes("www.postpath.dev") && row.includes("/postpath")));
  assert.ok(rewrites.some((row) => row.includes('"/postpath/"')));
  assert.ok(rewrites.some((row) => row.includes("postpath.dev") && row.includes("/docs") && row.includes("/postpath/docs/index.html")));
  assert.ok(rewrites.some((row) => row.includes("www.postpath.dev") && row.includes("/docs") && row.includes("/postpath/docs/index.html")));
  assert.ok(rewrites.some((row) => row.includes('"/postpath/docs/"')));
  assert.ok(rewrites.some((row) => row.includes("postpath.dev") && row.includes("/developers") && row.includes("/postpath/developers/index.html")));
  assert.ok(rewrites.some((row) => row.includes("www.postpath.dev") && row.includes("/developers") && row.includes("/postpath/developers/index.html")));
  assert.ok(rewrites.some((row) => row.includes('"/postpath/developers/"')));
  assert.ok(rewrites.some((row) => row.includes('"/postpath/about/"')));
  assert.ok(rewrites.some((row) => row.includes('"/postpath/pricing/"')));
  assert.ok(rewrites.some((row) => row.includes('"/postpath/guide/"')));
  const csp = vercel.headers[0].headers.find((header) => header.key === "Content-Security-Policy").value;
  assert.match(csp, /us\.i\.posthog\.com/);
  assert.match(csp, /static\.cloudflareinsights\.com/);
  for (const host of ["postpath.dev", "www.postpath.dev", "postpath.1ststep.ai"]) {
    assert.ok(
      vercel.rewrites.some((row) => row.source === "/privacy" && row.has?.[0]?.value === host && row.destination === "/postpath/privacy/index.html"),
      `${host} /privacy should serve the PostPath privacy page`,
    );
    assert.ok(
      vercel.rewrites.some((row) => row.source === "/terms" && row.has?.[0]?.value === host && row.destination === "/postpath/terms/index.html"),
      `${host} /terms should serve the PostPath terms page`,
    );
    assert.ok(
      vercel.rewrites.some((row) => row.source === "/about" && row.has?.[0]?.value === host && row.destination === "/postpath/about/index.html"),
      `${host} /about should serve the PostPath about page`,
    );
    assert.ok(
      vercel.rewrites.some((row) => row.source === "/pricing" && row.has?.[0]?.value === host && row.destination === "/postpath/pricing/index.html"),
      `${host} /pricing should serve the PostPath pricing page`,
    );
    assert.ok(
      vercel.rewrites.some((row) => row.source === "/data-deletion" && row.has?.[0]?.value === host && row.destination === "/postpath/data-deletion/index.html"),
      `${host} /data-deletion should serve the PostPath data deletion page`,
    );
  }
  assert.ok(rewrites.some((row) => row.includes('"/postpath/privacy/"')));
  assert.ok(rewrites.some((row) => row.includes('"/postpath/terms/"')));
  const oneStStepPrivacy = await source("privacy.html");
  const oneStStepTerms = await source("terms.html");
  assert.match(oneStStepPrivacy, /Privacy Policy \| 1stStep\.ai/);
  assert.match(oneStStepTerms, /Terms of Service \| 1stStep\.ai/);
  assert.ok(rewrites.some((row) => row.includes("postpath.dev") && row.includes("/postpath/index.html")));
  assert.ok(rewrites.some((row) => row.includes("postpath.dev") && row.includes("/postpath/sitemap.xml")));
  assert.ok(rewrites.some((row) => row.includes("postpath.dev") && row.includes("/postpath/robots.txt")));
  assert.ok(rewrites.some((row) => row.includes("postpath.dev") && row.includes("/postpath/llms-full.txt")));
});

test("every PostPath host rewrite is matched by the middleware", async () => {
  const { POSTPATH_HOST_REWRITES, config } = await import("../middleware.js");
  for (const path of Object.keys(POSTPATH_HOST_REWRITES)) assert.ok(config.matcher.includes(path), path);
});

test("IndexNow key file is published at the postpath.dev root", async () => {
  const indexNowVerificationId = "2121caed6d5d15e9991f4c2f16278325";
  assert.equal(await source(`public/postpath/${indexNowVerificationId}.txt`), indexNowVerificationId);
  const { rewrites } = JSON.parse(await source("vercel.json"));
  for (const host of ["postpath.dev", "www.postpath.dev"]) {
    assert.ok(rewrites.some((row) => row.source === "/:path*" && row.has?.[0]?.value === host && row.destination === "/postpath/:path*"), host);
  }
});

test("advertised seats and client approval links match what PostPath enforces", async () => {
  const { POSTPATH_TIERS } = await import("../packages/social-mcp/src/billing.js");
  const { clientLinksIncluded, seatLimitForPlan } = await import("../packages/social-mcp/src/trial.js");
  const planIds = { free: "free", starter: "pro", growth: "agency", agency: "scale" };
  for (const [id, plan] of Object.entries(planIds)) {
    const seats = seatLimitForPlan(plan);
    assert.equal(POSTPATH_TIERS[id].seat_limit, seats, id);
    const words = Number.isFinite(seats) ? `${seats} seat${seats === 1 ? "" : "s"}` : "Unlimited seats";
    for (const file of ["postpath/index.html", "postpath/pricing/index.html"]) {
      const card = (await source(file)).match(new RegExp(`<article[^>]*data-plan="${id}"[\\s\\S]*?</article>`))?.[0] || "";
      assert.deepEqual(card.match(/<li>[^<]*seats?<\/li>/g), [`<li>${words}</li>`], `${file} ${id}`);
      assert.equal(card.includes("<li>Zero-login client approval links</li>"), clientLinksIncluded(plan), `${file} ${id}`);
      assert.equal(card.includes("White-label client approvals"), id === "agency", `${file} ${id}`);
    }
  }
  const faq = "1 brand and 1 seat";
  for (const file of ["postpath/index.html", "postpath/pricing/index.html", "src/partials/postpath-faq.html", "public/postpath/llms-full.txt"]) {
    assert.ok((await source(file)).includes(faq), file);
  }
});

test("advertised brand limits match the limits PostPath enforces", async () => {
  const { POSTPATH_TIERS } = await import("../packages/social-mcp/src/billing.js");
  for (const file of ["postpath/index.html", "postpath/pricing/index.html"]) {
    const html = await source(file);
    for (const id of ["free", "starter", "growth", "agency"]) {
      const { price_usd: price, brand_limit: brands } = POSTPATH_TIERS[id];
      const card = html.match(new RegExp(`<article[^>]*data-plan="${id}"[\\s\\S]*?</article>`))?.[0] || "";
      assert.ok(card.includes(`data-price="${price}" data-brands="${brands}"`), `${file} ${id}`);
      assert.match(card, new RegExp(`<li>(?:Up to )?${brands} (?:client )?brands?</li>`), `${file} ${id}`);
      assert.match(card, /Approval Queue and Brand Memory/, `${file} ${id}`);
    }
  }
});

test("PostPath meta descriptions stay within 140 to 155 characters and og:site_name is PostPath", async () => {
  const pages = [
    "postpath/index.html",
    "postpath/pricing/index.html",
    "postpath/guide/index.html",
    "postpath/help/index.html",
    "postpath/docs/index.html",
    "postpath/developers/index.html",
    "postpath/roadmap/index.html",
    "postpath/about/index.html",
    "postpath/proof/index.html",
    "postpath/privacy/index.html",
    "postpath/terms/index.html",
    "postpath/data-deletion/index.html",
  ];
  for (const file of pages) {
    const html = await source(file);
    const description = html.match(/<meta name="description" content="([^"]+)"/)?.[1] || "";
    if (file === "postpath/index.html") {
      assert.equal(description, "Create, review, and schedule posts with PostPath. Prepare YouTube videos in your PostPath workspace and approve every upload yourself.");
    } else {
      assert.ok(description.length >= 140 && description.length <= 155, `${file} description is ${description.length} chars`);
    }
    assert.match(html, /property="og:site_name" content="PostPath"/, file);
    assert.doesNotMatch(html, /family=Sora/, file);
  }
  const home = await source("postpath/index.html");
  assert.match(home, /"@type":"FAQPage"/);
  assert.match(home, /"@type":"SoftwareApplication"/);
  assert.match(await source("public/postpath/sitemap.xml"), /https:\/\/postpath\.dev\/roadmap</);
  const robots = await source("public/postpath/robots.txt");
  for (const agent of ["GPTBot", "OAI-SearchBot", "ClaudeBot", "PerplexityBot"]) {
    assert.match(robots, new RegExp(`User-agent: ${agent}`));
  }
  const llms = await source("public/postpath/llms.txt");
  const llmsFull = await source("public/postpath/llms-full.txt");
  for (const text of [llms, llmsFull]) {
    assert.match(text, /Unified Accounts Hub/);
    assert.match(text, /compact content calendar/);
    assert.match(text, /drag-and-drop media upload and live-ranked tags/);
    assert.match(text, /https:\/\/postpath\.dev\/roadmap/);
    assert.match(text, /Meta and YouTube access for new workspaces is limited until platform review finishes/);
    assert.doesNotMatch(text, /1stStep\.ai puts you on the PostPath|1stStep\.ai gets you in the door/);
  }
});

test("PostPath marketing pages carry the compliance notes, standalone copy, and footer disclosures", async () => {
  const home = await source("postpath/index.html");
  const pricing = await source("postpath/pricing/index.html");
  const footer = await source("src/partials/postpath-site-footer.html");
  for (const html of [home, pricing]) {
    assert.match(html, /Meta and YouTube access for new workspaces is limited until platform review finishes/);
    assert.match(html, /TikTok is currently Drafts to Inbox until Direct Post Audit completes/);
    assert.match(html, /Using all 3 brands afterward requires Starter \(\$29\/mo\) or higher/);
  }
  assert.match(home, /Pancis Financial Consulting LLC d\/b\/a PostPath/);
  assert.match(home, /PostPath is independent and not affiliated with or endorsed by Meta, Google\/YouTube, TikTok, LinkedIn, Pinterest, OpenAI, Anthropic, xAI, or Cursor/);
  assert.match(footer, /Pancis Financial Consulting LLC d\/b\/a PostPath/);
  assert.match(footer, /not affiliated with or endorsed by Meta, Google\/YouTube, TikTok, LinkedIn, Pinterest, OpenAI, Anthropic, xAI, or Cursor/);
  assert.match(await source("postpath/terms/index.html"), /https:\/\/www\.youtube\.com\/t\/terms/);
  assert.match(await source("postpath/privacy/index.html"), /https:\/\/policies\.google\.com\/privacy/);
  assert.match(await source("postpath/privacy/index.html"), /https:\/\/myaccount\.google\.com\/permissions/);
  assert.match(await source("postpath/data-deletion/index.html"), /within 7 days/);
  assert.doesNotMatch(await source("postpath/data-deletion/index.html"), /within 30 days/);
});

test("PostPath terms explain renewal, canceling, refunds, and the Founding Spot", async () => {
  const html = await source("postpath/terms/index.html");
  assert.match(html, /renew automatically every month/);
  assert.match(html, /cancel anytime in Billing → Manage billing/);
  assert.match(html, /current paid billing period/);
  assert.match(html, /not refunded for a partly used month/);
  assert.match(html, /charged twice or by mistake/);
  assert.match(html, /7 days to update your card before publishing pauses/);
  assert.match(html, /one-time \$250 setup service/);
  assert.match(html, /does not include a monthly plan/);
  assert.match(html, /non-refundable once onboarding begins/);
  assert.match(html, /hello@postpath\.dev/);
  assert.match(html, /fees you paid PostPath in the 12 months/);
  assert.match(html, /AI Features, Credits &amp; Top-Up Packs/);
  assert.match(html, /0 hosted AI credits/);
  assert.match(html, /Starter includes 100/);
  assert.match(html, /Growth includes 500/);
  assert.match(html, /Agency includes 1,500/);
  assert.match(html, /do not roll over/);
  assert.match(html, /\$15 packs add 250 AI credits/);
  assert.match(html, /does not renew automatically/);
  assert.match(html, /Your Own AI Key \(BYOK\)/);
  assert.match(html, /without warranty of originality, exclusivity, accuracy, or copyright clearance/);
  assert.match(html, /“AS IS”/);
  assert.match(html, /“AS AVAILABLE.”/);
  assert.match(html, /This applies to every user, including agencies and client work/);
  assert.match(html, /Live Streaming, Custom RTMP &amp; Recording Consent/);
  assert.match(html, /must not restream unauthorized third-party broadcasts/);
  assert.match(html, /Copyright, DMCA Notices &amp; Repeat-Infringer Policy/);
  assert.match(html, /counter-notice/);
  assert.match(html, /repeat infringers/);
  assert.match(html, /Pancis Financial Consulting LLC d\/b\/a PostPath/);
  assert.doesNotMatch(html, /by 1stStep\.ai/);
});

test("PostPath privacy discloses AI providers and Live Studio without changing YouTube workspace limits", async () => {
  const html = await source("postpath/privacy/index.html");
  assert.match(html, /AI Providers &amp; Prompt Processing/);
  assert.match(html, /built-in AI Credits or Your Own AI Key/);
  assert.match(html, /stored encrypted at rest/);
  assert.match(html, /Live Studio &amp; Live Chat Data/);
  assert.match(html, /live chat messages/);
  assert.match(html, /Outside AI apps and developers cannot access YouTube data or publishing controls through PostPath/);
  assert.match(html, /YouTube always requires explicit per-post human approval/);
  assert.match(html, /These YouTube features are available only in your signed-in PostPath workspace/);
  assert.match(html, /Outside AI apps and developers cannot access YouTube account data, videos, statistics, or publishing controls through PostPath/);
  assert.match(html, /Auto-post is never available for YouTube/);
  assert.match(html, /Pancis Financial Consulting LLC d\/b\/a PostPath/);
  assert.doesNotMatch(html, /by 1stStep\.ai/);
});

test("PostPath privacy names Stripe, Resend, and what Brand Memory keeps", async () => {
  const html = await source("postpath/privacy/index.html");
  assert.match(html, /<strong>Stripe<\/strong> handles checkout, subscriptions/);
  assert.match(html, /never receives or stores your card number/);
  assert.match(html, /<strong>Resend<\/strong> delivers sign-in links, team invites, trial reminders, and alert emails/);
  assert.match(html, /last 50 approvals and rejections/);
  assert.match(html, /never copies your caption text/);
  assert.match(html, /whether you edited the draft before approving it/);
});

test("PostPath pages say TikTok Drafts are live, LinkedIn and Pinterest are coming soon, and X and Threads are not available yet", async () => {
  const pages = ["postpath/index.html", "postpath/about/index.html", "postpath/pricing/index.html", "postpath/guide/index.html", "postpath/docs/index.html", "postpath/developers/index.html", "src/partials/postpath-faq.html", "public/postpath/llms.txt", "public/postpath/llms-full.txt"];
  for (const file of pages) {
    const text = await source(file);
    const plain = text.replace(/<[^>]+>/g, "");
    assert.match(plain, /LinkedIn[^.]*coming soon/, file);
    assert.doesNotMatch(text, /YouTube, (?:and|or) (?:a )?LinkedIn|LinkedIn posts (?:go|are)|LinkedIn[^.<]*work now|LinkedIn is live|Pinterest is live|January 2027|March 2027/, file);
    assert.doesNotMatch(text, /TikTok, X, Threads, and Pinterest are not available yet/, file);
  }
  for (const file of ["postpath/about/index.html", "postpath/docs/index.html", "postpath/developers/index.html", "src/partials/postpath-faq.html", "public/postpath/llms.txt", "public/postpath/llms-full.txt"]) {
    const text = await source(file);
    assert.match(text, /TikTok Drafts to Inbox is live now/, file);
    assert.match(text, /Public Direct Post is waiting on TikTok's final audit/, file);
    assert.match(text, /Pinterest is coming soon, waiting on Pinterest Trial Access approval/, file);
    assert.match(text, /X and Threads are not available yet/, file);
  }
});

test("the homepage shows each shipped feature with its limits, then the free signup", async () => {
  const html = await source("postpath/index.html");
  const features = html.match(/<section class="section wrap features"[\s\S]*?<\/section>/)?.[0] || "";
  assert.match(features, /shown in your own time zone/);
  assert.match(features, /On Growth and Agency\. Agency can hide the PostPath logo/);
  assert.match(features, /Free has 1 seat, Starter has 2, Growth has 10, and Agency has no limit/);
  assert.match(features, /real numbers from its Facebook and Instagram posts/);
  assert.match(features, /Sign in with Google/);
  assert.doesNotMatch(features, /data-proof-link|proof page/);
  assert.match(features, /href="https:\/\/mcp\.postpath\.dev\/workspace" data-cta="Start free with 1 brand"/);
  assert.ok(html.indexOf('id="features"') < html.indexOf('id="pricing"'));
});

test("PostPath privacy says what LinkedIn shares and that its post counts are not read", async () => {
  const html = await source("postpath/privacy/index.html");
  const linkedin = html.match(/<section class="legal-card" id="linkedin">[\s\S]*?<\/section>/)?.[0] || "";
  assert.match(linkedin, /LinkedIn member ID, your name, a link to your profile picture, and the encrypted sign-in token/);
  assert.match(linkedin, /Company Pages cannot be connected yet/);
  assert.match(html, /PostPath does not read counts from LinkedIn/);
});

test("PostPath privacy says which channel totals it reads, for how long, and when they are deleted", async () => {
  const html = await source("postpath/privacy/index.html");
  const results = html.match(/<section class="legal-card" id="post-results">[\s\S]*?<\/section>/)?.[0] || "";
  assert.match(results, /followers on Facebook and Instagram, and subscribers and all-time channel views on YouTube/);
  assert.match(results, /does not read who follows or subscribes to you/);
  assert.match(results, /up to 30 days of daily counts and totals/);
  assert.match(results, /disconnecting an account deletes the counts and totals read from it/);
  assert.match(results, /never shown on client approval pages/);
  assert.match(html, /id="google-limited-use"[\s\S]*?subscriber and view totals/);
  assert.match(await source("postpath/data-deletion/index.html"), /follower, subscriber, and channel view totals/);
});

test("PostPath HTML links use clean canonical paths and host-only 308s", async () => {
  const pages = [
    "postpath/index.html",
    "postpath/about/index.html",
    "postpath/guide/index.html",
    "postpath/help/index.html",
    "postpath/pricing/index.html",
    "postpath/proof/index.html",
    "postpath/roadmap/index.html",
    "postpath/developers/index.html",
    "postpath/docs/index.html",
    "postpath/privacy/index.html",
    "postpath/terms/index.html",
    "postpath/data-deletion/index.html",
  ];
  for (const file of pages) {
    const html = await source(file);
    assert.doesNotMatch(html, /href="\/postpath\/(?:about|guide|help|pricing|proof|roadmap|developers|docs|privacy|terms|data-deletion)?\/?"/, file);
    assert.match(html, /href="\/postpath\/postpath\.css"/, file);
  }
  for (const file of ["src/partials/postpath-site-footer.html", "src/partials/postpath-legal-footer.html"]) {
    assert.doesNotMatch(await source(file), /href="\/postpath\/(?:about|guide|help|pricing|proof|roadmap|developers|docs|privacy|terms|data-deletion)?\/?"/, file);
  }
  const home = await source("postpath/index.html");
  for (const href of ["/about", "/guide", "/help", "/pricing", "/roadmap", "/developers", "/privacy", "/terms", "/data-deletion"]) {
    assert.match(home, new RegExp(`href="${href}"`), href);
  }
  const sitemap = await source("public/postpath/sitemap.xml");
  for (const loc of [
    "https://postpath.dev/",
    "https://postpath.dev/about",
    "https://postpath.dev/guide",
    "https://postpath.dev/help",
    "https://postpath.dev/proof",
    "https://postpath.dev/roadmap",
    "https://postpath.dev/pricing",
    "https://postpath.dev/developers",
    "https://postpath.dev/docs",
    "https://postpath.dev/privacy",
    "https://postpath.dev/terms",
    "https://postpath.dev/data-deletion",
  ]) {
    assert.match(sitemap, new RegExp(`<loc>${loc.replaceAll("/", "\\/")}<\\/loc>\\s*<lastmod>\\d{4}-\\d{2}-\\d{2}<\\/lastmod>`), loc);
  }
  const vercel = JSON.parse(await source("vercel.json"));
  for (const host of ["postpath.dev", "www.postpath.dev", "postpath.1ststep.ai"]) {
    for (const [from, to] of [["/postpath/roadmap/", "/roadmap"], ["/postpath/help/", "/help"], ["/postpath/proof/", "/proof"], ["/postpath/", "/"]]) {
      assert.ok(
        vercel.redirects.some((row) => row.source === from && row.destination === to && row.permanent === true && row.has?.[0]?.value === host),
        `${host} ${from} -> ${to}`,
      );
    }
  }
  assert.equal(
    vercel.redirects.some((row) => String(row.has?.[0]?.value || "").includes("1ststep.ai") && !String(row.has?.[0]?.value || "").startsWith("postpath.")),
    false,
    "1ststep.ai must keep serving /postpath/ pages without a host redirect",
  );
  assert.equal(
    vercel.redirects.some((row) => String(row.source).includes("postpath.css") || String(row.source).includes("assets")),
    false,
    "static asset paths must not be redirected",
  );
  assert.match(await source("postpath/postpath.js"), /postpathHost \? "\/roadmap" : "\/postpath\/roadmap\/"/);
  assert.match(await source("postpath/privacy/index.html"), /src="\/postpath\/postpath\.js"/);
});

test("PostPath privacy covers the Pinterest integration for app review", async () => {
  const html = await source("postpath/privacy/index.html");
  const pinterest = html.match(/<section class="legal-card" id="pinterest">[\s\S]*?<\/section>/)?.[0] || "";
  for (const scope of ["user_accounts:read", "boards:read", "pins:read", "pins:write"]) assert.ok(pinterest.includes(`<code>${scope}</code>`), scope);
  assert.match(pinterest, /Pinterest business account/);
  assert.match(pinterest, /OAuth/);
  assert.match(pinterest, /default board/);
  assert.match(pinterest, /publishes the Pins you approve/);
  assert.match(pinterest, /disconnect Pinterest in PostPath at any time, which deletes the saved account, boards, and tokens/);
  assert.doesNotMatch(pinterest, /live today|available now/);
  assert.match(await source("postpath/data-deletion/index.html"), /LinkedIn, Pinterest, and other accounts/);
});
