import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { workspaceSignInPage } from "../src/pages.js";
import { GOOGLE_LOGIN_SCOPES, exchangeGoogleLogin, googleLoginConfigured } from "../src/userAuth.js";
import { cookieValue, createPinWorkspace, finishMagicSignIn, googleLoginFetch, googleRoundTrip, googleTokenReply, sessionCookie } from "./helpers/selfServeDesk.js";
import { assertSignedOut, withTeamDesk } from "./helpers/teamDesk.js";

const REDIRECT = "https://mcp.postpath.test/auth/google/callback";
const PIN = "long-enough-pin";
const personalTenants = (desk) => desk.tenants.listTenants().length;

/** Sign-in with the Google account set by `google`, which can differ from the usual one for that email. */
async function withGoogle(port, fn, options = {}) {
  let account = {};
  const exchanges = [];
  const answer = async (_url, opts) => {
    exchanges.push(Object.fromEntries(new URLSearchParams(opts.body)));
    return googleTokenReply(opts, { name: "Ada", ...account });
  };
  await withTeamDesk(port, async (desk) => {
    const google = (sub, email, claims = {}) => { account = { sub, email, ...claims }; };
    const enter = async (path = "/auth/google?next=/", cookie = "") => googleRoundTrip(desk.base, path, { cookie });
    const settings = async (cookie) => (await desk.open("/?tab=settings", cookie)).text();
    const pinWorkspace = async (email) => {
      const made = await createPinWorkspace(desk.base, { name: "Pin Shop", pin: PIN, email });
      assert.equal(made.status, 200);
      const tenant = desk.tenants.listTenants().find((row) => row.email === email && row.pin_hash);
      const signedIn = await desk.post("/workspace/session", { tenant_id: tenant.id, pin: PIN, next: "/" });
      return { id: tenant.id, cookie: sessionCookie(signedIn) };
    };
    const emailLink = async (email) => {
      await desk.post("/auth/email", { email, next: "/" });
      const token = /token=([^&\s]+)/.exec(desk.mail.at(-1).text)[1];
      return finishMagicSignIn(desk.base, token);
    };
    const tenantOf = (res) => desk.runtime.tenantFromRequest({ headers: { cookie: sessionCookie(res) } })?.id;
    await fn({ ...desk, google, enter, settings, pinWorkspace, emailLink, tenantOf, exchanges });
  }, { ...options, google: answer });
}

test("sign-in uses its own Google client, basic scopes, PKCE, and protected cookies", async () => {
  await withGoogle(50101, async (desk) => {
    const start = await desk.open("/auth/google?next=/");
    const url = new URL(start.headers.get("location"));
    const sent = url.searchParams;
    assert.equal(url.origin, "https://accounts.google.com");
    assert.equal(sent.get("scope"), "openid email profile");
    assert.deepEqual([...GOOGLE_LOGIN_SCOPES], ["openid", "email", "profile"]);
    assert.doesNotMatch(url.href, /youtube/i);
    assert.equal(sent.get("include_granted_scopes"), "false");
    assert.equal(sent.get("client_id"), "signin.apps.googleusercontent.com");
    assert.equal(sent.get("redirect_uri"), REDIRECT);
    assert.equal(sent.get("code_challenge_method"), "S256");

    const cookie = start.headers.getSetCookie().find((row) => row.startsWith("postpath_login_nonce="));
    for (const flag of ["HttpOnly", "SameSite=Lax", "Secure"]) assert.ok(cookie.includes(flag), flag);
    const secret = cookieValue(start, "postpath_login_nonce").split("=")[1];
    const state = Buffer.from(sent.get("state").split(".")[0], "base64url").toString();
    assert.equal(url.href.includes(secret) || state.includes(secret), false, "the address never shows the cookie");

    desk.google("sub-ada", "ada@example.com");
    const back = await desk.enter();
    assert.equal(back.status, 302);
    assert.match(back.headers.getSetCookie().join("\n"), /postpath_login_nonce=;.*Max-Age=0/);
    const [exchange] = desk.exchanges;
    assert.equal(exchange.client_id, "signin.apps.googleusercontent.com");
    assert.equal(exchange.client_secret, "signin-secret");
    assert.equal(exchange.redirect_uri, REDIRECT);
    assert.match(exchange.code_verifier, /^[\w-]{43}$/);
  });
});

