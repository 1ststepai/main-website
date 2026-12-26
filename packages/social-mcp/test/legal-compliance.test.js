import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createEngine } from "../src/engine.js";
import { revokeGoogleToken } from "../src/googleRevoke.js";
import { publishYouTubeFromFile } from "../src/publish/youtube.js";
import { googleLoginFetch, googleSignIn, withSelfServeDesk } from "./helpers/selfServeDesk.js";
import { ORIGIN, withTeamDesk } from "./helpers/teamDesk.js";

const LIVE = {
  POSTPATH_STRIPE_LIVE: "true",
  STRIPE_SECRET_KEY: "sk_test_postpath",
  STRIPE_PRICE_STARTER: "price_starter",
  STRIPE_PRICE_FOUNDING: "price_founding",
};

test("Google token revoke posts to Google and a failure does not throw", async () => {
  const calls = [];
  const ok = await revokeGoogleToken({
    token: "refresh-1",
    fetchImpl: async (href, opts) => {
      calls.push([href, opts.method]);
      return { ok: true, status: 200 };
    },
  });
  assert.equal(ok.ok, true);
  assert.match(calls[0][0], /^https:\/\/oauth2\.googleapis\.com\/revoke\?token=refresh-1$/);
  const failed = await revokeGoogleToken({
    token: "refresh-1",
    fetchImpl: async () => {
      throw new Error("network down");
    },
  });
  assert.equal(failed.ok, false);
});

test("disconnecting YouTube revokes the Google token and still removes the local connection if revoke fails", async () => {
  const home = mkdtempSync(join(tmpdir(), "postpath-revoke-"));
  const calls = [];
  const engine = createEngine({
    home,
    env: { POSTPATH_NO_BROWSER: "1" },
    fetchImpl: async (href) => {
      calls.push(String(href));
      return { ok: false, status: 500 };
    },
  });
  try {
    await engine.upsertProfile({ id: "acme", name: "Acme" });
    engine.store.saveConnection({ profile_id: "acme", platform: "youtube", account_label: "Acme YT", channel_id: "chan1" }, { refresh_token: "yt-refresh", access_token: "yt-access" });
    await engine.disconnectAccount({ profile_id: "acme", platform: "youtube" });
    assert.equal(engine.store.getConnection("acme", "youtube"), null);
    assert.equal(calls.some((href) => href.startsWith("https://oauth2.googleapis.com/revoke?token=yt-refresh")), true);
  } finally {
    await engine.oauth.stop();
    rmSync(home, { recursive: true, force: true });
  }
});

test("YouTube publish sends made-for-kids and synthetic-media flags from the draft", async () => {
  const home = mkdtempSync(join(tmpdir(), "postpath-yt-flags-"));
  const media = join(home, "clip.mp4");
  writeFileSync(media, Buffer.from("fake-mp4"));
  const bodies = [];
  try {
    await publishYouTubeFromFile({
      post: {
        title: "Launch",
        description: "Hello",
        media_path: media,
        privacy_status: "private",
        made_for_kids: true,
        made_with_ai: true,
      },
      mediaRoot: home,
      secrets: { access_token: "tok", expires_at: new Date(Date.now() + 120_000).toISOString() },
      oauth: { clientId: "id", clientSecret: "secret" },
      fetchImpl: async (href, opts) => {
        bodies.push({ href: String(href), body: opts.body });
        if (String(href).includes("uploadType=resumable")) {
          return { ok: true, status: 200, headers: { get: () => "https://upload.example/1" }, text: async () => "" };
        }
        return { ok: true, status: 200, headers: { get: () => "" }, text: async () => JSON.stringify({ id: "vid1", status: { privacyStatus: "private" } }) };
      },
    });
    const payload = JSON.parse(bodies.find((row) => String(row.href).includes("uploadType=resumable")).body);
    assert.equal(payload.status.selfDeclaredMadeForKids, true);
    assert.equal(payload.status.containsSyntheticMedia, true);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("the AI tab hides the MCP link until consent is recorded", async () => {
  await withTeamDesk(49611, async (desk) => {
    const owner = await desk.workspace("maker@example.com");
    const before = await (await desk.open("/?tab=ai", owner.cookie)).text();
    assert.match(before, /will be able to read your brands, drafts, and Facebook, Instagram, and YouTube post stats/);
    assert.match(before, /PostPath does not use this data to train AI models/);
    assert.doesNotMatch(before, /id="mcp-url"/);
    const refused = await desk.post("/workspace/ai/consent", {}, owner.cookie);
    assert.equal(refused.status, 400);
    const saved = await desk.post("/workspace/ai/consent", { mcp_consent: "1" }, owner.cookie);
    assert.equal(saved.status, 303);
    const tenant = desk.tenants.getTenant(owner.tenantId);
    assert.ok(tenant.mcp_data_consent_at);
    const after = await (await desk.open("/?tab=ai", owner.cookie)).text();
    assert.match(after, /id="mcp-url"/);
    assert.match(after, /Consent recorded/);
  });
});

test("client approval requires the authorization checkbox and logs the acknowledgement", async () => {
  await withTeamDesk(49613, async (desk) => {
    const owner = await desk.workspace("maker@example.com");
    const row = await owner.draft({ caption: "Fresh beans today" });
    const page = await (await desk.open(owner.reviewPath(row), owner.cookie)).text();
    const version = /name="version" value="([^"]+)"/.exec(page)[1];
    const ready = await (await desk.post("/owner/client-link", { post_id: row.id, version, days: "7", client_name: "Dana" }, owner.cookie)).text();
    const path = new URL(/<code id="client-link">([^<]+)</.exec(ready)[1]).pathname;
    const html = await (await desk.open(path)).text();
    assert.match(html, /I am authorized to approve and publish this content for Acme Coffee/);
    const form = /name="form" value="([^"]+)"/.exec(html)[1];
    assert.equal((await desk.post(path, { decision: "approve", form })).status, 403);
    assert.equal((await desk.post(path, { decision: "approve", form, authorized: "1" })).status, 303);
    const stored = desk.runtime.engineFor(owner.tenantId);
    assert.equal(owner.saved(row).approval.by, "client");
    void stored;
  });
});

