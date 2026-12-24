import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { createEngine } from "../src/engine.js";
import { createDeskServer } from "../src/desk/server.js";
import { createRuntime } from "../src/runtime.js";
import { resetRateLimits } from "../src/rateLimit.js";
import { resetMcpSessions } from "../src/mcp/http.js";
import {
  applyStripeEvent,
  checkoutPathForPlan,
  createCheckoutSession,
  createCheckoutSessionDraft,
  verifyStripeWebhookSignature,
} from "../src/billing.js";
import { firstRunChecklist } from "../src/p0/onboarding.js";
import { safeOwnerReturnPath } from "../src/ownerAuth.js";

const PUBLIC_DIR = join(dirname(fileURLToPath(import.meta.url)), "../src/desk/public");

function tempHome() {
  return mkdtempSync(join(tmpdir(), "postpath-self-serve-"));
}

function cookieValue(res, name) {
  const raw = res.headers.getSetCookie?.() || [res.headers.get("set-cookie") || ""];
  const joined = Array.isArray(raw) ? raw.join(";") : String(raw);
  const match = new RegExp(`${name}=([^;]+)`).exec(joined);
  return match ? `${name}=${match[1]}` : "";
}

function stripeSignature(payload, secret, extras = []) {
  const timestamp = Math.floor(Date.now() / 1000);
  const v1 = createHmac("sha256", secret).update(`${timestamp}.${payload}`).digest("hex");
  return [`t=${timestamp}`, ...extras.map((value) => `v1=${value}`), `v1=${v1}`].join(",");
}

async function withDesk({ port, envExtra = {}, fetchImpl }, fn) {
  resetRateLimits();
  const home = tempHome();
  const env = {
    POSTPATH_PUBLIC_BASE_URL: "https://mcp.postpath.test",
    POSTPATH_OWNER_PIN: "owner-pin-checkout",
    POSTPATH_OWNER_EMAIL: "owner@example.com",
    POSTPATH_MULTI_TENANT: "true",
    POSTPATH_ALLOW_PUBLIC_SIGNUP: "true",
    POSTPATH_NO_BROWSER: "1",
    GOOGLE_OAUTH_CLIENT_ID: "gid.apps.googleusercontent.com",
    GOOGLE_OAUTH_CLIENT_SECRET: "gsecret",
    POSTPATH_MAIL_LIVE: "true",
    RESEND_API_KEY: "re_test_key",
    SOCIAL_MCP_DESK_PORT: String(port),
    SOCIAL_MCP_OAUTH_PORT: String(port + 1),
    ...envExtra,
  };
  const engine = createEngine({ home, env, fetchImpl });
  const runtime = createRuntime({ home, env, engine, fetchImpl });
  const desk = createDeskServer({ engine, env, port, runtime, fetchImpl });
  try {
    await desk.start({ open: false });
    await fn({ base: `http://127.0.0.1:${port}`, env, home, engine, runtime });
  } finally {
    resetMcpSessions();
    resetRateLimits();
    await desk.stop();
    rmSync(home, { recursive: true, force: true });
  }
}

async function googleSignIn(base, { next, email = "ada@example.com" } = {}) {
  const start = await fetch(`${base}/auth/google?next=${encodeURIComponent(next || "/")}`, { redirect: "manual" });
  const nonce = cookieValue(start, "postpath_login_nonce");
  const state = new URL(start.headers.get("location")).searchParams.get("state");
  const callback = await fetch(`${base}/auth/google/callback?code=ok&state=${encodeURIComponent(state)}`, {
    headers: { cookie: nonce },
    redirect: "manual",
  });
  return {
    callback,
    cookie: `${cookieValue(callback, "postpath_tenant")}; ${cookieValue(callback, "postpath_owner")}`,
    email,
  };
}

