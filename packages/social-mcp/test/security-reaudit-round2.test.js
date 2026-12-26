import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createEngine } from "../src/engine.js";
import { createDeskServer } from "../src/desk/server.js";
import { createRuntime } from "../src/runtime.js";
import { resetRateLimits } from "../src/rateLimit.js";
import { resetMcpSessions } from "../src/mcp/http.js";
import { resolveClient } from "../src/mcp/auth.js";
import { publishMetaReel } from "../src/publish/meta.js";
import { MEDIA_IMPORT_CONCURRENCY, resetMediaImportSlots } from "../src/mediaAssets.js";
import { approvalIsValid } from "../src/approval.js";

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

function tempHome() {
  return mkdtempSync(join(tmpdir(), "postpath-round2-"));
}

async function withHostedDesk({ port, oauthPort, envExtra = {}, fetchImpl, lookupImpl }, fn) {
  resetRateLimits();
  resetMediaImportSlots();
  const home = tempHome();
  const env = {
    POSTPATH_PUBLIC_BASE_URL: "https://mcp.postpath.test",
    POSTPATH_OWNER_PIN: "owner-pin-round2",
    POSTPATH_MULTI_TENANT: "true",
    POSTPATH_NO_BROWSER: "1",
    SOCIAL_MCP_DESK_PORT: "0",
    SOCIAL_MCP_OAUTH_PORT: "0",
    META_APP_ID: "meta-id",
    META_APP_SECRET: "meta-secret",
    ...envExtra,
    SOCIAL_MCP_DESK_PORT: "0",
    SOCIAL_MCP_OAUTH_PORT: "0",
  };
  const engine = createEngine({ home, env, fetchImpl, lookupImpl });
  const runtime = createRuntime({ home, env, engine, fetchImpl });
  const desk = createDeskServer({ engine, env, port: 0, runtime });
  const started = await desk.start({ open: false });
  try {
    await fn({ engine, runtime, env, home, base: `http://127.0.0.1:${started.port}` });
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
  return {
    status: login.status,
    location: login.headers.get("location"),
    cookie: /postpath_tenant=[^;]+/.exec(login.headers.get("set-cookie") || "")?.[0] || "",
  };
}

test("oauth connect and callback require the matching workspace session", async () => {
  await withHostedDesk({ port: 49201, oauthPort: 49202 }, async ({ runtime, base }) => {
    const created = runtime.tenants.createTenant({
      name: "Linker",
      pin: "link1-pin",
      email: "link@example.com",
      email_normalized: "link@example.com",
    });
    const other = runtime.tenants.createTenant({
      name: "Other",
      pin: "link2-pin",
      email: "other-link@example.com",
      email_normalized: "other-link@example.com",
    });
    const owner = await workspaceCookie(base, created.tenant.id, "link1-pin");
    const strangerTenant = await workspaceCookie(base, other.tenant.id, "link2-pin");
    const tenantEngine = runtime.engineFor(created.tenant.id);
    await tenantEngine.upsertProfile({ id: "acme", name: "Acme" });
    const started = await tenantEngine.connectAccounts("acme", { platforms: ["meta"], open: false });
    const connectUrl = started.authorize_url.replace(/https?:\/\/[^/]+/, base);

    const signedOut = await fetch(connectUrl, { redirect: "manual" });
    assert.equal(signedOut.status, 401);
    assert.equal(signedOut.headers.get("set-cookie"), null);

    const wrongWorkspace = await fetch(connectUrl, { headers: { cookie: strangerTenant.cookie }, redirect: "manual" });
    assert.equal(wrongWorkspace.status, 403);

    const allowed = await fetch(connectUrl, { headers: { cookie: owner.cookie }, redirect: "manual" });
    assert.equal(allowed.status, 302);
    const nonceCookie = /postpath_oauth_nonce=[^;]+/.exec(allowed.headers.get("set-cookie") || "")?.[0] || "";
    assert.match(decodeURIComponent(nonceCookie), new RegExp(`${created.tenant.id}:`));

    const state = new URL(started.authorize_url).searchParams.get("state");
    const callback = `${base}/oauth/callback?code=abc&state=${encodeURIComponent(state)}`;
    const signedOutCallback = await fetch(callback, { headers: { cookie: nonceCookie } });
    assert.equal(signedOutCallback.status, 401);
    const wrongCallback = await fetch(callback, { headers: { cookie: `${strangerTenant.cookie}; ${nonceCookie}` } });
    assert.equal(wrongCallback.status, 403);
  });
});

test("one unauthenticated flood cannot exhaust the global API budget", async () => {
  await withHostedDesk({ port: 49211, oauthPort: 49212 }, async ({ base }) => {
    const session = await workspaceCookie(base, "owner", "owner-pin-round2");
    const csrfPage = await fetch(`${base}/owner?next=/owner`, { headers: { cookie: session.cookie } }).then((res) => res.text());
    const csrf = /name="csrf" value="([^"]+)"/.exec(csrfPage)?.[1];
    const signedIn = await fetch(`${base}/owner/session`, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        origin: "https://mcp.postpath.test",
        cookie: session.cookie,
      },
      body: new URLSearchParams({ next: "/owner", csrf, owner_pin: "owner-pin-round2" }),
      redirect: "manual",
    });
    const ownerCookie = /postpath_owner=[^;]+/.exec(signedIn.headers.get("set-cookie") || "")?.[0] || "";
    let sawThrottle = false;
    for (let i = 0; i < 80; i += 1) {
      const res = await fetch(`${base}/api/status`);
      if (res.status === 429) sawThrottle = true;
      else assert.equal(res.status, 401);
    }
    assert.equal(sawThrottle, true);
    const healthy = await fetch(`${base}/api/status`, { headers: { cookie: `${session.cookie}; ${ownerCookie}` } });
    assert.equal(healthy.status, 200);
  });
});

