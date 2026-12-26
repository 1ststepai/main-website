import assert from "node:assert/strict";
import { test } from "node:test";
import { publishMetaReel } from "../src/publish/meta.js";
import { googleLoginFetch, googleSignIn, withSelfServeDesk } from "./helpers/selfServeDesk.js";

const PUBLIC_ORIGIN = "https://mcp.postpath.test";
const CHECKOUT_PARAMS = /^(mode|line_items\[\d+\]\[(price|quantity)\]|success_url|cancel_url|client_reference_id|metadata\[\w+\]|subscription_data\[metadata\]\[\w+\]|customer|customer_email)$/;

const jsonResponse = (payload, status = 200) => ({
  ok: status < 400,
  status,
  json: async () => payload,
  text: async () => JSON.stringify(payload),
});

/** Behaves like Stripe: unknown Checkout parameters are a 400. */
function strictStripe(calls, { fail = false } = {}) {
  return (opts) => {
    const params = new URLSearchParams(String(opts.body));
    calls.push(params);
    const unknown = [...params.keys()].find((key) => !CHECKOUT_PARAMS.test(key));
    if (unknown || fail) return jsonResponse({ error: { message: `Received unknown parameter: ${unknown}`, param: unknown } }, 400);
    return jsonResponse({ id: "cs_live_1", url: "https://checkout.stripe.com/c/pay/cs_live_1#fidnandhYHdWcXxpYCc%2F" });
  };
}

const LIVE_STRIPE = {
  POSTPATH_STRIPE_LIVE: "true",
  STRIPE_SECRET_KEY: "sk_test_postpath",
  STRIPE_PRICE_STARTER: "price_starter",
  STRIPE_PRICE_GROWTH: "price_growth",
};

