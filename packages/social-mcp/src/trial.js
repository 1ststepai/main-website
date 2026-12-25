export const TRIAL_DAYS = 30;
export const TRIAL_REMINDER_DAYS = [7, 23, 28];
export const PLAN_BRAND_LIMITS = Object.freeze({
  trial: 3,
  free: 1,
  pro: 3,
  starter: 3,
  agency: 15,
  growth: 15,
  scale: 50,
});

export function brandLimitForPlan(plan) {
  const key = String(plan || "free").toLowerCase();
  return PLAN_BRAND_LIMITS[key] ?? 1;
}

/** People who can sign in to one workspace, counting its owner. */
export const PLAN_SEAT_LIMITS = Object.freeze({
  trial: 2,
  free: 1,
  pro: 2,
  starter: 2,
  agency: 10,
  growth: 10,
  scale: Infinity,
});

export function seatLimitForPlan(plan) {
  const key = String(plan || "free").toLowerCase();
  return PLAN_SEAT_LIMITS[key] ?? 1;
}

export function clientLinksIncluded(plan) {
  const key = String(plan || "").toLowerCase();
  return key === "agency" || key === "growth" || key === "scale";
}

/** Agency only. Billing stores the $199 Agency plan as "scale"; "agency" is Growth. */
export function clientBrandingOptional(plan) {
  return String(plan || "").toLowerCase() === "scale";
}

/** The plan is checked on every read, so a setting left over from a higher plan does nothing. */
export function clientBrandingHidden(tenant) {
  return clientBrandingOptional(tenant?.plan) && tenant.hide_client_approval_branding === true;
}

export function bccIncluded(plan) {
  const key = String(plan || "").toLowerCase();
  return key === "agency" || key === "growth" || key === "scale";
}

export function startTrialFields(nowMs = Date.now(), tenant = null) {
  const started = new Date(nowMs).toISOString();
  const ends = new Date(nowMs + TRIAL_DAYS * 24 * 60 * 60 * 1000).toISOString();
  return {
    plan: "trial",
    max_brands: 3,
    // Command Center can be bought before the trial starts, and starting it must not take that away.
    bcc_enabled: Boolean(tenant?.bcc_subscription_id || tenant?.bcc_enabled),
    trial_started_at: started,
    trial_ends_at: ends,
    trial_conversion_status: "active",
    trial_reminders_sent: { day7: false, day23: false, day28: false },
    subscription_status: "trialing",
  };
}

export function trialDayNumber(tenant, nowMs = Date.now()) {
  const started = Date.parse(tenant?.trial_started_at || "");
  if (!Number.isFinite(started)) return 0;
  return Math.floor((nowMs - started) / (24 * 60 * 60 * 1000)) + 1;
}

export function trialDaysRemaining(tenant, nowMs = Date.now()) {
  const ends = Date.parse(tenant?.trial_ends_at || "");
  if (!Number.isFinite(ends)) return 0;
  return Math.max(0, Math.ceil((ends - nowMs) / (24 * 60 * 60 * 1000)));
}

export function trialExpired(tenant, nowMs = Date.now()) {
  if (!tenant || tenant.trial_conversion_status === "converted") return false;
  if (tenant.subscription_status === "active") return false;
  const ends = Date.parse(tenant?.trial_ends_at || "");
  return Number.isFinite(ends) && nowMs >= ends;
}

export function applyTrialExpiry(tenant, nowMs = Date.now()) {
  if (!trialExpired(tenant, nowMs)) return tenant;
  // Command Center bought as its own subscription is paid for, so it outlives the trial.
  const paidAddon = Boolean(tenant.bcc_subscription_id);
  return {
    ...tenant,
    plan: "free",
    max_brands: 1,
    bcc_enabled: paidAddon,
    trial_conversion_status: "expired",
    subscription_status: paidAddon || tenant.subscription_status === "active" ? "active" : "canceled",
    updated_at: new Date(nowMs).toISOString(),
  };
}

export function dueReminderKeys(tenant, nowMs = Date.now()) {
  if (!tenant || tenant.trial_conversion_status !== "active") return [];
  const day = trialDayNumber(tenant, nowMs);
  const sent = tenant.trial_reminders_sent || {};
  return TRIAL_REMINDER_DAYS.filter((mark) => day >= mark && !sent[`day${mark}`]).map((mark) => `day${mark}`);
}

export function publicTrialState(tenant, nowMs = Date.now()) {
  if (!tenant) return null;
  const expired = tenant.trial_conversion_status === "expired" || trialExpired(tenant, nowMs);
  return {
    plan: tenant.plan || "free",
    max_brands: tenant.max_brands ?? brandLimitForPlan(tenant.plan),
    bcc_enabled: Boolean(tenant.bcc_enabled),
    trial_started_at: tenant.trial_started_at || null,
    trial_ends_at: tenant.trial_ends_at || null,
    trial_conversion_status: tenant.trial_conversion_status || null,
    trial_reminders_sent: tenant.trial_reminders_sent || { day7: false, day23: false, day28: false },
    days_remaining: expired ? 0 : trialDaysRemaining(tenant, nowMs),
    expired,
    upgrade_required: expired || tenant.plan === "free",
  };
}
