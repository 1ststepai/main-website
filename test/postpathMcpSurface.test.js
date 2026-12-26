import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const source = (path) => readFile(new URL(path, root), "utf8");

const DEFAULT_TOOLS = [
  "status",
  "command_center_brief",
  "upsert_profile",
  "list_accounts",
  "connect_socials",
  "upload_media",
  "create_draft",
  "update_draft",
  "score_draft",
  "request_approval",
  "schedule_post",
  "publish_post",
  "list_posts",
  "get_posting_permissions",
  "refresh_metrics",
  "get_cadence_status",
  "get_brand_cadence",
  "update_brand_cadence",
  "respace_queue",
  "get_ai_credits",
  "generate_post_copy",
  "generate_post_image",
  "save_evergreen",
  "list_evergreen",
  "recycle_evergreen",
  "list_live_destinations",
  "get_live_broadcast_status",
  "create_live_broadcast_clips",
];

const PUBLIC_SURFACES = [
  "public/llms.txt",
  "public/llms-full.txt",
  "public/postpath/llms.txt",
  "public/postpath/llms-full.txt",
  "public/postpath/server.json",
  "public/.well-known/mcp/server-card.json",
  "postpath/docs/index.html",
  "postpath/developers/index.html",
  "src/partials/postpath-mcp-tools.html",
];

test("PostPath public docs and llms.txt match the live 14-tool default MCP surface", async () => {
  const llms = await source("public/postpath/llms.txt");
  const llmsFull = await source("public/postpath/llms-full.txt");
  const rootLlms = await source("public/llms.txt");
  const rootLlmsFull = await source("public/llms-full.txt");
  const docs = await source("postpath/docs/index.html");
  const developers = await source("postpath/developers/index.html");
  const tools = await source("src/partials/postpath-mcp-tools.html");
  const card = JSON.parse(await source("public/.well-known/mcp/server-card.json"));

  for (const path of PUBLIC_SURFACES) {
    const text = await source(path);
    assert.doesNotMatch(text, /stage_media/, path);
    assert.doesNotMatch(text, /postpath-mcp\.1ststep\.ai/, path);
  }

  for (const text of [llms, llmsFull, docs, tools]) {
    for (const name of DEFAULT_TOOLS) {
      assert.match(text, new RegExp(name), name);
    }
  }

  assert.match(llms, /https:\/\/mcp\.postpath\.dev\/mcp/);
  assert.match(llms, /28 tools/);
  assert.match(llms, /POSTPATH_MCP_TOOLS=full/);
  assert.match(llms, /upload_media/);
  assert.match(llmsFull, /https:\/\/mcp\.postpath\.dev\/mcp/);
  assert.match(rootLlms, /https:\/\/mcp\.postpath\.dev\/mcp/);
  assert.match(rootLlms, /28 tools/);
  assert.match(rootLlmsFull, /upsert_profile/);
  assert.match(docs, /https:\/\/mcp\.postpath\.dev\/mcp/);
  assert.match(developers, /https:\/\/mcp\.postpath\.dev\/mcp/);
  assert.match(developers, /upload_media/);
  assert.deepEqual(card.tools, DEFAULT_TOOLS);
  assert.equal(card.transport.url, "https://mcp.postpath.dev/mcp");
  assert.equal(card.tools.length, 28);
  assert.equal(card.name, "dev.postpath/postpath");
});

test("PostPath links its official Instagram, Facebook Page, and LinkedIn Company Page in footers, schema, and LLM notes", async () => {
  const instagram = "https://www.instagram.com/post.path/";
  const facebook = "https://www.facebook.com/people/PostPath/61597651775266/";
  const linkedin = "https://www.linkedin.com/company/postpath-dev/";
  for (const path of [
    "postpath/index.html",
    "postpath/guide/index.html",
    "postpath/docs/index.html",
    "src/partials/postpath-site-footer.html",
    "src/partials/postpath-legal-footer.html",
  ]) {
    const html = await source(path);
    const footer = html.slice(html.indexOf('<footer class="footer wrap">'));
    for (const [href, label] of [[instagram, "PostPath on Instagram"], [facebook, "PostPath on Facebook"], [linkedin, "PostPath on LinkedIn"]]) {
      assert.ok(footer.includes(`<a href="${href}" target="_blank" rel="noopener noreferrer" aria-label="${label}">`), `${path}: ${label}`);
    }
  }
  const home = await source("postpath/index.html");
  const graph = JSON.parse(home.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1])["@graph"];
  assert.deepEqual(graph.find((item) => item["@type"] === "Organization").sameAs, [
    "https://www.facebook.com/profile.php?id=61597651775266",
    instagram,
    facebook,
    linkedin,
  ]);
  for (const path of ["public/postpath/llms.txt", "public/postpath/llms-full.txt"]) {
    const notes = await source(path);
    assert.ok(notes.includes(instagram) && notes.includes(facebook) && notes.includes(linkedin), path);
  }
});

test("PostPath homepage keeps the 2026 copyright and Google OAuth footer disclosure", async () => {
  const html = await source("postpath/index.html");
  assert.match(html, /© 2026 PostPath/);
  assert.match(html, /PostPath lets you connect your YouTube channel, prepare and approve videos, schedule approved uploads, and see views, likes, and comment counts\. These features are available only in your PostPath workspace\. Outside apps cannot access YouTube through PostPath\. PostPath strictly prohibits non-consensual intimate imagery \(NCII\), including AI-generated NCII, and complies with the Google API Services User Data Policy\./);
});
