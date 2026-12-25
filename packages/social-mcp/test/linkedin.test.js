import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { draftContentHash } from "../src/approval.js";
import { createEngine } from "../src/engine.js";
import { linkedinConfigured } from "../src/livePlatforms.js";
import { createSocialMcpServer } from "../src/mcp/tools.js";
import { oauthConfig } from "../src/oauth/providers.js";
import { linkedinRedirectUri } from "../src/publicUrl.js";
import { escapeCommentary } from "../src/publish/linkedin.js";
import { validateDraftForPublish } from "../src/publish/validate.js";
import { cookieValue, googleLoginFetch, googleSignIn, withSelfServeDesk } from "./helpers/selfServeDesk.js";

const START = Date.parse("2026-12-25T15:00:00.000Z");
const DAY = 86_400_000;
const APP = { POSTPATH_LINKEDIN_CLIENT_ID: "li-client", POSTPATH_LINKEDIN_CLIENT_SECRET: "li-secret" };
const URN = "urn:li:share:7100000000000000001";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

const reply = (status, body = {}, headers = {}) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers });
const created = () => reply(201, {}, { "x-restli-id": URN });
const refused = async (work) => work.then(() => assert.fail("should have been refused"), (error) => error);

/** Two brands, each with its own member connected. `answer` replies to the create-post call. */
async function withLinkedIn(fn, { answer = created, extra, env = APP, secrets = {} } = {}) {
  const home = mkdtempSync(join(tmpdir(), "postpath-linkedin-"));
  const clock = { now: START };
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const href = String(url);
    const call = { url: href, method: init.method || "GET", headers: init.headers || {}, body: init.body };
    if (typeof init.body === "string") call.json = JSON.parse(init.body);
    calls.push(call);
    const special = await extra?.(href, init);
    if (special) return special;
    if (href.endsWith("/v2/userinfo")) return reply(200, { sub: "alice", name: "Alice" });
    if (href.endsWith("/rest/posts")) return answer(call);
    throw new Error(`unexpected fetch ${href}`);
  };
  const engine = createEngine({ home, env: { POSTPATH_NO_BROWSER: "1", ...env }, now: () => clock.now, fetchImpl });
  for (const [id, member] of [["acme", "alice"], ["beta", "bob"]]) {
    await engine.upsertProfile({ id, name: id });
    engine.store.saveConnection(
      { profile_id: id, platform: "linkedin", person_urn: `urn:li:person:${member}`, account_label: member },
      { access_token: `token-${member}`, expires_at: new Date(START + 60 * DAY).toISOString(), ...secrets },
    );
  }
  const draft = async (fields = {}) => (await engine.createDraft({ profile_id: "acme", platform: "linkedin", caption: "Hello", ...fields })).post;
  /** What the owner's Approve button does: post now, or keep the time it was given. */
  const approve = async (post, fields = {}) => {
    const decided = await engine.ownerDecide({ post_id: post.id, decision: "approve", ...fields });
    return fields.scheduled_at ? decided : engine.publishPost({ post_id: post.id });
  };
  const posts = () => calls.filter((call) => call.url.endsWith("/rest/posts"));
  try {
    await fn({ engine, clock, calls, draft, approve, posts, read: (id) => engine.store.getPost(id) });
  } finally {
    await engine.oauth.stop();
    rmSync(home, { recursive: true, force: true });
  }
}

