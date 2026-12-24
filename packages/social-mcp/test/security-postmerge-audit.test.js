import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createEngine } from "../src/engine.js";
import { createDeskServer } from "../src/desk/server.js";
import { createRuntime } from "../src/runtime.js";
import { resetRateLimits } from "../src/rateLimit.js";
import { resetMcpSessions } from "../src/mcp/http.js";
import {
  downloadHttpsMedia,
  fetchHardenedHttps,
  MEDIA_IMPORT_CONCURRENCY,
  privateIp,
  resetMediaImportSlots,
  signUploadToken,
  uploadTokenTenantId,
  verifyUploadToken,
  withMediaImportSlot,
} from "../src/mediaAssets.js";
import { safeOwnerReturnPath, workspaceReturnPath } from "../src/ownerAuth.js";
import { publicSignupAllowed } from "../src/tenants.js";

function tempHome() {
  return mkdtempSync(join(tmpdir(), "postpath-postmerge-"));
}

function pkce() {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

async function withHostedDesk({ port, oauthPort, envExtra = {}, fetchImpl, lookupImpl }, fn) {
  resetRateLimits();
  resetMediaImportSlots();
  const home = tempHome();
  const env = {
    POSTPATH_PUBLIC_BASE_URL: "https://mcp.postpath.test",
    POSTPATH_OWNER_PIN: "owner-pin-postmerge",
    POSTPATH_MULTI_TENANT: "true",
    POSTPATH_NO_BROWSER: "1",
    SOCIAL_MCP_DESK_PORT: String(port),
    SOCIAL_MCP_OAUTH_PORT: String(oauthPort),
    ...envExtra,
  };
  const engine = createEngine({ home, env, fetchImpl, lookupImpl });
  const runtime = createRuntime({ home, env, engine, fetchImpl });
  const desk = createDeskServer({ engine, env, port, runtime });
  await desk.start({ open: false });
  try {
    await fn({
      engine,
      runtime,
      env,
      home,
      base: `http://127.0.0.1:${port}`,
      origin: "https://mcp.postpath.test",
      resource: "https://mcp.postpath.test/mcp",
    });
  } finally {
    resetMcpSessions();
    resetRateLimits();
    resetMediaImportSlots();
    await desk.stop();
    rmSync(home, { recursive: true, force: true });
  }
}

async function workspaceCookie(base, tenantId, pin) {
  const login = await fetch(`${base}/workspace/session`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ tenant_id: tenantId, pin, next: "/workspace" }),
    redirect: "manual",
  });
  return /postpath_tenant=[^;]+/.exec(login.headers.get("set-cookie") || "")?.[0] || "";
}

test("SSRF blocks NAT64 and IPv4-embedded IPv6 private addresses", async () => {
  assert.equal(privateIp("64:ff9b::7f00:1"), true);
  assert.equal(privateIp("64:ff9b::127.0.0.1"), true);
  assert.equal(privateIp("64:ff9b::a9fe:a9fe"), true);
  assert.equal(privateIp("64:ff9b::a00:1"), true);
  assert.equal(privateIp("64:ff9b:1:7f00:0:100::"), true);
  assert.equal(privateIp("::127.0.0.1"), true);
  assert.equal(privateIp("::ffff:0:127.0.0.1"), true);
  assert.equal(privateIp("64:ff9b::808:808"), false);
  await assert.rejects(
    () =>
      downloadHttpsMedia("https://cdn.example.com/dot.png", async () => ({ ok: true, status: 200, headers: { get: () => "image/png" } }), {
        lookupImpl: async () => [{ address: "64:ff9b::7f00:1" }],
      }),
    /private hosts/,
  );
});

