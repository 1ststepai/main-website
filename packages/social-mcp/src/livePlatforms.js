import { mcpError } from "./errors.js";
import { oauthConfig } from "./oauth/providers.js";
import { LIVE_PLATFORMS } from "./platforms.js";
import { socialRedirectUri } from "./publicUrl.js";

/** LinkedIn is offered only on a server that has its own LinkedIn app credentials. */
export function linkedinConfigured(env = process.env) {
  const { clientId, clientSecret, redirectUri } = oauthConfig(env, socialRedirectUri(env)).linkedin;
  return Boolean(clientId && clientSecret && redirectUri);
}

/** Networks a draft can be written for on this server. */
export function livePlatforms(env = process.env) {
  return linkedinConfigured(env) ? [...LIVE_PLATFORMS, "linkedin"] : LIVE_PLATFORMS;
}

export function assertLinkedInAvailable(env = process.env) {
  if (!linkedinConfigured(env)) throw mcpError("network_unavailable", "LinkedIn is not set up on this PostPath server yet.", 400);
}
