/**
 * Stripe checkout / webhook handling for PostPath.
 *
 * Live charges stay off until Evan approves Stripe Price IDs and
 * POSTPATH_STRIPE_LIVE=true. This module never submits a checkout or
 * talks to Stripe unless that flag is set and a secret key is present.
 */

import { createHmac, timingSafeEqual } from "node:crypto";
import { logSafe, mcpError } from "./errors.js";
import { bccIncluded } from "./trial.js";

export const POSTPATH_TIERS = Object.freeze({
  free: {
    id: "free",
    name: "Free",
    marketing_aliases: ["free"],
    price_usd: 0,
    interval: "month",
    brand_limit: 1,
    seats: 1,
    stripe_price_env: null,
  },
  starter: {
    id: "starter",
    name: "Starter",
    marketing_aliases: ["starter", "pro"],
    price_usd: 29,
    interval: "month",
    brand_limit: 3,
    seats: 2,
    stripe_price_env: "STRIPE_PRICE_STARTER",
  },
  growth: {
    id: "growth",
    name: "Growth",
    marketing_aliases: ["growth"],
    price_usd: 89,
    interval: "month",
    brand_limit: 15,
    seats: 10,
    stripe_price_env: "STRIPE_PRICE_GROWTH",
  },
  agency: {
    id: "agency",
    name: "Agency",
    marketing_aliases: ["agency", "agency_scale", "scale"],
    price_usd: 199,
    interval: "month",
    brand_limit: 50,
    seats: null,
    stripe_price_env: "STRIPE_PRICE_AGENCY",
  },
  brand_command_center: {
    id: "brand_command_center",
    name: "Brand Command Center",
    marketing_aliases: ["command", "brand_command_center"],
    price_usd: 29,
    interval: "month",
    brand_limit: null,
    seats: null,
    addon: true,
    stripe_price_env: "STRIPE_PRICE_BRAND_COMMAND_CENTER",
  },
  founding: {
    id: "founding",
    name: "Done-For-You Founding Spot",
    marketing_aliases: ["founding", "founding_spot"],
    price_usd: 250,
    interval: "one_time",
    brand_limit: null,
    seats: null,
    one_time: true,
    stripe_price_env: "STRIPE_PRICE_FOUNDING",
  },
});

const STRIPE_CHECKOUT_URL = "https://api.stripe.com/v1/checkout/sessions";
const STRIPE_PORTAL_URL = "https://api.stripe.com/v1/billing_portal/sessions";
const PAID_CHECKOUT_TIERS = new Set(["starter", "growth", "agency", "brand_command_center", "founding"]);

export function normalizeTierId(value) {
  const raw = String(value || "free").trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (raw === "pro") return "starter";
  if (raw === "scale") return "agency";
  if (POSTPATH_TIERS[raw]) return raw;
  for (const tier of Object.values(POSTPATH_TIERS)) {
    if (tier.marketing_aliases.includes(raw)) return tier.id;
  }
  return "free";
}

export function stripeLiveEnabled(env = process.env) {
  return String(env.POSTPATH_STRIPE_LIVE || "").toLowerCase() === "true";
}