async function withClient(engine, env, fn) {
  const { server } = createSocialMcpServer({ engine, env });
  const client = new Client({ name: "test", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  try {
    await fn(client);
  } finally {
    await client.close();
    await server.close();
  }
}

test("LinkedIn needs both credentials and a callback on this server", () => {
  const base = { POSTPATH_PUBLIC_BASE_URL: "https://mcp.postpath.test" };
  assert.equal(linkedinConfigured(base), false);
  assert.equal(linkedinConfigured({ ...base, POSTPATH_LINKEDIN_CLIENT_ID: "x" }), false);
  assert.equal(linkedinConfigured({ ...base, ...APP }), true);
  assert.equal(linkedinRedirectUri(base), "https://mcp.postpath.test/connect/linkedin/callback");
  const override = (uri) => linkedinRedirectUri({ ...base, POSTPATH_LINKEDIN_REDIRECT_URI: uri });
  assert.equal(override("https://mcp.postpath.test/oauth/callback"), "https://mcp.postpath.test/oauth/callback");
  assert.equal(override("https://evil.test/connect/linkedin/callback"), "");
  assert.equal(linkedinConfigured({ ...base, ...APP, POSTPATH_LINKEDIN_REDIRECT_URI: "https://evil.test/x" }), false);
  assert.equal(oauthConfig({ ...base, ...APP }, "https://mcp.postpath.test/oauth/callback").meta.redirectUri, "https://mcp.postpath.test/oauth/callback");
});

/** The real desk over HTTP: a signed-in owner with two brands. */
async function withDesk(port, fn, { envExtra = APP, member = { sub: "alice", name: "Alice Ng", email: "alice@example.com", picture: "https://media.licdn.com/a.jpg" } } = {}) {
  const linkedin = [];
  const extra = async (href, init) => {
    linkedin.push({ href, init });
    if (href === "https://www.linkedin.com/oauth/v2/accessToken") return reply(200, { access_token: "li-token", expires_in: 5_184_000, scope: "openid,profile,email,w_member_social" });
    if (href === "https://api.linkedin.com/v2/userinfo") return reply(200, member);
    throw new Error(`unexpected fetch ${href}`);
  };
  await withSelfServeDesk({ port, envExtra, fetchImpl: googleLoginFetch({ extra }) }, async ({ base, runtime }) => {
    const { cookie } = await googleSignIn(base);
    const { id: tenantId } = runtime.tenantFromRequest({ headers: { cookie } });
    runtime.tenants.updateTenant(tenantId, { plan: "agency", max_brands: 15, subscription_status: "active", trial_conversion_status: "converted" });
    const engine = runtime.engineFor(tenantId);
    for (const [id, name] of [["acme", "Acme"], ["beta", "Beta"]]) await engine.upsertProfile({ id, name });
    const get = (path, more = "") => fetch(new URL(new URL(path, base).pathname + new URL(path, base).search, base), { headers: { cookie: `${cookie}; ${more}` }, redirect: "manual" });
    /** Follows the redirects from the Connect button to LinkedIn, as a browser would. */
    const begin = async (brand) => {
      let nonce = "";
      let next = `/connect/start?provider=linkedin&brand=${brand}`;
      for (let hop = 0; hop < 6; hop += 1) {
        const res = await get(next, nonce);
        nonce = cookieValue(res, "postpath_oauth_nonce") || nonce;
        next = res.headers.get("location");
        assert.ok(next, `no redirect from hop ${hop}: ${res.status}`);
        if (next.startsWith("https://www.linkedin.com/")) return { authorize: new URL(next), nonce };
      }
      return assert.fail("never reached LinkedIn");
    };
    const callback = (state, nonce, code = "ok") => get(`/connect/linkedin/callback?code=${code}&state=${encodeURIComponent(state)}`, nonce);
    const link = (path, fields) =>
      fetch(`${base}${path}/link`, {
        method: "POST",
        headers: { cookie, origin: "https://mcp.postpath.test", accept: "text/html" },
        body: new URLSearchParams(fields),
        redirect: "manual",
      });
    await fn({ base, engine, get, begin, callback, link, linkedin, cookie });
  });
}

const connectionFor = (engine, brand) => engine.store.listConnections(brand).find((row) => row.platform === "linkedin" && row.profile_id === brand);

test("the owner connects a LinkedIn profile to one brand, with only the self-serve permissions", async () => {
  await withDesk(48801, async ({ engine, get, begin, callback, link, linkedin }) => {
    assert.match(await (await get("/?tab=socials&brand=acme")).text(), /Connect LinkedIn \(Personal Profile\)/);
    const { authorize, nonce } = await begin("acme");
    assert.equal(`${authorize.origin}${authorize.pathname}`, "https://www.linkedin.com/oauth/v2/authorization");
    assert.equal(authorize.searchParams.get("scope"), "openid profile email w_member_social");
    assert.equal(authorize.searchParams.get("client_id"), "li-client");
    assert.equal(authorize.searchParams.get("response_type"), "code");
    assert.equal(authorize.searchParams.get("redirect_uri"), "https://mcp.postpath.test/connect/linkedin/callback");
    const state = authorize.searchParams.get("state");
    assert.ok(state);

    const back = await callback(state, nonce);
    assert.equal(back.status, 302, await back.clone().text());
    const token = linkedin.find((call) => call.href.endsWith("/accessToken"));
    assert.equal(new URLSearchParams(token.init.body).get("redirect_uri"), "https://mcp.postpath.test/connect/linkedin/callback");
    const path = new URL(back.headers.get("location"), "http://x").pathname;
    const page = await (await get(path)).text();
    assert.match(page, /Alice Ng/);
    assert.match(page, /name="person_urn_0" value="urn:li:person:alice"/);
    assert.doesNotMatch(page, /<option value="beta"/, "another brand is not offered");
    assert.equal(connectionFor(engine, "acme"), undefined, "nothing is connected before the owner confirms");

    const wrong = await link(path, { pick_0: "1", profile_id_0: "beta", platform_0: "linkedin", person_urn_0: "urn:li:person:alice" });
    assert.equal(wrong.status, 409);
    assert.equal(connectionFor(engine, "beta"), undefined);

    const saved = await link(path, { pick_0: "1", profile_id_0: "acme", platform_0: "linkedin", person_urn_0: "urn:li:person:alice" });
    assert.ok(saved.status < 400, await saved.clone().text());
    const row = connectionFor(engine, "acme");
    assert.deepEqual([row.person_urn, row.account_label, row.status], ["urn:li:person:alice", "Alice Ng", "connected"]);
    assert.doesNotMatch(JSON.stringify(row), /li-token|alice@example\.com/);
    const secrets = engine.store.readSecrets("acme", "linkedin");
    assert.equal(secrets.access_token, "li-token");
    assert.ok(Math.abs(Date.parse(secrets.expires_at) - Date.now() - 60 * DAY) < 60_000);

    // The same person cannot be moved to a second brand by starting there.
    const second = await begin("beta");
    const again = await callback(second.authorize.searchParams.get("state"), second.nonce);
    const secondPath = new URL(again.headers.get("location"), "http://x").pathname;
    const stolen = await link(secondPath, { pick_0: "1", profile_id_0: "beta", platform_0: "linkedin", person_urn_0: "urn:li:person:alice" });
    assert.equal(stolen.status, 409);
    assert.equal(connectionFor(engine, "beta"), undefined);
  });
});

test("a LinkedIn callback with a bad state, no nonce, or no session connects nothing", async () => {
  await withDesk(48803, async ({ base, begin, callback, linkedin }) => {
    const { authorize, nonce } = await begin("acme");
    const state = authorize.searchParams.get("state");
    for (const res of [await callback("forged", nonce), await callback(`${state}x`, nonce), await callback(state, "")]) {
      assert.notEqual(res.status, 302);
      assert.ok(res.status >= 400, String(res.status));
    }
    const signedOut = await fetch(`${base}/connect/linkedin/callback?code=ok&state=${encodeURIComponent(state)}`, { headers: { cookie: nonce }, redirect: "manual" });
    assert.equal(signedOut.status, 401);
    assert.deepEqual(linkedin, [], "no code was exchanged");
    assert.equal((await callback(state, nonce)).status, 302);
    assert.ok((await callback(state, nonce)).status >= 400, "a state works once");
  });
});

test("reconnecting renews the same person's login for that brand and refuses to move it", async () => {
  await withDesk(48809, async ({ engine, get, callback }) => {
    for (const [brand, person] of [["acme", "alice"], ["beta", "bob"]]) {
      engine.store.saveConnection({ profile_id: brand, platform: "linkedin", person_urn: `urn:li:person:${person}`, account_label: person, status: "needs_reconnect" }, { access_token: `old-${person}` });
    }
    let nonce = "";
    let next = "/reconnect/linkedin?brand=acme";
    while (!next.startsWith("https://www.linkedin.com/")) {
      const res = await get(next, nonce);
      nonce = cookieValue(res, "postpath_oauth_nonce") || nonce;
      // The reconnect link lands on a page whose only button starts LinkedIn.
      next = res.headers.get("location") || /href="(\/connect\/[^"]+\/start\?provider=[a-z]+)"/.exec(await res.text())?.[1];
      assert.ok(next, String(res.status));
    }
    const back = await callback(new URL(next).searchParams.get("state"), nonce);
    assert.ok(back.status < 400, await back.clone().text());
    assert.deepEqual([connectionFor(engine, "acme").status, engine.store.readSecrets("acme", "linkedin").access_token], ["connected", "li-token"]);
    assert.deepEqual([connectionFor(engine, "beta").status, engine.store.readSecrets("beta", "linkedin").access_token], ["needs_reconnect", "old-bob"]);
  });
});