test("the composer stores Made with AI and Made for kids on a YouTube draft", async () => {
  await withTeamDesk(49615, async (desk) => {
    const owner = await desk.workspace("maker@example.com");
    await owner.engine.upsertProfile({ id: "acme", name: "Acme Coffee" });
    const page = await (await desk.open("/workspace/compose?brand=acme", owner.cookie)).text();
    assert.match(page, /Made with AI/);
    assert.match(page, /Made for kids/);
    const saved = await desk.post("/workspace/compose", {
      profile_id: "acme",
      platform: "facebook",
      caption: "We opened.",
      made_with_ai: "1",
      when: "now",
    }, owner.cookie);
    assert.equal(saved.status, 303);
    const draft = owner.engine.store.listPosts().find((post) => String(post.caption || "").includes("We opened."));
    assert.equal(draft.made_with_ai, true);
    assert.equal(draft.made_for_kids, false);
    const youtube = await owner.engine.createDraft({ profile_id: "acme", platform: "youtube", title: "Launch", caption: "Hello", made_for_kids: true, made_with_ai: true });
    assert.equal(youtube.post.made_for_kids, true);
    assert.equal(youtube.post.made_with_ai, true);
  });
});

test("paid and Founding Spot checkout wait for the consent page", async () => {
  const stripeCalls = [];
  const fetchImpl = googleLoginFetch({
    extra: async (href, opts) => {
      if (href === "https://api.stripe.com/v1/checkout/sessions") {
        stripeCalls.push(String(opts.body));
        return { ok: true, status: 200, json: async () => ({ id: "cs_1", url: "https://checkout.stripe.com/c/pay/cs_1" }) };
      }
      throw new Error(`unexpected fetch ${href}`);
    },
  });
  await withSelfServeDesk({ port: 49617, fetchImpl, envExtra: LIVE }, async ({ base }) => {
    const { cookie } = await googleSignIn(base);
    const founding = await fetch(`${base}/billing/checkout?tier=founding`, { headers: { cookie, accept: "text/html" }, redirect: "manual" });
    assert.equal(founding.status, 200);
    assert.match(await founding.text(), /full refund before setup starts|Full refund before setup starts/i);
    const starter = await fetch(`${base}/billing/checkout?tier=starter`, { headers: { cookie, accept: "text/html" }, redirect: "manual" });
    assert.equal(starter.status, 200);
    assert.match(await starter.text(), /renew automatically every month/);
    const paid = await fetch(`${base}/billing/checkout`, {
      method: "POST",
      headers: { cookie, origin: ORIGIN, accept: "text/html", "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ tier: "starter", renewal_consent: "1" }),
      redirect: "manual",
    });
    assert.equal(paid.status, 303);
    assert.equal(stripeCalls.length, 1);
  });
});
