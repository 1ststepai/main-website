import { createHash, randomBytes } from "node:crypto";
import { mcpError } from "../errors.js";
import { CONNECT_ORDER, PLATFORMS } from "../platforms.js";
import { linkedinRedirectUri, pinterestRedirectUri, tiktokRedirectUri } from "../publicUrl.js";
import { linkedInSecrets } from "../publish/linkedin.js";
import { pinterestSecrets, requestPinterestToken } from "../publish/pinterest.js";
import { fetchTikTokUser, requestTikTokToken, tiktokSecrets } from "../publish/tiktok.js";

const GOOGLE_AUTH = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN = "https://oauth2.googleapis.com/token";
const META_GRAPH = "https://graph.facebook.com/v22.0";
const TIKTOK_AUTH = "https://www.tiktok.com/v2/auth/authorize/";
const LINKEDIN_AUTH = "https://www.linkedin.com/oauth/v2/authorization";
const LINKEDIN_TOKEN = "https://www.linkedin.com/oauth/v2/accessToken";
const X_AUTH = "https://twitter.com/i/oauth2/authorize";
const X_TOKEN = "https://api.twitter.com/2/oauth2/token";
const PINTEREST_AUTH = "https://www.pinterest.com/oauth/";
const PINTEREST_API = "https://api.pinterest.com/v5";
const REDDIT_AUTH = "https://www.reddit.com/api/v1/authorize";
const REDDIT_TOKEN = "https://www.reddit.com/api/v1/access_token";
const SNAP_AUTH = "https://accounts.snapchat.com/login/oauth2/authorize";
const SNAP_TOKEN = "https://accounts.snapchat.com/login/oauth2/access_token";
const THREADS_AUTH = "https://threads.net/oauth/authorize";
const THREADS_TOKEN = "https://graph.threads.net/oauth/access_token";
const THREADS_GRAPH = "https://graph.threads.net/v1.0";

export const YOUTUBE_SCOPES = [
  "https://www.googleapis.com/auth/youtube.upload",
  "https://www.googleapis.com/auth/youtube.readonly",
  "openid",
];

export const GBP_SCOPES = [
  "https://www.googleapis.com/auth/business.manage",
  "https://www.googleapis.com/auth/userinfo.email",
  "openid",
];

export const META_SCOPES = [
  "public_profile",
  "pages_show_list",
  "pages_read_engagement",
  "pages_manage_posts",
  "instagram_basic",
  "instagram_content_publish",
  "business_management",
];

export const THREADS_SCOPES = ["threads_basic", "threads_content_publish"];
/** Login Kit + Content Posting: profile label, draft inbox, and direct post. */
export const TIKTOK_SCOPES = ["user.info.basic", "video.upload", "video.publish"];
/** Personal profiles only. Company Pages need LinkedIn's reviewed Community Management API and a separate app. */
export const LINKEDIN_SCOPES = ["openid", "profile", "email", "w_member_social"];
/** LinkedIn keeps each monthly version for at least a year. */
export const LINKEDIN_API_VERSION = "202611";
export const X_SCOPES = ["tweet.read", "tweet.write", "users.read", "offline.access"];
export const PINTEREST_SCOPES = ["user_accounts:read", "boards:read", "pins:read", "pins:write"];
export const REDDIT_SCOPES = ["identity", "submit", "read"];
export const SNAP_SCOPES = ["snapchat-marketing-api"];

function requireEnv(env, name, label) {
  const value = String(env[name] || "").trim();
  if (!value) throw mcpError("oauth_not_configured", `${label} is not configured (${name}).`, 503);
  return value;
}

/**
 * Production, or Pinterest's sandbox while the app has only Trial access. The app secret and every login go to this
 * address, so one outside pinterest.com gives "" and Pinterest counts as not configured.
 */
function pinterestApiBase(value) {
  const wanted = String(value || "").trim().replace(/\/+$/, "") || PINTEREST_API;
  let url;
  try {
    url = new URL(wanted);
  } catch {
    return "";
  }
  const trusted = url.protocol === "https:" && url.hostname.endsWith(".pinterest.com") && !url.port && !url.username && !url.password && !url.search && !url.hash;
  return trusted ? url.href : "";
}

