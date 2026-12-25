import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { authenticateBearer, createConsent, exchangeCode, issueCode, pkceS256, rotateRefresh } from "../src/mcp/auth.js";
import { memberMayRequest } from "../src/team.js";
import { cookieValue, createPinWorkspace, finishMagicSignIn, googleRoundTrip, googleTokenReply, serverOwnerCookie, sessionCookie } from "./helpers/selfServeDesk.js";
import { withTeamDesk } from "./helpers/teamDesk.js";

const VICTIM = "ada@example.com";
const PIN = "attacker-pin-1";
const RESOURCE = "https://mcp.postpath.test/mcp";
const FORM = { name: "Squat", pin: PIN, email: VICTIM };

async function withDesk(port, fn, options = {}) {
  let account = {};
  await withTeamDesk(port, async (desk) => {
    const google = async (sub, email, path = "/auth/google?next=/", cookie = "") => {
      account = { sub, email, name: "Ada" };
      return googleRoundTrip(desk.base, path, { cookie });
    };
    const emailLink = async (email) => {
      assert.equal((await desk.post("/auth/email", { email, next: "/" })).status, 200);
      return finishMagicSignIn(desk.base, /token=([^&\s]+)/.exec(desk.mail.at(-1).text)[1]);
    };
    const pinSignIn = (tenantId, pin = PIN) => desk.post("/workspace/session", { tenant_id: tenantId, pin, next: "/" });
    const opens = (cookie) => desk.runtime.tenantFromRequest({ headers: { cookie } })?.id || "";
    /** A workspace made with someone else's email while the route was still public. */
    const squat = async () => {
      const { id } = desk.tenants.createTenant({ ...FORM, email_normalized: VICTIM }).tenant;
      return { id, tenantId: id, cookie: sessionCookie(await pinSignIn(id)) };
    };
    /** An AI app connected by whoever is in the workspace, plus a sign-in it has not finished. */
    const connectAi = (tenantId) => {
      const store = desk.runtime.mcpStore();
      const verifier = randomBytes(32).toString("base64url");
      const redirect = "http://127.0.0.1:9/cb";
      const code = () =>
        issueCode(store, createConsent(store, { client_id: "c", client_name: "AI", redirect_uri: redirect, code_challenge: pkceS256(verifier), resource: RESOURCE, tenant_id: tenantId }), ["accounts:read"]);
      const finish = (value) => exchangeCode(store, { code: value, redirectUri: redirect, verifier, resource: RESOURCE });
      const tokens = finish(code());
      const pending = code();
      return { ...tokens, works: () => Boolean(authenticateBearer(store, tokens.access_token, RESOURCE)), refresh: () => rotateRefresh(store, { refreshToken: tokens.refresh_token }), finishPending: () => finish(pending) };
    };
    await fn({ ...desk, google, emailLink, pinSignIn, opens, squat, connectAi, count: () => desk.tenants.listTenants().length });
  }, { ...options, google: async (_url, opts) => googleTokenReply(opts, account) });
}

for (const signup of ["true", "false"]) {
  test(`nobody but the server owner can create a PIN workspace (public signup ${signup})`, async () => {
    await withDesk(signup === "true" ? 50201 : 50203, async (desk) => {
      const refused = async (status, cookie, headers, message) => {
        const before = desk.count();
        const res = await desk.post("/workspace/create", FORM, cookie, headers);
        assert.equal(res.status, status, message);
        assert.equal(cookieValue(res, "postpath_tenant"), "", message);
        assert.equal(desk.count(), before, message);
        assert.equal(desk.tenants.tenantIdForEmail(VICTIM), null, message);
      };
      await refused(401, "", {}, "signed out");
      await refused(401, "postpath_tenant=forged.cookie", {}, "forged session");
      await refused(401, "", { authorization: "Bearer owner-pin-checkout" }, "bearer header");
      const withPin = await desk.post("/workspace/create", { ...FORM, owner_pin: "owner-pin-checkout" });
      assert.equal(withPin.status, 401, "the PIN counts only through sign-in");

      const { tenant } = desk.tenants.createTenant({ name: "Other", pin: "other-pin-1", email: "other@example.com", email_normalized: "other@example.com" });
      await refused(403, sessionCookie(await desk.pinSignIn(tenant.id, "other-pin-1")), {}, "owner of an ordinary workspace");
      await refused(403, await serverOwnerCookie(desk.base), { origin: "https://evil.example" }, "another site using the owner's browser");
    }, { envExtra: { POSTPATH_ALLOW_PUBLIC_SIGNUP: signup } });
  });
}

