import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createEngine } from "../src/engine.js";
import { createDeskServer } from "../src/desk/server.js";
import { createRuntime } from "../src/runtime.js";
import { resetRateLimits } from "../src/rateLimit.js";
import { resetMcpSessions } from "../src/mcp/http.js";

const OWNER_PIN = "owner-pin-sandbox-test";
const SANDBOX_TOKEN = "dedicated-sandbox-token-test";

async function withDesk({ port, env: extra }, fn) {
  resetRateLimits();
  const home = mkdtempSync(join(tmpdir(), "postpath-sandbox-"));
  const env = {
    POSTPATH_PUBLIC_BASE_URL: "https://mcp.postpath.test",
    POSTPATH_OWNER_PIN: OWNER_PIN,
    POSTPATH_MULTI_TENANT: "true",
    POSTPATH_NO_BROWSER: "1",
    SOCIAL_MCP_DESK_PORT: "0",
    SOCIAL_MCP_OAUTH_PORT: "0",
    ...extra,
    SOCIAL_MCP_DESK_PORT: "0",
    SOCIAL_MCP_OAUTH_PORT: "0",
  };
  const engine = createEngine({ home, env });
  const runtime = createRuntime({ home, env, engine });
  const desk = createDeskServer({ engine, env, port: 0, runtime });
  try {
    const started = await desk.start({ open: false });
    await fn({ base: "http://127.0.0.1:" + started.port, runtime });
  } finally {
    resetMcpSessions();
    await desk.stop();
    rmSync(home, { recursive: true, force: true });
  }
}

function postSandbox(base, fields) {
  return fetch(base + "/sandbox", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(fields),
  });
}

test("/sandbox fails closed when POSTPATH_SANDBOX_TOKEN is unset, even with the owner PIN", async () => {
  let pp = 49401;
  for (const extra of [{}, { POSTPATH_SANDBOX_TOKEN: "" }, { POSTPATH_SANDBOX_TOKEN: "   " }]) {
    pp += 2;
    await withDesk({ port: pp, env: extra }, async ({ base }) => {
      for (const fields of [{ sandbox_token: OWNER_PIN }, { owner_pin: OWNER_PIN }, { sandbox_token: "" }, {}]) {
        resetRateLimits();
    const res = await postSandbox(base, fields);
        const text = await res.text();
        assert.equal(res.status, 503, JSON.stringify({ extra, fields }));
        assert.match(text, /sandbox_unconfigured/);
        assert.doesNotMatch(text, /Workspace id/);
      }
    });
  }
});

test("/sandbox accepts only the dedicated POSTPATH_SANDBOX_TOKEN", async () => {
  await withDesk({ port: 49403, env: { POSTPATH_SANDBOX_TOKEN: SANDBOX_TOKEN } }, async ({ base }) => {
    for (const fields of [
      { sandbox_token: "wrong-token" },
      { sandbox_token: OWNER_PIN },
      { owner_pin: OWNER_PIN },
      { sandbox_token: SANDBOX_TOKEN + "x" },
      {},
    ]) {
      resetRateLimits();
    const res = await postSandbox(base, fields);
      const text = await res.text();
      assert.equal(res.status, 403, JSON.stringify(fields));
      assert.doesNotMatch(text, /Workspace id/);
    }
    resetRateLimits();
    const ok = await postSandbox(base, { sandbox_token: SANDBOX_TOKEN });
    const html = await ok.text();
    assert.equal(ok.status, 200);
    assert.match(html, /Isolated reviewer sandbox/);
    assert.match(html, /Workspace id: <code>sandbox-/);
  });
});