test("plan query maps paid tiers onto checkout and leaves free on the desk", () => {
  assert.equal(checkoutPathForPlan("free"), "/");
  assert.equal(checkoutPathForPlan("trial"), "/");
  assert.equal(checkoutPathForPlan("starter"), "/billing/checkout?tier=starter");
  assert.equal(checkoutPathForPlan("starter", true), "/billing/checkout?tier=starter&bcc=1");
  assert.equal(checkoutPathForPlan("growth"), "/billing/checkout?tier=growth");
  assert.equal(checkoutPathForPlan("agency"), "/billing/checkout?tier=agency");
  assert.equal(checkoutPathForPlan("founding"), "/billing/checkout?tier=founding");
  assert.equal(safeOwnerReturnPath("/billing/checkout?tier=starter&bcc=1"), "/billing/checkout?tier=starter&bcc=1");
});

test("workspace plan intent survives Google and magic-link sign-in", async () => {
  let mailed = "";
  const fetchImpl = async (url, opts) => {
    const href = String(url);
    if (href.includes("oauth2.googleapis.com/token")) {
      return { ok: true, json: async () => ({ access_token: "google-access" }) };
    }
    if (href.includes("googleapis.com/oauth2/v2/userinfo")) {
      return { ok: true, json: async () => ({ email: "plan@example.com", verified_email: true, name: "Plan", id: "gid-plan" }) };
    }
    if (href.includes("api.resend.com/emails")) {
      mailed = JSON.parse(opts.body).text;
      return { ok: true, json: async () => ({ id: "msg_plan" }) };
    }
    throw new Error(`unexpected fetch ${href}`);
  };

  await withDesk({ port: 49701, fetchImpl }, async ({ base }) => {
    const page = await fetch(`${base}/workspace?plan=starter&bcc=1`).then((res) => res.text());
    assert.match(page, /Continue with Google/);
    assert.match(page, /\/auth\/google\?next=%2Fbilling%2Fcheckout%3Ftier%3Dstarter%26bcc%3D1/);
    assert.match(page, /name="next" value="\/billing\/checkout\?tier=starter&amp;bcc=1"/);

    const google = await googleSignIn(base, { next: "/billing/checkout?tier=starter&bcc=1" });
    assert.equal(google.callback.status, 302);
    assert.equal(google.callback.headers.get("location"), "/billing/checkout?tier=starter&bcc=1");

    const foundingPage = await fetch(`${base}/workspace?plan=founding`).then((res) => res.text());
    assert.match(foundingPage, /\/billing\/checkout\?tier=founding/);

    const freePage = await fetch(`${base}/workspace?plan=free`).then((res) => res.text());
    assert.match(freePage, /name="next" value="\/workspace"/);

    await fetch(`${base}/auth/email`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ email: "magic-plan@example.com", next: "/billing/checkout?tier=growth" }),
    });
    const token = /token=([^&\s]+)/.exec(mailed)?.[1];
    assert.ok(token);
    const magic = await fetch(`${base}/auth/email/callback?token=${token}`, { redirect: "manual" });
    assert.equal(magic.status, 302);
    assert.equal(magic.headers.get("location"), "/billing/checkout?tier=growth");

    const signedIn = await fetch(`${base}/workspace?plan=agency`, {
      headers: { cookie: google.cookie },
      redirect: "manual",
    });
    assert.equal(signedIn.status, 302);
    assert.equal(signedIn.headers.get("location"), "/billing/checkout?tier=agency");
  });
});

test("founding checkout uses one-time payment mode", () => {
  const draft = createCheckoutSessionDraft({
    tier: "founding",
    tenantId: "user-founding",
    env: { STRIPE_PRICE_FOUNDING: "price_founding", POSTPATH_STRIPE_LIVE: "false" },
  });
  assert.equal(draft.submitted, false);
  assert.equal(draft.draft.mode, "payment");
  assert.equal(draft.draft.subscription_data, undefined);
  assert.equal(draft.draft.line_items[0].price, "price_founding");
  assert.equal(draft.draft.client_reference_id, "user-founding");
  assert.equal(draft.draft.metadata.tenant_id, "user-founding");
  assert.equal(draft.draft.metadata.postpath_tier, "founding");
  const paid = applyStripeEvent(
    {
      type: "checkout.session.completed",
      data: {
        object: {
          status: "complete",
          payment_status: "paid",
          customer: "cus_founding",
          metadata: { tenant_id: "user-founding", postpath_tier: "founding" },
        },
      },
    },
    { plan: "trial", max_brands: 3 },
  );
  assert.equal(paid.founding_spot, true);
  assert.equal(paid.plan, "trial");
  assert.equal(paid.max_brands, 3);
});

