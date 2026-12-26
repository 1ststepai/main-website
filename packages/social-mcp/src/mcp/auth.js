import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { DEFAULT_SCOPES, SCOPES } from "./clients.js";

const ACCESS_TTL_MS = 15 * 60 * 1000;
const REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const CODE_TTL_MS = 10 * 60 * 1000;
const CONSENT_TTL_MS = 10 * 60 * 1000;

export function tokenHash(value) {
  return createHash("sha256").update(String(value)).digest("hex");
}

function randomId(prefix, bytes = 32) {
  return `${prefix}${randomBytes(bytes).toString("base64url")}`;
}

function safeEqual(left, right) {
  const a = Buffer.from(String(left));
  const b = Buffer.from(String(right));
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function pkceS256(verifier) {
  return createHash("sha256").update(String(verifier)).digest("base64url");
}

export function validVerifier(verifier) {
  return /^[A-Za-z0-9._~-]{43,128}$/.test(String(verifier || ""));
}

function loopback(hostname) {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1";
}

export function redirectAllowed(requested, registered) {
  let req;
  try {
    req = new URL(requested);
  } catch {
    return false;
  }
  if (req.username || req.password || req.hash) return false;
  const list = Array.isArray(registered) ? registered : [];
  if (req.protocol === "http:" && loopback(req.hostname)) {
    return list.some((item) => {
      try {
        const reg = new URL(item);
        return reg.protocol === "http:" && loopback(reg.hostname) && reg.pathname === req.pathname;
      } catch {
        return false;
      }
    });
  }
  if (req.protocol === "https:") return list.includes(requested);
  return false;
}

export function normalizeScopes(value) {
  const raw = Array.isArray(value) ? value.join(" ") : String(value || "");
  const out = [];
  for (const scope of raw.split(/\s+/)) {
    if (SCOPES.includes(scope) && !out.includes(scope)) out.push(scope);
  }
  return out;
}

function publicClient(client) {
  return {
    client_id: client.client_id,
    client_name: client.client_name || "MCP client",
    redirect_uris: client.redirect_uris || [],
    grant_types: client.grant_types || ["authorization_code", "refresh_token"],
    response_types: client.response_types || ["code"],
    token_endpoint_auth_method: "none",
    scope: (client.scope || DEFAULT_SCOPES).join(" "),
  };
}

function isExactHttps(uri) {
  try {
    const url = new URL(uri);
    return url.protocol === "https:" && !url.username && !url.hash;
  } catch {
    return false;
  }
}

export function registerClient(store, body = {}) {
  const redirectUris = Array.isArray(body.redirect_uris) ? body.redirect_uris.map(String) : [];
  if (!redirectUris.length || !redirectUris.every((uri) => redirectAllowed(uri, [uri]) || isExactHttps(uri))) {
    const error = new Error("redirect_uris must be loopback http or exact https.");
    error.code = "invalid_client_metadata";
    error.statusCode = 400;
    throw error;
  }
  const client = {
    client_id: randomId("pp_client_"),
    client_name: String(body.client_name || "MCP client").slice(0, 120),
    redirect_uris: redirectUris,
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
    scope: normalizeScopes(body.scope || DEFAULT_SCOPES.join(" ")),
    client_id_issued_at: Math.floor(Date.now() / 1000),
  };
  store.withMcpAuth((auth) => {
    auth.clients[client.client_id] = client;
  });
  return publicClient(client);
}

export async function resolveClient(store, clientId, fetchImpl = fetch) {
  const local = store.readMcpAuth().clients?.[clientId];
  if (local) return local;
  if (!/^https:\/\//.test(String(clientId || ""))) return null;
  let url;
  try {
    url = new URL(clientId);
  } catch {
    return null;
  }
  if (url.username) return null;
  let fetched;
  try {
    const { fetchHardenedHttps } = await import("../mediaAssets.js");
    fetched = await fetchHardenedHttps(url, fetchImpl, { maxBytes: 32_000, timeoutMs: 3000 });
  } catch {
    return null;
  }
  if (!fetched) return null;
  const text = fetched.bytes.toString("utf8");
  const doc = JSON.parse(text);
  const redirects = Array.isArray(doc.redirect_uris) ? doc.redirect_uris.map(String) : [];
  if (!redirects.length) return null;
  return {
    client_id: clientId,
    client_name: String(doc.client_name || "MCP client").slice(0, 120),
    redirect_uris: redirects,
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
    scope: normalizeScopes(doc.scope || DEFAULT_SCOPES.join(" ")),
    metadata_document: true,
  };
}

export function createConsent(store, fields) {
  const consent = {
    id: randomId("consent_", 16),
    ...fields,
    expires_at: Date.now() + CONSENT_TTL_MS,
  };
  store.withMcpAuth((auth) => {
    auth.consents[consent.id] = consent;
  });
  return consent;
}

export function peekConsent(store, id) {
  const auth = store.readMcpAuth();
  const consent = auth.consents?.[id];
  if (!consent || consent.expires_at < Date.now()) return null;
  return consent;
}

export function takeConsent(store, id) {
  return store.withMcpAuth((auth) => {
    const consent = auth.consents[id];
    if (!consent) return null;
    delete auth.consents[id];
    if (consent.expires_at < Date.now()) return null;
    return consent;
  });
}

export function issueCode(store, consent, scopes) {
  const code = randomId("pp_code_", 32);
  store.withMcpAuth((auth) => {
    auth.codes[tokenHash(code)] = {
      client_id: consent.client_id,
      client_name: consent.client_name,
      redirect_uri: consent.redirect_uri,
      code_challenge: consent.code_challenge,
      scope: scopes,
      resource: consent.resource,
      expires_at: Date.now() + CODE_TTL_MS,
      used: false,
      tenant_id: consent.tenant_id || "owner",
      ...(consent.member_id ? { member_id: consent.member_id } : {}),
    };
  });
  return code;
}

function issuePair(auth, grantId) {
  const now = Date.now();
  const access = randomId("pp_at_");
  const refresh = randomId("pp_rt_");
  for (const [key, token] of Object.entries(auth.tokens)) {
    if (token.grant_id === grantId && token.kind === "access") delete auth.tokens[key];
  }
  auth.tokens[tokenHash(access)] = { grant_id: grantId, kind: "access", expires_at: now + ACCESS_TTL_MS };
  auth.tokens[tokenHash(refresh)] = { grant_id: grantId, kind: "refresh", expires_at: now + REFRESH_TTL_MS };
  return {
    access_token: access,
    refresh_token: refresh,
    expires_in: Math.floor(ACCESS_TTL_MS / 1000),
    scope: auth.grants[grantId].scope.join(" "),
    token_type: "Bearer",
  };
}

export function exchangeCode(store, { code, redirectUri, verifier, resource }) {
  return store.withMcpAuth((auth) => {
    const hash = tokenHash(code);
    const record = auth.codes[hash];
    if (!record || record.used || record.expires_at < Date.now()) {
      const error = new Error("Authorization code is invalid or expired.");
      error.code = "invalid_grant";
      error.statusCode = 400;
      throw error;
    }
    if (record.redirect_uri !== redirectUri) {
      const error = new Error("redirect_uri does not match.");
      error.code = "invalid_grant";
      error.statusCode = 400;
      throw error;
    }
    if (!validVerifier(verifier) || !safeEqual(pkceS256(verifier), record.code_challenge)) {
      const error = new Error("PKCE verification failed. S256 is required.");
      error.code = "invalid_grant";
      error.statusCode = 400;
      throw error;
    }
    if (resource && resource !== record.resource) {
      const error = new Error("resource does not match the authorization request.");
      error.code = "invalid_target";
      error.statusCode = 400;
      throw error;
    }
    record.used = true;
    const grantId = randomId("grant_", 16);
    auth.grants[grantId] = {
      client_id: record.client_id,
      client_name: record.client_name,
      scope: record.scope,
      resource: record.resource,
      tenant_id: record.tenant_id || "owner",
      ...(record.member_id ? { member_id: record.member_id } : {}),
      revoked: false,
    };
    return issuePair(auth, grantId);
  });
}

export function rotateRefresh(store, { refreshToken, resource }) {
  return store.withMcpAuth((auth) => {
    const hash = tokenHash(refreshToken);
    const token = auth.tokens[hash];
    const grant = token ? auth.grants[token.grant_id] : null;
    if (!token || token.kind !== "refresh" || !grant || grant.revoked || token.expires_at < Date.now()) {
      const error = new Error("Refresh token is invalid or expired.");
      error.code = "invalid_grant";
      error.statusCode = 400;
      throw error;
    }
    if (resource && resource !== grant.resource) {
      const error = new Error("resource does not match this token.");
      error.code = "invalid_target";
      error.statusCode = 400;
      throw error;
    }
    delete auth.tokens[hash];
    return issuePair(auth, token.grant_id);
  });
}

export function authenticateBearer(store, presented, resource) {
  if (!presented) return null;
  const hash = tokenHash(presented);
  const auth = store.readMcpAuth();
  const token = auth.tokens?.[hash];
  const grant = token ? auth.grants?.[token.grant_id] : null;
  if (!token || token.kind !== "access" || !grant || grant.revoked || token.expires_at < Date.now()) return null;
  if (grant.resource !== resource) return null;
  return {
    kind: "oauth",
    clientId: grant.client_id,
    grantId: token.grant_id,
    scopes: grant.scope,
    tokenHash: hash,
    resource: grant.resource,
    tenantId: grant.tenant_id || "owner",
    memberId: grant.member_id || "",
    client_name: grant.client_name || auth.clients?.[grant.client_id]?.client_name || "",
  };
}

/**
 * The AI apps that can reach a workspace now. One app often connects several times, so its connections are listed
 * as one. Tokens are renewed while an app is in use, which is how its last use is known.
 */
export function listConnectedApps(store, tenantId) {
  const auth = store.readMcpAuth();
  const renewed = {};
  for (const token of Object.values(auth.tokens || {})) {
    if (token.kind === "refresh" && token.expires_at > Date.now()) {
      renewed[token.grant_id] = Math.max(renewed[token.grant_id] || 0, token.expires_at - REFRESH_TTL_MS);
    }
  }
  const apps = new Map();
  for (const [grantId, grant] of Object.entries(auth.grants || {})) {
    if ((grant.tenant_id || "owner") !== tenantId || grant.revoked || !renewed[grantId]) continue;
    const name = grant.client_name || auth.clients?.[grant.client_id]?.client_name || "AI app";
    const memberId = grant.member_id || "";
    const id = tokenHash(`${tenantId}:${memberId}:${name}`).slice(0, 24);
    const app = apps.get(id) || { id, name, member_id: memberId, grant_ids: [], last_used_at: 0 };
    app.grant_ids.push(grantId);
    app.last_used_at = Math.max(app.last_used_at, renewed[grantId]);
    apps.set(id, app);
  }
  return [...apps.values()].sort((a, b) => b.last_used_at - a.last_used_at);
}

/** Returns the app that lost access, or null when it was already gone. */
export function disconnectApp(store, { tenantId, appId }) {
  const app = listConnectedApps(store, tenantId).find((row) => row.id === appId);
  if (!app) return null;
  store.withMcpAuth((auth) => {
    for (const id of app.grant_ids) delete auth.grants[id];
    for (const [hash, token] of Object.entries(auth.tokens)) if (!auth.grants[token.grant_id]) delete auth.tokens[hash];
  });
  return app;
}

/** Disconnects every AI a teammate connected, including connections they had started but not finished. */
export function revokeMemberGrants(store, memberId) {
  if (!memberId) return;
  store.withMcpAuth((auth) => {
    for (const rows of [auth.consents, auth.codes, auth.grants]) {
      for (const [id, row] of Object.entries(rows)) if (row.member_id === memberId) delete rows[id];
    }
    for (const [id, token] of Object.entries(auth.tokens)) if (!auth.grants[token.grant_id]) delete auth.tokens[id];
  });
}

/** Disconnects every AI from a workspace, including connections started but not finished. Returns the grants that ended. */
export function revokeTenantGrants(store, tenantId) {
  return store.withMcpAuth((auth) => {
    const ended = Object.keys(auth.grants).filter((id) => auth.grants[id].tenant_id === tenantId);
    for (const rows of [auth.consents, auth.codes, auth.grants]) {
      for (const [id, row] of Object.entries(rows)) if (row.tenant_id === tenantId) delete rows[id];
    }
    for (const [id, token] of Object.entries(auth.tokens)) if (!auth.grants[token.grant_id]) delete auth.tokens[id];
    return ended;
  });
}

export { SCOPES, DEFAULT_SCOPES };