test("workspace sign-in redirects to /workspace instead of a missing desk root", async () => {
  await withHostedDesk({ port: 49221, oauthPort: 49222 }, async ({ base }) => {
    const login = await workspaceCookie(base, "owner", "owner-pin-round2");
    assert.equal(login.status, 302);
    assert.equal(login.location, "/workspace");
    const page = await fetch(`${base}/workspace`);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /Sign in to PostPath/);
  });
});

test("media imports honor a concurrency cap and rejected uploads are unlinked", async () => {
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  let started = 0;
  await withHostedDesk(
    {
      port: 49231,
      oauthPort: 49232,
      lookupImpl: async () => [{ address: "1.1.1.1", family: 4 }],
      fetchImpl: async () => {
        started += 1;
        await gate;
        return {
          ok: true,
          status: 200,
          headers: { get: (name) => (name === "content-type" ? "image/png" : null) },
          arrayBuffer: async () => PNG,
        };
      },
    },
    async ({ engine, home, base }) => {
      const jobs = Array.from({ length: MEDIA_IMPORT_CONCURRENCY }, () =>
        engine.importMedia({ source: "https://cdn.example.com/dot.png" }),
      );
      while (started < MEDIA_IMPORT_CONCURRENCY) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      await assert.rejects(() => engine.importMedia({ source: "https://cdn.example.com/dot.png" }), /Too many media imports/);
      release();
      await Promise.all(jobs);

      await engine.upsertProfile({ id: "acme", name: "Acme" });
      const upload = await engine.createUploadUrl({ filename: "bad.png", mime: "image/png", size: 12 });
      const rejected = await fetch(upload.upload_url.replace(/https?:\/\/[^/]+/, base), {
        method: "PUT",
        headers: { "content-type": "image/png" },
        body: Buffer.from("<html>nope</html>"),
      });
      assert.equal(rejected.status, 400);
      const leftovers = readdirSync(join(home, "media"), { recursive: true }).filter((name) => String(name).includes("bad.png") || String(name).endsWith(".part"));
      assert.deepEqual(leftovers, []);
    },
  );
});

