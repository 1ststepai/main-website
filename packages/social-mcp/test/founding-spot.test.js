import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { FOUNDING_SPOTS, createFoundingSpots, foundingSaleEmail } from "../src/foundingSpots.js";
import { createTenantRuntime } from "../src/tenants.js";
import { withTeamDesk } from "./helpers/teamDesk.js";

const MINUTE = 60_000;
const STRIPE = {
  STRIPE_PRICE_FOUNDING: "price_founding",
  STRIPE_PRICE_STARTER: "price_starter",
  STRIPE_SECRET_KEY: "sk_test_x",
  STRIPE_WEBHOOK_SECRET: "whsec_x",
  POSTPATH_STRIPE_LIVE: "true",
};

async function withSpots(fn) {
  const home = mkdtempSync(join(tmpdir(), "postpath-founding-"));
  const clock = { now: Date.parse("2026-12-25T12:00:00.000Z") };
  try {
    const tenants = createTenantRuntime({ home, env: { POSTPATH_PUBLIC_BASE_URL: "https://mcp.postpath.test", POSTPATH_MULTI_TENANT: "true" } });
    const spots = createFoundingSpots({ tenants, now: () => clock.now });
    const buyer = (name) => tenants.tenantIdForEmail(`${name}@example.com`) || tenants.createIdentityTenant({ name, email: `${name}@example.com`, email_normalized: `${name}@example.com` }).tenant.id;
    let pages = 0;
    const page = async () => ({ id: `cs_${++pages}`, url: `https://checkout.stripe.com/c/pay/cs_${pages}` });
    const sell = (id, name = id) => spots.recordSale({ id, customer_details: { email: `${name}@example.com` } }, buyer(name));
    await fn({ tenants, spots, clock, buyer, page, sell, opened: () => pages });
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

test("ten Founding Spots are sold, and never an eleventh", async () => {
  await withSpots(async ({ spots, page, sell, buyer }) => {
    for (let n = 1; n <= FOUNDING_SPOTS; n += 1) assert.equal(sell(`sale${n}`).number, n);
    assert.equal(sell("sale3").number, 3, "a repeated webhook does not count twice");
    assert.deepEqual(await spots.open(buyer("late"), page), { state: "sold_out", mayReopen: false });
  });
});

test("an open payment page holds a spot, so two people cannot pay for the last one", async () => {
  await withSpots(async ({ spots, clock, page, sell, buyer, opened }) => {
    for (let n = 1; n < FOUNDING_SPOTS; n += 1) sell(`sale${n}`);
    const [first, second] = [buyer("first"), buyer("second")];
    const [one, again] = await Promise.all([spots.open(first, page), spots.open(first, page)]);
    assert.equal(one.state, "open");
    assert.equal(again.url, one.url, "a double click reuses the page");
    assert.equal(opened(), 1);
    assert.deepEqual(await spots.open(second, page), { state: "sold_out", mayReopen: true });

    clock.now += 37 * MINUTE;
    assert.equal((await spots.open(second, page)).state, "open", "an abandoned page gives its spot back");
    spots.release(second, "cs_other");
    assert.equal((await spots.open(first, page)).state, "sold_out", "only its own page can release a hold");
    spots.release(second, "cs_2");
    assert.equal((await spots.open(first, page)).state, "open");
  });
});

test("a payment that is still clearing keeps its spot, and a failed payment page gives it back", async () => {
  await withSpots(async ({ spots, clock, page, sell, buyer }) => {
    for (let n = 1; n < FOUNDING_SPOTS; n += 1) sell(`sale${n}`);
    const [bank, other] = [buyer("bank"), buyer("other")];
    await assert.rejects(spots.open(bank, async () => { throw new Error("Stripe is down"); }), /Stripe is down/);
    assert.equal((await spots.open(bank, page)).state, "open");
    spots.keepWhileClearing(bank, "cs_1");
    clock.now += 3 * 24 * 60 * MINUTE;
    assert.equal((await spots.open(bank, page)).state, "paying");
    assert.equal((await spots.open(other, page)).state, "sold_out");
  });
});

test("spots sold before sales were recorded still count", async () => {
  await withSpots(async ({ spots, tenants, page, buyer }) => {
    for (let n = 1; n < FOUNDING_SPOTS; n += 1) tenants.updateTenant(buyer(`early${n}`), { founding_spot: true });
    const last = buyer("last");
    tenants.updateTenant(last, { founding_spot: true });
    assert.equal(spots.recordSale({ id: "cs_last" }, last).number, FOUNDING_SPOTS, "the buyer is not counted twice");
    assert.equal((await spots.open(last, page)).state, "owned");
    assert.equal((await spots.open(buyer("late"), page)).state, "sold_out");
  });
});

test("the owner is told plainly if a sale ever goes past the limit", () => {
  const mail = foundingSaleEmail({ sale: { number: 11, email: "x@example.com" }, workspace: null });
  assert.match(mail.subject, /oversold: sale 11 of 10/);
  assert.match(mail.text, /Refund it in Stripe/);
});

async function deliver(base, event) {
  const payload = JSON.stringify(event);
  const stamp = Math.floor(Date.now() / 1000);
  const signature = createHmac("sha256", "whsec_x").update(`${stamp}.${payload}`).digest("hex");
  return fetch(`${base}/billing/webhook`, { method: "POST", headers: { "content-type": "application/json", "stripe-signature": `t=${stamp},v1=${signature}` }, body: payload });
}

const paidEvent = (id, tenantId, fields = {}) => ({
  id: `evt_${id}`,
  type: "checkout.session.completed",
  data: { object: { id, status: "complete", payment_status: "paid", customer: `cus_${id}`, customer_details: { email: "buyer@example.com" }, metadata: { tenant_id: tenantId, postpath_tier: "founding" }, ...fields } },
});

test("a Founding Spot shows Confirming payment, then a thank-you page, and emails the owner once", async () => {
  const pages = [];
  const network = async (href, opts) => {
    assert.equal(href, "https://api.stripe.com/v1/checkout/sessions");
    pages.push(new URLSearchParams(String(opts.body)));
    return { ok: true, status: 200, json: async () => ({ id: `cs_${pages.length}`, url: `https://checkout.stripe.com/c/pay/cs_${pages.length}` }) };
  };
  await withTeamDesk(49861, async ({ base, tenants, state, mail, signIn, open }) => {
    const cookie = await signIn("buyer@example.com");
    const id = tenants.tenantIdForEmail("buyer@example.com");
    const checkout = await fetch(`${base}/billing/checkout`, {
      method: "POST",
      headers: { cookie, origin: "https://mcp.postpath.test", accept: "text/html", "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ tier: "founding", founding_terms: "1" }),
      redirect: "manual",
    });
    assert.equal(checkout.headers.get("location"), "https://checkout.stripe.com/c/pay/cs_1");
    assert.equal(pages[0].get("success_url"), "https://mcp.postpath.test/billing/success?tier=founding");
    const closes = Number(pages[0].get("expires_at")) * 1000 - Date.now();
    assert.ok(closes > 30 * MINUTE && closes < 32 * MINUTE, "the page closes as soon as Stripe allows");

    const waiting = await open("/billing/success?tier=founding", cookie);
    assert.match(waiting.headers.get("refresh"), /^4;url=\/billing\/success\?tier=founding&check=1$/);
    const waitingHtml = await waiting.text();
    assert.match(waitingHtml, /Confirming payment…/);
    assert.doesNotMatch(waitingHtml, /upgraded|booked/i);
    const slow = await open("/billing/success?tier=founding&check=15", cookie);
    assert.equal(slow.headers.get("refresh"), null, "it does not reload forever");
    assert.match(await slow.text(), /taking longer to confirm/);

    state.mailStatus = 500;
    assert.equal((await deliver(base, paidEvent("cs_1", id))).status, 503, "Stripe sends it again, which retries the email");
    state.mailStatus = 200;
    assert.equal((await deliver(base, paidEvent("cs_1", id))).status, 200);
    assert.equal((await deliver(base, { ...paidEvent("cs_1", id), id: "evt_other" })).status, 200);
    assert.equal(mail.length, 2, "one refused, one delivered, none repeated");
    assert.deepEqual([mail[1].to, mail[1].subject], [["owner@example.com"], "Founding Spot sold: 1 of 10"]);
    assert.match(mail[1].text, /buyer@example\.com/);

    const done = await (await open("/billing/success?tier=founding", cookie)).text();
    assert.match(done, /Your Founding Spot is booked/);
    assert.match(done, /mailto:evan@1ststep\.ai/);
    assert.equal((await open("/billing/checkout?tier=founding", cookie)).headers.get("location"), "/billing/success?tier=founding", "nobody pays twice");

    for (let n = 2; n <= FOUNDING_SPOTS; n += 1) await deliver(base, paidEvent(`cs_x${n}`, ""));
    const late = await signIn("late@example.com");
    const soldOut = await fetch(`${base}/billing/checkout`, {
      method: "POST",
      headers: { cookie: late, origin: "https://mcp.postpath.test", accept: "text/html", "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ tier: "founding", founding_terms: "1" }),
      redirect: "manual",
    });
    assert.match(await soldOut.text(), /Founding Spots are sold out/);
    assert.equal(pages.length, 1, "no payment page is opened once they are gone");
  }, { envExtra: STRIPE, network });
});

test("a plan says Confirming payment until Stripe confirms that same plan", async () => {
  await withTeamDesk(49863, async ({ base, tenants, signIn, open }) => {
    const cookie = await signIn("plan@example.com");
    const id = tenants.tenantIdForEmail("plan@example.com");
    assert.match(await (await open("/billing/success?tier=starter", cookie)).text(), /Confirming payment…/);
    assert.doesNotMatch(await (await open("/?upgraded=1", cookie)).text(), /You're upgraded/, "the address alone proves nothing");
    await deliver(base, paidEvent("cs_plan", id, { subscription: "sub_1", metadata: { tenant_id: id, postpath_tier: "starter" } }));
    assert.match(await (await open("/billing/success?tier=starter", cookie)).text(), /You&#39;re upgraded/);
    assert.match(await (await open("/billing/success?tier=growth", cookie)).text(), /Confirming payment…/, "an older plan does not confirm a new one");
  }, { envExtra: STRIPE });
});
