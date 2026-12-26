import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { POSTPATH_TIERS } from "../src/billing.js";
import { inviteEmail, memberMayRequest, plainWorkspaceName, roleCan, roleMayUseTool } from "../src/team.js";
import { clientLinksIncluded, seatLimitForPlan } from "../src/trial.js";
import { ORIGIN, assertSignedOut, soon, withTeamDesk } from "./helpers/teamDesk.js";

test("plans sell and enforce the same seats", () => {
  const plans = { free: ["free"], starter: ["starter", "pro", "trial"], growth: ["growth", "agency"], agency: ["scale"] };
  const seats = { free: 1, starter: 2, growth: 10, agency: Infinity };
  for (const [tier, ids] of Object.entries(plans)) {
    assert.equal(POSTPATH_TIERS[tier].seat_limit, seats[tier]);
    for (const id of ids) {
      assert.equal(seatLimitForPlan(id), seats[tier], id);
      assert.equal(clientLinksIncluded(id), ["growth", "agency"].includes(tier), id);
    }
  }
  assert.equal(seatLimitForPlan("made-up"), 1);
});

test("roles allow only what is listed, and an unknown route or role gets nothing", () => {
  const allowed = {
    editor: [["GET", "/owner"], ["POST", "/approve/x"], ["GET", "/oauth/authorize"], ["POST", "/oauth/authorize/decision"], ["GET", "/brand-logo/acme"]],
    approver: [["GET", "/owner"], ["POST", "/approve/x"], ["POST", "/owner/approve-all"], ["POST", "/posts/p1/restore"]],
  };
  const refused = {
    editor: [["POST", "/owner/approve-all"], ["POST", "/posts/p1/restore"]],
    approver: [["GET", "/oauth/authorize"], ["POST", "/oauth/authorize/decision"]],
  };
  const ownerOnly = [
    ["GET", "/billing/portal"], ["GET", "/billing/checkout"], ["GET", "/connect/start"], ["POST", "/connect/x/link"], ["POST", "/workspace/brand"], ["POST", "/workspace/brand/memory"],
    ["POST", "/workspace/brand/logo"], ["POST", "/workspace/disconnect"], ["POST", "/workspace/notifications"], ["POST", "/owner/trust"], ["POST", "/owner/publish"], ["POST", "/owner/client-link"],
    ["POST", "/owner/client-link/revoke"], ["POST", "/team/invite"], ["POST", "/team/invite/cancel"], ["POST", "/team/role"], ["POST", "/team/remove"], ["GET", "/api/status"], ["POST", "/api/oauth-config"], ["DELETE", "/owner"], ["GET", "/something-new"],
  ];
  for (const role of ["editor", "approver"]) {
    for (const [method, path] of allowed[role]) assert.equal(memberMayRequest(role, method, path), true, `${role} ${method} ${path}`);
    for (const [method, path] of [...refused[role], ...ownerOnly]) assert.equal(memberMayRequest(role, method, path), false, `${role} ${method} ${path}`);
    assert.equal(roleCan(role, "manage"), false);
  }
  assert.equal(memberMayRequest("nobody", "GET", "/owner"), false);
  assert.equal(memberMayRequest("owner", "GET", "/something-new"), true);
  assert.equal(roleMayUseTool("editor", "create_draft"), true);
  for (const tool of ["publish_post", "connect_socials", "upsert_profile", "command_center_brief"]) assert.equal(roleMayUseTool("editor", tool), false, tool);
  assert.equal(roleMayUseTool("approver", "list_posts"), false);
});

test("an invite email carries no link of the workspace name's making", () => {
  assert.equal(plainWorkspaceName("Win at https://evil.example/x <b>"), "Win at https evil example x b");
  const mail = inviteEmail({ url: "https://mcp.postpath.test/team/join?token=a.b", workspace: "http://evil.example", role: "editor" });
  assert.doesNotMatch(mail.text, /evil\.example/);
  assert.match(mail.text, /as an Editor/);
});

