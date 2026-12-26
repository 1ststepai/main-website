/**
 * People in a workspace: who they are, what each role may do, and how many the plan allows.
 *
 * The workspace owner is not stored here. Whoever holds the workspace's own email or PIN is the primary
 * owner, and nobody can remove them. Everyone else is a member row, read again on every request, so a
 * removed teammate or a changed role takes effect immediately.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { mcpError } from "./errors.js";
import { normalizeEmail } from "./rateLimit.js";
import { seatLimitForPlan } from "./trial.js";
import { resolveWorkspaceForEmail } from "./userAuth.js";

export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const TEAM_ROLES = Object.freeze(["owner", "editor", "approver"]);
export const ROLE_COPY = Object.freeze({
  owner: { label: "Owner", detail: "Everything, including billing, brands, accounts, and the team." },
  editor: { label: "Editor", detail: "Writes, edits, and reschedules drafts, and can connect an AI. Cannot approve or publish." },
  approver: { label: "Approver", detail: "Reviews, edits, approves, and rejects drafts, and sees Command Center. Cannot change billing, brands, or accounts." },
});

const PERMISSIONS = Object.freeze({
  editor: new Set(["view", "edit", "connect_ai"]),
  approver: new Set(["view", "edit", "approve", "command_center"]),
});

/** "manage" is never granted to a member role: it covers billing, brands, accounts, and the team. */
export function roleCan(role, permission) {
  return role === "owner" || Boolean(PERMISSIONS[role]?.has(permission));
}

export function roleLabel(role) {
  return ROLE_COPY[role]?.label || "Member";
}

/**
 * The whole list of requests a member who is not an owner can make. A route that is missing here is refused,
 * so a new route stays owner-only until someone decides otherwise.
 */
const MEMBER_ROUTES = [
  ["GET", /^\/(?:workspace|guide|start|owner|owner\/session|robots\.txt|sandbox|legacy|workspace\/pin|workspace\.js|favicon\.ico|favicon\.svg|apple-touch-icon\.png|\.well-known\/.*)?$/, "view"],
  ["GET", /^\/workspace\/compose$/, "edit"],
  ["GET", /^\/workspace\/live$/, "edit"],
  ["GET", /^\/api\/live\/.+$/, "edit"],
  ["POST", /^\/api\/live\/.+$/, "edit"],
  ["DELETE", /^\/api\/live\/.+$/, "edit"],
  ["POST", /^\/workspace\/compose$/, "edit"],
  ["POST", /^\/workspace\/compose\/suggest$/, "edit"],
  ["POST", /^\/workspace\/compose\/score$/, "edit"],
  ["GET", /^\/workspace\/compose\/playlists$/, "edit"],
  ["GET", /^\/workspace\/compose\/evergreen$/, "edit"],
  ["POST", /^\/workspace\/compose\/evergreen$/, "edit"],
  ["POST", /^\/workspace\/compose\/fill-evergreen$/, "edit"],
  ["GET", /^\/workspace\/compose\/sample-csv$/, "edit"],
  ["POST", /^\/api\/compose\/import-csv$/, "edit"],
  ["POST", /^\/workspace\/compose\/import-csv$/, "edit"],
  ["GET", /^\/api\/ai\/credits$/, "view"],
  ["POST", /^\/api\/ai\/generate-copy$/, "edit"],
  ["POST", /^\/api\/ai\/generate-image$/, "edit"],
  ["POST", /^\/workspace\/media\/upload-url$/, "edit"],
  ["GET", /^\/(?:assets|brand-logo|media\/assets|media\/preview|auth)\/.+$/, "view"],
  ["GET", /^\/(?:approve|owner\/review)\/[^/]+$/, "view"],
  ["GET", /^\/owner\/approve-link$/, "view"],
  ["POST", /^\/approve\/[^/]+$/, "edit"],
  ["POST", /^\/owner\/posts\/send-back$/, "approve"],
  ["POST", /^\/owner\/approve-all$/, "approve"],
  ["POST", /^\/workspace\/queue\/respace$/, "approve"],
  ["POST", /^\/posts\/[^/]+\/restore$/, "approve"],
  ["POST", /^\/(?:workspace\/switch|workspace\/logout|owner\/logout|workspace\/session|sandbox|auth\/email|auth\/email\/callback)$/, "view"],
  ["GET", /^\/team\/join$/, "view"],
  ["POST", /^\/team\/join$/, "view"],
  ["GET", /^\/oauth\/authorize$/, "connect_ai"],
  ["POST", /^\/oauth\/authorize\/decision$/, "connect_ai"],
];

