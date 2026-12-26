import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import * as billing from "../src/billing.js";
import { startTrialFields } from "../src/trial.js";
import { googleLoginFetch, googleSignIn, withSelfServeDesk } from "./helpers/selfServeDesk.js";

const DAY = 86_400_000;
const PRICES = {
  STRIPE_PRICE_STARTER: "price_starter",
  STRIPE_PRICE_GROWTH: "price_growth",
  STRIPE_PRICE_AGENCY: "price_agency",
  STRIPE_PRICE_BRAND_COMMAND_CENTER: "price_bcc",
};
const LIVE = { ...PRICES, STRIPE_SECRET_KEY: "sk_test_x", STRIPE_WEBHOOK_SECRET: "whsec_x", POSTPATH_STRIPE_LIVE: "true" };
const STARTER = { plan: "pro", max_brands: 3, subscription_status: "active", trial_conversion_status: "converted", stripe_customer_id: "cus_1", subscription_id: "sub_main", bcc_enabled: false };

const sub = (id, prices, { type = "updated", status = "active", metadata = {} } = {}) => ({
  type: `customer.subscription.${type}`,
  data: { object: { id, status, customer: "cus_1", metadata, items: { data: prices.map((price) => ({ price: { id: price }, quantity: 1 })) } } },
});
const unpaidInvoice = (subscription, metadata = {}) => ({ type: "invoice.payment_failed", data: { object: { subscription, customer: "cus_1", metadata } } });
const apply = (event, tenant) => billing.applyStripeEvent(event, tenant, PRICES);

async function deliver(base, event) {
  const payload = JSON.stringify(event);
  const stamp = Math.floor(Date.now() / 1000);
  const signature = createHmac("sha256", "whsec_x").update(`${stamp}.${payload}`).digest("hex");
  return fetch(`${base}/billing/webhook`, { method: "POST", headers: { "content-type": "application/json", "stripe-signature": `t=${stamp},v1=${signature}` }, body: payload });
}

const workspace = (runtime, fields = {}) => {
  const { tenant } = runtime.tenants.createIdentityTenant({ name: "Ada", email: "ada@example.com", email_normalized: "ada@example.com" });
  return runtime.tenants.updateTenant(tenant.id, fields);
};

test("a webhook that fails is applied on Stripe's retry, and only then counts as a duplicate", async () => {
  await withSelfServeDesk({ port: 49751, envExtra: LIVE, fetchImpl: async () => { throw new Error("no network"); } }, async ({ base, runtime }) => {
    const { id } = workspace(runtime);
    const event = { id: "evt_retry", ...sub("sub_main", ["price_growth"], { type: "created", metadata: { tenant_id: id } }) };
    const update = runtime.tenants.updateTenant;
    runtime.tenants.updateTenant = () => { throw new Error("disk full"); };
    assert.equal((await deliver(base, event)).status, 500);
    runtime.tenants.updateTenant = update;
    assert.equal(runtime.tenants.getTenant(id).plan, "free");

    const retried = await deliver(base, event);
    assert.equal(retried.status, 200);
    assert.equal((await retried.json()).duplicate, undefined);
    assert.equal(runtime.tenants.getTenant(id).plan, "agency");

    assert.equal((await (await deliver(base, event)).json()).duplicate, true);
  });
});

test("subscriptions that stopped paying move to Free", () => {
  for (const status of ["unpaid", "paused", "canceled", "incomplete_expired"]) {
    for (const [plan, price] of [["pro", "price_starter"], ["agency", "price_growth"], ["scale", "price_agency"]]) {
      const ended = apply(sub("sub_main", [price], { status }), { ...STARTER, plan, max_brands: 15, bcc_enabled: true });
      assert.deepEqual([ended.plan, ended.max_brands, ended.bcc_enabled, ended.subscription_status], ["free", 1, false, status], `${plan} ${status}`);
    }
    const legacy = apply(sub("sub_main", ["price_starter"], { status }), { ...STARTER, subscription_id: undefined });
    assert.equal(legacy.plan, "free", `${status} without a stored id`);
    const addon = apply(sub("sub_main", ["price_starter"], { status }), { ...STARTER, bcc_enabled: true, bcc_subscription_id: "sub_bcc" });
    assert.deepEqual([addon.plan, addon.bcc_enabled, addon.bcc_subscription_id, addon.subscription_status], ["free", true, "sub_bcc", "active"], "a separately paid add-on stays");
  }
});

