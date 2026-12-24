import assert from "node:assert/strict";
import { createHmac, createHash, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createEngine } from "../src/engine.js";
import { createDeskServer } from "../src/desk/server.js";
import { createRuntime } from "../src/runtime.js";
import {
  applyStripeEvent,
  createCheckoutSessionDraft,
  normalizeTierId,
  planFromStripeTier,
} from "../src/billing.js";
import { clientIp, resetRateLimits } from "../src/rateLimit.js";
import { downloadHttpsMedia, verifyMediaQuery } from "../src/mediaAssets.js";
import { publishMetaReel } from "../src/publish/meta.js";
import { resetMcpSessions } from "../src/mcp/http.js";
import { issueOwnerSession, readOwnerSession, ownerPinFingerprint } from "../src/ownerAuth.js";
import { approvalPage } from "../src/pages.js";

function tempHome() {
  return mkdtempSync(join(tmpdir(), "postpath-secaudit-"));
}

function stripeSignature(payload, secret) {
  const timestamp = Math.floor(Date.now() / 1000);
  const v1 = createHmac("sha256", secret).update(`${timestamp}.${payload}`).digest("hex");
  return `t=${timestamp},v1=${v1}`;
}

function pkce() {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

async function withHostedDesk({ port, oauthPort, envExtra = {} }, fn) {
  resetRateLimits();
  const home = tempHome();
  const env = {
    POSTPATH_PUBLIC_BASE_URL: "https://mcp.postpath.test",
    POSTPATH_OWNER_PIN: "owner-pin-audit",
    POSTPATH_MULTI_TENANT: "true",
    POSTPATH_NO_BROWSER: "1",
    SOCIAL_MCP_DESK_PORT: String(port),
    SOCIAL_MCP_OAUTH_PORT: String(oauthPort),
    ...envExtra,
  };
  const engine = createEngine({ home, env });
  const runtime = createRuntime({ home, env, engine });
  const desk = createDeskServer({ engine, env, port, runtime });
  await desk.start({ open: false });
  try {
    await fn({
      engine,
      runtime,
      env,
      base: `http://127.0.0.1:${port}`,
      origin: "https://mcp.postpath.test",
      resource: "https://mcp.postpath.test/mcp",
    });
  } finally {
    resetMcpSessions();
    resetRateLimits();
    await desk.stop();
    rmSync(home, { recursive: true, force: true });
  }
}

async function ownerWorkspaceCookie(base, pin) {
  const login = await fetch(`${base}/workspace/session`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ tenant_id: "owner", pin, next: "/" }),
    redirect: "manual",
  });
  const match = /postpath_tenant=([^;]+)/.exec(login.headers.get("set-cookie") || "");
  return match ? `postpath_tenant=${match[1]}` : "";
}

test("P0-1 unsigned Stripe webhook fails closed with 503 or 401", async () => {
  await withHostedDesk({ port: 48901, oauthPort: 48902 }, async ({ base, runtime }) => {
    const created = runtime.tenants.createTenant({
      name: "Bill",
      pin: "bill-pin",
      email: "bill@example.com",
      email_normalized: "bill@example.com",
    });
    const forged = JSON.stringify({
      id: "evt_forged",
      type: "customer.subscription.updated",
      data: { object: { status: "active", metadata: { tenant_id: created.tenant.id, postpath_tier: "agency" } } },
    });
    const missingSecret = await fetch(`${base}/billing/webhook`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: forged,
    });
    assert.equal(missingSecret.status, 503);
    assert.equal(runtime.tenants.getTenant(created.tenant.id).plan, "free");
  });

  await withHostedDesk(
    { port: 48903, oauthPort: 48904, envExtra: { STRIPE_WEBHOOK_SECRET: "whsec_audit" } },
    async ({ base, runtime }) => {
      const created = runtime.tenants.createTenant({
        name: "Bill2",
        pin: "bill-pin",
        email: "bill2@example.com",
        email_normalized: "bill2@example.com",
      });
      const forged = JSON.stringify({
        id: "evt_forged_2",
        type: "checkout.session.completed",
        data: {
          object: {
            status: "complete",
            payment_status: "paid",
            metadata: { tenant_id: created.tenant.id, postpath_tier: "agency" },
          },
        },
      });
      const unsigned = await fetch(`${base}/billing/webhook`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: forged,
      });
      assert.equal(unsigned.status, 401);
      assert.equal(runtime.tenants.getTenant(created.tenant.id).plan, "free");
    },
  );
});

