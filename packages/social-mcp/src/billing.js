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
    marketing_aliases: ["growth", "agency"],
    price_usd: 89,
    interval: "month",
    brand_limit: 15,
    seats: 10,
    stripe_price_env: "STRIPE_PRICE_GROWTH",
  },
  agency: {
    id: "agency",
    name: "Agency",
    marketing_aliases: ["agency_scale", "scale"],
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

export function createCheckoutSessionDraft({ tier, successUrl, cancelUrl, env = process.env } = {}) {
  const id = normalizeTierId(tier);
  const plan = POSTPATH_TIERS[id];
  const price = plan.stripe_price_env ? String(env[plan.stripe_price_env] || "").trim() : null;
  if (plan.price_usd > 0 && !price) {
    throw mcpError("stripe_price_missing", `Set ${plan.stripe_price_env} before creating a Checkout Session.`, 503);
  }
  const draft = {
    mode: "subscription",
    line_items: price ? [{ price, quantity: 1 }] : [],
    success_url: successUrl || "",
    cancel_url: cancelUrl || "",
    metadata: { postpath_tier: plan.id },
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
  const expected = createHmac("sha256", secret).update(`${timestamp}.${payload}`).digest("hex");
  const left = Buffer.from(signature);
  const right = Buffer.from(expected);
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

export function applyStripeEvent(event, tenantBilling = {}) {
  const type = String(event?.type || "");
  const tier = normalizeTierId(event?.data?.object?.metadata?.postpath_tier || tenantBilling.tier);
  if (type === "checkout.session.completed" || type === "customer.subscription.updated") {
    return { ...tenantBilling, tier, status: "active", updated_from: type };
  }
  if (type === "customer.subscription.deleted") {
    return { ...tenantBilling, tier: "free", status: "canceled", updated_from: type };
  }
  return { ...tenantBilling, ignored: type };
}