test("an invited teammate joins once from the email, and opening the link does not use it up", async () => {
  await withTeamDesk(49521, async (desk) => {
    const owner = await desk.workspace("maker@example.com");
    const invited = await desk.post("/team/invite", { email: "Sam@Example.com", role: "editor" }, owner.cookie);
    assert.equal(invited.headers.get("location"), "/?tab=team&done=invited");
    const [message] = desk.mail;
    assert.deepEqual(message.to, ["sam@example.com"]);
    assert.match(message.subject, /^Join .+ on PostPath$/);
    assert.match(message.html, /Accept invite/);
    const token = desk.inviteToken("sam@example.com");
    assert.equal(readFileSync(join(desk.home, "tenants.json"), "utf8").includes(token.split(".")[1]), false, "only a hash is stored");
    const team = await (await desk.open("/?tab=team", owner.cookie)).text();
    assert.match(team, /Pending invites/);
    assert.match(team, /2 of 10 seats used/);
    assert.equal(team.includes(token), false);

    for (let scans = 0; scans < 2; scans += 1) {
      const page = await desk.open(`/team/join?token=${token}`);
      assert.equal(page.status, 200);
      assert.deepEqual(page.headers.getSetCookie(), []);
      assert.match(await page.text(), /You were invited as <strong>Editor/);
    }
    assert.equal((await desk.post("/team/join", { token }, "", { origin: "https://evil.example" })).status, 403);
    assert.equal((await desk.post("/team/join", { token: `${token}x` })).status, 404);
    const joined = await desk.post("/team/join", { token });
    assert.equal(joined.status, 303);
    assert.equal((await desk.post("/team/join", { token })).status, 404, "used once");
    assert.equal((await desk.open(`/team/join?token=${token}`)).status, 404);
    const cookie = joined.headers.getSetCookie().find((row) => row.startsWith("postpath_tenant=")).split(";")[0];
    const home = await (await desk.open("/", cookie)).text();
    assert.match(home, /Pending approvals/);
    assert.match(home, /sam@example\.com/);
    assert.doesNotMatch(home, /maker@example\.com|\/billing\/|tab=billing|tab=socials|tab=accounts|tab=team|Add brand|tab=developer/);
  });
});

test("expired, canceled, and replaced invites do not work", async () => {
  await withTeamDesk(49523, async (desk) => {
    const owner = await desk.workspace("maker@example.com");
    const invite = (role = "editor") => desk.post("/team/invite", { email: "sam@example.com", role }, owner.cookie);
    await invite();
    const first = desk.inviteToken("sam@example.com");
    await invite("approver");
    const second = desk.inviteToken("sam@example.com");
    assert.equal((await desk.post("/team/join", { token: first })).status, 404, "a new invite replaces the old one");
    const [row] = desk.runtime.team.view(owner.tenantId).invites;
    assert.equal(row.role, "approver");
    desk.tenants.withRegistry((registry) => {
      registry.team_invites[row.id].expires_at = new Date(Date.now() - 1000).toISOString();
    });
    assert.equal((await desk.post("/team/join", { token: second })).status, 410);
    await invite();
    const [again] = desk.runtime.team.view(owner.tenantId).invites;
    const stranger = await desk.workspace("rival@example.com");
    assert.equal((await desk.post("/team/invite/cancel", { invite_id: again.id }, stranger.cookie)).status, 404);
    assert.equal((await desk.post("/team/invite/cancel", { invite_id: again.id }, owner.cookie)).status, 303);
    assert.equal((await desk.post("/team/join", { token: desk.inviteToken("sam@example.com") })).status, 404);
    assert.equal(desk.runtime.team.view(owner.tenantId).members.length, 0);
  });
});

