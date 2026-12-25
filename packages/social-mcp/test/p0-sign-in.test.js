import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeEmail } from "../src/rateLimit.js";
import { finishMagicSignIn, withSelfServeDesk } from "./helpers/selfServeDesk.js";

const SPOOF = "bill@example.com@ <attacker@evil.com>";

test("normalizeEmail accepts one plain address and nothing a mailer could read as another", () => {
  assert.deepEqual(normalizeEmail("  Bill+news@Example.com "), { email: "bill+news@example.com", normalized: "bill@example.com" });
  assert.equal(normalizeEmail("o'brien@example.co.uk").email, "o'brien@example.co.uk");
  assert.equal(normalizeEmail("a.b@googlemail.com").normalized, "ab@gmail.com");
  for (const bad of [
    SPOOF,
    "bill@example.com,attacker@evil.com",
    "bill@example.com;attacker@evil.com",
    "bill@example.com attacker@evil.com",
    "bill@example.com\nbcc:attacker@evil.com",
    "Bill <bill@example.com>",
    "<bill@example.com>",
    '"bill"@example.com',
    "bill@example.com@evil.com",
    "bill(attacker@evil.com)@example.com",
    "bill@example",
    "bill@.com",
    "@example.com",
    "",
    null,
    ["bill@example.com", "attacker@evil.com"],
  ]) {
    assert.throws(() => normalizeEmail(bad), { code: "invalid_email" }, String(bad));
  }
});

test("a spoofed sign-in address never reaches the mailer, and a plain one is mailed cleaned", async () => {
  const mailed = [];
  const fetchImpl = async (url, opts) => {
    assert.match(String(url), /api\.resend\.com/);
    mailed.push(JSON.parse(opts.body));
    return { ok: true, status: 200, json: async () => ({ id: "mail_1" }) };
  };
  await withSelfServeDesk({ port: 49741, fetchImpl }, async ({ base, runtime }) => {
    const bill = runtime.tenants.createIdentityTenant({ name: "Bill", email: "bill@example.com", email_normalized: "bill@example.com" }).tenant;
    const ask = (email) => fetch(`${base}/auth/email`, { method: "POST", body: new URLSearchParams({ email }) });

    const spoofed = await ask(SPOOF);
    assert.equal(spoofed.status, 400);
    assert.match(await spoofed.text(), /one plain email address/);
    assert.equal(mailed.length, 0);

    assert.equal((await ask("  Bill@Example.com ")).status, 200);
    assert.equal(mailed.length, 1);
    assert.deepEqual([mailed[0].to].flat(), ["bill@example.com"]);
    const link = new URL(mailed[0].text.match(/https:\/\/\S+/)[0]);
    const landed = await finishMagicSignIn(base, link.searchParams.get("token"));
    assert.match(String(landed.headers.get("set-cookie")), /postpath_tenant=/);
    assert.equal(runtime.tenants.tenantIdForEmail("bill@example.com"), bill.id);
  });
});

test("signed-out approval links open sign-in and return to the link", async () => {
  await withSelfServeDesk({ port: 49743, fetchImpl: async () => { throw new Error("no network"); } }, async ({ base, engine }) => {
    await engine.upsertProfile({ id: "acme", name: "Acme" });
    const { post } = await engine.createDraft({ profile_id: "acme", platform: "facebook", caption: "Private owner draft" });
    const { approval_url } = await engine.requestApproval({ post_id: post.id });
    const path = new URL(approval_url).pathname;
    assert.match(path, /^\/approve\/[^.]+\.[^.]+$/, "the token has a dot in it");

    const page = await fetch(`${base}${path}`, { redirect: "manual" });
    const html = await page.text();
    assert.equal(page.status, 200);
    assert.match(html, /Continue with Google/);
    assert.doesNotMatch(html, /Private owner draft/);
    assert.ok(html.includes(encodeURIComponent(path)) || html.includes(`value="${path}"`), "sign-in returns to the approval link");

    const decide = await fetch(`${base}${path}`, { method: "POST", body: new URLSearchParams({ decision: "approve" }), redirect: "manual" });
    assert.equal(decide.status, 401);
    assert.equal(engine.store.getPost(post.id).approval ?? null, null);
  });
});

test("a dot in the URL never skips sign-in", async () => {
  const envExtra = { META_APP_ID: "meta-id", META_APP_SECRET: "meta-secret" };
  await withSelfServeDesk({ port: 49745, envExtra, fetchImpl: async () => { throw new Error("no network"); } }, async ({ base }) => {
    for (const path of ["/reconnect/meta.x", "/reconnect/youtube.x", "/connect.js", "/index.html", "/app.js", "/owner/review/post.x", "/assets/../reconnect/meta.x", "/assets/%2e%2e/reconnect/meta.x", "/assets%2f..%2freconnect/meta.x"]) {
      const res = await fetch(`${base}${path}`, { redirect: "manual" });
      assert.equal(res.headers.get("location"), null, path);
      assert.match(await res.text(), /Continue with Google/, path);
    }
    assert.equal((await fetch(`${base}/api/status.x`)).status, 401);
    assert.equal((await fetch(`${base}/api/profile.x`, { method: "POST", body: "{}" })).status, 401);
    assert.equal((await fetch(`${base}/assets/workspace.css`, { method: "POST" })).status, 401);
  });
});

test("the sign-in page's own files stay public", async () => {
  await withSelfServeDesk({ port: 49747, fetchImpl: async () => { throw new Error("no network"); } }, async ({ base }) => {
    for (const [path, type] of [
      ["/workspace.js", /javascript/],
      ["/robots.txt", /text\/plain/],
      ["/favicon.ico", /./],
      ["/favicon.svg", /svg/],
      ["/apple-touch-icon.png", /png/],
      ["/assets/workspace.css", /css/],
    ]) {
      const res = await fetch(`${base}${path}`);
      assert.equal(res.status, 200, path);
      assert.match(res.headers.get("content-type"), type, path);
    }
  });
});