test("hardened HTTPS resolves DNS once and pins the validated address", async () => {
  let lookups = 0;
  const hops = [];
  const fetched = await fetchHardenedHttps("https://cdn.example.com/client.json", fetch, {
    lookupImpl: async () => {
      lookups += 1;
      return [{ address: "1.1.1.1", family: 4 }];
    },
    requestImpl: async (url, pin) => {
      hops.push({ href: String(url), ...pin });
      return {
        ok: true,
        status: 200,
        headers: { get: () => "application/json" },
        arrayBuffer: async () => Buffer.from(JSON.stringify({ redirect_uris: ["https://app.example/cb"] })),
      };
    },
  });
  assert.equal(lookups, 1);
  assert.equal(hops.length, 1);
  assert.equal(hops[0].pinnedAddress, "1.1.1.1");
  assert.equal(hops[0].servername, "cdn.example.com");
  assert.equal(typeof hops[0].lookup, "function");
  await new Promise((resolve, reject) => {
    hops[0].lookup("cdn.example.com", {}, (error, address, family) => {
      try {
        assert.equal(error, null);
        assert.equal(address, "1.1.1.1");
        assert.equal(family, 4);
        resolve();
      } catch (err) {
        reject(err);
      }
    });
  });
  assert.ok(fetched?.bytes?.length);
});