/** Comma-separated scopes from the env, or the Content Posting defaults. Empty parts are dropped. */
function tiktokScopes(source) {
  const raw = String(source.POSTPATH_TIKTOK_SCOPES || "").trim();
  const list = (raw || TIKTOK_SCOPES.join(",")).split(",").map((part) => part.trim()).filter(Boolean);
  return list.length ? list : [...TIKTOK_SCOPES];
}

export function oauthConfig(env, redirectUri) {
  const source = env || process.env;
  const apiVersion = String(source.POSTPATH_LINKEDIN_API_VERSION || "").trim();
  return {
    google: {
      clientId: String(source.GOOGLE_OAUTH_CLIENT_ID || "").trim(),
      clientSecret: String(source.GOOGLE_OAUTH_CLIENT_SECRET || "").trim(),
      redirectUri,
    },
    meta: {
      appId: String(source.META_APP_ID || "").trim(),
      appSecret: String(source.META_APP_SECRET || "").trim(),
      redirectUri,
    },
    tiktok: {
      clientKey: String(source.POSTPATH_TIKTOK_CLIENT_KEY || "").trim(),
      clientSecret: String(source.POSTPATH_TIKTOK_CLIENT_SECRET || "").trim(),
      redirectUri: tiktokRedirectUri(source, redirectUri),
      scopes: tiktokScopes(source),
    },
    linkedin: {
      clientId: String(source.POSTPATH_LINKEDIN_CLIENT_ID || "").trim(),
      clientSecret: String(source.POSTPATH_LINKEDIN_CLIENT_SECRET || "").trim(),
      redirectUri: linkedinRedirectUri(source, redirectUri),
      apiVersion: /^20\d{4}$/.test(apiVersion) ? apiVersion : LINKEDIN_API_VERSION,
    },
    x: {
      clientId: String(source.X_CLIENT_ID || "").trim(),
      clientSecret: String(source.X_CLIENT_SECRET || "").trim(),
      redirectUri,
    },
    pinterest: {
      clientId: String(source.POSTPATH_PINTEREST_CLIENT_ID || "").trim(),
      clientSecret: String(source.POSTPATH_PINTEREST_CLIENT_SECRET || "").trim(),
      redirectUri: pinterestRedirectUri(source, redirectUri),
      apiBase: pinterestApiBase(source.POSTPATH_PINTEREST_API_BASE),
    },
    reddit: {
      clientId: String(source.REDDIT_CLIENT_ID || "").trim(),
      clientSecret: String(source.REDDIT_CLIENT_SECRET || "").trim(),
      redirectUri,
    },
    snapchat: {
      clientId: String(source.SNAPCHAT_CLIENT_ID || "").trim(),
      clientSecret: String(source.SNAPCHAT_CLIENT_SECRET || "").trim(),
      redirectUri,
    },
  };
}

const PROVIDER_CHECKS = {
  youtube: (c) => c.google.clientId && c.google.clientSecret,
  google_business: (c) => c.google.clientId && c.google.clientSecret,
  meta: (c) => c.meta.appId && c.meta.appSecret,
  threads: (c) => c.meta.appId && c.meta.appSecret,
  tiktok: (c) => c.tiktok.clientKey && c.tiktok.clientSecret && c.tiktok.redirectUri,
  linkedin: (c) => c.linkedin.clientId && c.linkedin.clientSecret && c.linkedin.redirectUri,
  x: (c) => c.x.clientId && c.x.clientSecret,
  pinterest: (c) => c.pinterest.clientId && c.pinterest.clientSecret && c.pinterest.redirectUri && c.pinterest.apiBase,
  reddit: (c) => c.reddit.clientId && c.reddit.clientSecret,
  snapchat: (c) => c.snapchat.clientId && c.snapchat.clientSecret,
};

export function assertProviderConfigured(provider, config) {
  const check = PROVIDER_CHECKS[provider];
  if (!check) throw mcpError("invalid_provider", `Unknown OAuth provider: ${provider}.`);
  if (!check(config)) {
    throw mcpError("oauth_not_configured", `OAuth credentials for ${provider} are not configured.`, 503);
  }
}