test("an unpaid subscription that gets paid comes back, and a canceled one cannot", () => {
  const unpaid = apply(sub("sub_main", ["price_growth"], { status: "unpaid" }), { ...STARTER, plan: "agency" });
  assert.equal(apply(sub("sub_main", ["price_growth"]), unpaid).plan, "agency");
  const canceled = apply(sub("sub_main", ["price_growth"], { type: "deleted" }), { ...STARTER, plan: "agency" });
  assert.equal(apply(sub("sub_main", ["price_growth"]), canceled).plan, "free", "a late update cannot revive it");
});

test("a checkout that never got paid leaves a trial alone", () => {
  const trial = { ...startTrialFields(), bcc_enabled: true, bcc_subscription_id: "sub_bcc" };
  for (const event of [
    sub("sub_try", ["price_starter"], { type: "created", status: "incomplete" }),
    sub("sub_try", ["price_starter"], { status: "incomplete_expired" }),
    sub("sub_try", ["price_starter"], { type: "deleted", status: "canceled" }),
    unpaidInvoice("sub_try"),
  ]) {
    const after = apply(event, trial);
    assert.deepEqual([after.plan, after.subscription_status, after.trial_conversion_status, after.bcc_enabled], ["trial", "trialing", "active", true], event.type);
  }
});

test("events for a replaced subscription cannot touch the plan that replaced it", () => {
  const upgraded = apply(sub("sub_new", ["price_growth"], { type: "created" }), STARTER);
  assert.deepEqual([upgraded.plan, upgraded.subscription_id, upgraded.superseded_subscription_ids], ["agency", "sub_new", ["sub_main"]]);
  for (const event of [
    sub("sub_main", ["price_starter"], { type: "deleted", status: "canceled" }),
    sub("sub_main", ["price_starter"], { status: "past_due" }),
    sub("sub_main", ["price_starter"], { status: "unpaid" }),
    sub("sub_main", ["price_starter"]),
    unpaidInvoice("sub_main"),
    sub("sub_unknown", ["price_starter"], { type: "deleted" }),
    sub("sub_unknown", ["price_starter"], { status: "canceled" }),
    unpaidInvoice("sub_unknown"),
  ]) {
    const after = apply(event, upgraded);
    assert.deepEqual([after.plan, after.max_brands, after.subscription_status, after.subscription_id], ["agency", 15, "active", "sub_new"], `${event.type} ${event.data.object.status}`);
  }
  assert.equal(apply(sub("sub_new", ["price_growth"], { type: "deleted" }), upgraded).plan, "free", "canceling the current one still works");
});

test("checkout stores the subscription that pays for the plan", () => {
  const paid = apply(
    { type: "checkout.session.completed", data: { object: { id: "cs_1", status: "complete", payment_status: "paid", subscription: "sub_new", customer: "cus_1", metadata: { postpath_tier: "growth" } } } },
    { plan: "free", subscription_status: "none" },
  );
  assert.deepEqual([paid.plan, paid.subscription_id], ["agency", "sub_new"]);
  const addon = apply(sub("sub_bcc", ["price_bcc"], { type: "created" }), STARTER);
  assert.deepEqual([addon.subscription_id, addon.bcc_subscription_id], ["sub_main", "sub_bcc"]);
  const oldAddon = apply(sub("sub_bcc_old", ["price_bcc"], { type: "deleted" }), addon);
  assert.deepEqual([oldAddon.bcc_enabled, oldAddon.bcc_subscription_id], [true, "sub_bcc"], "an old add-on cannot switch off the current one");
});