test("disconnecting LinkedIn removes its login and leaves the brand's other accounts", async () => {
  await withDesk(48805, async ({ base, engine, cookie }) => {
    engine.store.saveConnection({ profile_id: "acme", platform: "linkedin", person_urn: "urn:li:person:alice", account_label: "Alice" }, { access_token: "t" });
    engine.store.saveConnection({ profile_id: "acme", platform: "youtube", channel_id: "UC1", account_label: "Channel" }, { access_token: "y" });
    const res = await fetch(`${base}/workspace/disconnect`, {
      method: "POST",
      headers: { cookie, origin: "https://mcp.postpath.test", accept: "text/html" },
      body: new URLSearchParams({ profile_id: "acme", platform: "linkedin", confirm: "1" }),
      redirect: "manual",
    });
    assert.ok(res.status < 400, await res.clone().text());
    assert.deepEqual(engine.store.listConnections("acme").map((row) => row.platform), ["youtube"]);
    assert.ok(!engine.store.readSecrets("acme", "linkedin")?.access_token);
  });
});

test("without LinkedIn credentials nothing offers it and starting it fails cleanly", async () => {
  await withDesk(48807, async ({ get, engine }) => {
    const socials = await (await get("/?tab=socials&brand=acme")).text();
    assert.doesNotMatch(socials, /Connect LinkedIn/);
    assert.match(socials, /More platforms \(LinkedIn/);
    const res = await get("/connect/start?provider=linkedin&brand=acme");
    assert.ok(res.status >= 400 && res.status < 500, String(res.status));
    assert.match(await res.text(), /not set up/);
    await withClient(engine, { POSTPATH_NO_BROWSER: "1" }, async (client) => {
      const { tools } = await client.listTools();
      const create = tools.find((row) => row.name === "create_draft").inputSchema.properties;
      assert.deepEqual([create.platform.enum, create.link_url, create.caption.maxLength], [["facebook", "instagram", "youtube"], undefined, 2200]);
      assert.doesNotMatch(client.getInstructions(), /LinkedIn/);
    });
  }, { envExtra: {} });
});

test("a text post waits for approval, then goes out with its real LinkedIn address", async () => {
  await withLinkedIn(async ({ engine, draft, approve, posts, read }) => {
    const post = await draft({ caption: "We shipped (finally) #launch" });
    assert.throws(() => engine.assertApprovedForAssistant(read(post.id)));
    assert.equal(posts().length, 0);
    await approve(post);
    const [call] = posts();
    assert.equal(call.headers.authorization, "Bearer token-alice");
    assert.equal(call.headers["x-restli-protocol-version"], "2.0.0");
    assert.match(call.headers["linkedin-version"], /^20\d{4}$/);
    assert.deepEqual(call.json, {
      author: "urn:li:person:alice",
      commentary: "We shipped \\(finally\\) #launch",
      visibility: "PUBLIC",
      distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] },
      lifecycleState: "PUBLISHED",
      isReshareDisabledByAuthor: false,
    });
    const saved = read(post.id);
    assert.deepEqual([saved.status, saved.platform_post_id, saved.published_url], ["published", URN, `https://www.linkedin.com/feed/update/${URN}`]);
  });
});

