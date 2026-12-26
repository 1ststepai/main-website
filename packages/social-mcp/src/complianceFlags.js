export function flagOn(value) {
  return value === true || value === 1 || value === "1" || value === "on" || value === "true";
}

export function mcpDataSharingCopy(appName = "The AI app you connect") {
  return `${appName} will be able to read your brands, drafts, and Facebook and Instagram post stats. YouTube stays in your PostPath workspace. Its own privacy terms apply. PostPath does not use this data to train AI models.`;
}

export const SIGN_IN_AGREEMENT =
  "By signing in, you agree to the PostPath Terms of Service and Privacy Policy.";
