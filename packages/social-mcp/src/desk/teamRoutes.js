/** Inviting, joining, and managing teammates, and moving between the workspaces one person can open. */
import { createHash } from "node:crypto";
import { mcpError } from "../errors.js";
import { revokeMemberGrants } from "../mcp/auth.js";
import { assertOwnerBrowserRequest } from "../ownerAuth.js";
import { messagePage, teamInvitePage } from "../pages.js";
import { currentPort } from "../home.js";
import { publicBase } from "../publicUrl.js";
import { assertIpLimit, assertWorkspaceLimit } from "../rateLimit.js";
import { inviteEmail, roleCan } from "../team.js";
import { clientBrandingOptional } from "../trial.js";
import { mailTransportLive } from "../userAuth.js";

const HTML = "text/html; charset=utf-8";
const HOUR_MS = 60 * 60 * 1000;
const PRIVATE = { "x-robots-tag": "noindex, nofollow" };

export function createTeamRoutes({ runtime, env, port, mailer, attachIdentitySession, readForm, sendText, securityHeaders, teamPage }) {
  const { team } = runtime;

  function redirect(res, location) {
    res.writeHead(303, { location, "cache-control": "no-store", ...securityHeaders });
    res.end();
  }

  function audit(session, action, fields) {
    const { store } = runtime.engineFor(session.id);
    store.appendAudit({ id: store.newId("aud"), at: new Date().toISOString(), action, ...fields, by: { role: "owner", ...(session.member_id ? { member_id: session.member_id } : {}) } });
  }

  async function sendInvite(req, session, body) {
    if (!mailTransportLive(env)) throw mcpError("mail_unavailable", "Invites go out by email, and email is not set up on this server yet. Nobody was invited.", 503);
    assertIpLimit(req, "team-invite", 30, HOUR_MS, env);
    assertWorkspaceLimit(session.id, "team-invite", 50, 24 * HOUR_MS);
    const issued = team.invite({ tenantId: session.id, email: body.email, role: body.role, invitedBy: session.member_id || "owner" });
    const url = `${publicBase(env, currentPort(port))}/team/join?token=${encodeURIComponent(issued.token)}`;
    const template = inviteEmail({ url, workspace: issued.workspace, role: issued.role, invitedBy: session.identity });
    let sent = false;
    try {
      const mailed = await mailer.send({
        to: issued.email,
        ...template,
        idempotencyKey: `team-invite:${createHash("sha256").update(issued.id).digest("hex").slice(0, 32)}`,
      });
      sent = mailed.ok !== false;
    } finally {
      // An invite nobody received would hold a seat for a week.
      if (!sent) team.cancelInvite({ tenantId: session.id, inviteId: issued.id });
    }
    if (!sent) throw mcpError("mail_failed", "The invite email could not be sent, so nobody was invited. Try again in a few minutes.", 503);
    audit(session, "team_invited", { detail: issued.role });
    return "invited";
  }

  const ACTIONS = {
    "/team/invite": sendInvite,
    "/team/invite/cancel": (_req, session, body) => {
      team.cancelInvite({ tenantId: session.id, inviteId: String(body.invite_id || "") });
      audit(session, "team_invite_canceled", {});
      return "canceled";
    },
    "/team/role": (_req, session, body) => {
      const member = team.setRole({ tenantId: session.id, memberId: String(body.member_id || ""), role: body.role });
      if (!roleCan(member.role, "connect_ai")) revokeMemberGrants(runtime.mcpStore(), member.id);
      audit(session, "team_role_changed", { detail: member.role, member_id: member.id });
      return "role";
    },
    "/team/remove": (_req, session, body) => {
      const member = team.removeMember({ tenantId: session.id, memberId: String(body.member_id || "") });
      revokeMemberGrants(runtime.mcpStore(), member.id);
      audit(session, "team_member_removed", { member_id: member.id });
      return "removed";
    },
    "/team/client-branding": (_req, session, body) => {
      if (!clientBrandingOptional(runtime.tenants.getTenant(session.id)?.plan)) {
        throw mcpError("plan_required", "Hiding PostPath branding on client pages is part of the Agency plan.", 403);
      }
      const hide = body.hide === "1";
      runtime.tenants.updateTenant(session.id, { hide_client_approval_branding: hide });
      audit(session, "client_branding_changed", { detail: hide ? "hidden" : "shown" });
      return "branding";
    },
  };

  async function manage(req, res, action) {
    const session = runtime.tenantFromRequest(req);
    if (!session) throw mcpError("owner_auth_required", "Sign in to your PostPath workspace first.", 401);
    if (!roleCan(session.role, "manage")) throw mcpError("role_forbidden", "Only the workspace owner can manage the team.", 403);
    assertOwnerBrowserRequest(req, { env, port: currentPort(port) });
    const body = await readForm(req);
    try {
      const done = await action(req, session, body);
      // Someone who just removed themselves or gave up the owner role can no longer open the Team page.
      redirect(res, roleCan(runtime.tenantFromRequest(req)?.role, "manage") ? `/?tab=team&done=${done}` : "/");
    } catch (error) {
      if (!error.statusCode) throw error;
      sendText(res, error.statusCode, teamPage(req, { error: error.message, teamDraft: { email: String(body.email || ""), role: String(body.role || "") } }), HTML);
    }
  }

  function invitePage(res, token) {
    sendText(res, 200, teamInvitePage({ token, invite: team.readInvite(token) }), HTML, PRIVATE);
  }

  function inviteProblem(res, error) {
    if (!error.statusCode || error.statusCode >= 500) throw error;
    const signIn = error.code === "already_member";
    sendText(
      res,
      error.statusCode,
      messagePage({
        title: "Team invite",
        heading: signIn ? "You are already on this team" : error.code === "seat_limit" ? "No open seat" : "This invite cannot be used",
        body: error.message,
        tone: "problem",
        actionHref: "/workspace",
        actionLabel: "Go to sign in",
      }),
      HTML,
      PRIVATE,
    );
  }

  /** Opening the link only shows the invite. Mail scanners open links too, and must not use it up. */
  async function handle(req, res, url) {
    if (url.pathname === "/team/join" && req.method === "GET") {
      try {
        assertIpLimit(req, "team-join", 60, 15 * 60 * 1000, env);
        invitePage(res, url.searchParams.get("token"));
      } catch (error) {
        inviteProblem(res, error);
      }
      return true;
    }
    if (url.pathname === "/team/join" && req.method === "POST") {
      assertOwnerBrowserRequest(req, { env, port: currentPort(port) });
      assertIpLimit(req, "team-accept", 20, 15 * 60 * 1000, env);
      const body = await readForm(req);
      try {
        const member = team.acceptInvite(body.token);
        // Holding the invite proves only this one membership. Anything else the person can open still needs a real sign-in.
        const signedInAs = runtime.tenantFromRequest(req)?.identity;
        attachIdentitySession(res, { tenantId: member.tenant_id, memberId: member.id, identity: signedInAs === member.email_normalized ? signedInAs : "" });
        redirect(res, "/");
      } catch (error) {
        inviteProblem(res, error);
      }
      return true;
    }
    if (url.pathname === "/workspace/switch" && req.method === "POST") {
      assertOwnerBrowserRequest(req, { env, port: currentPort(port) });
      const session = runtime.tenantFromRequest(req);
      if (!session?.identity) throw mcpError("owner_auth_required", "Sign in with Google or an email link to switch workspaces.", 401);
      const body = await readForm(req);
      const target = team.switchTo({ identity: session.identity, tenantId: String(body.tenant_id || "") });
      attachIdentitySession(res, { tenantId: target.tenant_id, memberId: target.member_id, identity: session.identity });
      redirect(res, "/");
      return true;
    }
    if (req.method === "POST" && Object.hasOwn(ACTIONS, url.pathname)) {
      await manage(req, res, ACTIONS[url.pathname]);
      return true;
    }
    return false;
  }

  return { handle };
}
