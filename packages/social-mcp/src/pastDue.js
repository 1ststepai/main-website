/** What happens to a paid workspace when a renewal payment fails: a grace period, then publishing pauses. */
export const PAST_DUE_GRACE_DAYS = 7;

const PAID_PLANS = new Set(["pro", "starter", "agency", "growth", "scale"]);

export function isPaidPlan(plan) {
  return PAID_PLANS.has(String(plan || "").toLowerCase());
}

/** Only a paid plan can owe a renewal. A failed first checkout must not pause a Free or trial workspace. */
export function paymentPastDue(billing) {
  return billing?.subscription_status === "past_due" && isPaidPlan(billing.plan);
}

/**
 * Sets the end of grace the first time a workspace is seen past due and keeps it through repeat failures,
 * so each retry by Stripe does not buy another week. Recovery clears it.
 */
export function withPastDueGrace(tenant, nowMs = Date.now()) {
  if (!paymentPastDue(tenant)) return tenant?.past_due_grace_ends_at ? { ...tenant, past_due_grace_ends_at: null } : tenant;
  if (tenant.past_due_grace_ends_at) return tenant;
  return { ...tenant, past_due_grace_ends_at: new Date(nowMs + PAST_DUE_GRACE_DAYS * 24 * 60 * 60 * 1000).toISOString() };
}

export function publishingPausedForPayment(billing, nowMs = Date.now()) {
  return paymentPastDue(billing) && !(nowMs < Date.parse(billing.past_due_grace_ends_at));
}