test("teammates cannot reach workspace creation", () => {
  for (const role of ["editor", "approver"]) assert.equal(memberMayRequest(role, "POST", "/workspace/create"), false, role);
});

test("the server owner can still create a PIN workspace, stays in their own, and its PIN works", async () => {
  await withDesk(50205, async (desk) => {
    // More than the old public limit of three a day.
    for (let n = 1; n <= 4; n += 1) {
      const made = await createPinWorkspace(desk.base, { name: `Shop ${n}`, pin: "client-pin-1", email: `shop${n}@example.com` });
      assert.equal(made.status, 200);
      assert.equal(cookieValue(made, "postpath_tenant"), "", "the owner is not moved into the new workspace");
      const id = /Workspace id: <code>([^<]+)<\/code>/.exec(await made.text())[1];
      assert.equal(desk.opens(sessionCookie(await desk.pinSignIn(id, "client-pin-1"))), id);
    }
    assert.equal((await createPinWorkspace(desk.base, { name: "Short", pin: "short", email: "short@example.com" })).status, 400);
    assert.equal((await createPinWorkspace(desk.base, { name: "Again", pin: "client-pin-1", email: "shop1@example.com" })).status, 409);
  }, { envExtra: { POSTPATH_ALLOW_PUBLIC_SIGNUP: "false" } });
});

test("Google and email links still sign new people up, without a PIN", async () => {
  await withDesk(50207, async (desk) => {
    const viaGoogle = desk.opens(sessionCookie(await desk.google("sub-ada", VICTIM)));
    const viaEmail = desk.opens(sessionCookie(await desk.emailLink("bo@example.com")));
    assert.equal(desk.count(), 3);
    for (const id of [viaGoogle, viaEmail]) {
      assert.equal(desk.tenants.getTenant(id).pin_hash, null);
      assert.equal((await desk.pinSignIn(id, "")).status, 401);
    }
    assert.equal(desk.opens(sessionCookie(await desk.emailLink(VICTIM))), viaGoogle, "both ways open the same workspace");
  });
});