test("the PKCE verifier sent to Google matches the challenge it was shown", async () => {
  await withGoogle(50103, async (desk) => {
    desk.google("sub-ada", "ada@example.com");
    const start = await desk.open("/auth/google?next=/");
    const sent = new URL(start.headers.get("location")).searchParams;
    await desk.open(`/auth/google/callback?${new URLSearchParams({ code: sent.get("nonce"), state: sent.get("state") })}`, cookieValue(start, "postpath_login_nonce"));
    assert.equal(createHash("sha256").update(desk.exchanges[0].code_verifier).digest("base64url"), sent.get("code_challenge"));
  });
});

test("a missing, changed, or borrowed state is refused before Google is asked", async () => {
  await withGoogle(50105, async (desk) => {
    desk.google("sub-ada", "ada@example.com");
    const attempt = async () => {
      const start = await desk.open("/auth/google?next=/");
      const sent = new URL(start.headers.get("location")).searchParams;
      return { cookie: cookieValue(start, "postpath_login_nonce"), state: sent.get("state"), code: sent.get("nonce") };
    };
    const mine = await attempt();
    const theirs = await attempt();
    const [body, signature] = mine.state.split(".");
    const edited = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, "base64url")), next: "/owner" })).toString("base64url");
    const cases = {
      "no state": ["", mine.cookie],
      "edited state": [`${edited}.${signature}`, mine.cookie],
      "no cookie": [mine.state, ""],
      "another browser's cookie": [mine.state, theirs.cookie],
    };
    for (const [name, [state, cookie]] of Object.entries(cases)) {
      const res = await desk.open(`/auth/google/callback?${new URLSearchParams({ code: mine.code, state })}`, cookie);
      assert.equal(res.status, 401, name);
      assert.equal(cookieValue(res, "postpath_tenant"), "", name);
    }
    assert.equal(desk.exchanges.length, 0);
    assert.equal(personalTenants(desk), 1, "only the owner workspace exists");
  });
});

test("Google's answer must be current, for this app and this sign-in, with a verified email", async () => {
  await withGoogle(50107, async (desk) => {
    const bad = {
      "unverified email": { email_verified: false },
      "email check missing": { email_verified: undefined },
      "email check as text": { email_verified: "true" },
      "no email": { email: "" },
      "another app": { aud: "gid.apps.googleusercontent.com" },
      "another issuer": { iss: "https://evil.example" },
      expired: { exp: Math.floor(Date.now() / 1000) - 5 },
      "another sign-in": { nonce: "replayed" },
      "no account id": { sub: "" },
    };
    for (const [name, claims] of Object.entries(bad)) {
      desk.google("sub-ada", "ada@example.com", claims);
      const res = await desk.enter();
      assert.equal(res.status, 401, name);
      assert.equal(cookieValue(res, "postpath_tenant"), "", name);
    }
    assert.equal(personalTenants(desk), 1);
  });
});

test("next only ever leads back into PostPath", async () => {
  await withGoogle(50109, async (desk) => {
    desk.google("sub-ada", "ada@example.com");
    for (const next of ["https://evil.example", "//evil.example", "/\\evil.example", "/%09/evil.example", "javascript:alert(1)", "/connect//evil.example"]) {
      const res = await desk.enter(`/auth/google?next=${encodeURIComponent(next)}`);
      assert.equal(res.status, 302, next);
      assert.equal(new URL(res.headers.get("location"), desk.base).origin, new URL(desk.base).origin, next);
      assert.doesNotMatch(res.headers.get("location"), /evil|javascript/, next);
    }
    assert.equal((await desk.enter("/auth/google?next=%2Fowner")).headers.get("location"), "/owner", "real deep links still work");
  });
});

test("a new Google user gets one Free workspace and returns to it, even after changing their email", async () => {
  await withGoogle(50111, async (desk) => {
    desk.google("sub-ada", "ada@example.com");
    const first = await desk.enter();
    assert.equal(first.headers.get("location"), "/");
    const tenant = desk.tenants.getTenant(desk.tenantOf(first));
    assert.equal(tenant.plan, "free");
    assert.equal(tenant.max_brands, 1);
    assert.match(await (await desk.open("/", sessionCookie(first))).text(), /Create your first brand/);

    assert.equal(desk.tenantOf(await desk.enter()), tenant.id);
    desk.google("sub-ada", "ada.new@example.com");
    assert.equal(desk.tenantOf(await desk.enter()), tenant.id, "matched by Google account id, not email");
    assert.equal(personalTenants(desk), 2);
    assert.match(await desk.settings(sessionCookie(first)), /ada\.new@example\.com opens this workspace/);
  });
});

