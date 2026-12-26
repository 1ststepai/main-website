import { DEFAULT_DESK_PORT, DEFAULT_OAUTH_PORT } from "./home.js";

const LOOPBACK = new Set(["127.0.0.1", "localhost", "::1"]);

function trimSlash(value) {
  return String(value || "").trim().replace(/\/$/, "");
}

export function configuredPublicBase(env = process.env) {
  const raw = trimSlash(env.POSTPATH_PUBLIC_BASE_URL || env.SOCIAL_MCP_PUBLIC_URL || "");
  if (!raw) return "";
  let url;
  try {
    url = new URL(raw);
  } catch {
    return "";
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return "";
  if (url.username || url.password) return "";
  return url.origin;
}

export function isHostedMode(env = process.env) {
  const base = configuredPublicBase(env);
  if (!base) return false;
  try {
    const url = new URL(base);
    return url.protocol === "https:" && !LOOPBACK.has(url.hostname);
  } catch {
    return false;
  }
}

export function isLoopbackHost(hostname) {
  return LOOPBACK.has(String(hostname || "").replace(/^\[|\]$/g, ""));
}

export function requiresPublicAuth(env = process.env) {
  if (isHostedMode(env)) return true;
  const bind = String(env.POSTPATH_BIND_HOST || "").trim();
  if (bind && !isLoopbackHost(bind)) return true;
  const base = configuredPublicBase(env);
  if (!base) return false;
  try {
    return !isLoopbackHost(new URL(base).hostname);
  } catch {
    return false;
  }
}

export function publicBase(env = process.env, port = Number(env.SOCIAL_MCP_DESK_PORT || DEFAULT_DESK_PORT)) {
  return configuredPublicBase(env) || `http://127.0.0.1:${port}`;
}

export function mcpResourceUrl(env = process.env, port) {
  return `${publicBase(env, port)}/mcp`;
}

export function socialRedirectUri(env = process.env, oauthPort = Number(env.SOCIAL_MCP_OAUTH_PORT || DEFAULT_OAUTH_PORT)) {
  if (isHostedMode(env) || configuredPublicBase(env)) {
    return `${configuredPublicBase(env)}/oauth/callback`;
  }
  return `http://127.0.0.1:${oauthPort}/oauth/callback`;
}

export const LINKEDIN_CALLBACK_PATH = "/connect/linkedin/callback";
export const PINTEREST_CALLBACK_PATH = "/connect/pinterest/callback";
export const TIKTOK_CALLBACK_PATH = "/connect/tiktok/callback";
export const SOCIAL_CALLBACK_PATHS = ["/oauth/callback", LINKEDIN_CALLBACK_PATH, PINTEREST_CALLBACK_PATH, TIKTOK_CALLBACK_PATH];

/**
 * Where a network sends people back. An override must be one of this server's own callback addresses: anywhere
 * else the sign-in could never finish. "" means it is not, so the network counts as not configured.
 */
function ownRedirectUri(env, sharedRedirectUri, callbackPath, override) {
  const { origin } = new URL(sharedRedirectUri || socialRedirectUri(env));
  const wanted = String(override || "").trim();
  if (!wanted) return `${origin}${callbackPath}`;
  return ["/oauth/callback", callbackPath].some((path) => wanted === `${origin}${path}`) ? wanted : "";
}

export function linkedinRedirectUri(env = process.env, sharedRedirectUri = socialRedirectUri(env)) {
  return ownRedirectUri(env, sharedRedirectUri, LINKEDIN_CALLBACK_PATH, env.POSTPATH_LINKEDIN_REDIRECT_URI);
}

export function pinterestRedirectUri(env = process.env, sharedRedirectUri = socialRedirectUri(env)) {
  return ownRedirectUri(env, sharedRedirectUri, PINTEREST_CALLBACK_PATH, env.POSTPATH_PINTEREST_REDIRECT_URI);
}

export function tiktokRedirectUri(env = process.env, sharedRedirectUri = socialRedirectUri(env)) {
  return ownRedirectUri(env, sharedRedirectUri, TIKTOK_CALLBACK_PATH, env.POSTPATH_TIKTOK_REDIRECT_URI);
}

export function bindHost(env = process.env) {
  if (isHostedMode(env)) {
    const host = String(env.POSTPATH_BIND_HOST || "0.0.0.0").trim();
    return host || "0.0.0.0";
  }
  return "127.0.0.1";
}

export function allowedHost(hostHeader, env = process.env, port = Number(env.SOCIAL_MCP_DESK_PORT || DEFAULT_DESK_PORT)) {
  const value = String(hostHeader || "");
  if (value === `127.0.0.1:${port}` || value === `localhost:${port}`) return true;
  const base = configuredPublicBase(env);
  if (!base) return false;
  try {
    const url = new URL(base);
    return value === url.host || value === url.hostname;
  } catch {
    return false;
  }
}

export function originAllowed(origin, env = process.env, port) {
  if (!origin) return true;
  let url;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  if (LOOPBACK.has(url.hostname)) return true;
  try {
    return url.origin === new URL(publicBase(env, port)).origin;
  } catch {
    return false;
  }
}

export function browserOpenAllowed(env = process.env) {
  if (String(env.POSTPATH_NO_BROWSER || env.CI || "").trim()) return false;
  if (isHostedMode(env)) return false;
  if (process.platform === "linux" && !env.DISPLAY && !env.WAYLAND_DISPLAY) return false;
  return true;
}