test("a link post sends the address and headline, and changing the link voids the approval", async () => {
  await withLinkedIn(async ({ engine, draft, approve, posts, read }) => {
    const post = await draft({ caption: "Worth a read", title: "The guide", link_url: "https://example.com/guide" });
    await approve(post, { scheduled_at: new Date(START + DAY).toISOString() });
    assert.equal(read(post.id).status, "scheduled");
    await engine.updateDraft({ post_id: post.id, link_url: "https://example.com/other" });
    assert.throws(() => engine.assertApprovedForAssistant(read(post.id)));
    await engine.publishDue();
    assert.equal(posts().length, 0);
    await approve(read(post.id));
    assert.deepEqual(posts()[0].json.content, { article: { source: "https://example.com/other", title: "The guide" } });
  });
});

test("bad links and attachments are refused without changing the saved draft", async () => {
  await withLinkedIn(async ({ engine, draft, read }) => {
    for (const link_url of ["javascript:alert(1)", "example.com", "https://user:pw@example.com/"]) {
      assert.equal((await refused(draft({ link_url }))).code, "invalid_link");
    }
    assert.equal((await refused(engine.createDraft({ profile_id: "acme", platform: "facebook", caption: "x", link_url: "https://example.com" }))).code, "invalid_link");
    const post = await draft({ link_url: "https://example.com/a" });
    const before = read(post.id);
    assert.equal((await refused(engine.updateDraft({ post_id: post.id, caption: "Changed", media_url: "https://example.com/a.png" }))).code, "invalid_attachment");
    assert.deepEqual(read(post.id), before);
    await engine.updateDraft({ post_id: post.id, link_url: "", media_url: "https://example.com/a.png" });
    assert.equal(read(post.id).link_url, null);
  });
});

