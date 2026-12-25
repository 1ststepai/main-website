export const SETUP_INCOMPLETE_COPY = "PostPath isn't finished setting up connections yet";
export const SAFE_MODE_BANNER = "Safe mode is on. Nothing will publish until you approve it and turn on publishing.";
export const APPROVAL_REMOVED_STATUS = "Approval removed: edited after approval";
export const NEEDS_RECONNECT_LABEL = "Needs Reconnect";
export const PRACTICE_LABEL = "Practice";

export function platformLabel(platform) {
  const key = String(platform || "").toLowerCase();
  if (key === "facebook" || key === "instagram" || key === "meta" || key === "threads") return "Meta";
  if (key === "youtube" || key === "google" || key === "google_business") return "Google";
  if (key === "x") return "X";
  if (key === "linkedin") return "LinkedIn";
  if (!key) return "this network";
  return key.charAt(0).toUpperCase() + key.slice(1);
}

export function holdCopy(platform) {
  return `On hold: reconnect ${platformLabel(platform)}`;
}

export const PAYMENT_HOLD_COPY = "Publishing is paused because the last subscription payment did not go through.";

export function deliveryUncertainCopy(platform) {
  return `Delivery uncertain: checking ${platformLabel(platform)}`;
}

export function checkOnPlatformCopy(platform) {
  return `Check on ${platformLabel(platform)}`;
}

export function reconnectActionCopy(platform) {
  const label = platformLabel(platform);
  if (label === "Meta") return "Reconnect Meta";
  if (label === "Google") return "Reconnect Google";
  return `Reconnect ${label}`;
}

export function guidedFirstDraftPrompt(brand, topic = "this week's update") {
  const name = String(brand || "your brand").trim() || "your brand";
  const subject = String(topic || "this week's update").trim() || "this week's update";
  return `Using PostPath, draft one Facebook post for ${name} about ${subject}. Don't schedule it.`;
}
