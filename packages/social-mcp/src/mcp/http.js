import { randomUUID } from "node:crypto";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { createSocialMcpServer } from "../index.js";
import {
  DEFAULT_SCOPES,
  SCOPES,
  authenticateBearer,
  createConsent,
  exchangeCode,
  issueCode,
  normalizeScopes,
  redirectAllowed,
  registerClient,
  resolveClient,
  rotateRefresh,
  peekConsent,
  takeConsent,
  validVerifier,
} from "./auth.js";
import { mcpResourceUrl, originAllowed, publicBase } from "../publicUrl.js";
import {
  assertOwnerBrowserRequest,
  pinRequired,
  unauthorizedMessage,
  verifyOwnerPin,
} from "../ownerAuth.js";
import { consentPage, messagePage, workspaceSignInPage } from "../pages.js";
import { roleCan } from "../team.js";
import { flagOn } from "../complianceFlags.js";
import { CONSENT_HEADERS, SECURITY_HEADERS } from "../securityHeaders.js";
import { publicSignupAllowed, sandboxSignInAvailable } from "../tenants.js";
import { googleLoginConfigured, mailTransportLive } from "../userAuth.js";
import { assertIpLimit, assertPinNotLocked, assertPlanRateLimit, clearPinFailures, recordPinFailure } from "../rateLimit.js";

const sessions = new Map();
const SESSION_IDLE_MS = 30 * 60 * 1000;
const SESSION_MAX = 200;

function pruneSessions(now = Date.now()) {
  for (const [sid, session] of sessions) {
    if (now - (session.lastSeen || 0) > SESSION_IDLE_MS) {
      session.transport.close?.();
      sessions.delete(sid);
    }
  }
  while (sessions.size > SESSION_MAX) {
    const oldest = [...sessions.entries()].sort((a, b) => (a[1].lastSeen || 0) - (b[1].lastSeen || 0))[0];
    if (!oldest) break;
    oldest[1].transport.close?.();
    sessions.delete(oldest[0]);
  }
}

function sendJson(res, status, payload, extra = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "content-length": Buffer.byteLength(body),
    ...SECURITY_HEADERS,
    ...extra,
  });
  res.end(body);
}

function sendHtml(res, status, html, headers = SECURITY_HEADERS) {
  res.writeHead(status, {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
    "content-length": Buffer.byteLength(html),
    ...headers,
  });
  res.end(html);
}

function cors(res, origin, env, port) {
  if (origin && originAllowed(origin, env, port)) {
    res.setHeader("access-control-allow-origin", origin);
    res.setHeader("vary", "Origin");
  }
  res.setHeader("access-control-allow-methods", "GET, POST, DELETE, OPTIONS");
  res.setHeader("access-control-allow-headers", "authorization, content-type, mcp-protocol-version, mcp-session-id, accept");
  res.setHeader("access-control-expose-headers", "mcp-session-id, www-authenticate");
}