/** Requests that prove themselves with something other than the browser session, so its role says nothing about them. */
const SESSION_FREE_ROUTES = /^\/(?:mcp|oauth\/(?:token|register|revoke)|billing\/webhook|media\/upload\/.+|client-approve\/.+)$/;

export function memberMayRequest(role, method, pathname) {
  if (role === "owner" || SESSION_FREE_ROUTES.test(pathname)) return true;
  const verb = method === "HEAD" ? "GET" : method;
  const row = MEMBER_ROUTES.find(([allowed, pattern]) => allowed === verb && pattern.test(pathname));
  return Boolean(row && roleCan(role, row[2]));
}

const EDITOR_TOOLS = new Set([
  "status",
  "list_accounts",
  "upload_media",
  "stage_media",
  "create_upload_url",
  "import_media",
  "create_draft",
  "update_draft",
  "score_draft",
  "request_approval",
  "schedule_post",
  "list_posts",
  "get_post_status",
  "get_posting_permissions",
  "refresh_metrics",
  "get_cadence_status",
  "get_weekly_goals",
  "get_brand_cadence",
  "respace_queue",
  "get_ai_credits",
  "generate_post_copy",
  "generate_post_image",
  "save_evergreen",
  "list_evergreen",
  "recycle_evergreen",
  "list_live_destinations",
  "get_live_broadcast_status",
  "create_live_broadcast_clips",
]);

/** An AI acts as the person who connected it, so it cannot do more than they can. */
export function roleMayUseTool(role, tool) {
  return role === "owner" || (role === "editor" && EDITOR_TOOLS.has(tool));
}

export function assertToolRole(role, tool) {
  if (roleMayUseTool(role, tool)) return;
  throw mcpError("role_forbidden", `This AI was connected by an ${roleLabel(role)}, who cannot do that in this workspace. Ask the workspace owner.`, 403);
}

function hashSecret(key, id, secret) {
  return createHmac("sha256", key).update(`team-invite:${id}:${secret}`).digest("hex");
}

function sameHash(left, right) {
  const a = Buffer.from(String(left));
  const b = Buffer.from(String(right));
  return a.length === b.length && timingSafeEqual(a, b);
}

function assertRole(role) {
  if (!TEAM_ROLES.includes(role)) throw mcpError("invalid_role", "Choose Owner, Editor, or Approver.", 400);
  return role;
}

const byAge = (a, b) => String(a.created_at).localeCompare(String(b.created_at)) || String(a.id).localeCompare(String(b.id));