test("an email link ends every way back in that the PIN holder had", async () => {
  await withDesk(50209, async (desk) => {
    const shop = await desk.squat();
    desk.tenants.updateTenant(shop.id, { plan: "agency", max_brands: 15, subscription_status: "active" });
    const engine = desk.runtime.engineFor(shop.id);
    await engine.upsertProfile({ id: "acme", name: "Acme" });
    engine.store.saveConnection({ profile_id: "acme", platform: "facebook", account_label: "Page", page_id: "page1" }, { page_access_token: "token" });
    const { post } = await engine.createDraft({ profile_id: "acme", platform: "facebook", caption: "Hello" });
    const review = await (await desk.open(new URL(engine.approvalFields(engine.store.getPost(post.id)).approval_url).pathname, shop.cookie)).text();
    const linked = await desk.post("/owner/client-link", { post_id: post.id, version: /name="version" value="([^"]+)"/.exec(review)[1], days: "7", client_name: "" }, shop.cookie);
    const clientPath = /\/client-approve\/[\w-]{59}/.exec(await linked.text())[0];
    assert.match(await (await desk.open(clientPath)).text(), /Hello/);

    const mate = await desk.join(shop, "mate@evil.example", "owner");
    await desk.post("/team/invite", { email: "later@evil.example", role: "owner" }, shop.cookie);
    const lateInvite = desk.inviteToken("later@evil.example");
    assert.equal((await desk.google("sub-evil", "evil@evil.example", "/auth/google/link", shop.cookie)).headers.get("location"), "/?tab=settings&done=google_linked");
    const ai = desk.connectAi(shop.id);
    const ownerAi = desk.connectAi("owner");
    assert.equal(ai.works(), true);

    const signedIn = await desk.emailLink(VICTIM);
    assert.equal(signedIn.status, 303);
    const cookie = sessionCookie(signedIn);
    assert.equal(desk.opens(cookie), shop.id);
    assert.equal((await desk.open("/owner", cookie)).status, 200);

    assert.equal((await desk.pinSignIn(shop.id)).status, 401, "PIN");
    assert.equal(desk.opens(shop.cookie), "", "PIN session already open");
    assert.equal(desk.opens(sessionCookie(await desk.google("sub-evil", "evil@evil.example"))) === shop.id, false, "linked Google account");
    assert.equal(desk.opens(mate.cookie), "", "teammate");
    assert.equal((await desk.post("/team/join", { token: lateInvite })).status, 404, "unused invite");
    assert.equal(ai.works(), false, "AI token");
    assert.throws(ai.refresh, /invalid or expired/);
    assert.throws(ai.finishPending, /invalid or expired/);
    assert.doesNotMatch(await (await desk.open(clientPath)).text(), /Hello/, "client link");

    assert.equal(ownerAi.works(), true, "other workspaces are untouched");
    assert.ok(engine.store.getProfile("acme"), "brands stay");
    assert.ok(engine.store.getPost(post.id), "posts stay");
    assert.equal(desk.opens(sessionCookie(await desk.google("sub-ada", VICTIM))), shop.id, "Google opens it once the address is proven");
    assert.equal(desk.opens(sessionCookie(await desk.emailLink(VICTIM))), shop.id);
  });
});

test("Google alone does not open a workspace that still has a PIN", async () => {
  await withDesk(50211, async (desk) => {
    const shop = await desk.squat();
    const refused = await desk.google("sub-ada", VICTIM);
    assert.equal(refused.status, 409);
    assert.equal(cookieValue(refused, "postpath_tenant"), "");
    assert.equal(desk.opens(shop.cookie), shop.id, "nothing changed for the PIN holder");
  });
});

test("a PIN holder keeps the PIN when signing in with a linked Google account under another address", async () => {
  await withDesk(50213, async (desk) => {
    const shop = await desk.squat();
    await desk.google("sub-other", "other@gmail.com", "/auth/google/link", shop.cookie);
    assert.equal(desk.opens(sessionCookie(await desk.google("sub-other", "other@gmail.com"))), shop.id);
    assert.equal(desk.opens(sessionCookie(await desk.pinSignIn(shop.id))), shop.id);
  });
});

test("an owner who linked Google with the workspace's own address keeps that link", async () => {
  await withDesk(50215, async (desk) => {
    const shop = await desk.squat();
    await desk.google("sub-ada", VICTIM, "/auth/google/link", shop.cookie);
    assert.equal(desk.opens(sessionCookie(await desk.google("sub-ada", VICTIM))), shop.id);
    assert.equal((await desk.pinSignIn(shop.id)).status, 401, "Google proved the address too");
    assert.equal(desk.runtime.googleAccounts.linkFor({ tenantId: shop.id }).subject, "sub-ada");
  });
});

test("switching to a PIN workspace from a team closes the PIN too", async () => {
  await withDesk(50217, async (desk) => {
    const shop = await desk.squat();
    desk.tenants.updateTenant("owner", { plan: "scale" });
    const { token } = desk.runtime.team.invite({ tenantId: "owner", email: VICTIM, role: "editor" });
    desk.runtime.team.acceptInvite(token);
    const landed = sessionCookie(await desk.google("sub-ada", VICTIM));
    assert.equal(desk.opens(landed), "owner", "signs in to the team");
    assert.equal(desk.opens(shop.cookie), shop.id);

    const switched = await desk.post("/workspace/switch", { tenant_id: shop.id }, landed);
    assert.equal(switched.status, 303);
    assert.equal(desk.opens(sessionCookie(switched)), shop.id);
    assert.equal((await desk.pinSignIn(shop.id)).status, 401);
    assert.equal(desk.opens(shop.cookie), "");
  });
});