test("an image is uploaded to LinkedIn and attached by its id", async () => {
  const upload = "https://www.linkedin.com/dms-uploads/abc/0";
  const extra = (href) => {
    if (href.includes("/rest/images?action=initializeUpload")) return reply(200, { value: { uploadUrl: upload, image: "urn:li:image:C4E10AQ" } });
    if (href === upload) return reply(201);
    return null;
  };
  await withLinkedIn(async ({ engine, draft, approve, calls, posts, read }) => {
    const { asset } = await engine.stageMedia({ filename: "a.png", bytes_base64: PNG.toString("base64"), mime: "image/png" });
    const post = await draft({ media: [asset.id] });
    await approve(post);
    const start = calls.find((call) => call.url.includes("initializeUpload"));
    assert.deepEqual(start.json, { initializeUploadRequest: { owner: "urn:li:person:alice" } });
    const put = calls.find((call) => call.url === upload);
    assert.equal(put.method, "PUT");
    assert.deepEqual(Buffer.from(put.body), PNG);
    assert.deepEqual(posts()[0].json.content, { media: { id: "urn:li:image:C4E10AQ" } });
    assert.equal(read(post.id).status, "published");
  }, { extra });
});

test("the login token never goes to an upload address outside LinkedIn", async () => {
  const extra = (href) => (href.includes("initializeUpload") ? reply(200, { value: { uploadUrl: "https://linkedin.com.evil.test/x", image: "urn:li:image:C4" } }) : null);
  await withLinkedIn(async ({ engine, draft, approve, calls, posts }) => {
    const { asset } = await engine.stageMedia({ filename: "a.png", bytes_base64: PNG.toString("base64"), mime: "image/png" });
    await approve(await draft({ media: [asset.id] })).catch(() => {});
    assert.ok(!calls.some((call) => call.url.includes("evil.test")));
    assert.equal(posts().length, 0);
  }, { extra });
});