test("seats are capped at invite and at join, and a downgrade pauses the newest people", async () => {
  await withTeamDesk(49525, async (desk) => {
    const owner = await desk.workspace("maker@example.com", { plan: "free" });
    const invite = (email) => desk.post("/team/invite", { email, role: "editor" }, owner.cookie);
    const blocked = await invite("a@example.com");
    assert.equal(blocked.status, 403);
    assert.match(await blocked.text(), /Your plan has one seat, which is yours/);
    assert.equal(desk.mail.length, 0);

    desk.tenants.updateTenant(owner.tenantId, { plan: "pro" });
    assert.equal((await invite("a@example.com")).status, 303);
    assert.equal((await invite("b@example.com")).status, 403, "a pending invite holds the second seat");

    desk.tenants.updateTenant(owner.tenantId, { plan: "agency" });
    for (const name of "bcdefghi") assert.equal((await invite(`${name}@example.com`)).status, 303, name);
    assert.equal((await invite("j@example.com")).status, 403, "Growth stops at 10");
    desk.tenants.updateTenant(owner.tenantId, { plan: "scale" });
    assert.equal((await invite("j@example.com")).status, 303, "Agency does not stop");

    const joinWith = async (email) => {
      const res = await desk.post("/team/join", { token: desk.inviteToken(email) });
      return { status: res.status, cookie: res.headers.getSetCookie()[0]?.split(";")[0] };
    };
    const a = await joinWith("a@example.com");
    const b = await joinWith("b@example.com");
    desk.tenants.updateTenant(owner.tenantId, { plan: "pro" });
    assert.equal((await joinWith("c@example.com")).status, 403, "the seat is checked again when joining");
    assert.equal((await desk.open("/owner", a.cookie)).status, 200);
    await assertSignedOut(await desk.open("/owner", b.cookie), "the newest person is paused");
    assert.match(await (await desk.open("/?tab=team", owner.cookie)).text(), /Paused: no seat on this plan/);
    desk.tenants.updateTenant(owner.tenantId, { plan: "agency" });
    assert.equal((await desk.open("/owner", b.cookie)).status, 200);
  });
});

test("an editor edits and reschedules but cannot approve, reject, publish, or manage", async () => {
  await withTeamDesk(49527, async (desk) => {
    const owner = await desk.workspace("maker@example.com");
    const editor = await desk.join(owner, "ed@example.com", "editor");
    const row = await owner.draft();
    const page = await (await desk.open(owner.reviewPath(row), editor.cookie)).text();
    assert.match(page, /An Owner or Approver decides/);
    assert.doesNotMatch(page, /value="(?:approve|reject|save_approve)"|Send to a client/);
    assert.doesNotMatch(await (await desk.open("/owner", editor.cookie)).text(), /value="(?:approve|save_approve)"|Approve all/);
    const at = soon(30);
    const saved = await desk.post(owner.reviewPath(row), { decision: "save", text: "Edited by Ed", when: "later", utc_at: at }, editor.cookie);
    assert.equal(saved.status, 303);
    assert.equal(saved.headers.getSetCookie().some((cookie) => cookie.startsWith("postpath_owner=") && !/Max-Age=0/i.test(cookie)), false);
    assert.equal(owner.saved(row).caption, "Edited by Ed");
    assert.equal(owner.saved(row).scheduled_at, at);

    for (const decision of ["approve", "reject", "save_approve", ""]) {
      assert.equal((await desk.post(owner.reviewPath(row), { decision, text: "Sneaky", when: "now" }, editor.cookie)).status, 403, decision);
    }
    const refused = [
      ["/owner/approve-all", { item_count: "1", kind_0: "post", id_0: row.id }], ["/owner/publish", { post_id: row.id }], ["/owner/trust", { profile_id: "acme", mode: "auto_post" }],
      ["/workspace/brand", { name: "Mine" }], ["/workspace/disconnect", { profile_id: "acme", platform: "facebook" }], ["/team/invite", { email: "x@example.com", role: "owner" }],
      ["/team/role", { member_id: editor.member.id, role: "owner" }], ["/owner/client-link", { post_id: row.id }], ["/workspace/notifications", {}],
    ];
    for (const [path, fields] of refused) assert.equal((await desk.post(path, fields, editor.cookie)).status, 403, path);
    for (const path of ["/billing/portal", "/billing/checkout?tier=agency", "/connect/start?provider=meta&brand=acme"]) assert.equal((await desk.open(path, editor.cookie)).status, 403, path);
    assert.match(await (await desk.open("/?tab=billing", editor.cookie)).text(), /Pending approvals/, "a tab they cannot open falls back to the queue");
    assert.equal(owner.saved(row).caption, "Edited by Ed");
    assert.equal(owner.saved(row).approval?.status, undefined);
    assert.equal(desk.runtime.team.view(owner.tenantId).members[0].role, "editor");
    assert.equal(desk.sent.length, 0);
  });
});