test("add-on holders go to the portal instead of a second checkout", async () => {
  const checkouts = [];
  const fetchImpl = googleLoginFetch({
    extra: async (href, opts) => {
      assert.equal(href, "https://api.stripe.com/v1/checkout/sessions");
      checkouts.push(String(opts.body));
      return { ok: true, status: 200, json: async () => ({ id: "cs_1", url: "https://checkout.stripe.com/c/pay/cs_1" }) };
    },
  });
  await withSelfServeDesk({ port: 49753, envExtra: LIVE, fetchImpl }, async ({ base, runtime }) => {
    const { cookie } = await googleSignIn(base);
    const id = runtime.tenants.tenantIdForEmail("ada@example.com");
    const buy = async (query, accept) => {
      const params = new URLSearchParams(query);
      const tier = params.get("tier");
      const fields = { tier, renewal_consent: "1", ...(params.get("bcc") ? { bcc: "1" } : {}) };
      const res = await fetch(`${base}/billing/checkout`, {
        method: "POST",
        headers: { cookie, origin: "https://mcp.postpath.test", ...(accept ? { accept } : { accept: "text/html" }), "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams(fields),
        redirect: "manual",
      });
      return accept ? (await res.json()).url : res.headers.get("location");
    };
    const addon = { bcc_enabled: true, bcc_subscription_id: "sub_bcc" };
    for (const [name, patch] of [
      ["Starter", { ...STARTER, ...addon }],
      ["Starter with the add-on on its own subscription items", { ...STARTER, bcc_enabled: true, bcc_subscription_id: null }],
      ["Free", { ...addon, plan: "free", subscription_status: "active", stripe_customer_id: "cus_1" }],
      ["trial", { ...startTrialFields(), ...addon, stripe_customer_id: "cus_1" }],
      ["unpaid add-on", { ...STARTER, bcc_enabled: false, bcc_subscription_id: "sub_bcc" }],
      ["Growth", { ...STARTER, plan: "agency", bcc_subscription_id: null }],
    ]) {
      runtime.tenants.updateTenant(id, patch);
      assert.equal(await buy("tier=brand_command_center"), "/billing/portal", name);
      assert.equal(await buy("tier=brand_command_center", "application/json"), "https://mcp.postpath.test/billing/portal", `${name} (JSON)`);
    }
    assert.equal(checkouts.length, 0);

    runtime.tenants.updateTenant(id, { ...STARTER, bcc_enabled: false, bcc_subscription_id: null });
    assert.equal(await buy("tier=growth", "application/json"), "https://mcp.postpath.test/billing/portal", "a plan change never opens a second plan checkout");
    assert.match(await buy("tier=brand_command_center"), /checkout\.stripe\.com/, "Starter without it can still buy it");

    runtime.tenants.updateTenant(id, { ...addon, plan: "free", subscription_status: "active" });
    await buy("tier=starter&bcc=1");
    assert.match(checkouts.at(-1), /price_starter/);
    assert.doesNotMatch(checkouts.at(-1), /price_bcc/, "Starter is sold without the add-on they already pay for");
  });
});

test("upgrading to Growth cancels the separate add-on, and Stripe retries until it is canceled", async () => {
  const calls = [];
  let answer = { ok: false, status: 500, json: async () => ({ error: { message: "try later" } }) };
  const fetchImpl = async (url, opts) => {
    calls.push([opts.method, String(url), String(opts.body)]);
    return answer;
  };
  await withSelfServeDesk({ port: 49755, envExtra: LIVE, fetchImpl }, async ({ base, runtime }) => {
    const { id } = workspace(runtime, { ...STARTER, bcc_enabled: true, bcc_subscription_id: "sub_bcc" });
    const upgrade = { id: "evt_up", ...sub("sub_main", ["price_growth"], { metadata: { tenant_id: id } }) };
    const read = () => runtime.tenants.getTenant(id);

    assert.equal((await deliver(base, upgrade)).status, 502);
    assert.deepEqual([read().plan, read().bcc_subscription_id], ["agency", "sub_bcc"], "the upgrade is live, the add-on is still to cancel");

    answer = { ok: true, status: 200, json: async () => ({ id: "sub_bcc", status: "canceled" }) };
    assert.equal((await deliver(base, upgrade)).status, 200);
    assert.deepEqual(calls.at(-1), ["DELETE", "https://api.stripe.com/v1/subscriptions/sub_bcc", "prorate=true&invoice_now=true"]);
    assert.deepEqual([read().plan, read().bcc_enabled, read().bcc_subscription_id], ["agency", true, null]);

    const sent = calls.length;
    await deliver(base, { id: "evt_gone", ...sub("sub_bcc", ["price_bcc"], { type: "deleted", status: "canceled", metadata: { tenant_id: id } }) });
    await deliver(base, { id: "evt_renew", ...sub("sub_main", ["price_growth"], { metadata: { tenant_id: id } }) });
    assert.equal(calls.length, sent, "it is canceled once");
    assert.deepEqual([read().plan, read().bcc_enabled, read().subscription_status], ["agency", true, "active"]);
  });
});

test("the add-on is only canceled when the plan includes it, and an already canceled one is fine", async () => {
  const never = async () => { throw new Error("Stripe must not be called"); };
  const holder = { ...STARTER, bcc_subscription_id: "sub_bcc" };
  for (const tenant of [holder, { ...holder, plan: "agency", subscription_status: "past_due" }, { ...holder, plan: "agency", bcc_subscription_id: null }]) {
    assert.equal(await billing.cancelIncludedAddon({ tenant, env: LIVE, fetchImpl: never }), null);
  }
  assert.equal(await billing.cancelIncludedAddon({ tenant: { ...holder, plan: "agency" }, env: { ...LIVE, POSTPATH_STRIPE_LIVE: "false" }, fetchImpl: never }), null);
  const gone = await billing.cancelIncludedAddon({
    tenant: { ...holder, plan: "scale" },
    env: LIVE,
    fetchImpl: async () => ({ ok: false, status: 404, json: async () => ({ error: { code: "resource_missing" } }) }),
  });
  assert.equal(gone.bcc_subscription_id, null);
});

test("connecting a first social account keeps a paid add-on", async () => {
  assert.equal(startTrialFields().bcc_enabled, false);
  await withSelfServeDesk({ port: 49757, envExtra: PRICES, fetchImpl: async () => { throw new Error("no network"); } }, async ({ runtime }) => {
    const { id } = workspace(runtime, { bcc_enabled: true, bcc_subscription_id: "sub_bcc", subscription_status: "active", stripe_customer_id: "cus_1" });
    assert.equal(runtime.engineFor(id).commandCenterEntitled(), true);
    const after = runtime.tenants.bindOAuthIdentity({ tenantId: id, provider: "meta", accountId: "meta-1" });
    assert.deepEqual([after.plan, after.bcc_enabled, after.bcc_subscription_id], ["trial", true, "sub_bcc"]);
    assert.equal(runtime.engineFor(id).commandCenterEntitled(), true);
  });
});

const graphOk = () => {
  const body = { id: "page_1", post_id: "page_1_9" };
  return { ok: true, status: 200, headers: new Headers(), json: async () => body, text: async () => JSON.stringify(body) };
};

async function duePost(engine, caption) {
  const { post } = await engine.createDraft({ profile_id: "acme", platform: "facebook", caption, media_url: "https://cdn.example.com/a.jpg" });
  await engine.ownerDecide({ post_id: post.id, decision: "approve" });
  engine.store.savePost({ ...engine.store.getPost(post.id), cadence_override: true });
  await engine.queueApprovedPost({ post_id: post.id });
  return post.id;
}

test("past due keeps publishing for 7 days, then holds posts until the payment goes through", async () => {
  const graph = [];
  const fetchImpl = async (url, opts) => {
    graph.push([opts?.method || "GET", String(url)]);
    return graphOk();
  };
  await withSelfServeDesk({ port: 49759, envExtra: { ...PRICES, STRIPE_WEBHOOK_SECRET: "whsec_x" }, fetchImpl }, async ({ base, runtime }) => {
    const { id } = workspace(runtime, STARTER);
    const read = () => runtime.tenants.getTenant(id);
    const engine = runtime.engineFor(id);
    await engine.upsertProfile({ id: "acme", name: "Acme" });
    engine.store.saveConnection({ profile_id: "acme", platform: "facebook", page_id: "page_1", account_label: "Acme" }, { page_access_token: "t" });
    const posted = () => graph.filter(([method]) => method === "POST").length;

    const before = Date.now();
    await deliver(base, { id: "evt_f1", ...unpaidInvoice("sub_main", { tenant_id: id }) });
    const ends = read().past_due_grace_ends_at;
    assert.ok(Date.parse(ends) >= before + 7 * DAY && Date.parse(ends) <= Date.now() + 7 * DAY);
    await deliver(base, { id: "evt_f2", ...sub("sub_main", ["price_starter"], { status: "past_due", metadata: { tenant_id: id } }) });
    assert.equal(read().past_due_grace_ends_at, ends, "a second failure does not restart the clock");

    const inGrace = await duePost(engine, "In grace");
    await engine.publishDue();
    assert.equal(engine.store.getPost(inGrace).status, "published");

    runtime.tenants.updateTenant(id, { past_due_grace_ends_at: new Date(Date.now() - 1000).toISOString() });
    const sent = posted();
    const late = await duePost(engine, "After grace");
    const result = await engine.publishDue();
    assert.deepEqual([result.paused, result.count], ["plan_past_due", 1]);
    const held = engine.store.getPost(late);
    assert.deepEqual([held.status, held.error.code, held.approval.status], ["on_hold", "plan_past_due", "approved"]);
    await assert.rejects(() => engine.publishPost({ post_id: late, force: true }), { code: "plan_past_due" });
    assert.equal(posted(), sent, "nothing reached Facebook");

    await deliver(base, { id: "evt_ok", ...sub("sub_main", ["price_starter"], { metadata: { tenant_id: id } }) });
    assert.deepEqual([read().subscription_status, read().past_due_grace_ends_at], ["active", null]);
    await engine.publishDue();
    assert.equal(engine.store.getPost(late).status, "on_hold", "a late post waits for the owner");
    await engine.queueApprovedPost({ post_id: late });
    await engine.publishDue();
    assert.equal(engine.store.getPost(late).status, "published");
  });
});

test("workspaces already past due get their grace period, and Free is never paused", async () => {
  await withSelfServeDesk({ port: 49761, envExtra: PRICES, fetchImpl: async () => { throw new Error("no network"); } }, async ({ runtime, home }) => {
    const { id } = workspace(runtime, STARTER);
    const { readFileSync, writeFileSync } = await import("node:fs");
    const file = `${home}/tenants.json`;
    const registry = JSON.parse(readFileSync(file, "utf8"));
    registry.tenants[id].subscription_status = "past_due";
    writeFileSync(file, JSON.stringify(registry));
    assert.ok(Date.parse(runtime.tenants.getTenant(id).past_due_grace_ends_at) > Date.now() + 6 * DAY);
    assert.equal(runtime.engineFor(id).publishingPaused(), false);
    runtime.tenants.updateTenant(id, { plan: "free", subscription_status: "past_due", past_due_grace_ends_at: "2026-01-01T00:00:00.000Z" });
    assert.equal(runtime.engineFor(id).publishingPaused(), false);
  });
});

test("every workspace tab shows Update payment while a payment is past due", async () => {
  await withSelfServeDesk({ port: 49763, envExtra: PRICES, fetchImpl: googleLoginFetch({ extra: async () => graphOk() }) }, async ({ base, runtime }) => {
    const { cookie } = await googleSignIn(base);
    const id = runtime.tenants.tenantIdForEmail("ada@example.com");
    const engine = runtime.engineFor(id);
    await engine.upsertProfile({ id: "acme", name: "Acme" });
    engine.store.saveConnection({ profile_id: "acme", platform: "facebook", page_id: "page_1" }, { page_access_token: "t" });
    const paths = ["/", "/owner", ...["start", "socials", "ai", "billing", "settings", "command-center", "guide", "developer"].map((tab) => `/?tab=${tab}`)];
    const html = (path) => fetch(`${base}${path}`, { headers: { cookie } }).then((res) => res.text());
    const banner = /class="pay-banner"[\s\S]*?href="\/billing\/portal">Update payment/;

    runtime.tenants.updateTenant(id, STARTER);
    for (const path of paths) assert.doesNotMatch(await html(path), /pay-banner/, path);
    runtime.tenants.updateTenant(id, { subscription_status: "past_due" });
    for (const path of paths) {
      const page = await html(path);
      assert.match(page, banner, path);
      assert.match(page, /Posts keep going out until/, path);
    }
    runtime.tenants.updateTenant(id, { past_due_grace_ends_at: new Date(Date.now() - 1000).toISOString() });
    for (const path of paths) assert.match(await html(path), /Publishing is paused/, path);

    const postId = await duePost(engine, "Held");
    await engine.publishDue();
    const queue = await html("/owner");
    assert.match(queue, /On hold\. Your subscription payment is past due\./);
    assert.doesNotMatch(queue, /until Facebook is reconnected/);
    const tryAgain = await fetch(`${base}/owner/publish`, { method: "POST", headers: { cookie, origin: "https://mcp.postpath.test" }, body: new URLSearchParams({ post_id: postId }) });
    assert.match(await tryAgain.text(), /publishing is paused because your last payment did not go through/);
  });
});
