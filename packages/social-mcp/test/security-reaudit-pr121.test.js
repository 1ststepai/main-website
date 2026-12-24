import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createEngine } from "../src/engine.js";
import { createDeskServer } from "../src/desk/server.js";
import { createRuntime } from "../src/runtime.js";
import { clientIp, resetRateLimits } from "../src/rateLimit.js";
import { downloadHttpsMedia, privateIp, readLimitedBody, signedMediaUrl, verifyMediaQuery } from "../src/mediaAssets.js";
import { publishMetaReel } from "../src/publish/meta.js";
import { resetMcpSessions } from "../src/mcp/http.js";
import { verifyState } from "../src/crypto.js";

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

function tempHome() {
  return mkdtempSync(join(tmpdir(), "postpath-reaudit-"));
}

test("stage_media rejects HTML/SVG and media responses are attachment downloads", async () => {
  const home = tempHome();
  const env = { POSTPATH_NO_BROWSER: "1", SOCIAL_MCP_DESK_PORT: "49101", SOCIAL_MCP_OAUTH_PORT: "49102" };
  const engine = createEngine({ home, env });
  const desk = createDeskServer({ engine, env, port: 49101 });
  try {
    await desk.start({ open: false });
    await assert.rejects(
      () => engine.stageMedia({ filename: "x.html", bytes_base64: Buffer.from("<script>alert(1)</script>").toString("base64"), mime: "text/html" }),
      /Unsupported media type/,
    );
    await assert.rejects(
      () => engine.stageMedia({ filename: "x.svg", bytes_base64: Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'></svg>").toString("base64"), mime: "image/svg+xml" }),
      /Unsupported media type/,
    );
    await assert.rejects(
      () => engine.stageMedia({ filename: "x.png", bytes_base64: Buffer.from("<html>nope</html>").toString("base64"), mime: "image/png" }),
      /signature|do not match/,
    );
    const staged = await engine.stageMedia({ filename: "dot.png", bytes_base64: PNG.toString("base64"), mime: "image/png" });
    const res = await fetch(staged.asset.public_url.replace(/https?:\/\/[^/]+/, "http://127.0.0.1:49101"));
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-disposition") || "", /attachment/i);
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
    assert.match(res.headers.get("content-security-policy") || "", /default-src 'none'/);
    const page = await fetch("http://127.0.0.1:49101/");
    assert.equal(page.headers.get("x-frame-options"), "DENY");
    assert.match(page.headers.get("content-security-policy") || "", /frame-ancestors 'none'/);
  } finally {
    await desk.stop();
    rmSync(home, { recursive: true, force: true });
  }
});

test("spoofed X-Real-IP cannot bypass PIN lockout", async () => {
  resetRateLimits();
  const home = tempHome();
  const env = {
    POSTPATH_OWNER_PIN: "lock-pin",
    POSTPATH_NO_BROWSER: "1",
    POSTPATH_PUBLIC_BASE_URL: "https://mcp.postpath.test",
    SOCIAL_MCP_DESK_PORT: "49111",
    SOCIAL_MCP_OAUTH_PORT: "49112",
  };
  const engine = createEngine({ home, env });
  const desk = createDeskServer({ engine, env, port: 49111 });
  try {
    await desk.start({ open: false });
    for (let i = 0; i < 5; i += 1) {
      const failed = await fetch("http://127.0.0.1:49111/workspace/session", {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          "x-real-ip": `203.0.113.${i}`,
        },
        body: new URLSearchParams({ tenant_id: "owner", pin: "wrong", next: "/" }),
      });
      assert.equal(failed.status, 401);
    }
    const locked = await fetch("http://127.0.0.1:49111/workspace/session", {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        "x-real-ip": "198.51.100.9",
      },
      body: new URLSearchParams({ tenant_id: "owner", pin: "wrong", next: "/" }),
    });
    assert.equal(locked.status, 429);
    assert.equal(
      clientIp({ headers: { "x-real-ip": "1.2.3.4" }, socket: { remoteAddress: "127.0.0.1" } }, { POSTPATH_PUBLIC_BASE_URL: "https://mcp.postpath.test" }),
      "127.0.0.1",
    );
  } finally {
    resetRateLimits();
    await desk.stop();
    rmSync(home, { recursive: true, force: true });
  }
});