export function checkoutPathForPlan(plan, bcc = false) {
  const raw = String(plan || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (!raw || raw === "free" || raw === "trial") return "/";
  const id = normalizeTierId(raw);
  if (!PAID_CHECKOUT_TIERS.has(id)) return "/";
  const params = new URLSearchParams({ tier: id });
  if (bcc && id === "starter") params.set("bcc", "1");
  return `/billing/checkout?${params.toString()}`;
}

export function intendedPlanNext({ plan, bcc = false, next } = {}) {
  if (plan) return checkoutPathForPlan(plan, bcc);
  return next;
}

export function getBillingState(env = process.env) {
  const live = stripeLiveEnabled(env);
  const tier = POSTPATH_TIERS[normalizeTierId(env.POSTPATH_TIER || env.POSTPATH_PLAN || "free")];
  const commandCenter = String(env.POSTPATH_BRAND_COMMAND_CENTER || "").toLowerCase() === "true";
  return {
    live,
    configured: Boolean(String(env.STRIPE_SECRET_KEY || "").trim()),
    webhook_configured: Boolean(String(env.STRIPE_WEBHOOK_SECRET || "").trim()),
    tier: tier.id,
    brand_limit: tier.brand_limit,
    command_center: commandCenter,
    prices: Object.fromEntries(
      Object.values(POSTPATH_TIERS)
        .filter((item) => item.stripe_price_env)
        .map((item) => [item.id, String(env[item.stripe_price_env] || "").trim() || null]),
    ),
  };
}

export function assertBrandLimit(profileCount, env = process.env) {
  const state = getBillingState(env);
  const enforce = String(env.POSTPATH_LICENSE_ENFORCE || "").toLowerCase() === "true" || state.live;
  if (!enforce || state.brand_limit == null) {
    return { ok: true, brand_limit: state.brand_limit, profileCount };
  }
  if (Number(profileCount) > state.brand_limit) {
    throw mcpError(
      "brand_limit",
      `This workspace is limited to ${state.brand_limit} brand(s) on the ${state.tier} plan.`,
      403,
    );
  }
  return { ok: true, brand_limit: state.brand_limit, profileCount };
}

export function checkoutReadiness(env = process.env) {
  const state = getBillingState(env);
  const missing = Object.entries(state.prices)
    .filter(([, price]) => !price)
    .map(([tier]) => POSTPATH_TIERS[tier].stripe_price_env);
  return {
    ready_to_wire: missing.length === 0 && state.configured && state.webhook_configured,
    live_charges: state.live,
    missing_price_envs: missing,
    note: "Live Checkout stays off until POSTPATH_STRIPE_LIVE=true and Price IDs are configured.",
  };
}

export function planFromStripeTier(tier) {
  const raw = String(tier || "").trim().toLowerCase();
  if (raw === "founding" || raw === "founding_spot") {
    return { plan: "founding", max_brands: null, bcc_enabled: false, founding: true };
  }
  if (raw === "scale" || raw === "agency_scale") return { plan: "scale", max_brands: 50, bcc_enabled: true };
  const id = normalizeTierId(tier);
  if (id === "starter") return { plan: "pro", max_brands: 3, bcc_enabled: false };
  if (id === "growth") return { plan: "agency", max_brands: 15, bcc_enabled: true };
  if (id === "agency") return { plan: "scale", max_brands: 50, bcc_enabled: true };
  return { plan: "free", max_brands: 1, bcc_enabled: false };
}

function checkoutMetadata({ plan, tenantId, includeBcc }) {
  return {
    postpath_tier: plan.id,
    tenant_id: tenantId,
    bcc: includeBcc || plan.id === "growth" || plan.id === "agency" ? "1" : "0",
  };
}

export function createCheckoutSessionDraft({ tier, successUrl, cancelUrl, bcc = false, tenantId, customerId, customerEmail, env = process.env } = {}) {
  const id = normalizeTierId(tier);
  const plan = POSTPATH_TIERS[id] || POSTPATH_TIERS.starter;
  const price = plan.stripe_price_env ? String(env[plan.stripe_price_env] || "").trim() : null;
  if (plan.price_usd > 0 && !price) {
    throw mcpError("stripe_price_missing", `Set ${plan.stripe_price_env} before creating a Checkout Session.`, 503);
  }
  const line_items = price ? [{ price, quantity: 1 }] : [];
  const bccPrice = String(env.STRIPE_PRICE_BRAND_COMMAND_CENTER || "").trim();
  const includeBcc = Boolean(bcc) && id === "starter";
  if (includeBcc) {
    if (!bccPrice) throw mcpError("stripe_price_missing", "Set STRIPE_PRICE_BRAND_COMMAND_CENTER before adding Brand Command Center.", 503);
    line_items.push({ price: bccPrice, quantity: 1 });
  }
  const tenant_id = String(tenantId || "").trim();
  const metadata = checkoutMetadata({ plan, tenantId: tenant_id, includeBcc });
  const draft = {
    mode: plan.one_time ? "payment" : "subscription",
    line_items,
    success_url: successUrl || "",
    cancel_url: cancelUrl || "",
    client_reference_id: tenant_id,
    metadata,
  };
  // Stripe rejects unknown Checkout parameters with a 400, so only documented ones belong here.
  if (!plan.one_time) draft.subscription_data = { metadata };
  if (customerId) draft.customer = customerId;
  else if (customerEmail) draft.customer_email = customerEmail;
  if (!stripeLiveEnabled(env)) {
    return { submitted: false, draft, note: "Dry-run only. POSTPATH_STRIPE_LIVE is not true." };
  }
  return { submitted: false, draft, note: "Draft ready for live Stripe Checkout." };
}

export function createPortalSessionDraft({ customerId, returnUrl, env = process.env } = {}) {
  const draft = {
    customer: customerId || "",
    return_url: returnUrl || "",
  };
  if (!stripeLiveEnabled(env)) {
    return { submitted: false, draft, note: "Dry-run only. POSTPATH_STRIPE_LIVE is not true." };
  }
  return { submitted: false, draft, note: "Draft ready for live Stripe Billing Portal." };
}

export function encodeStripeForm(value, prefix = "") {
  const params = new URLSearchParams();
  function walk(current, key) {
    if (current == null || current === "") return;
    if (Array.isArray(current)) {
      current.forEach((item, index) => walk(item, `${key}[${index}]`));
      return;
    }
    if (typeof current === "object") {
      for (const [childKey, childValue] of Object.entries(current)) {
        walk(childValue, key ? `${key}[${childKey}]` : childKey);
      }
      return;
    }
    params.append(key, String(current));
  }
  walk(value, prefix);
  return params;
}

export function safeStripeRedirectUrl(url) {
  let parsed;
  try {
    parsed = new URL(String(url || ""));
  } catch {
    throw mcpError("stripe_request_failed", "Stripe did not return a billing URL.", 502);
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
    throw mcpError("stripe_request_failed", "Stripe did not return a billing URL.", 502);
  }
  // Checkout URLs carry a required "#fid..." fragment; dropping it breaks the payment page.
  if (parsed.hostname === "checkout.stripe.com") {
    return `https://checkout.stripe.com${parsed.pathname}${parsed.search}${parsed.hash}`;
  }
  if (parsed.hostname === "billing.stripe.com") {
    return `https://billing.stripe.com${parsed.pathname}${parsed.search}${parsed.hash}`;
  }
  throw mcpError("stripe_request_failed", "Stripe did not return a billing URL.", 502);
}

async function postStripeForm({ url, secret, body, fetchImpl }) {
  const response = await fetchImpl(url, {
    method: "POST",
    headers: {
      authorization: `Bearer ${secret}`,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: encodeStripeForm(body).toString(),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const { code, param, message } = payload?.error || {};
    console.error("[postpath] Stripe request failed", response.status, logSafe(code), logSafe(param), logSafe(message));
    throw mcpError("stripe_request_failed", "We could not open the payment page. You have not been charged. Please try again in a minute.", 502);
  }
  return payload;
}

export async function createCheckoutSession({
  tier,
  successUrl,
  cancelUrl,
  bcc = false,
  tenantId,
  customerId,
  customerEmail,
  env = process.env,
  fetchImpl = fetch,
} = {}) {
  const prepared = createCheckoutSessionDraft({ tier, successUrl, cancelUrl, bcc, tenantId, customerId, customerEmail, env });
  if (!stripeLiveEnabled(env)) return prepared;
  const secret = String(env.STRIPE_SECRET_KEY || "").trim();
  if (!secret) {
    throw mcpError("stripe_unconfigured", "STRIPE_SECRET_KEY is required before live Checkout.", 503);
  }
  if (!prepared.draft.line_items.length) {
    throw mcpError("stripe_price_missing", "A paid Price ID is required before live Checkout.", 503);
  }
  const session = await postStripeForm({
    url: STRIPE_CHECKOUT_URL,
    secret,
    body: prepared.draft,
    fetchImpl,
  });
  return {
    submitted: true,
    id: session.id || null,
    url: safeStripeRedirectUrl(session.url),
    draft: prepared.draft,
  };
}

export async function createPortalSession({
  customerId,
  returnUrl,
  env = process.env,
  fetchImpl = fetch,
} = {}) {
  const prepared = createPortalSessionDraft({ customerId, returnUrl, env });
  if (!stripeLiveEnabled(env)) return prepared;
  const secret = String(env.STRIPE_SECRET_KEY || "").trim();
  if (!secret) {
    throw mcpError("stripe_unconfigured", "STRIPE_SECRET_KEY is required before live Billing Portal.", 503);
  }
  if (!String(customerId || "").trim()) {
    throw mcpError("stripe_customer_missing", "This workspace does not have a Stripe customer yet.", 409);
  }
  const session = await postStripeForm({
    url: STRIPE_PORTAL_URL,
    secret,
    body: prepared.draft,
    fetchImpl,
  });
  return {
    submitted: true,
    id: session.id || null,
    url: safeStripeRedirectUrl(session.url),
    draft: prepared.draft,
  };
}

function parseStripeSignatureHeader(header) {
  let timestamp = "";
  const signatures = [];
  for (const item of String(header || "").split(",")) {
    const trimmed = item.trim();
    const eq = trimmed.indexOf("=");
    if (eq < 1) continue;
    const key = trimmed.slice(0, eq);
    const value = trimmed.slice(eq + 1);
    if (key === "t" && !timestamp) timestamp = value;
    if (key === "v1" && value) signatures.push(value);
  }
  return { timestamp, signatures };
}

function signaturesMatch(signature, expected) {
  const left = Buffer.from(String(signature || ""));
  const right = Buffer.from(String(expected || ""));
  if (!left.length || left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

export function verifyStripeWebhookSignature({ payload, header, secret }) {
  const { timestamp, signatures } = parseStripeSignatureHeader(header);
  if (!timestamp || !signatures.length || !secret) return false;
  const ageMs = Math.abs(Date.now() - Number(timestamp) * 1000);
  if (!Number.isFinite(ageMs) || ageMs > 5 * 60 * 1000) return false;
  const expected = createHmac("sha256", secret).update(`${timestamp}.${payload}`).digest("hex");
  return signatures.some((signature) => signaturesMatch(signature, expected));
}

function checkoutSubscriptionStatus(type, paid, status) {
  if (type !== "checkout.session.completed") return status;
  if (paid) return "active";
  return status || "incomplete";
}

export function checkoutSessionPaid(object = {}) {
  const status = String(object.status || "");
  const payment = String(object.payment_status || "");
  if (status === "complete" && (payment === "paid" || payment === "no_payment_required")) return true;
  if (status === "active" || status === "trialing") return true;
  return false;
}

/** What each stored plan name allows. Growth is stored as "agency" and Agency as "scale". */
const STORED_PLAN_TIERS = Object.freeze({ pro: "starter", starter: "starter", agency: "growth", growth: "growth", scale: "agency" });

const TIER_RANK = ["starter", "growth", "agency"];

/**
 * The only test for Brand Command Center access. Compare stored plan names, never marketing names:
 * Growth is stored as "agency" and Agency as "scale".
 */
export function canUseCommandCenter(policy, tenantId) {
  if (tenantId === "owner") return true;
  if (!["active", "trialing"].includes(policy?.subscription_status)) return false;
  return Boolean(policy.bcc_enabled) || bccIncluded(policy.plan);
}

/**
 * Plan and add-on from the Price IDs on a Stripe subscription. Billing Portal changes keep the metadata
 * written at checkout, so the line items are the only current record. Returns null when no line item is
 * a price this server knows.
 */
export function entitlementFromItems(object, env = process.env) {
  const rows = object?.items?.data || object?.line_items?.data || [];
  const priceIds = rows
    .filter((row) => !row.deleted && row.quantity !== 0)
    .map((row) => String((typeof row.price === "string" ? row.price : row.price?.id) || ""))
    .filter(Boolean);
  const priceOf = (tier) => String(env[POSTPATH_TIERS[tier].stripe_price_env] || "").trim();
  const base = [...TIER_RANK].reverse().find((tier) => priceOf(tier) && priceIds.includes(priceOf(tier))) || null;
  const addonPrice = priceOf("brand_command_center");
  const addon = Boolean(addonPrice) && priceIds.includes(addonPrice);
  if (!base && !addon) return null;
  return { base, addon, addon_only: addon && !base && priceIds.every((id) => id === addonPrice) };
}

function storedEntitlement(billing) {
  const tier = STORED_PLAN_TIERS[String(billing.plan || billing.tier || "").toLowerCase()];
  return planFromStripeTier(tier || "free");
}

/** Which plan and add-on an event is about: Price IDs first, then our own checkout metadata, then what is stored. */
function resolveEntitlement({ object, billing, env, isCheckout }) {
  const metaTier = object.metadata?.postpath_tier;
  const metaBcc = object.metadata?.bcc === "1";
  const priced = entitlementFromItems(object, env);
  if (priced?.addon_only) return { addonOnly: true };
  if (priced) {
    const mapped = priced.base ? planFromStripeTier(priced.base) : metaTier ? planFromStripeTier(metaTier) : storedEntitlement(billing);
    return { mapped, addon: priced.addon };
  }
  if (metaTier && normalizeTierId(metaTier) === "brand_command_center") return { addonOnly: true };
  const mapped = metaTier ? planFromStripeTier(metaTier) : storedEntitlement(billing);
  // Checkout sessions arrive without line items, so one must not undo what a subscription event already set.
  const addonPriceKnown = Boolean(String(env.STRIPE_PRICE_BRAND_COMMAND_CENTER || "").trim());
  const itemsSayNo = !isCheckout && addonPriceKnown && Boolean(object.items?.data?.length);
  return { mapped, addon: itemsSayNo ? false : metaBcc || Boolean(billing.bcc_enabled) };
}

function subscriptionId(type, object) {
  if (type.startsWith("customer.subscription.")) return String(object.id || "");
  const ref = object.subscription || object.parent?.subscription_details?.subscription;
  return String((typeof ref === "string" ? ref : ref?.id) || "");
}

/** The add-on bought as its own subscription. It switches Command Center on or off and never moves the plan. */
function applyAddonSubscription({ type, billing, live, id, customer }) {
  const paidPlan = Boolean(STORED_PLAN_TIERS[String(billing.plan || "").toLowerCase()]);
  const next = {
    ...billing,
    bcc_enabled: live || bccIncluded(billing.plan),
    bcc_subscription_id: live ? id || billing.bcc_subscription_id || null : null,
    stripe_customer_id: customer || billing.stripe_customer_id || null,
    updated_from: type,
  };
  if (!paidPlan && billing.trial_conversion_status !== "active") next.subscription_status = live ? "active" : "canceled";
  return next;
}

export function applyStripeEvent(event, tenantBilling = {}, env = process.env) {
  const type = String(event?.type || "");
  const object = event?.data?.object || {};
  const status = String(object.status || "active");
  const id = subscriptionId(type, object);
  const isAddonSubscription = Boolean(id) && id === tenantBilling.bcc_subscription_id;
  const separateAddon = isAddonSubscription ? null : tenantBilling.bcc_subscription_id || null;
  if (
    type === "checkout.session.completed" ||
    type === "customer.subscription.created" ||
    type === "customer.subscription.updated"
  ) {
    const isCheckout = type === "checkout.session.completed";
    const paid = isCheckout ? checkoutSessionPaid(object) : status === "active" || status === "trialing";
    const { mapped, addon, addonOnly } = resolveEntitlement({ object, billing: tenantBilling, env, isCheckout });
    if (addonOnly) {
      if (!paid && !isAddonSubscription) return { ...tenantBilling, updated_from: type };
      return applyAddonSubscription({ type, billing: tenantBilling, live: paid, id, customer: object.customer });
    }
    if (mapped.founding) {
      return {
        ...tenantBilling,
        founding_spot: paid ? true : Boolean(tenantBilling.founding_spot),
        trial_conversion_status: tenantBilling.trial_conversion_status,
        subscription_status: tenantBilling.subscription_status || checkoutSubscriptionStatus(type, paid, status),
        stripe_customer_id: object.customer || tenantBilling.stripe_customer_id || null,
        updated_from: type,
      };
    }
    return {
      ...tenantBilling,
      plan: paid ? mapped.plan : tenantBilling.plan || "free",
      max_brands: paid ? mapped.max_brands : tenantBilling.max_brands || 1,
      bcc_enabled: paid ? mapped.bcc_enabled || Boolean(separateAddon) || (mapped.plan === "pro" && addon) : false,
      bcc_subscription_id: separateAddon,
      trial_conversion_status: paid ? "converted" : tenantBilling.trial_conversion_status,
      subscription_status: checkoutSubscriptionStatus(type, paid, status),
      stripe_customer_id: object.customer || tenantBilling.stripe_customer_id || null,
      updated_from: type,
    };
  }
  if (type === "customer.subscription.deleted") {
    if (isAddonSubscription || resolveEntitlement({ object, billing: tenantBilling, env }).addonOnly) {
      return applyAddonSubscription({ type, billing: tenantBilling, live: false, id, customer: object.customer });
    }
    return {
      ...tenantBilling,
      plan: "free",
      max_brands: 1,
      bcc_enabled: Boolean(separateAddon),
      subscription_status: separateAddon ? "active" : "canceled",
      updated_from: type,
    };
  }
  if (type === "invoice.payment_failed") {
    if (isAddonSubscription) {
      return { ...tenantBilling, bcc_enabled: bccIncluded(tenantBilling.plan), updated_from: type };
    }
    return {
      ...tenantBilling,
      subscription_status: "past_due",
      updated_from: type,
    };
  }
  return { ...tenantBilling, ignored: type };
}