test("oauth client metadata fetch uses the hardened SSRF validator", async () => {
  const store = { readMcpAuth: () => ({ clients: {} }) };
  assert.equal(await resolveClient(store, "https://127.0.0.1/client.json", async () => ({ ok: true })), null);
  assert.equal(await resolveClient(store, "https://[::ffff:127.0.0.1]/client.json", async () => ({ ok: true })), null);
  assert.equal(
    await resolveClient(store, "https://metadata.example/client.json", async () => ({
      ok: false,
      status: 302,
      headers: { get: (name) => (name === "location" ? "https://169.254.169.254/latest" : null) },
    })),
    null,
  );
});

test("instagram drafts keep plain image URLs as images", async () => {
  const home = tempHome();
  const engine = createEngine({ home, env: { POSTPATH_NO_BROWSER: "1" } });
  try {
    await engine.upsertProfile({ id: "acme", name: "Acme" });
    const draft = await engine.createDraft({
      profile_id: "acme",
      platform: "instagram",
      caption: "Photo",
      media_url: "https://cdn.example.com/photo.jpg",
    });
    assert.equal(draft.post.media_content_type, "image/jpeg");
    const calls = [];
    await publishMetaReel({
      post: { ...draft.post, privacy_status: "public" },
      platform: "instagram",
      connection: { instagram_id: "ig1" },
      secrets: { page_access_token: "token" },
      fetchImpl: async (url, init) => {
        calls.push(String(init?.body || ""));
        const href = String(url);
        const payload = href.includes("/media_publish")
          ? { id: "ig-published" }
          : href.includes("fields=status_code")
            ? { status_code: "FINISHED" }
            : { id: "container-1" };
        return { ok: true, status: 200, text: async () => JSON.stringify(payload) };
      },
    });
    assert.equal(calls.some((body) => body.includes("image_url=")), true);
    assert.equal(calls.some((body) => body.includes("media_type=REELS")), false);
  } finally {
    await engine.oauth.stop();
    rmSync(home, { recursive: true, force: true });
  }
});

test("transient publish failure keeps approval and workspace lockouts stay isolated", async () => {
  const home = tempHome();
  const engine = createEngine({
    home,
    env: { POSTPATH_NO_BROWSER: "1", POSTPATH_PUBLIC_BASE_URL: "https://mcp.postpath.test" },
    fetchImpl: async () => ({ ok: false, status: 503, text: async () => JSON.stringify({ error: { message: "temporary" } }) }),
  });
  try {
    await engine.upsertProfile({ id: "acme", name: "Acme" });
    engine.store.saveConnection(
      { profile_id: "acme", platform: "instagram", status: "connected", instagram_id: "ig1", account_label: "IG" },
      { page_access_token: "token" },
    );
    const staged = await engine.stageMedia({ filename: "dot.png", bytes_base64: PNG.toString("base64"), mime: "image/png" });
    const draft = await engine.createDraft({
      profile_id: "acme",
      platform: "instagram",
      caption: "Retry me",
      media: [staged.asset.id],
    });
    await engine.ownerDecide({ post_id: draft.post.id, decision: "approve" });
    await assert.rejects(() => engine.publishPost({ post_id: draft.post.id, force: true }));
    const failed = engine.store.getPost(draft.post.id);
    assert.equal(failed.approval?.status, "approved");
    assert.equal(approvalIsValid(failed), true);
  } finally {
    await engine.oauth.stop();
    rmSync(home, { recursive: true, force: true });
  }

  await withHostedDesk({ port: 49241, oauthPort: 49242 }, async ({ runtime, base }) => {
    const locked = runtime.tenants.createTenant({
      name: "Locked",
      pin: "lockb-pin",
      email: "locked@example.com",
      email_normalized: "locked@example.com",
    });
    for (let i = 0; i < 5; i += 1) {
      const failed = await fetch(`${base}/workspace/session`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ tenant_id: locked.tenant.id, pin: "wrong", next: "/workspace" }),
      });
      assert.equal(failed.status, 401);
    }
    const ownerLogin = await workspaceCookie(base, "owner", "owner-pin-round2");
    assert.equal(ownerLogin.status, 302);
    const stillLocked = await fetch(`${base}/workspace/session`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ tenant_id: locked.tenant.id, pin: "wrong", next: "/workspace" }),
    });
    assert.equal(stillLocked.status, 429);
  });
});