test("live Checkout redirects with 303 or JSON url and stays dry-run otherwise", async () => {
  const stripeCalls = [];
  const fetchImpl = async (url, opts) => {
    const href = String(url);
    if (href.includes("oauth2.googleapis.com/token")) {
      return { ok: true, json: async () => ({ access_token: "google-access" }) };
    }
    if (href.includes("googleapis.com/oauth2/v2/userinfo")) {
      return { ok: true, json: async () => ({ email: "paylive@example.com", verified_email: true, name: "Pay", id: "gid-pay" }) };
    }
    if (href === "https://api.stripe.com/v1/checkout/sessions") {
      stripeCalls.push({ href, body: String(opts.body || ""), auth: opts.headers.authorization });
      return {
        ok: true,
        json: async () => ({ id: "cs_test_123", url: "https://checkout.stripe.com/c/pay/cs_test_123" }),
      };
    }
    if (href === "https://api.stripe.com/v1/billing_portal/sessions") {
      stripeCalls.push({ href, body: String(opts.body || ""), auth: opts.headers.authorization });
      return {
        ok: true,
        json: async () => ({ id: "bps_test_123", url: "https://billing.stripe.com/p/session/test_123" }),
      };
    }
    throw new Error(`unexpected fetch ${href}`);
  };

  await withDesk(
    {
      port: 49711,
      fetchImpl,
      envExtra: { STRIPE_PRICE_STARTER: "price_starter" },
    },
    async ({ base }) => {
      const google = await googleSignIn(base, { next: "/" });
      const dryRes = await fetch(`${base}/billing/checkout?tier=starter`, {
        headers: { cookie: google.cookie },
      });
      const dry = await dryRes.json();
      assert.equal(dryRes.status, 200, dry.message || "dry-run checkout should stay on JSON");
      assert.equal(dry.checkout.submitted, false);
      assert.equal(stripeCalls.length, 0);
    },
  );

  await withDesk(
    {
      port: 49721,
      fetchImpl,
      envExtra: {
        POSTPATH_STRIPE_LIVE: "true",
        STRIPE_SECRET_KEY: "sk_test_postpath",
        STRIPE_PRICE_STARTER: "price_starter",
        STRIPE_PRICE_FOUNDING: "price_founding",
        STRIPE_PRICE_BRAND_COMMAND_CENTER: "price_bcc",
      },
    },
    async ({ base, runtime }) => {
      const google = await googleSignIn(base, { next: "/" });
      const live = await fetch(`${base}/billing/checkout?tier=starter&bcc=1`, {
        headers: { cookie: google.cookie },
        redirect: "manual",
      });
      assert.equal(live.status, 303);
      assert.equal(live.headers.get("location"), "https://checkout.stripe.com/c/pay/cs_test_123");
      assert.match(stripeCalls[0].body, /mode=subscription/);
      assert.match(stripeCalls[0].body, /client_reference_id=/);
      assert.match(stripeCalls[0].body, /metadata%5Btenant_id%5D=/);
      assert.match(stripeCalls[0].auth, /Bearer sk_test_postpath/);

      const jsonLive = await fetch(`${base}/billing/checkout?tier=founding`, {
        headers: { cookie: google.cookie, accept: "application/json" },
      });
      assert.equal(jsonLive.status, 200);
      const payload = await jsonLive.json();
      assert.equal(payload.url, "https://checkout.stripe.com/c/pay/cs_test_123");
      assert.match(stripeCalls[1].body, /mode=payment/);

      const tenantId = runtime.tenants.tenantIdForEmail("paylive@example.com");
      runtime.tenants.bindStripeCustomer(tenantId, "cus_portal");
      const portal = await fetch(`${base}/billing/portal`, {
        headers: { cookie: google.cookie },
        redirect: "manual",
      });
      assert.equal(portal.status, 303);
      assert.equal(portal.headers.get("location"), "https://billing.stripe.com/p/session/test_123");
    },
  );
});