export function createPkcePair() {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

export function authorizationUrl(provider, { state, config, pkce }) {
  assertProviderConfigured(provider, config);
  if (provider === "youtube") {
    return `${GOOGLE_AUTH}?${new URLSearchParams({
      client_id: config.google.clientId,
      redirect_uri: config.google.redirectUri,
      response_type: "code",
      scope: YOUTUBE_SCOPES.join(" "),
      access_type: "offline",
      prompt: "consent",
      include_granted_scopes: "false",
      state,
    })}`;
  }
  if (provider === "google_business") {
    return `${GOOGLE_AUTH}?${new URLSearchParams({
      client_id: config.google.clientId,
      redirect_uri: config.google.redirectUri,
      response_type: "code",
      scope: GBP_SCOPES.join(" "),
      access_type: "offline",
      prompt: "consent",
      state,
    })}`;
  }
  if (provider === "meta") {
    return `https://www.facebook.com/v22.0/dialog/oauth?${new URLSearchParams({
      client_id: config.meta.appId,
      redirect_uri: config.meta.redirectUri,
      response_type: "code",
      scope: META_SCOPES.join(","),
      state,
    })}`;
  }
  if (provider === "threads") {
    return `${THREADS_AUTH}?${new URLSearchParams({
      client_id: config.meta.appId,
      redirect_uri: config.meta.redirectUri,
      response_type: "code",
      scope: THREADS_SCOPES.join(","),
      state,
    })}`;
  }
  if (provider === "tiktok") {
    if (!pkce?.challenge) throw mcpError("oauth_failed", "TikTok OAuth requires PKCE.", 500);
    return `${TIKTOK_AUTH}?${new URLSearchParams({
      client_key: config.tiktok.clientKey,
      redirect_uri: config.tiktok.redirectUri,
      response_type: "code",
      scope: (config.tiktok.scopes || TIKTOK_SCOPES).join(","),
      state,
      code_challenge: pkce.challenge,
      code_challenge_method: "S256",
    })}`;
  }
  if (provider === "linkedin") {
    return `${LINKEDIN_AUTH}?${new URLSearchParams({
      response_type: "code",
      client_id: config.linkedin.clientId,
      redirect_uri: config.linkedin.redirectUri,
      scope: LINKEDIN_SCOPES.join(" "),
      state,
    })}`;
  }
  if (provider === "x") {
    if (!pkce?.challenge) throw mcpError("oauth_failed", "X OAuth requires PKCE.", 500);
    return `${X_AUTH}?${new URLSearchParams({
      response_type: "code",
      client_id: config.x.clientId,
      redirect_uri: config.x.redirectUri,
      scope: X_SCOPES.join(" "),
      state,
      code_challenge: pkce.challenge,
      code_challenge_method: "S256",
    })}`;
  }
  if (provider === "pinterest") {
    return `${PINTEREST_AUTH}?${new URLSearchParams({
      client_id: config.pinterest.clientId,
      redirect_uri: config.pinterest.redirectUri,
      response_type: "code",
      scope: PINTEREST_SCOPES.join(","),
      state,
    })}`;
  }
  if (provider === "reddit") {
    return `${REDDIT_AUTH}?${new URLSearchParams({
      client_id: config.reddit.clientId,
      response_type: "code",
      state,
      redirect_uri: config.reddit.redirectUri,
      duration: "permanent",
      scope: REDDIT_SCOPES.join(" "),
    })}`;
  }
  if (provider === "snapchat") {
    return `${SNAP_AUTH}?${new URLSearchParams({
      client_id: config.snapchat.clientId,
      redirect_uri: config.snapchat.redirectUri,
      response_type: "code",
      scope: SNAP_SCOPES.join(" "),
      state,
    })}`;
  }
  throw mcpError("invalid_provider", "Unknown OAuth provider.");
}

async function readJson(response) {
  const text = typeof response.text === "function" ? await response.text() : "";
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
}

function tokenBundle(access, refresh, expiresIn, scope = "") {
  return {
    access_token: access,
    refresh_token: refresh || "",
    expires_at: new Date(Date.now() + (Number(expiresIn) || 3600) * 1000).toISOString(),
    scope: String(scope || ""),
  };
}

export async function exchangeGoogleUserToken(code, config, fetchImpl = fetch) {
  const response = await fetchImpl(GOOGLE_TOKEN, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: config.google.clientId,
      client_secret: config.google.clientSecret,
      redirect_uri: config.google.redirectUri,
      grant_type: "authorization_code",
    }),
  });
  const payload = await readJson(response);
  if (!response.ok || !payload.refresh_token || !payload.access_token) {
    throw mcpError("oauth_failed", "Google did not return a refresh token. Allow offline access and try again.", 502);
  }
  return payload;
}

