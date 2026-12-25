import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createEngine } from "../src/engine.js";
import { createDeskServer } from "../src/desk/server.js";
import { createRuntime } from "../src/runtime.js";
import { resetMcpSessions } from "../src/mcp/http.js";

function tempHome() {
  return mkdtempSync(join(tmpdir(), "postpath-tenant-"));
}

test("tenant isolation: user A cannot read or write user B brands or queue", async () => {
  const home = tempHome();
  const env = {
    POSTPATH_PUBLIC_BASE_URL: "https://mcp.postpath.test",
    POSTPATH_OWNER_PIN: "owner-pin-tenant",
    POSTPATH_SANDBOX_TOKEN: "sandbox-token-tenant",
    POSTPATH_MULTI_TENANT: "true",
    POSTPATH_ALLOW_PUBLIC_SIGNUP: "true",
    POSTPATH_NO_BROWSER: "1",
    SOCIAL_MCP_DESK_PORT: "48601",
    SOCIAL_MCP_OAUTH_PORT: "48602",
  };
  const owner = createEngine({ home, env });
  const runtime = createRuntime({ home, env, engine: owner });
  const desk = createDeskServer({ engine: owner, env, port: 48601, runtime });
  try {
    await owner.upsertProfile({ id: "owner-brand", name: "Owner Brand" });
    await owner.createDraft({ profile_id: "owner-brand", platform: "facebook", caption: "Owner queue item" });

    await desk.start({ open: false });
    const createdA = await fetch("http://127.0.0.1:48601/workspace/create", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ name: "User A", pin: "aaaa-pin", email: "a@example.com" }),
    }).then((res) => res.text());
    const tenantA = /Workspace id: <code>([^<]+)<\/code>/.exec(createdA)?.[1];
    assert.ok(tenantA);

    const createdB = await fetch("http://127.0.0.1:48601/workspace/create", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ name: "User B", pin: "bbbb-pin", email: "b@example.com" }),
    }).then((res) => res.text());
    const tenantB = /Workspace id: <code>([^<]+)<\/code>/.exec(createdB)?.[1];
    assert.ok(tenantB);
    assert.notEqual(tenantA, tenantB);

    const engineA = runtime.engineFor(tenantA);
    const engineB = runtime.engineFor(tenantB);
    await engineA.upsertProfile({ id: "brand-a", name: "Brand A" });
    await engineA.createDraft({ profile_id: "brand-a", platform: "facebook", caption: "A only" });
    await engineB.upsertProfile({ id: "brand-b", name: "Brand B" });
    await engineB.createDraft({ profile_id: "brand-b", platform: "facebook", caption: "B only" });

    const listedA = await engineA.listAccounts();
    const listedB = await engineB.listAccounts();
    assert.deepEqual(listedA.profiles.map((row) => row.id), ["brand-a"]);
    assert.deepEqual(listedB.profiles.map((row) => row.id), ["brand-b"]);
    assert.equal(listedA.profiles.some((row) => row.id === "owner-brand" || row.id === "brand-b"), false);
    assert.equal(listedB.profiles.some((row) => row.id === "owner-brand" || row.id === "brand-a"), false);

    const postsA = await engineA.listPosts({});
    const postsB = await engineB.listPosts({});
    assert.equal(postsA.posts.every((post) => post.profile_id === "brand-a"), true);
    assert.equal(postsB.posts.every((post) => post.profile_id === "brand-b"), true);
    assert.equal(engineB.store.getProfile("brand-a"), null);
    assert.equal(engineA.store.getProfile("brand-b"), null);
    assert.equal(owner.store.getProfile("brand-a"), null);

    await assert.rejects(() => engineB.createDraft({ profile_id: "brand-a", platform: "facebook", caption: "steal" }), /Unknown profile/);

    const sandboxHtml = await fetch("http://127.0.0.1:48601/sandbox", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ sandbox_token: "sandbox-token-tenant" }),
    }).then((res) => res.text());
    const sandboxId = /Workspace id: <code>([^<]+)<\/code>/.exec(sandboxHtml)?.[1];
    assert.ok(sandboxId);
    const sandbox = runtime.engineFor(sandboxId);
    const sandboxListed = await sandbox.listAccounts();
    assert.equal(sandboxListed.profiles.length, 0);
    assert.equal(sandbox.store.listPosts({}).length, 0);
  } finally {
    resetMcpSessions();
    await desk.stop();
    rmSync(home, { recursive: true, force: true });
  }
});