test("scheduled posts mint a fresh signed media URL at publish time", async () => {
  const home = tempHome();
  let nowMs = Date.now();
  const engine = createEngine({
    home,
    env: { POSTPATH_NO_BROWSER: "1", POSTPATH_PUBLIC_BASE_URL: "https://mcp.postpath.test" },
    now: () => nowMs,
    fetchImpl: async (url) => {
      const href = String(url);
      const json = (payload) => ({ ok: true, status: 200, text: async () => JSON.stringify(payload) });
      if (href.includes("/media_publish")) return json({ id: "ig-published" });
      if (href.includes("fields=status_code")) return json({ status_code: "FINISHED" });
      if (href.includes("/media")) return json({ id: "container-1" });
      return json({});
    },
  });
  try {
    await engine.upsertProfile({ id: "acme", name: "Acme" });
    engine.store.saveConnection(
      { profile_id: "acme", platform: "instagram", account_label: "@acme", instagram_id: "ig1", page_id: "p1" },
      { page_access_token: "token" },
    );
    const staged = await engine.stageMedia({ filename: "dot.png", bytes_base64: PNG.toString("base64"), mime: "image/png" });
    const draft = await engine.createDraft({
      profile_id: "acme",
      platform: "instagram",
      caption: "Later",
      media: [staged.asset.id],
    });
    await engine.ownerDecide({ post_id: draft.post.id, decision: "approve" });
    const stale = signedMediaUrl("https://mcp.postpath.test", {
      assetId: staged.asset.id,
      tenantId: "owner",
      key: engine.store.key,
      ttlMs: 1,
    });
    const post = engine.store.getPost(draft.post.id);
    post.media_url = stale;
    engine.store.savePost(post);
    nowMs += 48 * 60 * 60 * 1000;
    await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(
      verifyMediaQuery(
        {
          assetId: staged.asset.id,
          tenantId: "owner",
          exp: new URL(stale).searchParams.get("exp"),
          sig: new URL(stale).searchParams.get("sig"),
        },
        engine.store.key,
      ),
      false,
    );
    const published = await engine.publishPost({ post_id: draft.post.id, force: true });
    assert.equal(published.post.status, "published");
    const fresh = engine.store.getAsset(staged.asset.id).public_url;
    assert.notEqual(fresh, stale);
    assert.equal(
      verifyMediaQuery(
        {
          assetId: staged.asset.id,
          tenantId: "owner",
          exp: new URL(fresh).searchParams.get("exp"),
          sig: new URL(fresh).searchParams.get("sig"),
        },
        engine.store.key,
      ),
      true,
    );
  } finally {
    await engine.oauth.stop();
    rmSync(home, { recursive: true, force: true });
  }
});

test("tenants sharing an IP do not share authenticated API rate-limit buckets", async () => {
  resetRateLimits();
  const home = tempHome();
  const env = {
    POSTPATH_MULTI_TENANT: "true",
    POSTPATH_NO_BROWSER: "1",
    SOCIAL_MCP_DESK_PORT: "49121",
    SOCIAL_MCP_OAUTH_PORT: "49122",
  };
  const engine = createEngine({ home, env });
  const runtime = createRuntime({ home, env, engine });
  const desk = createDeskServer({ engine, env, port: 49121, runtime });
  try {
    await desk.start({ open: false });
    const createdA = runtime.tenants.createTenant({ name: "A", pin: "aaaa", email: "rata@example.com", email_normalized: "rata@example.com" });
    const createdB = runtime.tenants.createTenant({ name: "B", pin: "bbbb", email: "ratb@example.com", email_normalized: "ratb@example.com" });
    runtime.tenants.updateTenant(createdA.tenant.id, { plan: "free" });
    runtime.tenants.updateTenant(createdB.tenant.id, { plan: "free" });
    const login = async (id, pin) => {
      const res = await fetch("http://127.0.0.1:49121/workspace/session", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ tenant_id: id, pin, next: "/" }),
        redirect: "manual",
      });
      return /postpath_tenant=[^;]+/.exec(res.headers.get("set-cookie") || "")?.[0];
    };
    const cookieA = await login(createdA.tenant.id, "aaaa");
    const cookieB = await login(createdB.tenant.id, "bbbb");
    let lastA = 200;
    for (let i = 0; i < 61; i += 1) {
      const res = await fetch("http://127.0.0.1:49121/api/status", { headers: { cookie: cookieA } });
      lastA = res.status;
    }
    assert.equal(lastA, 429);
    const firstB = await fetch("http://127.0.0.1:49121/api/status", { headers: { cookie: cookieB } });
    assert.equal(firstB.status, 200);
  } finally {
    resetMcpSessions();
    resetRateLimits();
    await desk.stop();
    rmSync(home, { recursive: true, force: true });
  }
});

