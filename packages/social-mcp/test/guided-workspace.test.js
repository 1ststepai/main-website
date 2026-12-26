import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { createEngine } from "../src/engine.js";
import { createDeskServer } from "../src/desk/server.js";
import { STARTER_SETUP_PROMPT, workspacePage } from "../src/pages.js";

const PUBLIC_DIR = join(dirname(fileURLToPath(import.meta.url)), "../src/desk/public");

function tempHome() {
  return mkdtempSync(join(tmpdir(), "postpath-guided-"));
}

test("guided workspace hides vault paths, unlaunched networks, and red NEEDED badges", async () => {
  const home = tempHome();
  const env = { POSTPATH_NO_BROWSER: "1", SOCIAL_MCP_DESK_PORT: "0" };
  const engine = createEngine({ home, env });
  const desk = createDeskServer({ engine, env, port: 0 });
  try {
    await desk.start({ open: false });
    const html = await fetch(`http://127.0.0.1:${desk.port}/`).then((res) => res.text());
    assert.match(html, /Get Started/);
    assert.match(html, /Connect your socials/);
    assert.match(html, /Connect your AI/);
    assert.match(html, /Approve your first post/);
    assert.match(html, /Starter Setup Prompt/);
    assert.match(html, /Copy/);
    assert.equal(html.includes(STARTER_SETUP_PROMPT), true);
    assert.match(html, /Facebook, Instagram, and YouTube are live today/);
    assert.match(html, /coming soon/);
    assert.doesNotMatch(html, /Bluesky|Snapchat|WhatsApp|Google Business|API approval required/);
    assert.doesNotMatch(html, /NEEDED|LIMITED/);
    assert.match(html, /Create Brand|Connect Facebook/);
    assert.doesNotMatch(html, /href="\/\?tab=developer">Developer</);
    assert.doesNotMatch(html, /\/var\/lib\/postpath|vault |media_dir|SOCIAL_MCP_HOME/);
    assert.doesNotMatch(html, /PostPath enabled in Cursor/);
    const owner = await fetch(`http://127.0.0.1:${desk.port}/owner`).then((res) => res.text());
    assert.match(owner, /Pending approvals/);
    assert.match(owner, /Pending approvals|Approvals/);
    const guide = await fetch(`http://127.0.0.1:${desk.port}/guide`).then((res) => res.text());
    assert.match(guide, /Starter Setup Prompt/);
    assert.match(guide, /Copied!|Copy/);
    const missing = await fetch(`http://127.0.0.1:${desk.port}/does-not-exist`, { headers: { accept: "text/html" } });
    assert.equal(missing.status, 404);
    assert.match(await missing.text(), /Back to PostPath/);
    const jsonMissing = await fetch(`http://127.0.0.1:${desk.port}/does-not-exist`);
    assert.equal(jsonMissing.status, 404);
    assert.equal((await jsonMissing.json()).ok, false);
    const js = readFileSync(join(PUBLIC_DIR, "workspace.js"), "utf8");
    assert.match(js, /Copied!/);
    assert.doesNotMatch(js, /innerHTML/);
  } finally {
    await desk.stop();
    rmSync(home, { recursive: true, force: true });
  }
});

test("workspace page renderer never prints server filesystem paths", () => {
  const html = workspacePage({
    tab: "socials",
    profiles: [{ id: "acme", name: "Acme" }],
    connections: [{ platform: "facebook", account_label: "Acme Page", status: "connected" }],
    mcpUrl: "https://mcp.postpath.dev/mcp",
    tenantId: "user-abc",
  });
  assert.match(html, /Connected/);
  assert.match(html, /Facebook/);
  assert.doesNotMatch(html, /\/var\/lib\/|media_dir|tenant vault/);
});

test("workspace phone nav lists primary destinations and keeps secondary links in the account menu", () => {
  const html = workspacePage({
    tab: "queue",
    profiles: [{ id: "acme", name: "Acme" }],
    connections: [],
    pendingCount: 2,
    mcpUrl: "https://mcp.postpath.dev/mcp",
    tenantId: "user-abc",
    userEmail: "owner@example.com",
  });
  assert.match(html, /class="phone-nav"/);
  assert.match(html, /phone-nav[\s\S]*Command[\s\S]*Calendar[\s\S]*Approvals[\s\S]*Accounts[\s\S]*More/);
  assert.match(html, /class="count">2/);
  assert.match(html, /<dialog class="phone-sheet" id="phone-more"/);
  assert.match(html, /id="phone-more"[\s\S]*Get Started/);
  assert.match(html, /id="phone-more"[\s\S]*Connect AI/);
  assert.match(html, /id="phone-more"[\s\S]*Guide/);
  assert.doesNotMatch(html, /phone-menu/);
  assert.match(html, /viewport-fit=cover/);
  assert.doesNotMatch(html, /by 1stStep\.ai/);
  assert.match(html, /Nothing goes live until you tap Approve/);
  assert.doesNotMatch(html, /click Approve/);
});