export function createTeamStore({ tenants, key, env = process.env, now = () => Date.now() }) {
  const stamp = () => new Date(now()).toISOString();

  function requireTenant(tenantId) {
    const tenant = tenants.getTenant(tenantId);
    if (!tenant) throw mcpError("unknown_tenant", "Unknown workspace.", 404);
    return tenant;
  }

  function seatLimit(tenant) {
    return tenant.sandbox ? 1 : seatLimitForPlan(tenant.plan);
  }

  function memberRows(registry, tenantId) {
    return Object.values(registry.team_members || {})
      .filter((row) => row.tenant_id === tenantId)
      .sort(byAge);
  }

  function inviteRows(registry, tenantId) {
    return Object.values(registry.team_invites || {})
      .filter((row) => row.tenant_id === tenantId && Date.parse(row.expires_at) > now())
      .sort(byAge);
  }

  /** After a downgrade the longest-standing members keep their seats. The rest are paused, not deleted. */
  function membersWithSeats(registry, tenant) {
    const open = seatLimit(tenant) - 1;
    return memberRows(registry, tenant.id).map((row, index) => ({ ...row, paused: index >= open }));
  }

  /** The member if they can use the workspace right now, or null if they were removed or have no seat. */
  function activeMember(tenantId, memberId) {
    const tenant = tenants.getTenant(tenantId);
    if (!tenant || !memberId) return null;
    const member = membersWithSeats(tenants.readRegistry(), tenant).find((row) => row.id === memberId);
    return member && !member.paused ? member : null;
  }

  function ownsWorkspace(tenant, emailNormalized) {
    return tenants.tenantIdForEmail(emailNormalized) === tenant.id || tenant.email_normalized === emailNormalized;
  }

  function view(tenantId) {
    const tenant = requireTenant(tenantId);
    const registry = tenants.readRegistry();
    const members = membersWithSeats(registry, tenant).map(({ id, email, role, paused, created_at }) => ({ id, email, role, paused, created_at }));
    const invites = inviteRows(registry, tenantId).map(({ id, email, role, expires_at }) => ({ id, email, role, expires_at }));
    return { owner_email: tenant.email || "", members, invites, seats: { used: 1 + members.length + invites.length, limit: seatLimit(tenant) } };
  }

  function assertSeatOpen(tenant, registry, { ignoreInviteId = "" } = {}) {
    const limit = seatLimit(tenant);
    const invites = inviteRows(registry, tenant.id).filter((row) => row.id !== ignoreInviteId);
    if (1 + memberRows(registry, tenant.id).length + invites.length < limit) return;
    throw mcpError(
      "seat_limit",
      limit === 1
        ? "Your plan has one seat, which is yours. Upgrade in Billing to invite a teammate."
        : `All ${limit} seats on your plan are taken. Remove someone, cancel an invite, or upgrade in Billing.`,
      403,
    );
  }

  /** Returns the one-time token. It is only ever put in the email, and only its hash is kept. */
  function invite({ tenantId, email, role, invitedBy = "" }) {
    const tenant = requireTenant(tenantId);
    assertRole(role);
    if (tenant.sandbox) throw mcpError("sandbox_team", "The reviewer sandbox cannot invite people.", 403);
    let parsed;
    try {
      parsed = normalizeEmail(email);
    } catch (error) {
      if (error.code !== "disposable_email") throw error;
      throw mcpError("disposable_email", "Disposable email addresses cannot be invited.", 400);
    }
    if (ownsWorkspace(tenant, parsed.normalized)) throw mcpError("already_member", "That email already owns this workspace.", 409);
    const id = randomBytes(12).toString("hex");
    const secret = randomBytes(32).toString("base64url");
    return tenants.withRegistry((registry) => {
      if (memberRows(registry, tenantId).some((row) => row.email_normalized === parsed.normalized)) {
        throw mcpError("already_member", "That person is already on your team.", 409);
      }
      const earlier = inviteRows(registry, tenantId).find((row) => row.email_normalized === parsed.normalized);
      assertSeatOpen(tenant, registry, { ignoreInviteId: earlier?.id });
      registry.team_invites ||= {};
      for (const row of Object.values(registry.team_invites)) {
        if (row.id === earlier?.id || Date.parse(row.expires_at) <= now()) delete registry.team_invites[row.id];
      }
      registry.team_invites[id] = {
        id,
        tenant_id: tenantId,
        email: parsed.email,
        email_normalized: parsed.normalized,
        role,
        hash: hashSecret(key, id, secret),
        invited_by: invitedBy || null,
        created_at: stamp(),
        expires_at: new Date(now() + INVITE_TTL_MS).toISOString(),
      };
      return { id, token: `${id}.${secret}`, email: parsed.email, role, expires_at: registry.team_invites[id].expires_at, workspace: tenant.name };
    });
  }

  function findInvite(registry, token) {
    const [id = "", secret = "", extra] = String(token || "").split(".");
    const row = Object.hasOwn(registry.team_invites || {}, id) ? registry.team_invites[id] : null;
    const matches = sameHash(hashSecret(key, id, secret), row?.hash || hashSecret(key, "none", "none"));
    if (!row || !matches || extra !== undefined) {
      throw mcpError("invalid_invite", "This invite is not valid. It may have been used, replaced, or canceled. Ask for a new one.", 404);
    }
    if (Date.parse(row.expires_at) <= now()) {
      throw mcpError("expired_invite", "This invite has expired. Ask the workspace owner to send a new one.", 410);
    }
    return row;
  }

  function readInvite(token) {
    const row = findInvite(tenants.readRegistry(), token);
    return { email: row.email, email_normalized: row.email_normalized, role: row.role, workspace: requireTenant(row.tenant_id).name };
  }

  function acceptInvite(token) {
    const { tenant_id: tenantId } = findInvite(tenants.readRegistry(), token);
    const tenant = requireTenant(tenantId);
    return tenants.withRegistry((registry) => {
      const row = findInvite(registry, token);
      if (memberRows(registry, tenantId).some((member) => member.email_normalized === row.email_normalized)) {
        throw mcpError("already_member", "You are already on this team. Sign in to open it.", 409);
      }
      if (1 + memberRows(registry, tenantId).length >= seatLimit(tenant)) {
        throw mcpError("seat_limit", "This workspace has no open seat right now. Ask its owner to free one or upgrade, then open this link again.", 403);
      }
      const member = {
        id: `mem-${randomBytes(9).toString("hex")}`,
        tenant_id: tenantId,
        email: row.email,
        email_normalized: row.email_normalized,
        role: row.role,
        invited_by: row.invited_by,
        created_at: stamp(),
      };
      registry.team_members ||= {};
      registry.team_members[member.id] = member;
      delete registry.team_invites[row.id];
      rememberWorkspace(registry, member.email_normalized, tenantId);
      return member;
    });
  }

  function cancelInvite({ tenantId, inviteId }) {
    tenants.withRegistry((registry) => {
      if (registry.team_invites?.[inviteId]?.tenant_id !== tenantId) throw mcpError("not_found", "That invite is already gone.", 404);
      delete registry.team_invites[inviteId];
    });
  }

  function changeMember({ tenantId, memberId }, change) {
    return tenants.withRegistry((registry) => {
      const member = Object.hasOwn(registry.team_members || {}, memberId) ? registry.team_members[memberId] : null;
      if (member?.tenant_id !== tenantId) throw mcpError("not_found", "That person is no longer on your team.", 404);
      return change(registry, member);
    });
  }

  function setRole({ tenantId, memberId, role }) {
    assertRole(role);
    return changeMember({ tenantId, memberId }, (_registry, member) => {
      member.role = role;
      return { ...member };
    });
  }

  function removeMember({ tenantId, memberId }) {
    return changeMember({ tenantId, memberId }, (registry, member) => {
      delete registry.team_members[memberId];
      if (registry.last_workspace?.[member.email_normalized] === tenantId) delete registry.last_workspace[member.email_normalized];
      return member;
    });
  }

  function rememberWorkspace(registry, identity, tenantId) {
    registry.last_workspace ||= {};
    registry.last_workspace[identity] = tenantId;
  }

  function memberships(identity) {
    const registry = tenants.readRegistry();
    return Object.values(registry.team_members || {})
      .filter((row) => row.email_normalized === identity)
      .sort(byAge)
      .filter((row) => activeMember(row.tenant_id, row.id));
  }

  /** Every workspace a proven email address can open: their own, then the teams they are on. */
  function workspacesFor(identity) {
    if (!identity) return [];
    const ownId = tenants.tenantIdForEmail(identity);
    const own = ownId ? tenants.getTenant(ownId) : null;
    return [
      ...(own ? [{ tenant_id: own.id, member_id: "", name: own.name, role: "owner" }] : []),
      ...memberships(identity)
        .filter((row) => row.tenant_id !== ownId)
        .map((row) => ({ tenant_id: row.tenant_id, member_id: row.id, name: tenants.getTenant(row.tenant_id).name, role: row.role })),
    ];
  }

  function switchTo({ identity, tenantId }) {
    const target = workspacesFor(identity).find((row) => row.tenant_id === tenantId);
    if (!target) throw mcpError("forbidden", "You do not have access to that workspace.", 403);
    tenants.withRegistry((registry) => rememberWorkspace(registry, identity, tenantId));
    return target;
  }

  /** Which workspace opens after Google or an email link proved the address. */
  function resolveSignIn({ email, name, next = "" }) {
    const identity = normalizeEmail(email).normalized;
    const ownWorkspace = () => ({ tenantId: resolveWorkspaceForEmail({ tenants, env, email, name }).id, memberId: "", identity });
    const teams = memberships(identity);
    // Someone who came to buy a plan needs a workspace they can pay for, not one they were invited to.
    if (!teams.length || String(next).startsWith("/billing/")) return ownWorkspace();
    // Also binds the server owner's email, which may not be on their workspace yet.
    const own = tenants.tenantIdForEmail(identity) || isServerOwner(identity) ? ownWorkspace() : null;
    const last = tenants.readRegistry().last_workspace?.[identity];
    const team = teams.find((row) => row.tenant_id === last) || (own ? null : teams[0]);
    return team ? { tenantId: team.tenant_id, memberId: team.id, identity } : own;
  }

  function isServerOwner(identity) {
    try {
      return normalizeEmail(env.POSTPATH_OWNER_EMAIL).normalized === identity;
    } catch {
      return false;
    }
  }

  return { view, invite, readInvite, acceptInvite, cancelInvite, setRole, removeMember, activeMember, workspacesFor, switchTo, resolveSignIn };
}

/** A workspace name is typed by its owner, so it goes into an invite email without anything that reads as a link. */
export function plainWorkspaceName(name) {
  return (
    String(name || "")
      .replace(/[^\p{L}\p{N} &'’-]+/gu, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 60) || "a PostPath workspace"
  );
}

export function inviteEmail({ url, workspace, role, invitedBy }) {
  const name = plainWorkspaceName(workspace);
  return {
    subject: `Join ${name} on PostPath`,
    cta: { label: "Accept invite", url },
    text: [
      `${invitedBy || "The workspace owner"} invited you to ${name} on PostPath as ${role === "owner" ? "an Owner" : role === "editor" ? "an Editor" : "an Approver"}.`,
      "",
      ROLE_COPY[role].detail,
      "",
      url,
      "",
      "This invite expires in 7 days and can be used once.",
      "If you were not expecting it, you can ignore this email.",
      "",
      "— PostPath by 1stStep.ai",
    ].join("\n"),
  };
}
