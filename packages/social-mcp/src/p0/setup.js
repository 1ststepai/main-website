import { mcpError } from "../errors.js";
import { configuredPublicBase, isHostedMode, isLoopbackHost, socialRedirectUri } from "../publicUrl.js";
import { SETUP_INCOMPLETE_COPY } from "./copy.js";

export { SETUP_INCOMPLETE_COPY };

export function callbackUrlLooksUnsafe(value) {
  const raw = String(value || "").trim();
  if (!raw) return true;
  let url;
  try {
    url = new URL(raw);
  } catch {
    return true;
  }
  if (url.protocol !== "https:") return true;
  if (isLoopbackHost(url.hostname)) return true;
  if (url.port) return true;
  return false;
}

export function connectionsSetupState(env = process.env) {
  const redirectUri = socialRedirectUri(env);
  const publicBase = configuredPublicBase(env);
  const hosted = isHostedMode(env);
  const unsafe = callbackUrlLooksUnsafe(redirectUri);
  const publicConfigured = Boolean(publicBase);
  const ready = hosted && !unsafe;
  return {
    ready,
    hosted,
    public_configured: publicConfigured,
    redirect_uri: redirectUri,
    unsafe_callback: unsafe,
    message: ready ? null : SETUP_INCOMPLETE_COPY,
  };
}

export function assertConnectionsReady(env = process.env) {
  const state = connectionsSetupState(env);
  if (state.ready) return state;
  throw mcpError("setup_incomplete", SETUP_INCOMPLETE_COPY, 503);
}

export function hostedCallbackRequired(env = process.env) {
  return Boolean(configuredPublicBase(env)) || isHostedMode(env) || env.POSTPATH_REQUIRE_HOSTED_OAUTH === "1";
}

export function assertHostedCallbackOrLocal(env = process.env) {
  if (!hostedCallbackRequired(env)) return connectionsSetupState(env);
  return assertConnectionsReady(env);
}

export function uiHidesTechnicalConnectDetails() {
  return true;
}