test("OAuth authorize return path survives workspace sign-in", async () => {
  assert.equal(workspaceReturnPath("/oauth/authorize?response_type=code"), "/oauth/authorize?response_type=code");
  assert.equal(safeOwnerReturnPath("/oauth/authorize"), "/oauth/authorize");
  await withHostedDesk({ port: 49301, oauthPort: 49302 }, async ({ base, resource }) => {
    const client = await fetch(`${base}/oauth/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ redirect_uris: ["http://127.0.0.1:9/cb"], client_name: "Signed Out Client" }),
    }).then((res) => res.json());
    const { challenge } = pkce();
    const authUrl = new URL(`${base}/oauth/authorize`);
    authUrl.searchParams.set("response_type", "code");
    authUrl.searchParams.set("client_id", client.client_id);
    authUrl.searchParams.set("redirect_uri", "http://127.0.0.1:9/cb");
    authUrl.searchParams.set("code_challenge", challenge);
    authUrl.searchParams.set("code_challenge_method", "S256");
    authUrl.searchParams.set("resource", resource);
    const signedOut = await fetch(authUrl).then((res) => res.text());
    assert.match(signedOut, /Sign in to your workspace/);
    const next = (/name="next" value="([^"]+)"/.exec(signedOut)?.[1] || "").replaceAll("&amp;", "&");
    assert.match(next, /^\/oauth\/authorize\?/);
    assert.match(next, /client_id=/);
    const login = await fetch(`${base}/workspace/session`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ tenant_id: "owner", pin: "owner-pin-postmerge", next }),
      redirect: "manual",
    });
    assert.equal(login.status, 302);
    assert.equal(login.headers.get("location"), next);
    const cookie = /postpath_tenant=[^;]+/.exec(login.headers.get("set-cookie") || "")?.[0];
    const consent = await fetch(`${base}${next}`, { headers: { cookie } }).then((res) => res.text());
    assert.match(consent, /Approve this connection/);
    assert.match(consent, /Signed Out Client/);
  });
});

test("PIN lockout applies to approve and owner session", async () => {
  await withHostedDesk({ port: 49311, oauthPort: 49312 }, async ({ engine, base, origin }) => {
    const cookie = await workspaceCookie(base, "owner", "owner-pin-postmerge");
    await engine.upsertProfile({ id: "acme", name: "Acme" });
    const draft = await engine.createDraft({ profile_id: "acme", platform: "x", caption: "Lock me" });
    const approvePath = new URL(draft.approval_url).pathname;
    for (let i = 0; i < 5; i += 1) {
      const failed = await fetch(`${base}${approvePath}`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", origin, cookie },
        body: new URLSearchParams({ decision: "approve", owner_pin: "wrong-pin" }),
      });
      assert.equal(failed.status, 401);
    }
    const lockedApprove = await fetch(`${base}${approvePath}`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", origin, cookie },
      body: new URLSearchParams({ decision: "approve", owner_pin: "wrong-pin" }),
    });
    assert.equal(lockedApprove.status, 429);

    resetRateLimits();
    const csrfPage = await fetch(`${base}/owner?next=/owner`, { headers: { cookie } }).then((res) => res.text());
    const csrf = /name="csrf" value="([^"]+)"/.exec(csrfPage)?.[1];
    assert.ok(csrf);
    for (let i = 0; i < 5; i += 1) {
      const failed = await fetch(`${base}/owner/session`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", origin, cookie },
        body: new URLSearchParams({ next: "/owner", csrf, owner_pin: "wrong-pin" }),
      });
      assert.equal(failed.status, 401);
    }
    const lockedOwner = await fetch(`${base}/owner/session`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", origin, cookie },
      body: new URLSearchParams({ next: "/owner", csrf, owner_pin: "wrong-pin" }),
    });
    assert.equal(lockedOwner.status, 429);
  });
});

test("hosted public signup stays closed unless the env flag is set", async () => {
  assert.equal(publicSignupAllowed({ POSTPATH_PUBLIC_BASE_URL: "https://mcp.postpath.test", POSTPATH_MULTI_TENANT: "true" }), false);
  assert.equal(
    publicSignupAllowed({
      POSTPATH_PUBLIC_BASE_URL: "https://mcp.postpath.test",
      POSTPATH_MULTI_TENANT: "true",
      POSTPATH_ALLOW_PUBLIC_SIGNUP: "true",
    }),
    true,
  );

  await withHostedDesk({ port: 49321, oauthPort: 49322 }, async ({ base }) => {
    const page = await fetch(`${base}/workspace`).then((res) => res.text());
    assert.doesNotMatch(page, /Create isolated workspace/);
    assert.match(page, /Public signups open soon/);
    assert.match(page, /https:\/\/postpath.dev\/#waitlist/);
    const closed = await fetch(`${base}/workspace/create`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ name: "Nope", pin: "closed-pin", email: "closed@example.com" }),
    });
    assert.equal(closed.status, 403);
    const payload = await closed.json();
    assert.equal(payload.code, "public_signup_closed");
  });

  await withHostedDesk({ port: 49323, oauthPort: 49324, envExtra: { POSTPATH_ALLOW_PUBLIC_SIGNUP: "true" } }, async ({ base }) => {
    const page = await fetch(`${base}/workspace`).then((res) => res.text());
    assert.match(page, /Create isolated workspace/);
    const created = await fetch(`${base}/workspace/create`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ name: "Open", pin: "opened-pin", email: "open@example.com" }),
    });
    assert.equal(created.status, 200);
    const html = await created.text();
    assert.match(html, /Workspace created/);
    assert.match(html, /href="\/workspace"/);
    const shortPin = await fetch(`${base}/workspace/create`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ name: "Short", pin: "short", email: "short@example.com" }),
    });
    assert.equal(shortPin.status, 400);
  });
});

test("upload tokens carry tenant id and media import slots are per tenant", async () => {
  const token = signUploadToken({ assetId: "asset_1", mime: "image/png", size: 12, tenantId: "user-abc" }, "k".repeat(32));
  assert.equal(uploadTokenTenantId(token), "user-abc");
  const payload = verifyUploadToken(token, "k".repeat(32));
  assert.equal(payload.tenant_id, "user-abc");
  assert.throws(() => verifyUploadToken(token, "z".repeat(32)), /Upload link is not valid/);

  resetMediaImportSlots();
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const jobs = Array.from({ length: MEDIA_IMPORT_CONCURRENCY }, () => withMediaImportSlot(() => gate, "tenant-a"));
  await assert.rejects(() => withMediaImportSlot(async () => "nope", "tenant-a"), /Too many media imports/);
  const other = withMediaImportSlot(async () => "ok", "tenant-b");
  assert.equal(await other, "ok");
  release();
  await Promise.all(jobs);
  resetMediaImportSlots();
});