test("webhook signatures accept any matching v1 value during secret rotation", () => {
  const payload = "{\"id\":\"evt_rotate\"}";
  const secret = "whsec_rotate";
  const header = stripeSignature(payload, secret, ["deadbeef"]);
  assert.equal(verifyStripeWebhookSignature({ payload, header, secret }), true);
  assert.equal(
    verifyStripeWebhookSignature({ payload, header: stripeSignature(payload, "whsec_other", ["abcd"]), secret }),
    false,
  );
});

test("live checkout helper posts to Stripe only when the live flag and secret are set", async () => {
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push({ url: String(url), body: String(opts.body || "") });
    return { ok: true, json: async () => ({ id: "cs_live", url: "https://checkout.stripe.com/c/pay/cs_live" }) };
  };
  const dry = await createCheckoutSession({
    tier: "growth",
    tenantId: "user-1",
    env: { STRIPE_PRICE_GROWTH: "price_growth", POSTPATH_STRIPE_LIVE: "false", STRIPE_SECRET_KEY: "sk_test" },
    fetchImpl,
  });
  assert.equal(dry.submitted, false);
  assert.equal(calls.length, 0);
  const live = await createCheckoutSession({
    tier: "growth",
    tenantId: "user-1",
    successUrl: "https://mcp.postpath.test/?upgraded=1",
    cancelUrl: "https://mcp.postpath.test/",
    env: { STRIPE_PRICE_GROWTH: "price_growth", POSTPATH_STRIPE_LIVE: "true", STRIPE_SECRET_KEY: "sk_test" },
    fetchImpl,
  });
  assert.equal(live.submitted, true);
  assert.equal(live.url, "https://checkout.stripe.com/c/pay/cs_live");
  assert.equal(calls[0].url, "https://api.stripe.com/v1/checkout/sessions");
  assert.match(calls[0].body, /price_growth/);
});

test("new workspace desk shows the 3-step empty-state checklist without innerHTML", async () => {
  const html = readFileSync(join(PUBLIC_DIR, "index.html"), "utf8");
  const app = readFileSync(join(PUBLIC_DIR, "app.js"), "utf8");
  assert.match(html, /id="first-run-checklist"/);
  assert.match(html, /Get your first post out/);
  assert.match(app, /Connect your socials|checklist-steps/);
  assert.doesNotMatch(app, /innerHTML/);
  assert.doesNotMatch(html, /innerHTML/);

  const empty = firstRunChecklist({ connections: [], posts: [], mcpUrl: "https://mcp.postpath.test/mcp" });
  assert.equal(empty.show, true);
  assert.deepEqual(
    empty.steps.map((step) => step.title),
    ["Connect your socials", "Connect your AI", "Approve your first post"],
  );
  assert.equal(empty.steps[0].action_href, "#connect-form");
  assert.equal(empty.steps[2].action_href, "/owner");

  const fetchImpl = async (url) => {
    const href = String(url);
    if (href.includes("oauth2.googleapis.com/token")) {
      return { ok: true, json: async () => ({ access_token: "google-access" }) };
    }
    if (href.includes("googleapis.com/oauth2/v2/userinfo")) {
      return { ok: true, json: async () => ({ email: "new@example.com", verified_email: true, name: "New", id: "gid-new" }) };
    }
    throw new Error(`unexpected fetch ${href}`);
  };

  await withDesk({ port: 49731, fetchImpl }, async ({ base }) => {
    const google = await googleSignIn(base, { next: "/" });
    const desk = await fetch(`${base}/`, { headers: { cookie: google.cookie } }).then((res) => res.text());
    assert.match(desk, /id="first-run-checklist"/);
    const status = await fetch(`${base}/api/status`, { headers: { cookie: google.cookie } }).then((res) => res.json());
    assert.equal(status.onboarding.checklist.show, true);
    assert.equal(status.onboarding.checklist.steps[0].title, "Connect your socials");
    assert.equal(status.onboarding.checklist.steps[1].title, "Connect your AI");
    assert.equal(status.onboarding.checklist.steps[2].title, "Approve your first post");
  });
});
