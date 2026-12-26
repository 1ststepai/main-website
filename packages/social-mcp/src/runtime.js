import { createEngine } from "./engine.js";
import { mcpError } from "./errors.js";
import {
  OWNER_TENANT_ID,
  createTenantRuntime,
  issueTenantSession,
  multiTenantEnabled,
  readTenantCookie,
  readTenantSession,
  sandboxEnabled,
  tenantCookieHeader,
} from "./tenants.js";
import { isHostedMode } from "./publicUrl.js";
import { createGoogleAccounts } from "./googleAccounts.js";
import { createTeamStore } from "./team.js";
import { currentOwnerSession, ownerPinConfigured, ownerPinFingerprint, pinRequired, verifyOwnerPin } from "./ownerAuth.js";

const MAX_ENGINES = 50;

export function createRuntime({ home, env = process.env, fetchImpl = fetch, now = () => Date.now(), engine } = {}) {
  const tenants = createTenantRuntime({ home: home || engine?.store?.homePaths?.root, env, now });
  /** Least recently used first. The owner engine is never evicted. */
  const engines = new Map();
  const maxEngines = Math.max(1, Number(env.POSTPATH_MAX_ENGINES) || MAX_ENGINES);
  // Shared by every engine: a workspace can briefly have two (one evicted but still held by an MCP
  // session), and both must see the same post as already being sent.
  const publishGuard = new Set();
  function billingHooks(id) {
    if (!tenants.enabled) return {};
    return {
      getBillingPolicy: () => {
        const tenant = tenants.getTenant(id);
        if (!tenant) return null;
        const { plan, max_brands, subscription_status, past_due_grace_ends_at } = tenant;
        return { plan, max_brands, subscription_status, past_due_grace_ends_at };
      },
      getCommandCenterPolicy: () => tenants.getTenant(id),
      getTrialState: () => tenants.publicTenant(tenants.getTenant(id)),
      bindOAuthIdentity: (fields) => tenants.bindOAuthIdentity(fields),
      releaseOAuthIdentities: (fields) => tenants.releaseOAuthIdentities(fields),
    };
  }

  const ownerEngine =
    engine ||
    createEngine({
      home: tenants.root,
      env,
      fetchImpl,
      now,
      tenantId: OWNER_TENANT_ID,
      publishGuard,
      ...billingHooks(OWNER_TENANT_ID),
    });
  if (engine && typeof ownerEngine.bindBilling === "function") ownerEngine.bindBilling(billingHooks(OWNER_TENANT_ID));
  engines.set(OWNER_TENANT_ID, ownerEngine);
  const team = tenants.enabled ? createTeamStore({ tenants, key: ownerEngine.store.key, env, now }) : null;
  const googleAccounts = team ? createGoogleAccounts({ tenants, team, now }) : null;

  function createTenantEngine(id) {
    if (!tenants.getTenant(id)) throw mcpError("unknown_tenant", "Unknown workspace.", 404);
    const created = createEngine({
      home: tenants.tenantHome(id),
      env,
      fetchImpl,
      now,
      tenantId: id,
      stateKey: ownerEngine.store.key,
      publishGuard,
      ...billingHooks(id),
    });
    created.store.applyReadOnlyOverflow();
    return created;
  }

  /** Drops the coldest idle engines. SQLite handles close with the object, since a live MCP session may still use one. */
  function evictIdleEngines(keepId) {
    for (const [id, item] of engines) {
      if (engines.size <= maxEngines) return;
      if (id === OWNER_TENANT_ID || id === keepId || item.busy()) continue;
      engines.delete(id);
    }
  }

  function engineFor(tenantId) {
    const id = String(tenantId || OWNER_TENANT_ID);
    if (!tenants.enabled) return ownerEngine;
    const existing = engines.get(id);
    if (existing) {
      engines.delete(id);
      engines.set(id, existing);
      existing.store.applyReadOnlyOverflow();
      return existing;
    }
    const created = createTenantEngine(id);
    engines.set(id, created);
    evictIdleEngines(id);
    return created;
  }

  /**
   * For the loop that visits every workspace. Going through engineFor would push out the engines people
   * are using, so a workspace that does not fit gets an engine for this visit only.
   */
  async function withBackgroundEngine(tenantId, work) {
    if (!tenants.enabled) return work(ownerEngine);
    const cached = engines.get(tenantId);
    if (cached) {
      cached.store.applyReadOnlyOverflow();
      return work(cached);
    }
    if (engines.size < maxEngines) return work(engineFor(tenantId));
    const visiting = createTenantEngine(tenantId);
    try {
      return await work(visiting);
    } finally {
      visiting.store.close();
    }
  }

  function mcpStore() {
    if (!tenants.enabled) return ownerEngine.store;
    return {
      key: ownerEngine.store.key,
      readMcpAuth: () => tenants.readMcpAuth(),
      withMcpAuth: (mutator) => tenants.withMcpAuth(mutator),
    };
  }

  function pinMaterial(tenantId) {
    const tenant = tenants.getTenant(tenantId);
    if (tenant?.pin_hash) return tenant.pin_hash;
    if (tenantId === OWNER_TENANT_ID) return env.POSTPATH_OWNER_PIN_HASH || env.POSTPATH_OWNER_PIN || "";
    return "";
  }

  function pinFingerprint(tenantId) {
    return ownerPinFingerprint(ownerEngine.store.key, pinMaterial(tenantId));
  }

  function tenantFromRequest(req) {
    if (!tenants.enabled) {
      // One workspace, so there is no workspace session. With a PIN set, the PIN session is the sign-in.
      const signedIn = !pinRequired(env) || currentOwnerSession(req, ownerEngine.store.key, env, { tenantId: OWNER_TENANT_ID, pinFp: pinFingerprint(OWNER_TENANT_ID) });
      return signedIn ? { id: OWNER_TENANT_ID, pin_ok: true, role: "owner" } : null;
    }
    const session = readTenantSession(readTenantCookie(req), ownerEngine.store.key);
    if (!session?.tenant_id) return null;
    const tenant = tenants.getTenant(session.tenant_id);
    if (!tenant) return null;
    if (session.pin_fp && session.pin_fp !== pinFingerprint(tenant.id)) return null;
    const member = session.member_id ? team.activeMember(tenant.id, session.member_id) : null;
    if (session.member_id && !member) return null;
    return {
      ...tenants.publicTenant(tenant),
      pin_ok: Boolean(session.pin_ok),
      role: member?.role || "owner",
      member_id: member?.id || "",
      member_email: member?.email || "",
      identity: session.identity || "",
    };
  }

  function attachTenantCookie(res, tenantId, { memberId = "", identity = "" } = {}) {
    const token = issueTenantSession(ownerEngine.store.key, { tenantId, pinOk: true, pinFp: pinFingerprint(tenantId), memberId, identity });
    const cookie = tenantCookieHeader(token, { secure: isHostedMode(env) });
    const existing = res.getHeader("set-cookie");
    if (!existing) res.setHeader("set-cookie", cookie);
    else if (Array.isArray(existing)) res.setHeader("set-cookie", [...existing, cookie]);
    else res.setHeader("set-cookie", [existing, cookie]);
    return cookie;
  }

  function signInTenant({ tenantId, pin }) {
    const id = String(tenantId || OWNER_TENANT_ID);
    if (id === OWNER_TENANT_ID) {
      if (!verifyOwnerPin(pin, env) && !tenants.verifyTenantPin(id, pin, env.POSTPATH_OWNER_PIN)) {
        throw mcpError("owner_auth_required", "Owner PIN is required.", 401);
      }
      tenants.ensureOwnerTenant();
      return tenants.publicTenant(tenants.getTenant(OWNER_TENANT_ID));
    }
    if (!tenants.verifyTenantPin(id, pin)) {
      throw mcpError("owner_auth_required", "Workspace PIN is required.", 401);
    }
    return tenants.publicTenant(tenants.getTenant(id));
  }

  async function stop() {
    for (const item of engines.values()) {
      await item.oauth.stop();
    }
  }

  return {
    env,
    tenants,
    team,
    googleAccounts,
    enabled: tenants.enabled,
    sandboxEnabled: sandboxEnabled(env),
    ownerEngine,
    engineFor,
    withBackgroundEngine,
    cachedEngineCount: () => engines.size,
    mcpStore,
    tenantFromRequest,
    attachTenantCookie,
    pinFingerprint,
    signInTenant,
    ownerPinConfigured: () => ownerPinConfigured(env),
    multiTenantEnabled: () => multiTenantEnabled(env),
    stop,
  };
}