async function readBody(req, limit = 1_000_000) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) {
      const error = new Error("This upload is too large to paste into chat. Use upload_media to get a signed upload link.");
      error.statusCode = 413;
      error.code = "payload_too_large";
      error.next_action = "Call upload_media with filename, mime, and size. Do not paste the file as base64.";
      throw error;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function formOrJson(text, type) {
  if (!text) return {};
  if (String(type || "").includes("application/json")) return JSON.parse(text);
  const params = new URLSearchParams(text);
  const body = {};
  for (const [key, value] of params.entries()) {
    if (body[key] === undefined) body[key] = value;
    else if (Array.isArray(body[key])) body[key].push(value);
    else body[key] = [body[key], value];
  }
  return body;
}

function oauthError(res, status, code, description, req) {
  if (req && String(req.headers.accept || "").includes("text/html")) {
    const html = messagePage({
      title: "Could not connect your AI",
      heading: "Could not connect your AI",
      body: description || "Start the connection again from your AI app.",
      actionHref: "/",
      actionLabel: "Back to PostPath",
    });
    sendHtml(res, status, html);
    return;
  }
  sendJson(res, status, { error: code, error_description: description });
}

function metadata(base) {
  const resource = `${base}/mcp`;
  return {
    resource: {
      resource,
      authorization_servers: [base],
      scopes_supported: SCOPES,
      bearer_methods_supported: ["header"],
      resource_name: "PostPath",
    },
    authorization: {
      issuer: base,
      authorization_endpoint: `${base}/oauth/authorize`,
      token_endpoint: `${base}/oauth/token`,
      registration_endpoint: `${base}/oauth/register`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      scopes_supported: SCOPES,
      client_id_metadata_document_supported: true,
    },
  };
}

/** Null when nobody is signed in, and then the consent page asks for the PIN. */
function signedInWorkspace(req, ctx) {
  if (ctx.runtime) return ctx.runtime.tenantFromRequest(req);
  return pinRequired(ctx.env) ? null : { id: "owner" };
}

async function handleAuthorize(req, res, ctx) {
  const url = new URL(req.url, ctx.base);
  const clientId = url.searchParams.get("client_id") || "";
  const redirectUri = url.searchParams.get("redirect_uri") || "";
  const challenge = url.searchParams.get("code_challenge") || "";
  const method = url.searchParams.get("code_challenge_method") || "";
  const state = url.searchParams.get("state") || "";
  const resource = url.searchParams.get("resource") || ctx.resource;
  let client;
  try {
    client = await resolveClient(ctx.store, clientId, ctx.fetchImpl);
  } catch {
    client = null;
  }
  if (!client) return oauthError(res, 400, "invalid_client", "Unknown client. Register it first, or use an https client metadata document.", req);
  if (url.searchParams.get("response_type") !== "code") return oauthError(res, 400, "unsupported_response_type", "Only authorization code is supported.", req);
  if (method !== "S256" || !/^[A-Za-z0-9_-]{43,128}$/.test(challenge)) {
    return oauthError(res, 400, "invalid_request", "PKCE S256 is required.", req);
  }
  if (!redirectAllowed(redirectUri, client.redirect_uris)) {
    return oauthError(res, 400, "invalid_request", "redirect_uri is not allowed for this client.", req);
  }
  if (resource !== ctx.resource) return oauthError(res, 400, "invalid_target", "resource must be this PostPath MCP endpoint.", req);
  const tenant = signedInWorkspace(req, ctx);
  if (ctx.runtime?.enabled && !tenant) {
    sendHtml(
      res,
      200,
      workspaceSignInPage({
        next: `${url.pathname}${url.search}`,
        allowPublicSignup: publicSignupAllowed(ctx.env),
        googleEnabled: googleLoginConfigured(ctx.env),
        mailEnabled: mailTransportLive(ctx.env),
        sandboxEnabled: sandboxSignInAvailable(ctx.env),
      }),
    );
    return;
  }
  const requested = normalizeScopes(url.searchParams.get("scope") || client.scope || DEFAULT_SCOPES.join(" "));
  const consent = createConsent(ctx.store, {
    client_id: client.client_id,
    client_name: client.client_name,
    redirect_uri: redirectUri,
    requested_scopes: requested.length ? requested : DEFAULT_SCOPES,
    code_challenge: challenge,
    resource: ctx.resource,
    state,
    tenant_id: tenant?.id || "owner",
    ...(tenant?.member_id ? { member_id: tenant.member_id } : {}),
  });
  sendHtml(
    res,
    200,
    consentPage(consent, client, {
      pinRequired: pinRequired(ctx.env) && !tenant,
      sessionAuthenticated: Boolean(tenant),
    }),
    CONSENT_HEADERS,
  );
}

function consentPinOk(ctx, tenant, pin) {
  if (tenant?.id && tenant.id !== "owner") return ctx.runtime.tenants.verifyTenantPin(tenant.id, pin);
  return verifyOwnerPin(pin, ctx.env);
}

async function handleDecision(req, res, ctx) {
  try {
    assertOwnerBrowserRequest(req, { env: ctx.env, port: ctx.port });
  } catch (error) {
    return oauthError(res, error.statusCode || 403, error.code || "forbidden", error.message, req);
  }
  const body = formOrJson(await readBody(req), req.headers["content-type"]);
  const tenant = signedInWorkspace(req, ctx);
  if (ctx.runtime?.enabled && !tenant) {
    return oauthError(res, 401, "owner_auth", "Sign in to your PostPath workspace first.", req);
  }
  const pending = peekConsent(ctx.store, String(body.consent_id || ""));
  if (!pending) return oauthError(res, 400, "invalid_request", "This approval expired. Start the connection again.", req);
  if (String(pending.tenant_id || "owner") !== String(tenant?.id || "owner") || String(pending.member_id || "") !== String(tenant?.member_id || "")) {
    return oauthError(res, 403, "forbidden", "This consent belongs to a different workspace.", req);
  }
  if (pinRequired(ctx.env) && !tenant) {
    const tenantId = "owner";
    try {
      assertPinNotLocked(req, Date.now(), ctx.env, tenantId);
    } catch (error) {
      return oauthError(res, error.statusCode || 429, error.code || "pin_locked", error.message, req);
    }
    if (!consentPinOk(ctx, tenant, body.owner_pin)) {
      if (body.owner_pin) recordPinFailure(req, Date.now(), ctx.env, tenantId);
      return oauthError(res, 401, "owner_auth", "Owner PIN required.", req);
    }
    clearPinFailures(req, ctx.env, tenantId);
  } else if (pinRequired(ctx.env) && tenant && !tenant.pin_ok && body.owner_pin) {
    const tenantId = tenant.id || "owner";
    if (!consentPinOk(ctx, tenant, body.owner_pin)) {
      return oauthError(res, 401, "owner_auth", "Owner PIN required.", req);
    }
    void tenantId;
  }
  const scopes = normalizeScopes([].concat(body.scope || []));
  const consent = takeConsent(ctx.store, String(body.consent_id || ""));
  if (!consent) return oauthError(res, 400, "invalid_request", "This approval expired. Start the connection again.", req);
  const back = new URL(consent.redirect_uri);
  if (body.decision !== "approve") {
    back.searchParams.set("error", "access_denied");
    back.searchParams.set("state", consent.state || "");
    res.writeHead(302, { location: back.toString(), ...SECURITY_HEADERS });
    res.end();
    return;
  }
  const granted = scopes.filter((scope) => consent.requested_scopes.includes(scope));
  if (!granted.length) return oauthError(res, 400, "invalid_scope", "Tick at least one scope.", req);
  if (!flagOn(body.data_sharing_consent)) return oauthError(res, 400, "consent_required", "Agree to share workspace data with this AI app.", req);
  if (tenant?.id && ctx.runtime?.enabled) {
    ctx.runtime.tenants.updateTenant(tenant.id, { mcp_data_consent_at: new Date().toISOString() });
  }
  const code = issueCode(ctx.store, consent, granted);
  back.searchParams.set("code", code);
  if (consent.state) back.searchParams.set("state", consent.state);
  res.writeHead(302, { location: back.toString(), ...SECURITY_HEADERS });
  res.end();
}

async function handleToken(req, res, ctx) {
  const body = formOrJson(await readBody(req), req.headers["content-type"]);
  const resource = String(body.resource || ctx.resource);
  if (resource !== ctx.resource) return oauthError(res, 400, "invalid_target", "resource must be this PostPath MCP endpoint.");
  try {
    if (body.grant_type === "authorization_code") {
      if (!validVerifier(body.code_verifier)) return oauthError(res, 400, "invalid_grant", "PKCE S256 verifier is required.");
      const tokens = exchangeCode(ctx.store, {
        code: body.code,
        redirectUri: body.redirect_uri,
        verifier: body.code_verifier,
        resource,
      });
      return sendJson(res, 200, tokens);
    }
    if (body.grant_type === "refresh_token") {
      return sendJson(res, 200, rotateRefresh(ctx.store, { refreshToken: body.refresh_token, resource }));
    }
    return oauthError(res, 400, "unsupported_grant_type", "Use authorization_code or refresh_token.");
  } catch (error) {
    return oauthError(res, error.statusCode || 400, error.code || "invalid_grant", error.message || "Token request failed.");
  }
}

function unauthorized(res, ctx) {
  const metadataUrl = `${ctx.base}/.well-known/oauth-protected-resource`;
  sendJson(
    res,
    401,
    {
      error: "unauthorized",
      message: unauthorizedMessage(ctx.env, ctx.base),
      connect_url: `${ctx.base}/oauth/authorize`,
      resource_metadata: metadataUrl,
      pin_required: pinRequired(ctx.env),
    },
    { "www-authenticate": `Bearer realm="postpath", resource_metadata="${metadataUrl}"` },
  );
}

/** The role is looked up on every call, so an AI stops working the moment the person who connected it loses access. */
function authenticateRequest(req, { store, resource, runtime }) {
  const header = String(req.headers.authorization || "");
  const auth = authenticateBearer(store, header.startsWith("Bearer ") ? header.slice(7).trim() : "", resource);
  if (!auth?.memberId) return auth && { ...auth, role: "owner" };
  const member = runtime?.team?.activeMember(auth.tenantId, auth.memberId);
  return member && roleCan(member.role, "connect_ai") ? { ...auth, role: member.role } : null;
}

async function handleMcp(req, res, ctx, parsedBody) {
  const origin = req.headers.origin;
  if (!originAllowed(origin, ctx.env, ctx.port)) {
    sendJson(res, 403, { error: "forbidden", message: "Origin is not allowed for this PostPath endpoint." });
    return;
  }
  cors(res, origin, ctx.env, ctx.port);
  const auth = authenticateRequest(req, ctx);
  if (!auth) return unauthorized(res, ctx);
  pruneSessions();
  const sid = String(req.headers["mcp-session-id"] || "");
  if (sid) {
    const session = sessions.get(sid);
    if (!session) {
      sendJson(res, 404, {
        error: "session_not_found",
        message: "Unknown or expired MCP session. Initialize a new session.",
      });
      return;
    }
    if (session.grantId !== auth.grantId || session.clientId !== auth.clientId) {
      sendJson(res, 403, { error: "forbidden", message: "This session belongs to a different token." });
      return;
    }
    if ((session.tenantId || "owner") !== (auth.tenantId || "owner")) {
      sendJson(res, 403, { error: "forbidden", message: "This session belongs to a different workspace." });
      return;
    }
    session.tokenHash = auth.tokenHash;
    session.auth.role = auth.role;
    session.lastSeen = Date.now();
    await session.transport.handleRequest(req, res, parsedBody);
    return;
  }
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: () => randomUUID() });
  const engine = ctx.runtime?.enabled ? ctx.runtime.engineFor(auth.tenantId || "owner") : ctx.engine;
  const { server } = createSocialMcpServer({ engine, auth, env: ctx.env });
  await server.connect(transport);
  await transport.handleRequest(req, res, parsedBody);
  if (transport.sessionId) {
    sessions.set(transport.sessionId, {
      transport,
      server,
      auth,
      tokenHash: auth.tokenHash,
      grantId: auth.grantId,
      clientId: auth.clientId,
      tenantId: auth.tenantId || "owner",
      lastSeen: Date.now(),
    });
    transport.onclose = () => sessions.delete(transport.sessionId);
  }
}

