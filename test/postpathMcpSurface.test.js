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
  "request_approval",
  "schedule_post",
  "publish_post",
  "list_posts",
  "get_posting_permissions",
  "refresh_metrics",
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
  assert.match(llms, /14 tools/);
  assert.match(llms, /POSTPATH_MCP_TOOLS=full/);
  assert.match(llms, /upload_media/);
  assert.match(llmsFull, /https:\/\/mcp\.postpath\.dev\/mcp/);
  assert.match(rootLlms, /https:\/\/mcp\.postpath\.dev\/mcp/);
  assert.match(rootLlms, /14 tools/);
  assert.match(rootLlmsFull, /upsert_profile/);
  assert.match(docs, /https:\/\/mcp\.postpath\.dev\/mcp/);
  assert.match(developers, /https:\/\/mcp\.postpath\.dev\/mcp/);
  assert.match(developers, /upload_media/);
  assert.deepEqual(card.tools, DEFAULT_TOOLS);
  assert.equal(card.transport.url, "https://mcp.postpath.dev/mcp");
  assert.equal(card.tools.length, 14);
  assert.equal(card.name, "dev.postpath/postpath");
});

test("PostPath homepage keeps the 2026 copyright and Google OAuth footer disclosure", async () => {
  const html = await source("postpath/index.html");
  assert.match(html, /© 2026 PostPath/);
  assert.match(html, /PostPath is a multi-brand social media scheduling and publishing platform that connects to user-authorized YouTube channels solely to list channels, upload user-approved videos, and read view, like, and comment counts for those videos\. PostPath strictly prohibits non-consensual intimate imagery \(NCII\), including AI-generated NCII, and complies with the Google API Services User Data Policy\./);
});
