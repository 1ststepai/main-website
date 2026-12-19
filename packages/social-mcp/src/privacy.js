const YOUTUBE_PRIVACY = new Set(["private", "unlisted", "public"]);

export function platformSupportsPrivatePublish(platform) {
  return String(platform || "") === "youtube";
}

export function allowedPrivacyStatuses(platform) {
  return platformSupportsPrivatePublish(platform) ? ["private", "unlisted", "public"] : ["public"];
}

export function defaultPrivacyStatus(platform) {
  return platformSupportsPrivatePublish(platform) ? "private" : "public";
}

export function normalizePrivacyStatus(platform, value) {
  const requested = String(value || "").trim();
  if (platformSupportsPrivatePublish(platform)) {
    return YOUTUBE_PRIVACY.has(requested) ? requested : defaultPrivacyStatus(platform);
  }
  return "public";
}

export function privacyWasCoerced(platform, value) {
  if (value === undefined || value === null || value === "") return false;
  return normalizePrivacyStatus(platform, value) !== String(value);
}
