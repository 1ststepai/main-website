import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createEngine } from "../src/engine.js";
import { createSocialMcpServer, DEFAULT_MCP_TOOLS } from "../src/mcp/tools.js";
import { postpathInstructions } from "../src/mcp/instructions.js";

function tempHome() {
  return mkdtempSync(join(tmpdir(), "postpath-upsert-"));
}

test("default compact MCP surface exposes upsert_profile as one of 15 tools", async () => {
  const home = tempHome();
  const engine = createEngine({ home, env: { POSTPATH_NO_BROWSER: "1" } });
  try {
    const { server } = createSocialMcpServer({ engine });
    const names = Object.keys(server._registeredTools || {});
    assert.equal(DEFAULT_MCP_TOOLS.length, 15);
    assert.deepEqual(names.sort(), [...DEFAULT_MCP_TOOLS].sort());
    assert.equal(names.includes("upsert_profile"), true);
    assert.equal(names.includes("stage_media"), false);
    assert.equal(names.includes("connect_accounts"), false);
    const description = server._registeredTools.upsert_profile?.description || "";
    assert.match(description, /Create or rename a brand workspace/);
    assert.match(description, /next_action/);

    const instructions = postpathInstructions({});
    assert.match(instructions, /Default MCP tools \(15\)/);
    assert.match(instructions, /upsert_profile/);
    assert.match(instructions, /POSTPATH_MCP_TOOLS=full/);
    for (const name of DEFAULT_MCP_TOOLS) {
      assert.match(instructions, new RegExp(name));
    }

    const full = createSocialMcpServer({ engine, env: { POSTPATH_MCP_TOOLS: "full" } });
    const fullNames = Object.keys(full.server._registeredTools || {});
    assert.equal(fullNames.includes("upsert_profile"), true);
    assert.equal(fullNames.includes("stage_media"), true);
  } finally {
    await engine.oauth.stop();
    rmSync(home, { recursive: true, force: true });
  }
});

test("upsert_profile creates and renames a brand on the default MCP surface", async () => {
  const home = tempHome();
  const engine = createEngine({ home, env: { POSTPATH_NO_BROWSER: "1" } });
  try {
    const { server } = createSocialMcpServer({ engine });
    const tool = server._registeredTools?.upsert_profile;
    assert.ok(tool);

    const created = await tool.handler({ id: "northside-coffee", name: "Northside Coffee" });
    const createdText = created.content[0].text;
    assert.equal(createdText.includes("\n"), false);
    const createdPayload = JSON.parse(createdText);
    assert.equal(createdPayload.ok, true);
    assert.equal(createdPayload.profile.id, "northside-coffee");
    assert.equal(createdPayload.profile.name, "Northside Coffee");
    assert.equal(engine.store.getProfile("northside-coffee").name, "Northside Coffee");

    const renamed = await tool.handler({ id: "northside-coffee", name: "Northside Coffee Roasters" });
    const renamedPayload = JSON.parse(renamed.content[0].text);
    assert.equal(renamedPayload.ok, true);
    assert.equal(renamedPayload.profile.name, "Northside Coffee Roasters");
    assert.equal(engine.store.listProfiles().length, 1);

    const listed = await server._registeredTools.list_accounts.handler({});
    const listedPayload = JSON.parse(listed.content[0].text);
    assert.equal(listedPayload.ok, true);
    assert.equal(listedPayload.profiles.some((row) => row.id === "northside-coffee"), true);
  } finally {
    await engine.oauth.stop();
    rmSync(home, { recursive: true, force: true });
  }
});

test("upsert_profile errors return compact JSON with next_action", async () => {
  const home = tempHome();
  const engine = createEngine({ home, env: { POSTPATH_NO_BROWSER: "1" } });
  try {
    const { server } = createSocialMcpServer({ engine });
    const failed = await server._registeredTools.upsert_profile.handler({ id: "!", name: "Bad" });
    const text = failed.content[0].text;
    assert.equal(text.includes("\n"), false);
    const payload = JSON.parse(text);
    assert.equal(payload.ok, false);
    assert.equal(payload.code, "invalid_profile");
    assert.match(payload.next_action, /upsert_profile/);

    const missing = await server._registeredTools.create_draft.handler({
      profile_id: "missing-brand",
      platform: "instagram",
      caption: "Need a brand first",
    });
    const missingPayload = JSON.parse(missing.content[0].text);
    assert.equal(missingPayload.ok, false);
    assert.equal(missingPayload.code, "unknown_profile");
    assert.match(missingPayload.next_action, /upsert_profile/);
  } finally {
    await engine.oauth.stop();
    rmSync(home, { recursive: true, force: true });
  }
});
