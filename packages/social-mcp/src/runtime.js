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
import { ownerPinConfigured, ownerPinFingerprint, verifyOwnerPin } from "./ownerAuth.js";

export function createRuntime({ home, env = process.env, fetchImpl = fetch, now = () => Date.now(), engine } = {}) {
  const tenants = createTenantRuntime({ home: home || engine?.store?.homePaths?.root, env, now });
  const engines = new Map();
  function billingHooks(id) {
    if (!tenants.enabled) return {};
    return {
      getBillingPolicy: () => {
        const tenant = tenants.getTenant(id);
        return tenant ? { plan: tenant.plan, max_brands: tenant.max_brands } : null;
      },
      getTrialState: () => tenants.publicTenant(tenants.getTenant(id)),
      bindOAuthIdentity: (fields) => tenants.bindOAuthIdentity(fields),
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
      ...billingHooks(OWNER_TENANT_ID),
    });
  engines.set(OWNER_TENANT_ID, ownerEngine);

  function engineFor(tenantId) {
    const id = String(tenantId || OWNER_TENANT_ID);
    if (!tenants.enabled) return ownerEngine;
    if (engines.has(id)) {
      const existing = engines.get(id);
      existing.store.applyReadOnlyOverflow();
      return existing;
    }
    const tenant = tenants.getTenant(id);
    if (!tenant) throw mcpError("unknown_tenant", "Unknown workspace.", 404);
    const created = createEngine({
      home: tenants.tenantHome(id),
      env,
      fetchImpl,
      now,
      tenantId: id,
      stateKey: ownerEngine.store.key,
      ...billingHooks(id),
    });
    created.store.applyReadOnlyOverflow();
    engines.set(id, created);
    return created;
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
    if (!tenants.enabled) return { id: OWNER_TENANT_ID, pin_ok: true };
    const session = readTenantSession(readTenantCookie(req), ownerEngine.store.key);
    if (!session?.tenant_id) return null;
    const tenant = tenants.getTenant(session.tenant_id);
    if (!tenant) return null;
    if (session.pin_fp && session.pin_fp !== pinFingerprint(tenant.id)) return null;
    return { ...tenants.publicTenant(tenant), pin_ok: Boolean(session.pin_ok) };
  }

  function attachTenantCookie(res, tenantId) {
    const token = issueTenantSession(ownerEngine.store.key, { tenantId, pinOk: true, pinFp: pinFingerprint(tenantId) });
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
    enabled: tenants.enabled,
    sandboxEnabled: sandboxEnabled(env),
    ownerEngine,
    engineFor,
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