export async function handleRemoteMcp(req, res, { engine, env, port, fetchImpl = fetch, runtime }) {
  const store = runtime?.enabled ? runtime.mcpStore() : engine.store;
  const base = publicBase(env, port);
  const ctx = { engine, store, env, port, base, resource: mcpResourceUrl(env, port), fetchImpl, runtime };
  const url = new URL(req.url || "/", base);
  const origin = req.headers.origin;
  if (req.method === "OPTIONS" && (url.pathname === "/mcp" || url.pathname.startsWith("/oauth/") || url.pathname.startsWith("/.well-known/"))) {
    cors(res, origin, env, port);
    res.writeHead(204);
    res.end();
    return true;
  }
  if (url.pathname === "/.well-known/oauth-protected-resource" && req.method === "GET") {
    cors(res, origin, env, port);
    sendJson(res, 200, metadata(base).resource);
    return true;
  }
  if (url.pathname === "/.well-known/oauth-authorization-server" && req.method === "GET") {
    cors(res, origin, env, port);
    sendJson(res, 200, metadata(base).authorization);
    return true;
  }
  if (url.pathname === "/oauth/register" && req.method === "POST") {
    try {
      assertIpLimit(req, "oauth-register", 10, 60 * 60 * 1000, env);
      const body = JSON.parse(await readBody(req));
      sendJson(res, 201, registerClient(store, body));
    } catch (error) {
      oauthError(res, error.statusCode || 400, error.code || "invalid_client_metadata", error.message);
    }
    return true;
  }
  if (url.pathname === "/oauth/authorize" && req.method === "GET") {
    await handleAuthorize(req, res, ctx);
    return true;
  }
  if (url.pathname === "/oauth/authorize/decision" && req.method === "POST") {
    await handleDecision(req, res, ctx);
    return true;
  }
  if (url.pathname === "/oauth/token" && req.method === "POST") {
    assertIpLimit(req, "oauth-token", 30, 60 * 1000, env);
    await handleToken(req, res, ctx);
    return true;
  }
  if (url.pathname === "/mcp") {
    try {
      const auth = authenticateRequest(req, ctx);
      const tenantId = auth?.tenantId || ctx.runtime?.tenantFromRequest(req)?.id || "";
      const plan = tenantId && ctx.runtime?.enabled ? ctx.runtime.tenants.getTenant(tenantId)?.plan : "free";
      assertPlanRateLimit(req, { plan: plan || "free", tenantId, kind: "mcp", env });
    } catch (error) {
      sendJson(res, error.statusCode || 429, { error: error.code || "rate_limited", message: error.message });
      return true;
    }
    let parsed;
    if (req.method === "POST") {
      try {
        const text = await readBody(req);
        parsed = text ? JSON.parse(text) : undefined;
      } catch {
        sendJson(res, 400, {
          error: "invalid_json",
          message: "The request was not valid. If you were sending a video, use upload_media instead of pasting the file.",
          next_action: "Call upload_media with filename, mime, and size, then PUT the file to upload_url.",
        });
        return true;
      }
    }
    await handleMcp(req, res, ctx, parsed);
    return true;
  }
  return false;
}

/** An open session would otherwise keep working until it went idle. */
export function closeGrantSessions(grantIds) {
  for (const [sid, session] of sessions) {
    if (!grantIds.includes(session.grantId)) continue;
    sessions.delete(sid);
    session.transport.close?.();
  }
}

export function resetMcpSessions() {
  for (const session of sessions.values()) session.transport.close?.();
  sessions.clear();
}
