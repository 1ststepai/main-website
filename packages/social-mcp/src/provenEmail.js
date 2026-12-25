/**
 * A PIN workspace carries an email that nobody checked, so whoever made it may not be the person who owns the address.
 * The first time that address is proven, everything the PIN holder could have left behind to get back in is
 * removed. Brands, posts, connected accounts, and billing stay.
 */
import { revokeTenantGrants } from "./mcp/auth.js";
import { normalizeEmail } from "./rateLimit.js";
import { OWNER_TENANT_ID } from "./tenants.js";

function sameEmail(email, identity) {
  try {
    return normalizeEmail(email).normalized === identity;
  } catch {
    return false;
  }
}

/** Call only with an identity that Google or an email link proved. Returns the AI grants that ended, or null when nothing was due. */
export function retirePinAccess({ tenants, mcpStore, clientLinks = null, tenantId, identity }) {
  const tenant = tenants.getTenant(tenantId);
  if (!tenant?.pin_hash || tenantId === OWNER_TENANT_ID) return null;
  // A linked Google account can open a workspace under another address, which proves nothing about this one.
  if (!identity || tenants.tenantIdForEmail(identity) !== tenantId) return null;

  // The PIN goes last: while it is still set, a failure part way through is finished by the next sign-in.
  const grantIds = revokeTenantGrants(mcpStore, tenantId);
  for (const link of clientLinks?.openLinks(tenantId) || []) clientLinks.revoke({ tenantId, id: link.id });
  tenants.withRegistry((registry) => {
    const drop = (rows, matches) => {
      for (const [id, row] of Object.entries(rows || {})) if (matches(row)) delete rows[id];
    };
    drop(registry.team_members, (row) => row.tenant_id === tenantId);
    drop(registry.team_invites, (row) => row.tenant_id === tenantId);
    drop(registry.google_accounts, (row) => row.tenant_id === tenantId && !sameEmail(row.email, identity));
    // Sessions carry a fingerprint of the PIN, so clearing it also signs out every browser that used it.
    registry.tenants[tenantId].pin_hash = null;
  });
  return grantIds;
}
