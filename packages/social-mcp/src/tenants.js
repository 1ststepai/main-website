import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readCookie } from "./cookies.js";
import { mcpError } from "./errors.js";
import { ensureHome } from "./home.js";
import { withPastDueGrace } from "./pastDue.js";
import { isHostedMode } from "./publicUrl.js";
import { applyTrialExpiry, publicTrialState, startTrialFields } from "./trial.js";

export const OWNER_TENANT_ID = "owner";
export const TENANT_COOKIE = "postpath_tenant";
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

export function multiTenantEnabled(env = process.env) {
  const flag = String(env.POSTPATH_MULTI_TENANT || "").trim().toLowerCase();
  if (flag === "0" || flag === "false" || flag === "off") return false;
  if (flag === "1" || flag === "true" || flag === "on") return true;
  return isHostedMode(env);
}

export function publicSignupAllowed(env = process.env) {
  const flag = String(env.POSTPATH_ALLOW_PUBLIC_SIGNUP || "").trim().toLowerCase();
  if (flag === "1" || flag === "true" || flag === "on") return true;
  if (flag === "0" || flag === "false" || flag === "off") return false;
  if (multiTenantEnabled(env) || isHostedMode(env)) return false;
  return true;
}

export function sandboxEnabled(env = process.env) {
  const flag = String(env.POSTPATH_SANDBOX || env.POSTPATH_REVIEWER_SANDBOX || "").trim().toLowerCase();
  if (flag === "0" || flag === "false" || flag === "off") return false;
  if (flag === "1" || flag === "true" || flag === "on") return true;
  return multiTenantEnabled(env);
}

/** The sandbox form only works with its own token, so it is not offered without one. */
export function sandboxSignInAvailable(env = process.env) {
  return sandboxEnabled(env) && Boolean(String(env.POSTPATH_SANDBOX_TOKEN || "").trim());
}

function emptyRegistry() {
  return { version: 1, tenants: {}, identities: {}, claims: {}, emails: {}, google_accounts: {}, processed_events: {}, customers: {} };
}

function keyedHash(rootKey, value) {
  return createHmac("sha256", String(rootKey || "postpath")).update(String(value)).digest("hex");
}

function registryPath(home) {
  return join(home, "tenants.json");
}

function controlAuthPath(home) {
  return join(home, "control-auth.json");
}

function emptyMcpAuth() {
  return { clients: {}, consents: {}, codes: {}, grants: {}, tokens: {} };
}

function persistJson(file, value) {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  renameSync(tmp, file);
}

function loadJson(file, fallback) {
  if (!existsSync(file)) return fallback();
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    throw mcpError("db_corrupt", "PostPath tenant registry could not be read.", 503);
  }
}

