import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createEngine } from "../src/engine.js";
import { createDeskServer } from "../src/desk/server.js";
import { hashOwnerPin, issueOwnerSession, pinRequired, safeOwnerReturnPath, verifyOwnerPin } from "../src/ownerAuth.js";
import { workspaceSignInPage } from "../src/pages.js";
import { requiresPublicAuth } from "../src/publicUrl.js";

function tempHome() {
  return mkdtempSync(join(tmpdir(), "postpath-pin-"));
}

test("hosted public bind requires a PIN and hashed PIN verifies", () => {
  assert.equal(requiresPublicAuth({ POSTPATH_PUBLIC_BASE_URL: "https://mcp.postpath.dev" }), true);
  assert.equal(pinRequired({ POSTPATH_PUBLIC_BASE_URL: "https://mcp.postpath.dev" }), true);
  assert.equal(pinRequired({}), false);
  const hashed = hashOwnerPin("s3cret-pin");
  assert.equal(verifyOwnerPin("s3cret-pin", { POSTPATH_OWNER_PIN_HASH: hashed }), true);
  assert.equal(verifyOwnerPin("wrong", { POSTPATH_OWNER_PIN_HASH: hashed }), false);
  assert.equal(verifyOwnerPin("anything", { POSTPATH_PUBLIC_BASE_URL: "https://mcp.postpath.dev" }), false);
});

test("hosted desk refuses to start unlocked and locks read pages", async () => {
  const home = tempHome();
  const unlocked = {
    POSTPATH_PUBLIC_BASE_URL: "https://mcp.postpath.dev",
    POSTPATH_NO_BROWSER: "1",
    SOCIAL_MCP_DESK_PORT: "0",
    SOCIAL_MCP_OAUTH_PORT: "0",
  };
  const engine = createEngine({ home, env: unlocked });
  const desk = createDeskServer({ engine, env: unlocked, port: 0 });
  await assert.rejects(() => desk.start({ open: false }), /POSTPATH_OWNER_PIN/);

  const lockedEnv = { ...unlocked, POSTPATH_OWNER_PIN: "desk-pin-48611" };
  const lockedEngine = createEngine({ home, env: lockedEnv });
  const lockedDesk = createDeskServer({ engine: lockedEngine, env: lockedEnv, port: 0 });
  try {
    await lockedDesk.start({ open: false });
    const status = await fetch(`http://127.0.0.1:${lockedDesk.port}/api/status`);
    assert.equal(status.status, 401);
    const homePage = await fetch(`http://127.0.0.1:${lockedDesk.port}/`).then((res) => res.text());
    assert.match(homePage, /workspace|PIN|sign in/i);
    assert.doesNotMatch(homePage, /Connect accounts/);
  } finally {
    await lockedDesk.stop();
    rmSync(home, { recursive: true, force: true });
  }
});