async function exchangeGoogleCode(code, config, fetchImpl, platform = "youtube") {
  const payload = await exchangeGoogleUserToken(code, config, fetchImpl);
  const secrets = tokenBundle(payload.access_token, payload.refresh_token, payload.expires_in, payload.scope);
  if (platform === "google_business") {
    return {
      platforms: {
        google_business: {
          record: {
            platform: "google_business",
            account_label: "Google Business Profile",
          },
          secrets,
        },
      },
    };
  }
  const channel = await fetchYouTubeChannel(payload.access_token, fetchImpl);
  return {
    platforms: {
      youtube: {
        record: {
          platform: "youtube",
          account_label: channel.account_label,
          channel_id: channel.channel_id,
        },
        secrets,
      },
    },
  };
}

function metaSecrets(pageToken, userToken, expiresIn) {
  return {
    page_access_token: pageToken,
    user_access_token: userToken,
    expires_at: new Date(Date.now() + expiresIn * 1000).toISOString(),
  };
}

export async function exchangeMetaUserToken(code, config, fetchImpl = fetch) {
  const short = await fetchImpl(`${META_GRAPH}/oauth/access_token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: config.meta.appId,
      client_secret: config.meta.appSecret,
      redirect_uri: config.meta.redirectUri,
      code,
    }),
  });
  const shortPayload = await readJson(short);
  if (!short.ok || !shortPayload.access_token) {
    throw mcpError("oauth_failed", "Meta did not return an access token.", 502);
  }
  const exchange = new URLSearchParams({
    grant_type: "fb_exchange_token",
    client_id: config.meta.appId,
    client_secret: config.meta.appSecret,
    fb_exchange_token: shortPayload.access_token,
  });
  const longLived = await fetchImpl(`${META_GRAPH}/oauth/access_token?${exchange}`);
  const longPayload = await readJson(longLived);
  const userToken = longLived.ok && longPayload.access_token ? longPayload.access_token : shortPayload.access_token;
  const expiresIn = Number(longPayload.expires_in || shortPayload.expires_in) || 60 * 24 * 60 * 60;
  return { userToken, expiresIn };
}

async function exchangeMetaCode(code, config, fetchImpl) {
  const { userToken, expiresIn } = await exchangeMetaUserToken(code, config, fetchImpl);
  const pages = await fetchMetaPages(userToken, fetchImpl);
  if (!pages.length) {
    throw mcpError("oauth_failed", "No Facebook Pages were found for that Meta login.", 502);
  }
  const page = pages[0];
  const secrets = metaSecrets(page.access_token, userToken, expiresIn);
  const platforms = {
    facebook: {
      record: {
        platform: "facebook",
        account_label: page.name,
        page_id: page.id,
        instagram_id: page.instagram_id || null,
      },
      secrets,
    },
  };
  if (page.instagram_id) {
    platforms.instagram = {
      record: {
        platform: "instagram",
        account_label: page.instagram_username ? `@${page.instagram_username}` : page.instagram_id,
        instagram_id: page.instagram_id,
        page_id: page.id,
      },
      secrets,
    };
  }
  return { platforms };
}

async function exchangeThreadsCode(code, config, fetchImpl) {
  const short = await fetchImpl(THREADS_TOKEN, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: config.meta.appId,
      client_secret: config.meta.appSecret,
      redirect_uri: config.meta.redirectUri,
      grant_type: "authorization_code",
      code,
    }),
  });
  const payload = await readJson(short);
  if (!short.ok || !payload.access_token) {
    throw mcpError("oauth_failed", "Threads did not return an access token.", 502);
  }
  let accessToken = payload.access_token;
  let expiresIn = Number(payload.expires_in) || 3600;
  const longLived = await fetchImpl(
    `${THREADS_GRAPH}/access_token?${new URLSearchParams({
      grant_type: "th_exchange_token",
      client_secret: config.meta.appSecret,
      access_token: accessToken,
    })}`,
  );
  const longPayload = await readJson(longLived);
  if (longLived.ok && longPayload.access_token) {
    accessToken = longPayload.access_token;
    expiresIn = Number(longPayload.expires_in) || expiresIn;
  }
  const me = await fetchImpl(`${THREADS_GRAPH}/me?fields=id,username,name`, {
    headers: { authorization: `Bearer ${accessToken}` },
  });
  const profile = await readJson(me);
  const label = profile.username ? `@${profile.username}` : profile.name || profile.id || "Threads";
  return {
    platforms: {
      threads: {
        record: {
          platform: "threads",
          account_label: String(label).slice(0, 120),
          threads_user_id: String(profile.id || "").slice(0, 80),
        },
        secrets: tokenBundle(accessToken, "", expiresIn, THREADS_SCOPES.join(",")),
      },
    },
  };
}

export async function exchangeTikTokToken(code, config, fetchImpl = fetch, codeVerifier = "") {
  if (!codeVerifier) throw mcpError("oauth_failed", "Missing PKCE verifier for TikTok.", 500);
  const { response, payload } = await requestTikTokToken(
    {
      code,
      grant_type: "authorization_code",
      redirect_uri: config.tiktok.redirectUri,
      code_verifier: codeVerifier,
    },
    config.tiktok,
    fetchImpl,
  );
  const token = payload.access_token || payload.data?.access_token;
  if (!response.ok || !token) {
    throw mcpError("oauth_failed", "TikTok did not return an access token.", 502);
  }
  return payload;
}

async function exchangeTikTokCode(code, config, fetchImpl, codeVerifier) {
  const payload = await exchangeTikTokToken(code, config, fetchImpl, codeVerifier);
  const token = payload.access_token || payload.data?.access_token;
  const user = await fetchTikTokUser(token, fetchImpl);
  return {
    platforms: {
      tiktok: {
        record: {
          platform: "tiktok",
          account_label: user.account_label,
          open_id: user.open_id || String(payload.open_id || payload.data?.open_id || ""),
          avatar: user.avatar || "",
        },
        secrets: tiktokSecrets(payload),
      },
    },
  };
}

export async function exchangeLinkedInToken(code, config, fetchImpl = fetch) {
  const response = await fetchImpl(LINKEDIN_TOKEN, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: config.linkedin.redirectUri,
      client_id: config.linkedin.clientId,
      client_secret: config.linkedin.clientSecret,
    }),
  });
  const payload = await readJson(response);
  if (!response.ok || !payload.access_token) {
    throw mcpError("oauth_failed", "LinkedIn did not return an access token.", 502);
  }
  return payload;
}

/** The email only names the account when LinkedIn sends no name. It is not stored otherwise. */
export async function fetchLinkedInProfile(accessToken, fetchImpl = fetch) {
  const response = await fetchImpl("https://api.linkedin.com/v2/userinfo", {
    headers: { authorization: `Bearer ${accessToken}` },
  });
  const profile = await readJson(response);
  const id = String(profile.sub || "").replace(/^urn:li:person:/, "");
  if (!response.ok || !/^[A-Za-z0-9_-]{1,80}$/.test(id)) {
    throw mcpError("oauth_failed", "The LinkedIn profile could not be read.", 502);
  }
  return {
    person_urn: `urn:li:person:${id}`,
    account_label: String(profile.name || profile.email || "LinkedIn profile").slice(0, 120),
    avatar: /^https:\/\//i.test(profile.picture || "") ? String(profile.picture).slice(0, 1000) : "",
  };
}

async function exchangeLinkedInCode(code, config, fetchImpl) {
  const payload = await exchangeLinkedInToken(code, config, fetchImpl);
  const profile = await fetchLinkedInProfile(payload.access_token, fetchImpl);
  return { platforms: { linkedin: { record: { platform: "linkedin", ...profile }, secrets: linkedInSecrets(payload) } } };
}

async function exchangeXCode(code, config, fetchImpl, codeVerifier) {
  if (!codeVerifier) throw mcpError("oauth_failed", "Missing PKCE verifier for X.", 500);
  const basic = Buffer.from(`${config.x.clientId}:${config.x.clientSecret}`).toString("base64");
  const response = await fetchImpl(X_TOKEN, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      authorization: `Basic ${basic}`,
    },
    body: new URLSearchParams({
      code,
      grant_type: "authorization_code",
      client_id: config.x.clientId,
      redirect_uri: config.x.redirectUri,
      code_verifier: codeVerifier,
    }),
  });
  const payload = await readJson(response);
  if (!response.ok || !payload.access_token) {
    throw mcpError("oauth_failed", "X did not return an access token.", 502);
  }
  const me = await fetchImpl("https://api.twitter.com/2/users/me", {
    headers: { authorization: `Bearer ${payload.access_token}` },
  });
  const profile = await readJson(me);
  const username = profile.data?.username || profile.data?.name || profile.data?.id || "x";
  return {
    platforms: {
      x: {
        record: {
          platform: "x",
          account_label: `@${String(username).replace(/^@/, "")}`.slice(0, 120),
          user_id: String(profile.data?.id || "").slice(0, 80),
        },
        secrets: tokenBundle(payload.access_token, payload.refresh_token, payload.expires_in, payload.scope),
      },
    },
  };
}

export async function exchangePinterestToken(code, config, fetchImpl = fetch) {
  const { response, payload } = await requestPinterestToken(
    { grant_type: "authorization_code", code, redirect_uri: config.pinterest.redirectUri },
    config.pinterest,
    fetchImpl,
  );
  if (!response.ok || !payload.access_token) {
    throw mcpError("oauth_failed", "Pinterest did not return an access token.", 502);
  }
  return payload;
}

const PINTEREST_BOARD_PAGES = 20;

/**
 * Every board the account can pin to. The sandbox can answer with an empty page and a bookmark, so only a missing
 * bookmark ends the list.
 */
export async function listPinterestBoards(accessToken, config, fetchImpl = fetch) {
  const boards = new Map();
  let bookmark = "";
  for (let page = 0; page < PINTEREST_BOARD_PAGES; page += 1) {
    const query = new URLSearchParams({ page_size: "250", ...(bookmark ? { bookmark } : {}) });
    const response = await fetchImpl(`${config.pinterest.apiBase}/boards?${query}`, { headers: { authorization: `Bearer ${accessToken}` } });
    const payload = await readJson(response);
    if (response.status === 401) throw mcpError("pinterest_auth_failed", "Pinterest needs to be connected again.", 502);
    if (!response.ok) throw mcpError("oauth_failed", "Pinterest boards could not be listed. Try again in a few minutes.", 502);
    for (const board of Array.isArray(payload.items) ? payload.items : []) {
      const id = String(board?.id || "");
      if (/^\d{1,40}$/.test(id)) boards.set(id, { id, name: String(board.name || id).slice(0, 180) });
    }
    const next = String(payload.bookmark || "");
    if (!next || next === bookmark) break;
    bookmark = next;
  }
  return [...boards.values()];
}

/** The account behind a login, with the boards it can pin to. */
export async function fetchPinterestAccount(accessToken, config, fetchImpl = fetch) {
  const response = await fetchImpl(`${config.pinterest.apiBase}/user_account`, { headers: { authorization: `Bearer ${accessToken}` } });
  const profile = await readJson(response);
  const id = String(profile.id || "");
  if (!response.ok || !/^\d{1,40}$/.test(id)) {
    throw mcpError("oauth_failed", "The Pinterest account could not be read.", 502);
  }
  const boards = await listPinterestBoards(accessToken, config, fetchImpl);
  return {
    pinterest_user_id: id,
    account_label: String(profile.username ? `@${profile.username}` : profile.business_name || "Pinterest account").slice(0, 120),
    avatar: /^https:\/\//i.test(profile.profile_image || "") ? String(profile.profile_image).slice(0, 1000) : "",
    boards,
  };
}

/** The board new Pins go to: the one chosen before while the account still has it. An account with one board needs no choice. */
export function defaultBoard(boards, boardId = "") {
  const board = boards.find((row) => row.id === String(boardId || "")) || (boards.length === 1 ? boards[0] : null);
  return { board_id: board?.id || null, board_name: board?.name || null };
}

/** Signing in again to the same Pinterest account keeps the board the owner chose. */
export function keptBoard(account, connection) {
  if (!account.pinterest_user_id || connection?.pinterest_user_id !== account.pinterest_user_id) return {};
  return defaultBoard(account.boards, connection.board_id);
}

async function exchangePinterestCode(code, config, fetchImpl) {
  const payload = await exchangePinterestToken(code, config, fetchImpl);
  const account = await fetchPinterestAccount(payload.access_token, config, fetchImpl);
  return {
    platforms: {
      pinterest: { record: { platform: "pinterest", ...account, ...defaultBoard(account.boards) }, secrets: pinterestSecrets(payload) },
    },
  };
}

async function exchangeRedditCode(code, config, fetchImpl) {
  const basic = Buffer.from(`${config.reddit.clientId}:${config.reddit.clientSecret}`).toString("base64");
  const response = await fetchImpl(REDDIT_TOKEN, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      authorization: `Basic ${basic}`,
      "user-agent": "PostPath/0.1 by 1stStep.ai",
    },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: config.reddit.redirectUri,
    }),
  });
  const payload = await readJson(response);
  if (!response.ok || !payload.access_token) {
    throw mcpError("oauth_failed", "Reddit did not return an access token.", 502);
  }
  const me = await fetchImpl("https://oauth.reddit.com/api/v1/me", {
    headers: {
      authorization: `Bearer ${payload.access_token}`,
      "user-agent": "PostPath/0.1 by 1stStep.ai",
    },
  });
  const profile = await readJson(me);
  return {
    platforms: {
      reddit: {
        record: {
          platform: "reddit",
          account_label: `u/${String(profile.name || "reddit")}`.slice(0, 120),
        },
        secrets: tokenBundle(payload.access_token, payload.refresh_token, payload.expires_in, payload.scope),
      },
    },
  };
}

async function exchangeSnapchatCode(code, config, fetchImpl) {
  const response = await fetchImpl(SNAP_TOKEN, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: config.snapchat.redirectUri,
      client_id: config.snapchat.clientId,
      client_secret: config.snapchat.clientSecret,
    }),
  });
  const payload = await readJson(response);
  if (!response.ok || !payload.access_token) {
    throw mcpError("oauth_failed", "Snapchat did not return an access token. Marketing API approval may be required.", 502);
  }
  return {
    platforms: {
      snapchat: {
        record: {
          platform: "snapchat",
          account_label: "Snapchat",
        },
        secrets: tokenBundle(payload.access_token, payload.refresh_token, payload.expires_in, payload.scope),
      },
    },
  };
}

export async function exchangeCode(provider, { code, config, fetchImpl = fetch, codeVerifier } = {}) {
  assertProviderConfigured(provider, config);
  if (provider === "youtube") return exchangeGoogleCode(code, config, fetchImpl, "youtube");
  if (provider === "google_business") return exchangeGoogleCode(code, config, fetchImpl, "google_business");
  if (provider === "meta") return exchangeMetaCode(code, config, fetchImpl);
  if (provider === "threads") return exchangeThreadsCode(code, config, fetchImpl);
  if (provider === "tiktok") return exchangeTikTokCode(code, config, fetchImpl, codeVerifier);
  if (provider === "linkedin") return exchangeLinkedInCode(code, config, fetchImpl);
  if (provider === "x") return exchangeXCode(code, config, fetchImpl, codeVerifier);
  if (provider === "pinterest") return exchangePinterestCode(code, config, fetchImpl);
  if (provider === "reddit") return exchangeRedditCode(code, config, fetchImpl);
  if (provider === "snapchat") return exchangeSnapchatCode(code, config, fetchImpl);
  throw mcpError("invalid_provider", "Unknown OAuth provider.");
}

export async function listYouTubeChannels(accessToken, fetchImpl = fetch) {
  const response = await fetchImpl("https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true&maxResults=50", {
    headers: { authorization: `Bearer ${accessToken}` },
  });
  const payload = await readJson(response);
  if (!response.ok) throw mcpError("oauth_failed", "YouTube channels could not be listed.", 502);
  return (Array.isArray(payload.items) ? payload.items : [])
    .filter((channel) => channel?.id)
    .map((channel) => ({
      channel_id: String(channel.id).slice(0, 80),
      account_label: String(channel.snippet?.customUrl || channel.snippet?.title || channel.id).slice(0, 120),
      title: String(channel.snippet?.title || channel.id).slice(0, 120),
      avatar: String(channel.snippet?.thumbnails?.default?.url || channel.snippet?.thumbnails?.medium?.url || "").slice(0, 500),
    }));
}

async function fetchYouTubeChannel(accessToken, fetchImpl) {
  const response = await fetchImpl("https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true", {
    headers: { authorization: `Bearer ${accessToken}` },
  });
  const payload = await readJson(response);
  const channel = payload.items?.[0];
  if (!response.ok || !channel?.id) {
    throw mcpError("oauth_failed", "No YouTube channel was found for that Google account.", 502);
  }
  const label = channel.snippet?.customUrl || channel.snippet?.title || channel.id;
  return {
    channel_id: String(channel.id).slice(0, 80),
    account_label: String(label).slice(0, 120),
  };
}

export async function listMetaPages(accessToken, fetchImpl = fetch) {
  return fetchMetaPages(accessToken, fetchImpl);
}

async function fetchMetaPages(accessToken, fetchImpl) {
  const response = await fetchImpl(
    `${META_GRAPH}/me/accounts?fields=id,name,access_token,picture{url},instagram_business_account{id,username,profile_picture_url}`,
    { headers: { authorization: `Bearer ${accessToken}` } },
  );
  const payload = await readJson(response);
  if (!response.ok) throw mcpError("oauth_failed", "Meta Pages could not be listed.", 502);
  return (Array.isArray(payload.data) ? payload.data : [])
    .filter((page) => page?.id && page?.access_token)
    .map((page) => ({
      id: String(page.id),
      name: String(page.name || page.id).slice(0, 120),
      access_token: String(page.access_token),
      instagram_id: page.instagram_business_account?.id ? String(page.instagram_business_account.id) : "",
      instagram_username: page.instagram_business_account?.username
        ? String(page.instagram_business_account.username).replace(/^@/, "").slice(0, 80)
        : "",
      avatar: String(page.picture?.data?.url || page.picture?.url || "").slice(0, 500),
      instagram_avatar: String(page.instagram_business_account?.profile_picture_url || "").slice(0, 500),
    }));
}

export function missingProviders(connections) {
  const have = new Set(connections.map((row) => row.platform));
  const missing = [];
  for (const provider of CONNECT_ORDER) {
    if (provider === "youtube" && !have.has("youtube")) missing.push("youtube");
    else if (provider === "meta" && !(have.has("facebook") && have.has("instagram"))) missing.push("meta");
    else if (provider === "tiktok" && !have.has("tiktok")) missing.push("tiktok");
    else if (provider === "linkedin" && !have.has("linkedin")) missing.push("linkedin");
    else if (provider === "x" && !have.has("x")) missing.push("x");
    else if (provider === "threads" && !have.has("threads")) missing.push("threads");
    else if (provider === "pinterest" && !have.has("pinterest")) missing.push("pinterest");
    else if (provider === "google_business" && !have.has("google_business")) missing.push("google_business");
    else if (provider === "reddit" && !have.has("reddit")) missing.push("reddit");
    else if (provider === "snapchat" && !have.has("snapchat")) missing.push("snapchat");
  }
  return missing;
}

export { requireEnv, PLATFORMS };
