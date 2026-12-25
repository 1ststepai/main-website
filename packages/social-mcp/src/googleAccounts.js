/**
 * Which Google account opens which workspace, keyed by Google's permanent account id (`sub`).
 *
 * A row holds one of two things. `identity` is set when Google proved an email PostPath already knew, or a new one:
 * it stands for that person, so teams, switching, and removals keep working as they do for an email link.
 * `tenant_id` is set when someone signed in and linked the account themselves in Settings: it opens that one
 * workspace, whatever the Google account's email is.
 */
import { mcpError } from "./errors.js";
import { normalizeEmail } from "./rateLimit.js";
import { OWNER_TENANT_ID } from "./tenants.js";

export function createGoogleAccounts({ tenants, team, now = () => Date.now() }) {
  const rows = () => tenants.readRegistry().google_accounts || {};
  const rowFor = (subject) => (Object.hasOwn(rows(), subject) ? rows()[subject] : null);

  function save(subject, fields) {
    tenants.withRegistry((registry) => {
      registry.google_accounts ||= {};
      registry.google_accounts[subject] = { ...fields, linked_at: new Date(now()).toISOString() };
    });
  }

  function requireSubject(subject) {
    if (!subject) throw mcpError("google_login_failed", "Google did not say which account this is. Try again.", 401);
  }

  /** False once the workspace is gone, or the teammate was removed or has no seat. */
  function stillOpens(row) {
    if (!row) return false;
    if (!row.tenant_id) return team.workspacesFor(row.identity).length > 0;
    return Boolean(tenants.getTenant(row.tenant_id) && (!row.member_id || team.activeMember(row.tenant_id, row.member_id)));
  }

  /** The Google account that signs in this person in this workspace. */
  function linkFor({ tenantId, memberId = "" }) {
    const all = Object.entries(rows()).map(([subject, row]) => ({ subject, ...row }));
    const linked = all.find((row) => row.tenant_id === tenantId && (row.member_id || "") === memberId);
    if (linked) return linked;
    const member = memberId ? team.activeMember(tenantId, memberId) : null;
    return all.find((row) => row.identity && (memberId ? row.identity === member?.email_normalized : tenants.tenantIdForEmail(row.identity) === tenantId)) || null;
  }

  /** Anyone can type any email when making a PIN workspace, so its email alone never lets a Google account in. */
  function emailIsUnproven({ tenantId, memberId }) {
    return !memberId && tenantId !== OWNER_TENANT_ID && Boolean(tenants.getTenant(tenantId)?.pin_hash);
  }

  function resolvePerson(fields) {
    const target = team.resolveSignIn(fields);
    if (emailIsUnproven(target)) {
      throw mcpError(
        "google_link_needed",
        "This email is on a workspace that uses a PIN. Sign in with an email link or your PIN, then link Google in Settings.",
        409,
      );
    }
    return target;
  }

  /** Call only with an email Google says is verified. */
  function signIn({ subject, email, name, next = "" }) {
    requireSubject(subject);
    const identity = normalizeEmail(email).normalized;
    const row = rowFor(subject);
    if (stillOpens(row)) {
      const target = row.tenant_id
        ? { tenantId: row.tenant_id, memberId: row.member_id || "", identity }
        : resolvePerson({ email: row.identity === identity ? email : row.identity, name, next });
      if (row.email !== email) tenants.withRegistry((registry) => { registry.google_accounts[subject].email = email; });
      return target;
    }
    const target = resolvePerson({ email, name, next });
    const other = linkFor(target);
    if (other && other.subject !== subject) {
      throw mcpError(
        "google_account_mismatch",
        "This workspace is linked to a different Google account. Use that one, or sign in with an email link and change it in Settings.",
        409,
      );
    }
    save(subject, { identity, email });
    return target;
  }

  /** Called for someone already signed in who chose this Google account from Settings. */
  function link({ tenantId, memberId = "", subject, email }) {
    requireSubject(subject);
    const tenant = tenants.getTenant(tenantId);
    if (!tenant) throw mcpError("unknown_tenant", "Unknown workspace.", 404);
    if (tenant.sandbox) throw mcpError("sandbox_google", "The reviewer sandbox cannot link a Google account.", 403);
    const current = linkFor({ tenantId, memberId });
    if (current?.subject === subject) return;
    if (current) throw mcpError("google_already_linked", "Unlink the current Google account first, then link the new one.", 409);
    if (stillOpens(rowFor(subject))) {
      throw mcpError("google_account_in_use", "That Google account already opens another PostPath workspace. Unlink it in that workspace's Settings first.", 409);
    }
    save(subject, { tenant_id: tenantId, ...(memberId ? { member_id: memberId } : {}), email });
  }

  function unlink({ tenantId, memberId = "" }) {
    const current = linkFor({ tenantId, memberId });
    if (!current) return false;
    tenants.withRegistry((registry) => {
      delete registry.google_accounts[current.subject];
    });
    return true;
  }

  return { signIn, link, unlink, linkFor };
}