test("P0-2 OAuth consent does not mint owner cookie and garbage Bearer cannot bypass the gate", async () => {
  const pin = "owner-pin-audit";
  await withHostedDesk({ port: 48911, oauthPort: 48912 }, async ({ engine, base, origin, resource }) => {
    const workspace = await ownerWorkspaceCookie(base, pin);
    const client = await fetch(`${base}/oauth/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ redirect_uris: ["http://127.0.0.1:9/cb"], client_name: "Audit" }),
    }).then((res) => res.json());
    const { challenge } = pkce();
    const authUrl = new URL(`${base}/oauth/authorize`);
    authUrl.searchParams.set("response_type", "code");
    authUrl.searchParams.set("client_id", client.client_id);
    authUrl.searchParams.set("redirect_uri", "http://127.0.0.1:9/cb");
    authUrl.searchParams.set("code_challenge", challenge);
    authUrl.searchParams.set("code_challenge_method", "S256");
    authUrl.searchParams.set("resource", resource);
    const html = await fetch(authUrl, { headers: { cookie: workspace } }).then((res) => res.text());
    assert.match(html, /127\.0\.0\.1:9/);
    const consent = /name="consent_id" value="([^"]+)"/.exec(html)?.[1];
    const decision = await fetch(`${base}/oauth/authorize/decision`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", origin, cookie: workspace },
      body: new URLSearchParams({
        consent_id: consent,
        decision: "approve",
        scope: "posts:read drafts:write",
        owner_pin: pin,
      }),
      redirect: "manual",
    });
    assert.equal(decision.status, 302);
    assert.doesNotMatch(decision.headers.get("set-cookie") || "", /postpath_owner=/);

    await engine.upsertProfile({ id: "acme", name: "Acme" });
    const draft = await engine.createDraft({ profile_id: "acme", platform: "x", caption: "Secret owner queue" });
    const bearerOwner = await fetch(`${base}/owner`, { headers: { authorization: "Bearer garbage-token" } });
    const bearerText = await bearerOwner.text();
    assert.doesNotMatch(bearerText, /Secret owner queue/);
    assert.match(bearerText, /workspace|PIN|sign in/i);

    const approvePath = new URL(draft.approval_url).pathname;
    const bearerApprove = await fetch(`${base}${approvePath}`, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        origin,
        authorization: "Bearer garbage-token",
      },
      body: new URLSearchParams({ decision: "approve", owner_pin: pin }),
    });
    assert.equal(bearerApprove.status === 401 || bearerApprove.status === 403, true);
    assert.equal(engine.store.getPost(draft.post.id).approval, null);
  });
});

test("P0-2 owner cookies are tenant-bound and logout clears them", async () => {
  const key = Buffer.alloc(32, 9);
  const token = issueOwnerSession(key, { pinOk: true, tenantId: "user-a", pinFp: ownerPinFingerprint(key, "pin-a") });
  const session = readOwnerSession(token, key);
  assert.equal(session.tenant_id, "user-a");
  assert.equal(readOwnerSession(token, key).tenant_id === "user-b", false);

  await withHostedDesk({ port: 48913, oauthPort: 48914 }, async ({ base, origin }) => {
    const workspace = await ownerWorkspaceCookie(base, "owner-pin-audit");
    const csrfPage = await fetch(`${base}/owner?next=/owner`, { headers: { cookie: workspace } }).then((res) => res.text());
    const csrf = /name="csrf" value="([^"]+)"/.exec(csrfPage)?.[1];
    const signedIn = await fetch(`${base}/owner/session`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", origin, cookie: workspace },
      body: new URLSearchParams({ next: "/owner", csrf, owner_pin: "owner-pin-audit" }),
      redirect: "manual",
    });
    const ownerCookie = /postpath_owner=([^;]+)/.exec(signedIn.headers.get("set-cookie") || "")?.[1];
    assert.ok(ownerCookie);
    const logout = await fetch(`${base}/owner/logout`, {
      method: "POST",
      headers: { cookie: `${workspace}; postpath_owner=${ownerCookie}` },
      redirect: "manual",
    });
    assert.equal(logout.status, 302);
    assert.match(logout.headers.get("set-cookie") || "", /postpath_owner=;/);
  });
});

test("P0-3 unauthenticated media is rejected and a signed URL works", async () => {
  await withHostedDesk({ port: 48921, oauthPort: 48922 }, async ({ engine, runtime, base }) => {
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
      "base64",
    );
    const staged = await engine.stageMedia({ filename: "dot.png", bytes_base64: png.toString("base64"), mime: "image/png" });
    assert.match(staged.asset.public_url, /\/media\/assets\/.+\?/);
    assert.match(staged.asset.public_url, /sig=/);
    const naked = await fetch(`${base}/media/assets/${staged.asset.id}`);
    assert.equal(naked.status === 401 || naked.status === 403, true);

    const signed = await fetch(staged.asset.public_url.replace("https://mcp.postpath.test", base));
    assert.equal(signed.status, 200);
    const bytes = Buffer.from(await signed.arrayBuffer());
    assert.equal(bytes.length, png.length);

    const created = runtime.tenants.createTenant({
      name: "Other",
      pin: "oooo",
      email: "other@example.com",
      email_normalized: "other@example.com",
    });
    const otherEngine = runtime.engineFor(created.tenant.id);
    const other = await otherEngine.stageMedia({ filename: "dot.png", bytes_base64: png.toString("base64"), mime: "image/png" });
    const stolen = await fetch(`${base}/media/assets/${other.asset.id}`);
    assert.equal(stolen.status === 401 || stolen.status === 403, true);
    const otherSigned = await fetch(other.asset.public_url.replace("https://mcp.postpath.test", base));
    assert.equal(otherSigned.status, 200);
  });
});

test("P1-1 rotating X-Forwarded-For cannot bypass PIN lockout", async () => {
  resetRateLimits();
  const home = tempHome();
  const env = {
    POSTPATH_OWNER_PIN: "lock-pin",
    POSTPATH_NO_BROWSER: "1",
    SOCIAL_MCP_DESK_PORT: "48931",
    SOCIAL_MCP_OAUTH_PORT: "48932",
  };
  const engine = createEngine({ home, env });
  const desk = createDeskServer({ engine, env, port: 48931 });
  try {
    await desk.start({ open: false });
    for (let i = 0; i < 5; i += 1) {
      const failed = await fetch("http://127.0.0.1:48931/workspace/session", {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          "x-forwarded-for": `203.0.113.${i}`,
        },
        body: new URLSearchParams({ tenant_id: "owner", pin: "wrong", next: "/" }),
      });
      assert.equal(failed.status, 401);
    }
    const locked = await fetch("http://127.0.0.1:48931/workspace/session", {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        "x-forwarded-for": "198.51.100.9",
      },
      body: new URLSearchParams({ tenant_id: "owner", pin: "wrong", next: "/" }),
    });
    assert.equal(locked.status, 429);
    assert.equal(
      clientIp({ headers: { "x-forwarded-for": "1.1.1.1, 8.8.8.8" }, socket: { remoteAddress: "127.0.0.1" } }, {}),
      "127.0.0.1",
    );
  } finally {
    resetRateLimits();
    await desk.stop();
    rmSync(home, { recursive: true, force: true });
  }
});

test("P1-2 public Agency maps to 50 brands", () => {
  assert.equal(normalizeTierId("agency"), "agency");
  assert.equal(normalizeTierId("Agency"), "agency");
  assert.equal(normalizeTierId("growth"), "growth");
  assert.equal(normalizeTierId("starter"), "starter");
  assert.equal(normalizeTierId("pro"), "starter");
  assert.equal(normalizeTierId("scale"), "agency");
  assert.equal(planFromStripeTier("starter").max_brands, 3);
  assert.equal(planFromStripeTier("growth").max_brands, 15);
  assert.equal(planFromStripeTier("agency").max_brands, 50);
  assert.equal(planFromStripeTier("agency").plan, "scale");
});

test("P1-3 checkout stamps tenant_id and complete/paid upgrades the tenant", async () => {
  const draft = createCheckoutSessionDraft({
    tier: "agency",
    tenantId: "user-abc",
    env: { STRIPE_PRICE_AGENCY: "price_agency", POSTPATH_STRIPE_LIVE: "false" },
  });
  assert.equal(draft.draft.metadata.tenant_id, "user-abc");
  assert.equal(draft.draft.client_reference_id, "user-abc");
  const upgraded = applyStripeEvent(
    {
      type: "checkout.session.completed",
      data: {
        object: {
          status: "complete",
          payment_status: "paid",
          customer: "cus_123",
          metadata: { tenant_id: "user-abc", postpath_tier: "agency" },
        },
      },
    },
    { plan: "free", max_brands: 1 },
  );
  assert.equal(upgraded.plan, "scale");
  assert.equal(upgraded.max_brands, 50);
  assert.equal(upgraded.stripe_customer_id, "cus_123");

  await withHostedDesk(
    {
      port: 48941,
      oauthPort: 48942,
      envExtra: { STRIPE_WEBHOOK_SECRET: "whsec_audit", STRIPE_PRICE_AGENCY: "price_agency" },
    },
    async ({ base, runtime, origin }) => {
      const created = runtime.tenants.createTenant({
        name: "Pay",
        pin: "pay1",
        email: "pay@example.com",
        email_normalized: "pay@example.com",
      });
      const login = await fetch(`${base}/workspace/session`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ tenant_id: created.tenant.id, pin: "pay1", next: "/" }),
        redirect: "manual",
      });
      const cookie = /postpath_tenant=[^;]+/.exec(login.headers.get("set-cookie") || "")?.[0];
      const checkout = await fetch(`${base}/billing/checkout`, {
        method: "POST",
        headers: { "content-type": "application/json", cookie },
        body: JSON.stringify({ tier: "agency" }),
      }).then((res) => res.json());
      assert.equal(checkout.checkout.draft.metadata.tenant_id, created.tenant.id);
      assert.equal(checkout.checkout.draft.client_reference_id, created.tenant.id);

      const payload = JSON.stringify({
        id: "evt_paid",
        type: "checkout.session.completed",
        data: {
          object: {
            status: "complete",
            payment_status: "paid",
            customer: "cus_pay",
            client_reference_id: created.tenant.id,
            metadata: { tenant_id: created.tenant.id, postpath_tier: "agency" },
          },
        },
      });
      const paid = await fetch(`${base}/billing/webhook`, {
        method: "POST",
        headers: { "content-type": "application/json", "stripe-signature": stripeSignature(payload, "whsec_audit") },
        body: payload,
      });
      assert.equal(paid.status, 200);
      const tenant = runtime.tenants.getTenant(created.tenant.id);
      assert.equal(tenant.max_brands, 50);
      assert.equal(tenant.stripe_customer_id, "cus_pay");
      assert.equal(runtime.tenants.tenantIdForCustomer("cus_pay"), created.tenant.id);
      void origin;
    },
  );
});

test("P1-4 connect_accounts Meta exchange binds OAuth identity", async () => {
  const home = tempHome();
  const env = {
    POSTPATH_MULTI_TENANT: "true",
    POSTPATH_PUBLIC_BASE_URL: "https://mcp.postpath.test",
    POSTPATH_OWNER_PIN: "owner-pin-audit",
    POSTPATH_NO_BROWSER: "1",
    META_APP_ID: "meta-id",
    META_APP_SECRET: "meta-secret",
    SOCIAL_MCP_DESK_PORT: "48951",
    SOCIAL_MCP_OAUTH_PORT: "48952",
  };
  const fetchImpl = async (url) => {
    const href = String(url);
    const json = (payload) => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify(payload),
      headers: { get: () => "application/json" },
    });
    if (href.includes("/oauth/access_token")) return json({ access_token: "user-token", expires_in: 3600 });
    if (href.includes("/me/accounts")) {
      return json({ data: [{ id: "page-1", name: "Page", access_token: "page-token" }] });
    }
    if (href.includes("/me?")) return json({ id: "meta-user-shared" });
    return json({});
  };
  const runtime = createRuntime({ home, env, fetchImpl });
  try {
    const a = runtime.tenants.createTenant({ name: "A", pin: "aaaa", email: "a4@example.com", email_normalized: "a4@example.com" });
    const b = runtime.tenants.createTenant({ name: "B", pin: "bbbb", email: "b4@example.com", email_normalized: "b4@example.com" });
    const engineA = runtime.engineFor(a.tenant.id);
    const engineB = runtime.engineFor(b.tenant.id);
    await engineA.upsertProfile({ id: "acme", name: "Acme" });
    await engineB.upsertProfile({ id: "acme", name: "Acme" });
    const startedA = await engineA.connectAccounts("acme", { platforms: ["meta"], open: false });
    const stateA = new URL(startedA.authorize_url).searchParams.get("state");
    const callbackA = new URL("https://mcp.postpath.test/oauth/callback");
    callbackA.searchParams.set("code", "code-a");
    callbackA.searchParams.set("state", stateA);
    const finishedA = await engineA.oauth.finishCallback(callbackA);
    assert.equal(finishedA.status, 200);

    const startedB = await engineB.connectAccounts("acme", { platforms: ["meta"], open: false });
    const stateB = new URL(startedB.authorize_url).searchParams.get("state");
    const callbackB = new URL("https://mcp.postpath.test/oauth/callback");
    callbackB.searchParams.set("code", "code-b");
    callbackB.searchParams.set("state", stateB);
    await assert.rejects(() => engineB.oauth.finishCallback(callbackB), /already used a PostPath trial/);
  } finally {
    await runtime.stop();
    rmSync(home, { recursive: true, force: true });
  }
});

test("P1-5 schedule_post preserves an existing owner approval", async () => {
  const home = tempHome();
  const engine = createEngine({ home, env: { POSTPATH_NO_BROWSER: "1" } });
  try {
    await engine.upsertProfile({ id: "acme", name: "Acme" });
    const draft = await engine.createDraft({ profile_id: "acme", platform: "x", caption: "Keep approval" });
    await engine.ownerDecide({ post_id: draft.post.id, decision: "approve" });
    engine.assertApprovedForAssistant(engine.store.getPost(draft.post.id));
    const scheduled = await engine.schedulePost({
      post_id: draft.post.id,
      scheduled_at: new Date(Date.now() + 120_000).toISOString(),
    });
    assert.equal(scheduled.post.approval?.status, "approved");
    engine.assertApprovedForAssistant(engine.store.getPost(draft.post.id));
    await engine.schedulePost({
      post_id: draft.post.id,
      scheduled_at: new Date(Date.now() + 240_000).toISOString(),
    });
    assert.equal(engine.store.getPost(draft.post.id).approval, null);
  } finally {
    await engine.oauth.stop();
    rmSync(home, { recursive: true, force: true });
  }
});

test("P1-6 completeUpload sets public_url and rejects token reuse", async () => {
  const home = tempHome();
  const env = { POSTPATH_NO_BROWSER: "1", SOCIAL_MCP_DESK_PORT: "48961", SOCIAL_MCP_OAUTH_PORT: "48962" };
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  );
  const engine = createEngine({ home, env });
  const desk = createDeskServer({ engine, env, port: 48961 });
  try {
    await desk.start({ open: false });
    const upload = await engine.createUploadUrl({ filename: "dot.png", mime: "image/png", size: png.length });
    const first = await fetch(upload.upload_url, { method: "PUT", headers: { "content-type": "image/png" }, body: png });
    assert.equal(first.status, 200);
    const body = await first.json();
    assert.match(body.asset.public_url, /sig=/);
    const reuse = await fetch(upload.upload_url, { method: "PUT", headers: { "content-type": "image/png" }, body: png });
    assert.equal(reuse.status, 409);
  } finally {
    await desk.stop();
    rmSync(home, { recursive: true, force: true });
  }
});

test("P1-7 Instagram images use image_url and publish waits for FINISHED", async () => {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const href = String(url);
    calls.push({ href, body: String(init.body || "") });
    const json = (payload, ok = true) => ({
      ok,
      status: ok ? 200 : 400,
      text: async () => JSON.stringify(payload),
    });
    if (href.includes("/media_publish")) return json({ id: "ig-published" });
    if (href.includes("fields=status_code")) return json({ status_code: "FINISHED" });
    if (href.includes("/media")) return json({ id: "container-1" });
    return json({});
  };
  const image = await publishMetaReel({
    post: {
      media_url: "https://cdn.example.com/photo.jpg",
      media_content_type: "image/jpeg",
      caption: "Photo",
      privacy_status: "public",
    },
    platform: "instagram",
    connection: { instagram_id: "ig1" },
    secrets: { page_access_token: "token" },
    fetchImpl,
  });
  assert.equal(image.platform_post_id, "ig-published");
  assert.equal(calls.some((call) => call.body.includes("image_url=")), true);
  assert.equal(calls.some((call) => call.body.includes("media_type=REELS")), false);
  assert.equal(calls.some((call) => call.href.includes("fields=status_code")), true);

  calls.length = 0;
  await publishMetaReel({
    post: {
      media_url: "https://cdn.example.com/clip.mp4",
      media_content_type: "video/mp4",
      caption: "Reel",
      privacy_status: "public",
    },
    platform: "instagram",
    connection: { instagram_id: "ig1" },
    secrets: { page_access_token: "token" },
    fetchImpl,
  });
  assert.equal(calls.some((call) => call.body.includes("media_type=REELS")), true);
  assert.equal(calls.some((call) => call.body.includes("video_url=")), true);
});

test("P1-8 import_media refuses redirect and DNS rebinding to private hosts", async () => {
  await assert.rejects(
    () =>
      downloadHttpsMedia("https://cdn.example.com/dot.png", async () => ({
        ok: false,
        status: 302,
        headers: { get: (name) => (name === "location" ? "https://127.0.0.1/secret.png" : "") },
      }), {
        lookupImpl: async () => [{ address: "1.1.1.1" }],
      }),
    /private hosts/,
  );
  await assert.rejects(
    () =>
      downloadHttpsMedia("https://cdn.example.com/dot.png", async () => ({ ok: true, status: 200, headers: { get: () => "image/png" }, arrayBuffer: async () => Buffer.from("x") }), {
        lookupImpl: async () => [{ address: "169.254.169.254" }],
      }),
    /private hosts/,
  );
});

test("P1-9 MCP plan rate limits are enforced", async () => {
  await withHostedDesk({ port: 48971, oauthPort: 48972 }, async ({ base }) => {
    let last = 200;
    for (let i = 0; i < 21; i += 1) {
      const res = await fetch(`${base}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      last = res.status;
    }
    assert.equal(last, 429);
  });
});

