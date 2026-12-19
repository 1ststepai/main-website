export const TRUST_MODES = ["review", "scheduled_auto_post", "full_auto_post"];

export const TRUST_LABELS = {
  review: "Review",
  scheduled_auto_post: "Scheduled Auto-Post with Guardrails",
  full_auto_post: "Full Auto-Post",
};

export function normalizeTrustMode(value) {
  const mode = String(value || "review").trim();
  return TRUST_MODES.includes(mode) ? mode : "review";
}

export function profileTrust(profile) {
  return {
    mode: normalizeTrustMode(profile?.trust_mode),
    label: TRUST_LABELS[normalizeTrustMode(profile?.trust_mode)],
  };
}