function ownerForm(base, path, cookie, fields = {}) {
  return fetch(`${base}${path}`, {
    method: "POST",
    headers: { cookie, origin: PUBLIC_ORIGIN, accept: "text/html", "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(fields),
    redirect: "manual",
  });
}

const page = (base, path, cookie) => fetch(`${base}${path}`, { headers: { cookie, accept: "text/html" }, redirect: "manual" });

test("signed-in /workspace?plan=starter reaches Stripe Checkout with a 303", async () => {
  const calls = [];
  const stripe = strictStripe(calls);
  const fetchImpl = googleLoginFetch({
    email: "buyer@example.com",
    id: "gid-buyer",
    extra: async (href, opts) => {
      if (href === "https://api.stripe.com/v1/checkout/sessions") return stripe(opts);
      if (href === "https://api.stripe.com/v1/billing_portal/sessions") return jsonResponse({ url: "https://billing.stripe.com/p/session/1" });
      throw new Error(`unexpected fetch ${href}`);
    },
  });
  await withSelfServeDesk({ port: 49801, fetchImpl, envExtra: LIVE_STRIPE }, async ({ base, runtime }) => {
    const { cookie } = await googleSignIn(base, { next: "/" });

    const workspace = await page(base, "/workspace?plan=starter", cookie);
    assert.equal(workspace.status, 302);
    assert.equal(workspace.headers.get("location"), "/billing/checkout?tier=starter");

    const checkout = await ownerForm(base, "/billing/checkout", cookie, { tier: "starter", renewal_consent: "1" });
    assert.equal(checkout.status, 303);
    assert.equal(checkout.headers.get("location"), "https://checkout.stripe.com/c/pay/cs_live_1#fidnandhYHdWcXxpYCc%2F");
    assert.equal(calls[0].get("line_items[0][price]"), "price_starter");
    assert.equal(calls[0].get("customer_email"), "buyer@example.com");

    const home = await (await page(base, "/", cookie)).text();
    assert.match(home, /class="account" title="Signed in as">buyer@example\.com</);

    const noCustomer = await page(base, "/billing/portal", cookie);
    assert.equal(noCustomer.status, 303);
    assert.equal(noCustomer.headers.get("location"), "/?tab=billing");

    const tenantId = runtime.tenants.tenantIdForEmail("buyer@example.com");
    runtime.tenants.updateTenant(tenantId, { plan: "pro", subscription_status: "active", stripe_customer_id: "cus_1" });
    const again = await page(base, "/billing/checkout?tier=growth", cookie);
    assert.equal(again.headers.get("location"), "/billing/portal", "an active subscriber is never billed a second time");
    assert.equal(calls.length, 1);
  });
});

test("a failing request renders an error page and the server keeps serving", async () => {
  const fetchImpl = googleLoginFetch({
    email: "err@example.com",
    id: "gid-err",
    extra: async (href, opts) => {
      if (href === "https://api.stripe.com/v1/checkout/sessions") return strictStripe([], { fail: true })(opts);
      throw new Error(`unexpected fetch ${href}`);
    },
  });
  await withSelfServeDesk({ port: 49811, fetchImpl, envExtra: LIVE_STRIPE }, async ({ base }) => {
    const { cookie } = await googleSignIn(base, { next: "/" });
    const failed = await ownerForm(base, "/billing/checkout", cookie, { tier: "starter", renewal_consent: "1" });
    assert.equal(failed.status, 502);
    assert.match(await failed.text(), /You have not been charged/);

    const badLink = await page(base, "/approve/not-a-real-link", cookie);
    assert.equal(badLink.status, 400);
    assert.match(await badLink.text(), /approval link is not valid/);

    assert.equal((await page(base, "/", cookie)).status, 200);
  });
});

test("approving publishes, emails the owner once per event, and honours the settings toggle", async () => {
  const mail = [];
  let graphDown = false;
  const fetchImpl = googleLoginFetch({
    email: "maker@example.com",
    id: "gid-maker",
    extra: async (href, opts) => {
      if (href.includes("api.resend.com/emails")) {
        mail.push(JSON.parse(opts.body));
        return jsonResponse({ id: `msg_${mail.length}` });
      }
      if (href.includes("fields=permalink")) return jsonResponse({ permalink: "https://www.instagram.com/p/abc/" });
      if (href.includes("/media_publish")) return jsonResponse({ id: "ig_pub_1" });
      if (href.includes("fields=status_code")) return jsonResponse({ status_code: "FINISHED" });
      if (href.includes("/me?")) return jsonResponse({ id: "page1" });
      if (href.endsWith("/media")) {
        return graphDown ? jsonResponse({ error: { message: "Media could not be fetched" } }, 400) : jsonResponse({ id: "container_1" });
      }
      throw new Error(`unexpected fetch ${href}`);
    },
  });
  const envExtra = { POSTPATH_NOTIFY_QUIET_SECONDS: "0", SOCIAL_MCP_DUE_INTERVAL_MS: "3600000" };

  await withSelfServeDesk({ port: 49821, fetchImpl, envExtra }, async ({ base, runtime, env }) => {
    const { cookie } = await googleSignIn(base, { next: "/" });
    const tenantId = runtime.tenants.tenantIdForEmail("maker@example.com");
    const engine = runtime.engineFor(tenantId);
    await engine.upsertProfile({ id: "acme", name: "Acme" });
    engine.store.saveConnection(
      { profile_id: "acme", platform: "instagram", account_label: "@acme", page_id: "page1", instagram_id: "ig1" },
      { page_access_token: "token" },
    );
    engine.store.saveOnboarding({ mapping_saved_at: new Date().toISOString() });
    assert.equal(engine.publishingEnabled("acme"), false);

    const defaults = await (await page(base, "/?tab=settings", cookie)).text();
    assert.match(defaults, /Your connected AI sees post status live/);
    assert.match(defaults, /name="problems" value="1" checked/);
    assert.match(defaults, /name="daily_recap" value="1" checked/);
    assert.doesNotMatch(defaults, /name="approvals" value="1" checked/);
    assert.doesNotMatch(defaults, /name="published" value="1" checked/);
    runtime.tenants.updateTenant(tenantId, {
      notifications: { approvals: true, published: true, problems: true, daily_recap: false },
    });

    const draftOne = () =>
      engine.createDraft({ profile_id: "acme", platform: "instagram", caption: "Fresh beans today", media_url: "https://cdn.example.com/a.jpg" });
    const desk = await import("../src/desk/server.js");
    const loop = desk.createDeskServer({ engine: runtime.engineFor("owner"), env, port: 0, runtime, fetchImpl });

    const first = await draftOne();
    await loop.runPublishDue();
    await loop.runPublishDue();
    assert.equal(mail.length, 1, "one approval email, not one per tick");
    assert.equal(mail[0].to[0], "maker@example.com");
    assert.equal(mail[0].subject, "Acme: a post needs your approval");
    assert.match(mail[0].text, /Acme on Instagram: "Fresh beans today"/);
    assert.match(mail[0].text, /https:\/\/mcp\.postpath\.test\/owner/);
    assert.match(mail[0].text, /\?tab=settings/);

    const review = first.approval_url.replace(PUBLIC_ORIGIN, "");
    const reviewPage = await (await page(base, review, cookie)).text();
    assert.match(reviewPage, /Publishing is currently off for Acme\. Approving turns it on\./);
    const approved = await ownerForm(base, review, cookie, { decision: "approve" });
    assert.match(await approved.text(), /sending now/);
    await waitFor(() => engine.store.getPost(first.post.id).status === "published");
    await loop.runPublishDue();
    await waitFor(() => mail.length === 2);
    assert.equal(mail[1].subject, "Acme: your post is live");
    assert.match(mail[1].text, /https:\/\/www\.instagram\.com\/p\/abc\//);

    const stale = await ownerForm(base, review, cookie, { decision: "approve" });
    assert.equal(stale.status, 303);
    assert.match(stale.headers.get("location"), /^\/owner/);
    const again = await engine.ownerDecide({ post_id: first.post.id, decision: "approve" });
    assert.equal(again.idempotent, true);
    assert.equal(engine.store.getPost(first.post.id).status, "published", "an old link cannot republish");

    graphDown = true;
    const second = await engine.createDraft({ profile_id: "acme", platform: "instagram", caption: "Second post", media_url: "https://cdn.example.com/b.jpg" });
    engine.store.savePost({ ...engine.store.getPost(second.post.id), cadence_override: true });
    await ownerForm(base, second.approval_url.replace(PUBLIC_ORIGIN, ""), cookie, { decision: "approve" });
    await waitFor(() => engine.store.getPost(second.post.id).status === "failed");
    await loop.runPublishDue();
    const failure = mail.find((message) => message.subject === "Acme: a post did not go out");
    assert.ok(failure, "failure email");
    assert.match(failure.text, /Why: /);
    assert.match(failure.text, /try again: https:\/\/mcp\.postpath\.test\/owner/);

    const queue = await (await page(base, "/owner", cookie)).text();
    assert.match(queue, /Your posts/);
    assert.match(queue, /View post/);
    assert.match(queue, /Add \/ Replace Media|Retry Now|Edit/);

    graphDown = false;
    const off = await ownerForm(base, "/workspace/notifications", cookie, { approvals: "1", problems: "1", daily_recap: "1" });
    assert.equal(off.headers.get("location"), "/?tab=settings&saved=1");
    const settings = await (await page(base, "/?tab=settings", cookie)).text();
    assert.match(settings, /name="approvals" value="1" checked/);
    assert.match(settings, /name="daily_recap" value="1" checked/);
    assert.doesNotMatch(settings, /name="published" value="1" checked/);
    const before = mail.length;
    await ownerForm(base, "/owner/publish", cookie, { post_id: second.post.id });
    await waitFor(() => engine.store.getPost(second.post.id).status === "published");
    await loop.runPublishDue();
    assert.equal(mail.length, before, "published emails are switched off");
  });
});

test("a rejected draft leaves the queue until it is edited", async () => {
  await withSelfServeDesk({ port: 49831, fetchImpl: googleLoginFetch() }, async ({ engine }) => {
    await engine.upsertProfile({ id: "acme", name: "Acme" });
    const draft = await engine.createDraft({ profile_id: "acme", platform: "facebook", caption: "No thanks" });
    await engine.ownerDecide({ post_id: draft.post.id, decision: "reject" });
    assert.equal(engine.listPendingApprovals().items.length, 0);
    await engine.updateDraft({ post_id: draft.post.id, caption: "Better" });
    assert.equal(engine.listPendingApprovals().items.length, 1);
  });
});

test("Facebook images go to the photos edge, not the video edge", async () => {
  const hrefs = [];
  const result = await publishMetaReel({
    post: { media_url: "https://cdn.example.com/photo.jpg", caption: "Photo", privacy_status: "public" },
    platform: "facebook",
    connection: { page_id: "page1" },
    secrets: { page_access_token: "token" },
    fetchImpl: async (url) => {
      hrefs.push(String(url));
      return jsonResponse({ id: "photo1", post_id: "page1_photo1" });
    },
  });
  assert.equal(hrefs.length, 1);
  assert.match(hrefs[0], /\/page1\/photos$/);
  assert.equal(result.published_url, "https://www.facebook.com/page1_photo1");
});

async function waitFor(check, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) throw new Error("timed out waiting");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}