test("closed signup makes no workspace for a new Google user", async () => {
  await withGoogle(50113, async (desk) => {
    desk.google("sub-ada", "ada@example.com");
    const res = await desk.enter();
    assert.equal(res.status, 403);
    assert.equal(cookieValue(res, "postpath_tenant"), "");
    assert.equal(personalTenants(desk), 1);
  }, { envExtra: { POSTPATH_ALLOW_PUBLIC_SIGNUP: "false" } });
});

test("a verified email opens the workspace it already owns, and a second Google account cannot take it", async () => {
  await withGoogle(50115, async (desk) => {
    const tenantId = desk.tenantOf(await desk.emailLink("ada@example.com"));
    desk.google("sub-ada", "ada@example.com");
    assert.equal(desk.tenantOf(await desk.enter()), tenantId);
    assert.equal(personalTenants(desk), 2);

    desk.google("sub-recycled", "ada@example.com");
    const other = await desk.enter();
    assert.equal(other.status, 409);
    assert.match(await other.text(), /linked to a different Google account/);
    assert.equal(cookieValue(other, "postpath_tenant"), "");
  });
});

test("a workspace whose email was never proven opens only after its owner links Google", async () => {
  await withGoogle(50117, async (desk) => {
    const shop = await desk.pinWorkspace("ada@example.com");
    desk.google("sub-ada", "ada@example.com");
    const refused = await desk.enter();
    assert.equal(refused.status, 409);
    assert.match(await refused.text(), /then link Google in Settings/);

    assert.match(await desk.settings(shop.cookie), /href="\/auth\/google\/link"/);
    assert.equal((await desk.enter("/auth/google/link", shop.cookie)).headers.get("location"), "/?tab=settings&done=google_linked");
    assert.equal(desk.tenantOf(await desk.enter()), shop.id);
    assert.equal(personalTenants(desk), 2);
  });
});

test("Settings links a Google account with another email, then unlinks it", async () => {
  await withGoogle(50119, async (desk) => {
    const shop = await desk.pinWorkspace("shop@example.com");
    const { store } = desk.runtime.engineFor(shop.id);
    const append = store.appendAudit;
    const actions = [];
    store.appendAudit = (entry) => {
      actions.push(entry.action);
      append(entry);
    };
    desk.google("sub-ada", "ada@gmail.com");
    const linked = await desk.enter("/auth/google/link", shop.cookie);
    assert.equal(linked.status, 303);
    assert.match(await (await desk.open(linked.headers.get("location"), shop.cookie)).text(), /Google account linked\. Next time/);
    assert.match(await desk.settings(shop.cookie), /ada@gmail\.com opens this workspace/);
    for (let visit = 0; visit < 2; visit += 1) assert.equal(desk.tenantOf(await desk.enter()), shop.id);
    assert.equal(personalTenants(desk), 2, "no second workspace");

    desk.google("sub-other", "other@gmail.com");
    const second = await desk.enter("/auth/google/link", shop.cookie);
    assert.equal(second.status, 409);
    assert.match(await second.text(), /Unlink the current Google account first/);

    assert.equal((await desk.post("/workspace/google/unlink", {}, shop.cookie, { origin: "https://evil.example" })).status, 403);
    assert.equal((await desk.post("/workspace/google/unlink", {}, shop.cookie)).headers.get("location"), "/?tab=settings&done=google_unlinked");
    desk.google("sub-ada", "ada@gmail.com");
    assert.notEqual(desk.tenantOf(await desk.enter()), shop.id);
    assert.deepEqual(actions, ["google_linked", "google_unlinked"]);
  });
});

test("one Google account cannot be linked to two workspaces", async () => {
  await withGoogle(50121, async (desk) => {
    desk.google("sub-ada", "ada@example.com");
    const own = desk.tenantOf(await desk.enter());
    const shop = await desk.pinWorkspace("shop@example.com");
    const res = await desk.enter("/auth/google/link", shop.cookie);
    assert.equal(res.status, 409);
    assert.match(await res.text(), /already opens another PostPath workspace/);
    assert.equal(desk.tenantOf(await desk.enter()), own);
  });
});