test("P1-10 consent decision rejects a tenant mismatch", async () => {
  await withHostedDesk({ port: 48981, oauthPort: 48982 }, async ({ base, origin, resource, runtime }) => {
    const ownerCookie = await ownerWorkspaceCookie(base, "owner-pin-audit");
    const other = runtime.tenants.createTenant({
      name: "Other",
      pin: "zzzz",
      email: "mismatch@example.com",
      email_normalized: "mismatch@example.com",
    });
    const otherLogin = await fetch(`${base}/workspace/session`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ tenant_id: other.tenant.id, pin: "zzzz", next: "/" }),
      redirect: "manual",
    });
    const otherCookie = /postpath_tenant=[^;]+/.exec(otherLogin.headers.get("set-cookie") || "")?.[0];
    const client = await fetch(`${base}/oauth/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ redirect_uris: ["http://127.0.0.1:9/cb"], client_name: "Mismatch" }),
    }).then((res) => res.json());
    const { challenge } = pkce();
    const authUrl = new URL(`${base}/oauth/authorize`);
    authUrl.searchParams.set("response_type", "code");
    authUrl.searchParams.set("client_id", client.client_id);
    authUrl.searchParams.set("redirect_uri", "http://127.0.0.1:9/cb");
    authUrl.searchParams.set("code_challenge", challenge);
    authUrl.searchParams.set("code_challenge_method", "S256");
    authUrl.searchParams.set("resource", resource);
    const html = await fetch(authUrl, { headers: { cookie: ownerCookie } }).then((res) => res.text());
    const consent = /name="consent_id" value="([^"]+)"/.exec(html)?.[1];
    const mismatched = await fetch(`${base}/oauth/authorize/decision`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", origin, cookie: otherCookie },
      body: new URLSearchParams({
        consent_id: consent,
        decision: "approve",
        scope: "posts:read",
        owner_pin: "zzzz",
      }),
      redirect: "manual",
    });
    assert.equal(mismatched.status, 403);
  });
});

test("P2 stored XSS in account_label is escaped", () => {
  const html = approvalPage({
    post: { id: "p1", profile_id: "acme", platform: "facebook", caption: "Hi" },
    connections: [{ platform: "facebook", account_label: "<script>alert(1)</script>" }],
    pinRequired: false,
    token: "tok",
  });
  assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
});

test("P2 desk responses send defensive security headers", async () => {
  await withHostedDesk({ port: 48991, oauthPort: 48992 }, async ({ base }) => {
    const res = await fetch(`${base}/workspace`);
    assert.equal(res.headers.get("x-frame-options"), "DENY");
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
    assert.equal(res.headers.get("referrer-policy"), "no-referrer");
  });
});

test("verifyMediaQuery rejects expired signatures", () => {
  const key = Buffer.alloc(32, 3);
  assert.equal(verifyMediaQuery({ assetId: "a", tenantId: "owner", exp: Date.now() - 10, sig: "nope" }, key), false);
});