test("import_media aborts oversized streamed downloads", async () => {
  const chunks = [Buffer.alloc(60), Buffer.alloc(60)];
  await assert.rejects(
    () =>
      downloadHttpsMedia(
        "https://cdn.example.com/big.png",
        async () => ({
          ok: true,
          status: 200,
          headers: { get: (name) => (name === "content-type" ? "image/png" : name === "content-length" ? String(100 * 1024 * 1024 + 1) : "") },
          body: {
            getReader() {
              let i = 0;
              return {
                async read() {
                  if (i >= chunks.length) return { done: true };
                  return { done: false, value: chunks[i++] };
                },
                async cancel() {},
              };
            },
          },
        }),
        { lookupImpl: async () => [{ address: "1.1.1.1" }] },
      ),
    /100 MB|between 1 byte/,
  );
  await assert.rejects(
    () =>
      readLimitedBody(
        {
          headers: { get: () => "" },
          body: {
            getReader() {
              let sent = false;
              return {
                async read() {
                  if (sent) return { done: true };
                  sent = true;
                  return { done: false, value: Buffer.alloc(16) };
                },
                async cancel() {},
              };
            },
          },
        },
        8,
      ),
    /100 MB|between 1 byte/,
  );
});

test("OAuth callback rejects a missing browser nonce cookie", async () => {
  const home = tempHome();
  const env = {
    POSTPATH_NO_BROWSER: "1",
    META_APP_ID: "meta-id",
    META_APP_SECRET: "meta-secret",
    SOCIAL_MCP_DESK_PORT: "49131",
    SOCIAL_MCP_OAUTH_PORT: "49132",
  };
  const engine = createEngine({ home, env });
  const desk = createDeskServer({ engine, env, port: 49131 });
  try {
    await desk.start({ open: false });
    await engine.upsertProfile({ id: "acme", name: "Acme" });
    const started = await engine.connectAccounts("acme", { platforms: ["meta"], open: false });
    const state = new URL(started.authorize_url).searchParams.get("state");
    assert.ok(state);
    const denied = await fetch(`http://127.0.0.1:49131/oauth/callback?code=abc&state=${encodeURIComponent(state)}`);
    assert.equal(denied.status, 403);
    const start = await fetch(started.authorize_url.replace(/https?:\/\/[^/]+/, "http://127.0.0.1:49131"), { redirect: "manual" });
    assert.equal(start.status, 302);
    assert.match(start.headers.get("set-cookie") || "", /postpath_oauth_nonce=/);
    assert.match(start.headers.get("set-cookie") || "", /HttpOnly/i);
    const parsed = verifyState(state, engine.store.key);
    assert.ok(parsed.browser_nonce);
  } finally {
    await desk.stop();
    rmSync(home, { recursive: true, force: true });
  }
});

test("Instagram publish fails clearly when media type is ambiguous", async () => {
  await assert.rejects(
    () =>
      publishMetaReel({
        post: { media_url: "https://cdn.example.com/asset", caption: "x", privacy_status: "public" },
        platform: "instagram",
        connection: { instagram_id: "ig1" },
        secrets: { page_access_token: "token" },
        fetchImpl: async () => ({ ok: true, text: async () => "{}" }),
      }),
    /known image or video/,
  );
});

test("SSRF blocks IPv6-mapped and reserved addresses", async () => {
  assert.equal(privateIp("::ffff:127.0.0.1"), true);
  assert.equal(privateIp("::ffff:7f00:1"), true);
  assert.equal(privateIp("::ffff:169.254.169.254"), true);
  assert.equal(privateIp("100.64.0.1"), true);
  assert.equal(privateIp("0.0.0.1"), true);
  assert.equal(privateIp("fc00::1"), true);
  assert.equal(privateIp("fe80::1"), true);
  await assert.rejects(
    () =>
      downloadHttpsMedia("https://cdn.example.com/dot.png", async () => ({ ok: true, status: 200, headers: { get: () => "image/png" } }), {
        lookupImpl: async () => [{ address: "::ffff:127.0.0.1" }],
      }),
    /private hosts/,
  );
});