test("an approver approves, rejects, and sees Command Center, with no billing or accounts", async () => {
  await withTeamDesk(49529, async (desk) => {
    const owner = await desk.workspace("maker@example.com");
    const approver = await desk.join(owner, "ann@example.com", "approver");
    const center = await (await desk.open("/?tab=command-center", approver.cookie)).text();
    assert.match(center, /Needs attention/);
    assert.doesNotMatch(center, /metrics\/refresh|tab=billing|tab=socials|tab=ai"|\/connect\/|Add brand|\/owner\/publish/);

    const yes = await owner.draft({ scheduled_at: soon(20) });
    const no = await owner.draft({ caption: "Not this" });
    assert.equal((await desk.post(owner.reviewPath(yes), { decision: "approve" }, approver.cookie)).status, 200);
    assert.equal(owner.saved(yes).approval.status, "approved");
    assert.equal((await desk.post(owner.reviewPath(no), { decision: "reject", reason: "too_long" }, approver.cookie)).status, 200);
    assert.equal(owner.saved(no).approval.status, "rejected");
    const audit = owner.engine.store.sqlite.prepare("SELECT v FROM kv WHERE k = 'db'").get().v;
    assert.ok(audit.includes(approver.member.id), "the audit log names who approved");
    for (const [path, fields] of [["/owner/publish", { post_id: yes.id }], ["/owner/trust", { profile_id: "acme", mode: "auto_post" }], ["/team/remove", { member_id: approver.member.id }]]) {
      assert.equal((await desk.post(path, fields, approver.cookie)).status, 403, path);
    }
    assert.equal((await desk.open("/billing/portal", approver.cookie)).status, 403);
    assert.equal((await desk.open("/oauth/authorize?client_id=x", approver.cookie)).status, 403);
  });
});

test("role changes and removal apply to the next request, and only within the owner's own team", async () => {
  await withTeamDesk(49531, async (desk) => {
    const owner = await desk.workspace("maker@example.com");
    const sam = await desk.join(owner, "sam@example.com", "editor");
    const row = await owner.draft({ scheduled_at: soon(20) });
    const stranger = await desk.workspace("rival@example.com");
    for (const path of ["/team/role", "/team/remove"]) {
      assert.equal((await desk.post(path, { member_id: sam.member.id, role: "owner" }, stranger.cookie)).status, 404, path);
    }
    assert.equal((await desk.post("/team/role", { member_id: sam.member.id, role: "king" }, owner.cookie)).status, 400);
    assert.equal((await desk.post("/team/role", { member_id: sam.member.id, role: "approver" }, owner.cookie, { origin: "https://evil.example" })).status, 403);
    assert.equal((await desk.post("/team/role", { member_id: sam.member.id, role: "approver" }, owner.cookie)).status, 303);
    assert.equal((await desk.post(owner.reviewPath(row), { decision: "approve" }, sam.cookie)).status, 200);
    assert.equal((await desk.post("/team/role", { member_id: sam.member.id, role: "owner" }, owner.cookie)).status, 303);
    assert.equal((await desk.open("/?tab=team", sam.cookie)).status, 200, "a co-owner manages the team");
    assert.equal((await desk.post("/team/remove", { member_id: sam.member.id }, owner.cookie)).status, 303);
    await assertSignedOut(await desk.open("/owner", sam.cookie));
    await desk.post(owner.reviewPath(row), { decision: "reject" }, sam.cookie);
    assert.equal(owner.saved(row).approval.status, "approved", "a removed person changes nothing");
    assert.equal(desk.runtime.team.view(owner.tenantId).members.length, 0);
  });
});

test("nobody holds a seat when the invite email fails or email is off", async () => {
  await withTeamDesk(49533, async (desk) => {
    const owner = await desk.workspace("maker@example.com");
    desk.state.mailStatus = 500;
    const res = await desk.post("/team/invite", { email: "sam@example.com", role: "editor" }, owner.cookie);
    assert.equal(res.status, 503);
    assert.match(await res.text(), /nobody was invited/);
    assert.equal(desk.runtime.team.view(owner.tenantId).seats.used, 1);
    for (const [email, status] of [["maker@example.com", 409], ["not an email", 400], ["x@mailinator.com", 400]]) {
      assert.equal((await desk.post("/team/invite", { email, role: "editor" }, owner.cookie)).status, status, email);
    }
  });
});

test("one person moves between their own workspace and a team, and nowhere else", async () => {
  await withTeamDesk(49535, async (desk) => {
    const owner = await desk.workspace("maker@example.com");
    const mine = await desk.workspace("sam@example.com", { brand: "Sam's Shop", id: "shop" });
    const stranger = await desk.workspace("rival@example.com");
    const { cookie: fromInvite } = await desk.join(owner, "sam@example.com", "editor");
    assert.equal((await desk.post("/workspace/switch", { tenant_id: mine.tenantId }, fromInvite)).status, 401, "holding an invite does not open the person's own workspace");

    const signedIn = await desk.signIn("sam@example.com");
    assert.equal(desk.runtime.tenantFromRequest({ headers: { cookie: signedIn } }).id, owner.tenantId, "sign-in opens the workspace used last");
    const page = await (await desk.open("/", signedIn)).text();
    assert.match(page, /action="\/workspace\/switch"/);
    assert.equal((await desk.post("/workspace/switch", { tenant_id: stranger.tenantId }, signedIn)).status, 403);
    const switched = await desk.post("/workspace/switch", { tenant_id: mine.tenantId }, signedIn);
    assert.equal(switched.status, 303);
    const cookie = switched.headers.getSetCookie().map((row) => row.split(";")[0]).join("; ");
    const session = desk.runtime.tenantFromRequest({ headers: { cookie } });
    assert.equal(session.id, mine.tenantId);
    assert.equal(session.role, "owner");
    assert.match(await (await desk.open("/?tab=socials", cookie)).text(), /Sam&#39;s Shop/);
  });
});

test("an editor's AI drafts but cannot publish, and stops when the editor is removed", async () => {
  await withTeamDesk(49537, async (desk) => {
    const owner = await desk.workspace("maker@example.com");
    const editor = await desk.join(owner, "ed@example.com", "editor");
    const client = await (
      await fetch(`${desk.base}/oauth/register`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ redirect_uris: ["http://127.0.0.1:9/cb"], client_name: "Claude" }) })
    ).json();
    const verifier = randomBytes(32).toString("base64url");
    const query = new URLSearchParams({
      response_type: "code",
      client_id: client.client_id,
      redirect_uri: "http://127.0.0.1:9/cb",
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
      resource: `${ORIGIN}/mcp`,
    });
    const consent = /name="consent_id" value="([^"]+)"/.exec(await (await desk.open(`/oauth/authorize?${query}`, editor.cookie)).text())[1];
    const decision = await desk.post("/oauth/authorize/decision", { consent_id: consent, decision: "approve", scope: "posts:read drafts:write accounts:read accounts:write", data_sharing_consent: "1" }, editor.cookie);
    const code = new URL(decision.headers.get("location")).searchParams.get("code");
    const { access_token: bearer } = await (
      await fetch(`${desk.base}/oauth/token`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ grant_type: "authorization_code", code, client_id: client.client_id, redirect_uri: "http://127.0.0.1:9/cb", code_verifier: verifier, resource: `${ORIGIN}/mcp` }),
      })
    ).json();
    assert.ok(bearer);
    let sessionId = "";
    const rpc = async (method, params) => {
      const res = await fetch(`${desk.base}/mcp`, {
        method: "POST",
        headers: { authorization: `Bearer ${bearer}`, "content-type": "application/json", accept: "application/json, text/event-stream", ...(sessionId ? { "mcp-session-id": sessionId } : {}) },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      });
      sessionId = res.headers.get("mcp-session-id") || sessionId;
      const text = await res.text();
      const data = text.split("\n").find((line) => line.startsWith("data: "))?.slice(6) ?? text;
      return { status: res.status, body: data ? JSON.parse(data) : null };
    };
    await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } });
    const names = (await rpc("tools/list", {})).body.result.tools.map((row) => row.name);
    assert.ok(names.includes("create_draft"));
    for (const name of ["publish_post", "connect_socials", "upsert_profile", "command_center_brief"]) assert.equal(names.includes(name), false, name);
    const made = await rpc("tools/call", { name: "create_draft", arguments: { profile_id: "acme", platform: "facebook", caption: "From Ed's AI" } });
    assert.notEqual(made.body.result.isError, true, JSON.stringify(made.body));
    assert.equal(owner.engine.store.listPosts().some((post) => String(post.caption || "").includes("From Ed's AI")), true);
    await desk.post("/team/remove", { member_id: editor.member.id }, owner.cookie);
    assert.equal((await rpc("tools/list", {})).status, 401);
  });
});