test("linking needs a signed-in owner, on PostPath, who is still in that workspace when Google answers", async () => {
  await withGoogle(50123, async (desk) => {
    await assertSignedOut(await desk.open("/auth/google/link"), "signed out");
    const shop = await desk.pinWorkspace("shop@example.com");
    const rival = await desk.pinWorkspace("rival@example.com");
    const elsewhere = await desk.open("/auth/google/link", shop.cookie, { referer: "https://evil.example/" });
    assert.equal(elsewhere.status, 403);

    desk.google("sub-ada", "ada@example.com");
    const start = await desk.open("/auth/google/link", shop.cookie, { referer: "https://mcp.postpath.test/" });
    const sent = new URL(start.headers.get("location")).searchParams;
    const callback = `/auth/google/callback?${new URLSearchParams({ code: sent.get("nonce"), state: sent.get("state") })}`;
    const nonce = cookieValue(start, "postpath_login_nonce");
    assert.equal((await desk.open(callback, `${nonce}; ${rival.cookie}`)).status, 409, "switched workspace");
    assert.equal((await desk.open(callback, nonce)).status, 401, "signed out meanwhile");
    assert.deepEqual(desk.tenants.readRegistry().google_accounts || {}, {});
  });
});

test("a removed teammate's Google account stops opening the team, and an editor cannot link one", async () => {
  await withGoogle(50125, async (desk) => {
    desk.google("sub-boss", "boss@example.com");
    const boss = await desk.workspace("boss@example.com");
    const editor = await desk.join(boss, "ed@example.com", "editor");
    assert.doesNotMatch(await desk.settings(editor.cookie), /google-sign-in/);
    assert.equal((await desk.open("/auth/google/link", editor.cookie, { referer: "https://mcp.postpath.test/" })).status, 403);

    desk.google("sub-ed", "ed@example.com");
    assert.equal(desk.tenantOf(await desk.enter()), boss.tenantId);
    desk.runtime.team.removeMember({ tenantId: boss.tenantId, memberId: editor.member.id });
    const after = desk.tenantOf(await desk.enter());
    assert.ok(after);
    assert.notEqual(after, boss.tenantId);
  });
});

test("the sign-in page leads with Google, then email, with the PIN form closed", () => {
  const page = workspaceSignInPage({ googleEnabled: true, mailEnabled: true, sandboxEnabled: true, next: "/owner" });
  assert.match(page, /<h1>Sign in to PostPath<\/h1>\s*<p>Connect your AI assistant to Facebook, Instagram, and TikTok\. Prepare YouTube videos in your PostPath workspace\. Nothing posts without your tap\.<\/p>/);
  const order = ['href="/auth/google?next=%2Fowner"', 'action="/auth/email"', "<details class=\"manual\"><summary>Have a workspace PIN or sandbox token?", 'action="/workspace/session"', 'action="/sandbox"'].map((part) => page.indexOf(part));
  assert.match(page, /By signing in, you agree to the PostPath Terms of Service and Privacy Policy/);
  assert.ok(order.every((at, index) => at > 0 && at > (order[index - 1] || 0)), String(order));
  assert.match(page, /name="viewport"/);
  assert.doesNotMatch(workspaceSignInPage({ mailEnabled: true }), /sandbox/i, "no sandbox form without a sandbox");
});

test("without its own Google client, sign-in falls back to email and never borrows YouTube's", async () => {
  const youtube = { GOOGLE_OAUTH_CLIENT_ID: "yt", GOOGLE_OAUTH_CLIENT_SECRET: "yt-secret" };
  const id = "POSTPATH_GOOGLE_LOGIN_CLIENT_ID";
  const secret = "POSTPATH_GOOGLE_LOGIN_CLIENT_SECRET";
  assert.equal(googleLoginConfigured(youtube), false);
  assert.equal(googleLoginConfigured({ ...youtube, [id]: "signin" }), false, "half set");
  assert.equal(googleLoginConfigured({ ...youtube, [id]: "yt", [secret]: "s" }), false, "the YouTube client pasted in");
  assert.equal(googleLoginConfigured({ ...youtube, [id]: "signin", [secret]: "s" }), true);
  await assert.rejects(exchangeGoogleLogin({ code: "x", secret: "y", env: youtube, port: 1, fetchImpl: googleLoginFetch() }), /not available/);

  await withGoogle(50127, async (desk) => {
    const page = await (await desk.open("/workspace")).text();
    assert.doesNotMatch(page, /Continue with Google|or use your email/);
    assert.match(page, /class="btn yes big block"[^>]*>.*Email me a sign-in link/);
    const direct = await desk.open("/auth/google?next=/");
    assert.equal(direct.status, 503);
    assert.match(await direct.text(), /Use the email link instead/);
    const cookie = sessionCookie(await desk.emailLink("ada@example.com"));
    assert.doesNotMatch(await desk.settings(cookie), /Google sign-in/);
  }, { envExtra: { [id]: "", [secret]: "" } });
});
