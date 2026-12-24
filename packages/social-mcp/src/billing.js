/**
 * Stripe checkout / webhook scaffolding for PostPath.
 *
 * Live charges stay off until Evan approves Stripe Price IDs and
 * POSTPATH_STRIPE_LIVE=true. This module never submits a checkout or
 * talks to Stripe unless that flag is set and a secret key is present.
 */

import { createHmac, timingSafeEqual } from "node:crypto";
import { mcpError } from "./errors.js";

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
});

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

export function getBillingState(env = process.env) {
  const live = String(env.POSTPATH_STRIPE_LIVE || "").toLowerCase() === "true";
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
    note: "Checkout is scaffolded only. Do not submit live Stripe sessions until Price IDs and Evan's approval are in place.",
  };
}

export function planFromStripeTier(tier) {
  const raw = String(tier || "").trim().toLowerCase();
  if (raw === "scale" || raw === "agency_scale") return { plan: "scale", max_brands: 50, bcc_enabled: true };
  const id = normalizeTierId(tier);
  if (id === "starter") return { plan: "pro", max_brands: 3, bcc_enabled: false };
  if (id === "growth") return { plan: "agency", max_brands: 15, bcc_enabled: true };
  if (id === "agency") return { plan: "scale", max_brands: 50, bcc_enabled: true };
  return { plan: "free", max_brands: 1, bcc_enabled: false };
}

export function createCheckoutSessionDraft({ tier, successUrl, cancelUrl, bcc = false, tenantId, env = process.env } = {}) {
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
  const draft = {
    mode: "subscription",
    payment_behavior: "pending_if_incomplete",
    subscription_data: {
      payment_behavior: "pending_if_incomplete",
      metadata: { postpath_tier: plan.id, tenant_id, bcc: includeBcc || id === "growth" || id === "agency" ? "1" : "0" },
    },
    line_items,
    success_url: successUrl || "",
    cancel_url: cancelUrl || "",
    client_reference_id: tenant_id,
    metadata: { postpath_tier: plan.id, tenant_id, bcc: includeBcc || id === "growth" || id === "agency" ? "1" : "0" },
  };
  if (String(env.POSTPATH_STRIPE_LIVE || "").toLowerCase() !== "true") {
    return { submitted: false, draft, note: "Dry-run only. POSTPATH_STRIPE_LIVE is not true." };
  }
  throw mcpError("stripe_live_blocked", "Live Stripe submission is not enabled in this change set.", 501);
}

export function createPortalSessionDraft({ customerId, returnUrl, env = process.env } = {}) {
  const draft = {
    customer: customerId || "",
    return_url: returnUrl || "",
  };
  if (String(env.POSTPATH_STRIPE_LIVE || "").toLowerCase() !== "true") {
    return { submitted: false, draft, note: "Dry-run only. POSTPATH_STRIPE_LIVE is not true." };
  }
  throw mcpError("stripe_live_blocked", "Live Stripe submission is not enabled in this change set.", 501);
}

export function verifyStripeWebhookSignature({ payload, header, secret }) {
  const parts = Object.fromEntries(
    String(header || "")
      .split(",")
      .map((item) => item.split("=").map((part) => part.trim()))
      .filter((pair) => pair.length === 2),
  );
  const timestamp = parts.t;
  const signature = parts.v1;
  if (!timestamp || !signature || !secret) return false;
  const ageMs = Math.abs(Date.now() - Number(timestamp) * 1000);
  if (!Number.isFinite(ageMs) || ageMs > 5 * 60 * 1000) return false;
  const expected = createHmac("sha256", secret).update(`${timestamp}.${payload}`).digest("hex");
  const left = Buffer.from(signature);
  const right = Buffer.from(expected);
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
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

export function applyStripeEvent(event, tenantBilling = {}) {
  const type = String(event?.type || "");
  const object = event?.data?.object || {};
  const mapped = planFromStripeTier(object.metadata?.postpath_tier || tenantBilling.plan || tenantBilling.tier);
  const bcc = object.metadata?.bcc === "1" || mapped.bcc_enabled || Boolean(tenantBilling.bcc_enabled);
  const status = String(object.status || "active");
  if (
    type === "checkout.session.completed" ||
    type === "customer.subscription.created" ||
    type === "customer.subscription.updated"
  ) {
    const paid =
      type === "checkout.session.completed"
        ? checkoutSessionPaid(object)
        : status === "active" || status === "trialing";
    return {
      ...tenantBilling,
      plan: paid ? mapped.plan : tenantBilling.plan || "free",
      max_brands: paid ? mapped.max_brands : tenantBilling.max_brands || 1,
      bcc_enabled: paid ? (mapped.plan === "pro" ? bcc : mapped.bcc_enabled) : false,
      trial_conversion_status: paid ? "converted" : tenantBilling.trial_conversion_status,
      subscription_status: checkoutSubscriptionStatus(type, paid, status),
      stripe_customer_id: object.customer || tenantBilling.stripe_customer_id || null,
      updated_from: type,
    };
  }
  if (type === "customer.subscription.deleted") {
    return {
      ...tenantBilling,
      plan: "free",
      max_brands: 1,
      bcc_enabled: false,
      subscription_status: "canceled",
      trial_conversion_status: tenantBilling.trial_conversion_status === "converted" ? "converted" : tenantBilling.trial_conversion_status,
      updated_from: type,
    };
  }
  if (type === "invoice.payment_failed") {
    return {
      ...tenantBilling,
      subscription_status: "past_due",
      updated_from: type,
    };
  }
  return { ...tenantBilling, ignored: type };
}