test("workspace sign-in does not reflect unsanitized request paths", async () => {
  assert.equal(safeOwnerReturnPath('/approve/"><script>alert(1)</script>'), "/");
  assert.equal(safeOwnerReturnPath("/approve/abc.def"), "/approve/abc.def");
  assert.equal(
    safeOwnerReturnPath("/oauth/authorize?response_type=code&client_id=abc&redirect_uri=http%3A%2F%2F127.0.0.1%3A9%2Fcb"),
    "/oauth/authorize?response_type=code&client_id=abc&redirect_uri=http%3A%2F%2F127.0.0.1%3A9%2Fcb",
  );
  assert.equal(
    safeOwnerReturnPath("/oauth/authorize?redirect_uri=https://app.example/cb"),
    "/oauth/authorize?redirect_uri=https://app.example/cb",
  );
  assert.equal(safeOwnerReturnPath("https://evil.example/oauth/authorize"), "/");
  assert.equal(safeOwnerReturnPath("//evil.example/oauth/authorize"), "/");
  const page = workspaceSignInPage({ next: '/"><script>alert(1)</script>' });
  assert.doesNotMatch(page, /<script>alert\(1\)<\/script>/);
  assert.match(page, /name="next" value="\/workspace"/);

  const home = tempHome();
  const env = {
    POSTPATH_PUBLIC_BASE_URL: "https://mcp.postpath.dev",
    POSTPATH_OWNER_PIN: "desk-pin-48613",
    POSTPATH_NO_BROWSER: "1",
    SOCIAL_MCP_DESK_PORT: "0",
    SOCIAL_MCP_OAUTH_PORT: "0",
  };
  const engine = createEngine({ home, env });
  const desk = createDeskServer({ engine, env, port: 0 });
  try {
    await desk.start({ open: false });
    const html = await fetch(`http://127.0.0.1:${desk.port}/approve/%22%3E%3Cscript%3Ealert(1)%3C/script%3E`).then((res) => res.text());
    assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
    assert.doesNotMatch(html, /"><script>/);
    assert.match(html, /name="next" value="\/workspace"/);
  } finally {
    await desk.stop();
    rmSync(home, { recursive: true, force: true });
  }
});

test("a hosted install with one workspace asks for the PIN before any change", async () => {
  const home = tempHome();
  const origin = "https://mcp.postpath.test";
  const env = { POSTPATH_PUBLIC_BASE_URL: origin, POSTPATH_MULTI_TENANT: "0", POSTPATH_OWNER_PIN: "desk-pin-48615", POSTPATH_NO_BROWSER: "1", SOCIAL_MCP_DESK_PORT: "0", SOCIAL_MCP_OAUTH_PORT: "0" };
  const engine = createEngine({ home, env });
  const desk = createDeskServer({ engine, env, port: 0 });
  assert.equal(desk.runtime.enabled, false);
  await engine.upsertProfile({ id: "acme", name: "Acme" });
  let base = "";
  const post = (path, fields, cookie = "") => fetch(`${base}${path}`, { method: "POST", headers: { origin, ...(cookie ? { cookie } : {}) }, body: new URLSearchParams(fields), redirect: "manual" });
  try {
    await desk.start({ open: false });
    base = `http://127.0.0.1:${desk.port}`;
    for (const [path, fields] of [
      ["/workspace/brand", { name: "Intruder" }],
      ["/workspace/brand/logo", { profile_id: "acme", logo_url: "https://93.184.216.34/x.png" }],
      ["/workspace/brand/delete", { profile_id: "acme" }],
      ["/workspace/disconnect", { profile_id: "acme", platform: "facebook" }],
      ["/workspace/ai/disconnect", { app_id: "x" }],
      ["/owner/post/delete", { post_id: "x" }],
      ["/owner/trust", { profile_id: "acme", trust: "auto" }],
    ]) assert.equal((await post(path, fields)).status, 401, path);
    assert.deepEqual(engine.store.listProfiles().map((row) => row.id), ["acme"]);
    assert.equal((await fetch(`${base}/oauth/callback?code=x&state=y`, { redirect: "manual" })).status, 401);
    assert.equal((await fetch(`${base}/workspace`, { redirect: "manual" })).headers.get("location"), "/");
    assert.match(await (await fetch(`${base}/`)).text(), /PIN/);

    const client = await (await fetch(`${base}/oauth/register`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ client_name: "App", redirect_uris: ["https://app.example/cb"] }) })).json();
    const authorize = `/oauth/authorize?${new URLSearchParams({ response_type: "code", client_id: client.client_id, redirect_uri: "https://app.example/cb", code_challenge: "a".repeat(43), code_challenge_method: "S256", state: "s" })}`;
    const consent = await (await fetch(`${base}${authorize}`)).text();
    const consentId = /name="consent_id" value="([^"]+)"/.exec(consent)[1];
    const refused = await post(new URL(/<form[^>]+action="([^"]+)"/.exec(consent)[1], base).pathname, { consent_id: consentId, decision: "approve", scope: "drafts:write" });
    assert.equal(refused.status, 401, "an AI app cannot be connected without the PIN");

    const pinFp = desk.runtime.pinFingerprint("owner");
    const cookie = `postpath_owner=${issueOwnerSession(engine.store.key, { pinOk: true, tenantId: "owner", pinFp })}`;
    assert.equal((await post("/workspace/brand/delete", { profile_id: "acme" }, cookie)).status, 303);
    assert.deepEqual(engine.store.listProfiles(), []);
  } finally {
    await desk.stop();
    rmSync(home, { recursive: true, force: true });
  }
});