for (const [status, name] of [[429, "a rate limit"], [503, "an outage"]]) {
  test(`${name} (${status}) is tried again after 2 minutes and then posts once`, async () => {
    let failures = 1;
    const answer = () => (failures-- > 0 ? reply(status, { message: "Busy", status }) : created());
    await withLinkedIn(async ({ engine, clock, draft, approve, posts, read }) => {
      const post = await draft();
      await approve(post, { scheduled_at: new Date(START).toISOString() });
      const { results } = await engine.publishDue();
      assert.equal(results[0].retry_at, new Date(START + 2 * 60_000).toISOString());
      assert.equal(read(post.id).status, "scheduled");
      assert.equal((await engine.publishDue()).count, 0);
      clock.now += 2 * 60_000;
      await engine.publishDue();
      assert.deepEqual([read(post.id).status, posts().length], ["published", 2]);
      await engine.publishDue();
      assert.equal(posts().length, 2);
    }, { answer });
  });
}

test("a post that may already be live is never sent twice", async () => {
  for (const answer of [() => reply(504, { message: "timeout" }), () => reply(201), () => { throw new TypeError("fetch failed", { cause: { code: "ECONNRESET" } }); }]) {
    await withLinkedIn(async ({ engine, clock, draft, approve, posts, read }) => {
      const post = await draft();
      await approve(post, { scheduled_at: new Date(START).toISOString() });
      await engine.publishDue();
      clock.now += DAY;
      await engine.publishDue();
      assert.deepEqual([read(post.id).status, posts().length], ["delivery_uncertain", 1]);
    }, { answer });
  }
});

test("an ordinary refusal is not retried, and an ended login asks for a reconnect", async () => {
  await withLinkedIn(async ({ engine, draft, approve, posts, read }) => {
    const post = await draft();
    await approve(post, { scheduled_at: new Date(START).toISOString() });
    await engine.publishDue();
    assert.deepEqual([read(post.id).status, posts().length], ["failed", 1]);
  }, { answer: () => reply(422, { message: "Content is a duplicate" }) });

  await withLinkedIn(async ({ engine, draft, approve }) => {
    await approve(await draft()).catch(() => {});
    assert.equal(connectionFor(engine, "acme").status, "needs_reconnect");
    assert.equal(connectionFor(engine, "beta").status, "connected");
  }, { answer: () => reply(401, { message: "Expired" }) });
});

test("an expired login is renewed when LinkedIn gave a refresh token, and needs a reconnect when it did not", async () => {
  const expired = { expires_at: new Date(START - DAY).toISOString() };
  const extra = (href) => (href.endsWith("/accessToken") ? reply(200, { access_token: "renewed", expires_in: 5_184_000 }) : null);
  await withLinkedIn(async ({ engine, draft, approve, posts }) => {
    await approve(await draft());
    assert.equal(posts()[0].headers.authorization, "Bearer renewed");
    const secrets = engine.store.readSecrets("acme", "linkedin");
    assert.deepEqual([secrets.access_token, secrets.refresh_token], ["renewed", "r"]);
  }, { extra, secrets: { ...expired, refresh_token: "r" } });
  await withLinkedIn(async ({ engine, draft, approve, posts }) => {
    await approve(await draft()).catch(() => {});
    assert.equal(posts().length, 0);
    assert.equal(connectionFor(engine, "acme").status, "needs_reconnect");
  }, { secrets: expired });
});

