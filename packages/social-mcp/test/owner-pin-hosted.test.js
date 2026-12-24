import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createEngine } from "../src/engine.js";
import { createDeskServer } from "../src/desk/server.js";
import { hashOwnerPin, pinRequired, safeOwnerReturnPath, verifyOwnerPin } from "../src/ownerAuth.js";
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
    SOCIAL_MCP_DESK_PORT: "48611",
    SOCIAL_MCP_OAUTH_PORT: "48612",
  };
  const engine = createEngine({ home, env: unlocked });
  const desk = createDeskServer({ engine, env: unlocked, port: 48611 });
  await assert.rejects(() => desk.start({ open: false }), /POSTPATH_OWNER_PIN/);

  const lockedEnv = { ...unlocked, POSTPATH_OWNER_PIN: "desk-pin-48611" };
  const lockedEngine = createEngine({ home, env: lockedEnv });
  const lockedDesk = createDeskServer({ engine: lockedEngine, env: lockedEnv, port: 48611 });
  try {
    await lockedDesk.start({ open: false });
    const status = await fetch("http://127.0.0.1:48611/api/status");
    assert.equal(status.status, 401);
    const homePage = await fetch("http://127.0.0.1:48611/").then((res) => res.text());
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
    SOCIAL_MCP_DESK_PORT: "48613",
    SOCIAL_MCP_OAUTH_PORT: "48614",
  };
  const engine = createEngine({ home, env });
  const desk = createDeskServer({ engine, env, port: 48613 });
  try {
    await desk.start({ open: false });
    const html = await fetch('http://127.0.0.1:48613/approve/%22%3E%3Cscript%3Ealert(1)%3C/script%3E').then((res) => res.text());
    assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
    assert.doesNotMatch(html, /"><script>/);
    assert.match(html, /name="next" value="\/workspace"/);
  } finally {
    await desk.stop();
    rmSync(home, { recursive: true, force: true });
  }
});
