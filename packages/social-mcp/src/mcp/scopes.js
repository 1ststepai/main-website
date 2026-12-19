import { mcpError } from "../errors.js";

export const PUBLISH_SCOPES = ["drafts:write", "queue:approve"];

export function tokenScopes(auth) {
  return Array.isArray(auth?.scopes) ? auth.scopes : [];
}

export function tokenHasScope(auth, needed) {
  if (!auth) return true;
  const scopes = tokenScopes(auth);
  if (scopes.includes("owner")) return true;
  const want = Array.isArray(needed) ? needed : [needed];
  return want.some((scope) => scopes.includes(scope));
}

export function assertTokenScope(auth, needed) {
  if (tokenHasScope(auth, needed)) return;
  const label = Array.isArray(needed) ? needed.join(" or ") : needed;
  throw mcpError(
    "insufficient_scope",
    `This call needs the ${label} scope. A standard PostPath connection with drafts:write can publish after the owner turns Auto-post on, or after the owner approves a Review draft.`,
    403,
  );
}