test("each brand posts only as its own LinkedIn member", async () => {
  await withLinkedIn(async ({ engine, clock, draft, approve, posts, read }) => {
    await approve(await draft({ profile_id: "beta", caption: "From Beta" }));
    assert.deepEqual([posts()[0].json.author, posts()[0].headers.authorization], ["urn:li:person:bob", "Bearer token-bob"]);

    // Approved for Alice, then the brand's profile is swapped: the approval does not carry over.
    const post = await draft({ caption: "For Alice" });
    await approve(post, { scheduled_at: new Date(START + 31 * DAY).toISOString() });
    const swap = () => engine.store.saveConnection({ ...connectionFor(engine, "acme"), person_urn: "urn:li:person:mallory" }, { access_token: "token-mallory", expires_at: new Date(START + 60 * DAY).toISOString() });
    assert.throws(swap, { code: "account_swap_cooldown" });
    clock.now += 31 * DAY;
    swap();
    await engine.publishDue();
    assert.equal(posts().length, 1);
    assert.notEqual(read(post.id).status, "published");

    // With no LinkedIn of its own, a brand cannot borrow another's.
    await engine.upsertProfile({ id: "gamma", name: "gamma" });
    const orphan = await engine.createDraft({ profile_id: "gamma", platform: "linkedin", caption: "Mine?" }).catch(() => null);
    if (orphan) await approve(orphan.post).catch(() => {});
    assert.equal(posts().length, 1);
  });
});

test("assistants get LinkedIn drafts, links, and longer captions once it is set up", async () => {
  await withLinkedIn(async ({ engine, posts }) => {
    await withClient(engine, APP, async (client) => {
      const { tools } = await client.listTools();
      const shape = (name) => tools.find((row) => row.name === name).inputSchema.properties;
      assert.deepEqual(shape("create_draft").platform.enum, ["facebook", "instagram", "youtube", "linkedin"]);
      assert.ok(shape("update_draft").link_url);
      assert.deepEqual(shape("connect_socials").network.enum, ["meta", "youtube", "linkedin"]);
      assert.match(client.getInstructions(), /personal profiles only/);
      const call = async (name, args) => {
        const result = await client.callTool({ name, arguments: args });
        return { failed: Boolean(result.isError), text: result.content[0].text };
      };
      const long = "c".repeat(3000);
      const made = await call("create_draft", { profile_id: "acme", platform: "linkedin", caption: long });
      assert.equal(made.failed, false, made.text);
      const post = engine.store.listPosts().find((row) => row.platform === "linkedin");
      assert.equal(post.caption.length, 3000);
      assert.equal((await call("create_draft", { profile_id: "acme", platform: "facebook", caption: long })).failed, true);
      assert.equal((await call("publish_post", { post_id: post.id })).failed, true, "Review needs the owner");
      assert.equal(posts().length, 0);
      assert.match((await call("list_accounts", { profile_id: "acme" })).text, /linkedin/);
      assert.doesNotMatch((await call("list_accounts", { profile_id: "acme" })).text, /bob|token-/);
    });
  });
});

test("LinkedIn's own limits: 3,000 characters, one image, no video", () => {
  const check = (fields) => validateDraftForPublish({ platform: "linkedin", caption: "Hi", ...fields });
  assert.deepEqual(check({ caption: "c".repeat(3000) }).warnings, []);
  assert.equal(check({ media_url: "https://example.com/a.mp4", media_content_type: "video/mp4" }).ok, false);
  assert.equal(check({ media: ["asset_1", "asset_2"], media_content_type: "image/png" }).ok, false);
  assert.equal(escapeCommentary("a_b @me #1 #Go2 {x}"), "a\\_b \\@me \\#1 #Go2 \\{x\\}");
});

test("content hashes of posts without a link are unchanged", () => {
  const post = { profile_id: "acme", platform: "facebook", caption: "x" };
  assert.equal(draftContentHash(post), draftContentHash({ ...post, link_url: null }));
  assert.notEqual(draftContentHash(post), draftContentHash({ ...post, link_url: "https://example.com" }));
});

test("the OAuth code asks LinkedIn for no Company Page permission", () => {
  assert.doesNotMatch(readFileSync(new URL("../src/oauth/providers.js", import.meta.url), "utf8"), /w_organization|r_organization|rw_organization/);
});
