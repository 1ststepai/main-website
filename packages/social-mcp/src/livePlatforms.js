import { mcpError } from "./errors.js";
import { oauthConfig } from "./oauth/providers.js";
import { LIVE_PLATFORMS, PLATFORM_LABELS } from "./platforms.js";
import { socialRedirectUri } from "./publicUrl.js";

/** LinkedIn is offered only on a server that has its own LinkedIn app credentials. */
export function linkedinConfigured(env = process.env) {
  const { clientId, clientSecret, redirectUri } = oauthConfig(env, socialRedirectUri(env)).linkedin;
  return Boolean(clientId && clientSecret && redirectUri);
}

/** Pinterest is offered only on a server that has its own Pinterest app credentials. */
export function pinterestConfigured(env = process.env) {
  const { clientId, clientSecret, redirectUri, apiBase } = oauthConfig(env, socialRedirectUri(env)).pinterest;
  return Boolean(clientId && clientSecret && redirectUri && apiBase);
}

/** Networks a draft can be written for on this server. */
export function livePlatforms(env = process.env) {
  const extra = [linkedinConfigured(env) && "linkedin", pinterestConfigured(env) && "pinterest"].filter(Boolean);
  return extra.length ? [...LIVE_PLATFORMS, ...extra] : LIVE_PLATFORMS;
}

/** Stops a sign-in for a network that needs its own app on this server and does not have one. */
export function assertNetworkAvailable(network, env = process.env) {
  const configured = { linkedin: linkedinConfigured, pinterest: pinterestConfigured }[network];
  if (configured && !configured(env)) throw mcpError("network_unavailable", `${PLATFORM_LABELS[network]} is not set up on this PostPath server yet.`, 400);
}