function safeEqual(left, right) {
  const a = Buffer.from(String(left));
  const b = Buffer.from(String(right));
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function hashTenantSecret(secret) {
  const salt = randomBytes(16);
  const hash = scryptSync(String(secret), salt, 32);
  return `scrypt$${salt.toString("base64url")}$${hash.toString("base64url")}`;
}

export function verifyTenantSecret(secret, encoded) {
  const [scheme, saltB64, hashB64, extra] = String(encoded || "").split("$");
  if (scheme !== "scrypt" || !saltB64 || !hashB64 || extra) return false;
  const salt = Buffer.from(saltB64, "base64url");
  const expected = Buffer.from(hashB64, "base64url");
  const actual = scryptSync(String(secret || ""), salt, expected.length);
  if (actual.length !== expected.length) return false;
  return timingSafeEqual(actual, expected);
}

export function tenantHome(root, tenantId) {
  if (!tenantId || tenantId === OWNER_TENANT_ID) return root;
  return join(root, "tenants", tenantId);
}

export function createTenantRuntime({ home, env = process.env, now = () => Date.now() } = {}) {
  const root = ensureHome(home);
  const enabled = multiTenantEnabled(env);
  let registry = loadJson(registryPath(root), emptyRegistry);
  let controlAuth = loadJson(controlAuthPath(root), emptyMcpAuth);

  function persistRegistry() {
    persistJson(registryPath(root), registry);
  }

  function persistControlAuth() {
    persistJson(controlAuthPath(root), controlAuth);
  }

  function ensureOwnerTenant() {
    if (registry.tenants[OWNER_TENANT_ID]) return registry.tenants[OWNER_TENANT_ID];
    const stamp = new Date(now()).toISOString();
    registry.tenants[OWNER_TENANT_ID] = {
      id: OWNER_TENANT_ID,
      name: "Owner",
      kind: "owner",
      sandbox: false,
      pin_hash: null,
      plan: "scale",
      max_brands: 50,
      bcc_enabled: true,
      trial_conversion_status: "converted",
      created_at: stamp,
      updated_at: stamp,
    };
    persistRegistry();
    return registry.tenants[OWNER_TENANT_ID];
  }

  if (enabled) ensureOwnerTenant();

  function listTenants() {
    registry = loadJson(registryPath(root), emptyRegistry);
    return Object.keys(registry.tenants).map((id) => getTenant(id));
  }

  function getTenant(id) {
    registry = loadJson(registryPath(root), emptyRegistry);
    if (!registry.identities) registry.identities = {};
    const tenant = registry.tenants[String(id || "")] || null;
    if (!tenant) return null;
    const refreshed = withPastDueGrace(applyTrialExpiry(tenant, now()), now());
    const changed = ["trial_conversion_status", "plan", "past_due_grace_ends_at"].some((key) => refreshed[key] !== tenant[key]);
    if (changed) {
      registry.tenants[tenant.id] = refreshed;
      persistRegistry();
      return refreshed;
    }
    return tenant;
  }

  function updateTenant(id, patch) {
    const tenant = getTenant(id);
    if (!tenant) throw mcpError("unknown_tenant", "Unknown workspace.", 404);
    const next = withPastDueGrace({ ...tenant, ...patch, id: tenant.id, updated_at: new Date(now()).toISOString() }, now());
    registry.tenants[tenant.id] = next;
    if (next.stripe_customer_id) {
      if (!registry.customers) registry.customers = {};
      registry.customers[String(next.stripe_customer_id)] = tenant.id;
    }
    persistRegistry();
    return next;
  }

  function tenantIdForCustomer(customerId) {
    registry = loadJson(registryPath(root), emptyRegistry);
    if (!registry.customers) registry.customers = {};
    const id = registry.customers[String(customerId || "")];
    return id && registry.tenants[id] ? id : null;
  }

  function bindStripeCustomer(tenantId, customerId) {
    const customer = String(customerId || "").trim();
    if (!customer) return getTenant(tenantId);
    return updateTenant(tenantId, { stripe_customer_id: customer });
  }

  function bindOAuthIdentity({ tenantId, provider, accountId }) {
    const tenant = getTenant(tenantId);
    if (!tenant) throw mcpError("unknown_tenant", "Unknown workspace.", 404);
    const identity = `${String(provider || "").toLowerCase()}:${String(accountId || "").trim()}`;
    if (!String(accountId || "").trim()) return tenant;
    registry = loadJson(registryPath(root), emptyRegistry);
    if (!registry.identities) registry.identities = {};
    const existing = registry.identities[identity];
    if (existing && existing !== tenantId) {
      throw mcpError(
        "trial_identity_reuse",
        "This account is connected to another PostPath workspace. Disconnect it there first, then connect it here.",
        409,
      );
    }
    registry.identities[identity] = tenantId;
    persistRegistry();
    startTrialIfEligible(tenantId, identity);
    return getTenant(tenantId);
  }

  /**
   * Lets go of accounts this workspace no longer uses, so they can be connected somewhere else. `providers` lets
   * go of every login of that kind. The trial record stays, so moving an account never starts a second trial.
   */
  function releaseOAuthIdentities({ tenantId, identities = [], providers = [] }) {
    registry = loadJson(registryPath(root), emptyRegistry);
    if (!registry.claims) registry.claims = {};
    const released = Object.entries(registry.identities || {})
      .filter(([identity, owner]) => owner === tenantId && (identities.includes(identity) || providers.includes(identity.split(":")[0])))
      .map(([identity]) => identity);
    const usedTrial = Boolean(registry.tenants[tenantId]?.trial_started_at);
    for (const identity of released) {
      delete registry.identities[identity];
      const key = claimKey("oauth", identity);
      if (usedTrial && !registry.claims[key]) registry.claims[key] = { tenant_id: tenantId, kind: "trial", at: new Date(now()).toISOString() };
    }
    if (released.length) persistRegistry();
    return released;
  }

  function claimKey(kind, value) {
    return `${kind}:${keyedHash(root, value)}`;
  }

  function startTrialIfEligible(tenantId, identity) {
    const tenant = registry.tenants[tenantId];
    if (!tenant || tenant.kind === "owner") return tenant;
    if (!registry.claims) registry.claims = {};
    const emailClaim = tenant.email_normalized ? claimKey("email", tenant.email_normalized) : null;
    const identityClaim = claimKey("oauth", identity);
    if (registry.claims[identityClaim] || (emailClaim && registry.claims[emailClaim])) {
      return tenant;
    }
    if (tenant.trial_conversion_status === "active" || tenant.trial_conversion_status === "converted") return tenant;
    const started = { ...tenant, ...startTrialFields(now(), tenant) };
    registry.tenants[tenantId] = started;
    registry.claims[identityClaim] = { tenant_id: tenantId, kind: "trial", at: new Date(now()).toISOString() };
    if (emailClaim) registry.claims[emailClaim] = { tenant_id: tenantId, kind: "trial", at: new Date(now()).toISOString() };
    persistRegistry();
    return started;
  }

  function hasEvent(eventId) {
    registry = loadJson(registryPath(root), emptyRegistry);
    return Boolean(eventId && registry.processed_events?.[eventId]);
  }

  function rememberEvent(eventId) {
    if (!eventId || hasEvent(eventId)) return;
    if (!registry.processed_events) registry.processed_events = {};
    registry.processed_events[eventId] = Date.now();
    persistRegistry();
  }

  function rememberEmail(tenant) {
    if (!tenant?.email_normalized) return;
    if (!registry.emails) registry.emails = {};
    registry.emails[String(tenant.email_normalized)] = tenant.id;
  }

  function tenantIdForEmail(emailNormalized) {
    registry = loadJson(registryPath(root), emptyRegistry);
    if (!registry.emails) registry.emails = {};
    const mapped = registry.emails[String(emailNormalized || "")];
    if (mapped && registry.tenants[mapped]) return mapped;
    for (const tenant of Object.values(registry.tenants || {})) {
      if (tenant?.email_normalized && tenant.email_normalized === emailNormalized) return tenant.id;
    }
    return null;
  }

  function bindEmail({ tenantId, email, email_normalized }) {
    const tenant = getTenant(tenantId);
    if (!tenant) throw mcpError("unknown_tenant", "Unknown workspace.", 404);
    const next = {
      ...tenant,
      email: email || tenant.email || null,
      email_normalized: email_normalized || tenant.email_normalized || null,
      updated_at: new Date(now()).toISOString(),
    };
    registry.tenants[tenant.id] = next;
    rememberEmail(next);
    persistRegistry();
    return next;
  }

  function createTenantRecord({ name, pin, sandbox = false, kind = "user", email, email_normalized, requirePin = true } = {}) {
    if (!enabled) throw mcpError("tenants_disabled", "Multi-tenant workspaces are only available in hosted mode.", 409);
    const pinValue = String(pin || "").trim();
    if (requirePin && pinValue.length < 8) throw mcpError("invalid_pin", "Workspace PIN must be at least 8 characters.", 400);
    if (email_normalized && tenantIdForEmail(email_normalized) && !sandbox) {
      throw mcpError("email_in_use", "That email already has a PostPath workspace. Sign in instead.", 409);
    }
    const id = sandbox ? `sandbox-${randomBytes(6).toString("hex")}` : `user-${randomBytes(6).toString("hex")}`;
    const stamp = new Date(now()).toISOString();
    const tenant = {
      id,
      name: String(name || (sandbox ? "Reviewer sandbox" : "Workspace")).trim().slice(0, 120) || id,
      kind: sandbox ? "sandbox" : kind,
      sandbox: Boolean(sandbox),
      pin_hash: pinValue ? hashTenantSecret(pinValue) : null,
      email: email || null,
      email_normalized: email_normalized || null,
      plan: "free",
      max_brands: 1,
      bcc_enabled: false,
      trial_conversion_status: null,
      trial_started_at: null,
      trial_ends_at: null,
      trial_reminders_sent: { day7: false, day23: false, day28: false },
      subscription_status: "none",
      created_at: stamp,
      updated_at: stamp,
    };
    registry.tenants[id] = tenant;
    rememberEmail(tenant);
    persistRegistry();
    mkdirSync(tenantHome(root, id), { recursive: true, mode: 0o700 });
    return { tenant: publicTenant(tenant), pin: pinValue || null };
  }

  function createTenant(fields = {}) {
    return createTenantRecord({ ...fields, requirePin: true });
  }

  function createIdentityTenant(fields = {}) {
    return createTenantRecord({ ...fields, pin: "", requirePin: false, kind: "user" });
  }

  function verifyTenantPin(tenantId, pin, envPin) {
    const tenant = getTenant(tenantId);
    if (!tenant) return false;
    if (tenant.id === OWNER_TENANT_ID) {
      if (tenant.pin_hash) return verifyTenantSecret(pin, tenant.pin_hash);
      return Boolean(envPin) && safeEqual(String(pin || ""), String(envPin));
    }
    if (!tenant.pin_hash) return false;
    return verifyTenantSecret(pin, tenant.pin_hash);
  }

  function publicTenant(tenant) {
    if (!tenant) return null;
    return {
      id: tenant.id,
      name: tenant.name,
      kind: tenant.kind,
      sandbox: Boolean(tenant.sandbox),
      created_at: tenant.created_at,
      ...publicTrialState(tenant, now()),
    };
  }

  function readRegistry() {
    registry = loadJson(registryPath(root), emptyRegistry);
    return registry;
  }

  function withRegistry(mutator) {
    const result = mutator(readRegistry());
    persistRegistry();
    return result;
  }

  function readMcpAuth() {
    controlAuth = { ...emptyMcpAuth(), ...loadJson(controlAuthPath(root), emptyMcpAuth) };
    return controlAuth;
  }

  function withMcpAuth(mutator) {
    const auth = readMcpAuth();
    const result = mutator(auth);
    persistControlAuth();
    return result;
  }

  return {
    enabled,
    root,
    listTenants,
    getTenant,
    updateTenant,
    tenantIdForCustomer,
    bindStripeCustomer,
    bindOAuthIdentity,
    releaseOAuthIdentities,
    startTrialIfEligible,
    hasEvent,
    rememberEvent,
    createTenant,
    createIdentityTenant,
    tenantIdForEmail,
    bindEmail,
    verifyTenantPin,
    publicTenant,
    ensureOwnerTenant,
    tenantHome: (id) => tenantHome(root, id),
    readRegistry,
    withRegistry,
    readMcpAuth,
    withMcpAuth,
  };
}

export function issueTenantSession(key, { tenantId, pinOk = true, pinFp = "", memberId = "", identity = "" } = {}) {
  const payload = {
    v: 1,
    tenant_id: tenantId,
    pin_ok: Boolean(pinOk),
    pin_fp: String(pinFp || ""),
    ...(memberId ? { member_id: String(memberId) } : {}),
    // Set only after Google or an email link proved the address, never from what a workspace says its email is.
    ...(identity ? { identity: String(identity) } : {}),
    exp: Date.now() + SESSION_TTL_MS,
    nonce: randomBytes(8).toString("hex"),
  };
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = createHmac("sha256", key).update(`tenant:${body}`).digest("base64url");
  return `${body}.${sig}`;
}

export function readTenantSession(token, key) {
  const [body, sig, extra] = String(token || "").split(".");
  if (!body || !sig || extra) return null;
  const expected = createHmac("sha256", key).update(`tenant:${body}`).digest("base64url");
  if (!safeEqual(sig, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (!payload || payload.exp < Date.now() || !payload.tenant_id) return null;
    return payload;
  } catch {
    return null;
  }
}

export function tenantCookieHeader(token, { secure = false } = {}) {
  const flags = [
    `${TENANT_COOKIE}=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`,
  ];
  if (secure) flags.push("Secure");
  return flags.join("; ");
}

export function clearTenantCookieHeader({ secure = false } = {}) {
  const flags = [`${TENANT_COOKIE}=`, "Path=/", "HttpOnly", "SameSite=Lax", "Max-Age=0"];
  if (secure) flags.push("Secure");
  return flags.join("; ");
}

export function readTenantCookie(req) {
  return readCookie(req, TENANT_COOKIE);
}
