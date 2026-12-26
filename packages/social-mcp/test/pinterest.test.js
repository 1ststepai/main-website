import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { draftContentHash } from "../src/approval.js";
import { createEngine } from "../src/engine.js";
import { pinterestConfigured } from "../src/livePlatforms.js";
import { createSocialMcpServer } from "../src/mcp/tools.js";
import { listPinterestBoards, oauthConfig } from "../src/oauth/providers.js";
import { pinterestRedirectUri } from "../src/publicUrl.js";
import { validateDraftForPublish } from "../src/publish/validate.js";
import { cookieValue, googleLoginFetch, googleSignIn, withSelfServeDesk } from "./helpers/selfServeDesk.js";

const START = Date.parse("2026-12-25T15:00:00.000Z");
const DAY = 86_400_000;
const API = "https://api.pinterest.com/v5";
const APP = { POSTPATH_PINTEREST_CLIENT_ID: "pin-client", POSTPATH_PINTEREST_CLIENT_SECRET: "pin-secret" };
const BASIC = `Basic ${Buffer.from("pin-client:pin-secret").toString("base64")}`;
const PIN = "813744226420795884";
const IMAGE = "https://example.com/a.jpg";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const RECIPES = { id: "101", name: "Recipes" };
const TRAVEL = { id: "102", name: "Travel" };
const BETA_BOARD = { id: "201", name: "Beta board" };

const reply = (status, body = {}) => new Response(JSON.stringify(body), { status });
const created = () => reply(201, { id: PIN });
const refused = async (work) => work.then(() => assert.fail("should have been refused"), (error) => error);
const connectionFor = (engine, brand) => engine.store.listConnections(brand).find((row) => row.platform === "pinterest");

/** Two brands, each with its own Pinterest account. `answer` replies to the create-Pin call. */
async function withPinterest(fn, { answer = created, extra, env = APP, secrets = {} } = {}) {
  const home = mkdtempSync(join(tmpdir(), "postpath-pinterest-"));
  const clock = { now: START };
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const href = String(url);
    const call = { url: href, method: init.method || "GET", headers: init.headers || {}, body: init.body };
    if (typeof init.body === "string") call.json = JSON.parse(init.body);
    calls.push(call);
    const special = await extra?.(href, init);
    if (special) return special;
    if (href.endsWith("/user_account")) return reply(200, { id: "1", username: "acme" });
    if (href.endsWith("/pins")) return answer(call);
    throw new Error(`unexpected fetch ${href}`);
  };
  const settings = { POSTPATH_NO_BROWSER: "1", ...env };
  const engine = createEngine({ home, env: settings, now: () => clock.now, fetchImpl });
  for (const [id, account, boards] of [["acme", "1", [RECIPES, TRAVEL]], ["beta", "2", [BETA_BOARD]]]) {
    await engine.upsertProfile({ id, name: id });
    engine.store.saveConnection(
      { profile_id: id, platform: "pinterest", pinterest_user_id: account, account_label: `@${id}`, boards, board_id: boards[0].id, board_name: boards[0].name },
      { access_token: `token-${id}`, expires_at: new Date(START + 60 * DAY).toISOString(), ...secrets },
    );
  }
  const draft = async (fields = {}) => (await engine.createDraft({ profile_id: "acme", platform: "pinterest", title: "Soup", description: "Warm soup", media_url: IMAGE, allow_duplicate: true, ...fields })).post;
  /** What the owner's Approve button does: post now, or keep the time it was given. */
  const approve = async (post, fields = {}) => {
    const decided = await engine.ownerDecide({ post_id: post.id, decision: "approve", ...fields });
    return fields.scheduled_at ? decided : engine.publishPost({ post_id: post.id });
  };
  const pins = () => calls.filter((call) => call.url.endsWith("/pins"));
  try {
    await fn({ settings, engine, clock, calls, draft, approve, pins, read: (id) => engine.store.getPost(id) });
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
  const call = async (name, args) => {
    const result = await client.callTool({ name, arguments: args });
    return { failed: Boolean(result.isError), text: result.content[0].text };
  };
  try {
    await fn(client, call);
  } finally {
    await client.close();
    await server.close();
  }
}

/** The real desk over HTTP: a signed-in owner with two brands. */
async function withDesk(port, fn, { envExtra = APP, boards = [RECIPES, TRAVEL] } = {}) {
  const pinterest = [];
  const account = { boards };
  const extra = async (href, init = {}) => {
    pinterest.push({ href, init });
    if (href === `${API}/oauth/token`) return reply(200, { access_token: "pin-token", refresh_token: "pin-refresh", expires_in: 2_592_000, refresh_token_expires_in: 5_184_000, scope: "user_accounts:read,boards:read,pins:read,pins:write" });
    if (href === `${API}/user_account`) return reply(200, { id: "1", username: "acmecooks", profile_image: "https://i.pinimg.com/a.jpg" });
    if (href.startsWith(`${API}/boards?`)) return reply(200, { items: account.boards, bookmark: null });
    throw new Error(`unexpected fetch ${href}`);
  };
  await withSelfServeDesk({ port, envExtra, fetchImpl: googleLoginFetch({ extra }) }, async ({ base, runtime }) => {
    const { cookie } = await googleSignIn(base);
    const { id: tenantId } = runtime.tenantFromRequest({ headers: { cookie } });
    runtime.tenants.updateTenant(tenantId, { plan: "agency", max_brands: 15, subscription_status: "active", trial_conversion_status: "converted" });
    const engine = runtime.engineFor(tenantId);
    for (const [id, name] of [["acme", "Acme"], ["beta", "Beta"]]) await engine.upsertProfile({ id, name });
    const get = (path, more = "") => fetch(new URL(new URL(path, base).pathname + new URL(path, base).search, base), { headers: { cookie: `${cookie}; ${more}` }, redirect: "manual" });
    /** Follows redirects to Pinterest as a browser would, pressing the one start button a page offers. */
    const begin = async (brand, first = `/connect/start?provider=pinterest&brand=${brand}`) => {
      let nonce = "";
      let next = first;
      for (let hop = 0; hop < 6; hop += 1) {
        const res = await get(next, nonce);
        nonce = cookieValue(res, "postpath_oauth_nonce") || nonce;
        next = res.headers.get("location") || /href="(\/connect\/[^"]+\/start\?provider=pinterest)"/.exec(await res.text())?.[1];
        assert.ok(next, `no way on from hop ${hop}: ${res.status}`);
        if (next.startsWith("https://www.pinterest.com/")) return { authorize: new URL(next), nonce };
      }
      return assert.fail("never reached Pinterest");
    };
    const callback = (state, nonce, code = "ok") => get(`/connect/pinterest/callback?code=${code}&state=${encodeURIComponent(state)}`, nonce);
    const post = (path, fields, origin = "https://mcp.postpath.test") =>
      fetch(`${base}${path}`, { method: "POST", headers: { cookie, origin, accept: "text/html" }, body: new URLSearchParams(fields), redirect: "manual" });
    /** Signs in to Pinterest from a brand and returns the mapping page's path. */
    const signIn = async (brand) => {
      const { authorize, nonce } = await begin(brand);
      const back = await callback(authorize.searchParams.get("state"), nonce);
      assert.equal(back.status, 302, await back.clone().text());
      return new URL(back.headers.get("location"), "http://x").pathname;
    };
    await fn({ base, engine, get, begin, callback, post, signIn, pinterest, account, cookie });
  });
}

const row0 = (brand, fields = {}) => ({ pick_0: "1", profile_id_0: brand, platform_0: "pinterest", pinterest_user_id_0: "1", ...fields });

test("Pinterest needs both credentials, a callback on this server, and an address on pinterest.com", () => {
  const base = { POSTPATH_PUBLIC_BASE_URL: "https://mcp.postpath.test" };
  assert.equal(pinterestConfigured(base), false);
  assert.equal(pinterestConfigured({ ...base, POSTPATH_PINTEREST_CLIENT_ID: "x" }), false);
  assert.equal(pinterestConfigured({ ...base, POSTPATH_PINTEREST_CLIENT_SECRET: "x" }), false);
  assert.equal(pinterestConfigured({ ...base, ...APP }), true);
  assert.equal(pinterestRedirectUri(base), "https://mcp.postpath.test/connect/pinterest/callback");
  assert.equal(pinterestRedirectUri({ ...base, POSTPATH_PINTEREST_REDIRECT_URI: "https://evil.test/connect/pinterest/callback" }), "");
  assert.equal(pinterestRedirectUri({ ...base, POSTPATH_PINTEREST_REDIRECT_URI: "https://mcp.postpath.test/connect/linkedin/callback" }), "");
  assert.equal(pinterestConfigured({ ...base, ...APP, POSTPATH_PINTEREST_REDIRECT_URI: "https://evil.test/x" }), false);

  const apiBase = (value) => oauthConfig({ ...base, ...APP, POSTPATH_PINTEREST_API_BASE: value }).pinterest.apiBase;
  assert.equal(apiBase(undefined), API);
  assert.equal(apiBase("https://api-sandbox.pinterest.com/v5/"), "https://api-sandbox.pinterest.com/v5");
  for (const bad of ["http://api.pinterest.com/v5", "https://pinterest.com.evil.test/v5", "https://evilpinterest.com/v5", "https://u:p@api.pinterest.com/v5", "nonsense"]) {
    assert.equal(apiBase(bad), "", bad);
    assert.equal(pinterestConfigured({ ...base, ...APP, POSTPATH_PINTEREST_API_BASE: bad }), false, bad);
  }
});

test("the owner connects a Pinterest account to one brand and picks its default board", async () => {
  await withDesk(48821, async ({ engine, get, begin, callback, post, pinterest, signIn }) => {
    assert.match(await (await get("/?tab=socials&brand=acme")).text(), /provider=pinterest&(amp;)?brand=acme"[^>]*>Connect Pinterest</);
    const { authorize, nonce } = await begin("acme");
    assert.equal(`${authorize.origin}${authorize.pathname}`, "https://www.pinterest.com/oauth/");
    assert.equal(authorize.searchParams.get("scope"), "user_accounts:read,boards:read,pins:read,pins:write");
    assert.equal(authorize.searchParams.get("client_id"), "pin-client");
    assert.equal(authorize.searchParams.get("response_type"), "code");
    assert.equal(authorize.searchParams.get("redirect_uri"), "https://mcp.postpath.test/connect/pinterest/callback");
    assert.doesNotMatch(authorize.href, /pin-secret/);

    const back = await callback(authorize.searchParams.get("state"), nonce);
    assert.equal(back.status, 302, await back.clone().text());
    const token = pinterest.find((call) => call.href.endsWith("/oauth/token"));
    assert.equal(token.init.method, "POST");
    assert.equal(token.init.headers.authorization, BASIC);
    assert.deepEqual(Object.fromEntries(new URLSearchParams(token.init.body)), {
      grant_type: "authorization_code",
      code: "ok",
      redirect_uri: "https://mcp.postpath.test/connect/pinterest/callback",
      continuous_refresh: "true",
    });
    const path = new URL(back.headers.get("location"), "http://x").pathname;
    const page = await (await get(path)).text();
    assert.match(page, /@acmecooks/);
    assert.match(page, /name="pinterest_user_id_0" value="1"/);
    assert.match(page, /<option value="102">Travel<\/option>/);
    assert.doesNotMatch(page, /<option value="beta"/, "another brand is not offered");
    assert.equal(connectionFor(engine, "acme"), undefined, "nothing is connected before the owner confirms");

    assert.equal((await post(`${path}/link`, row0("beta"))).status, 409);
    assert.equal((await post(`${path}/link`, row0("acme", { board_id_0: "201" }))).status, 400, "a board from elsewhere");
    assert.deepEqual([connectionFor(engine, "acme"), connectionFor(engine, "beta")], [undefined, undefined]);

    const saved = await post(`${path}/link`, row0("acme", { board_id_0: "102" }));
    assert.ok(saved.status < 400, await saved.clone().text());
    const row = connectionFor(engine, "acme");
    assert.deepEqual([row.pinterest_user_id, row.account_label, row.status, row.board_id, row.board_name], ["1", "@acmecooks", "connected", "102", "Travel"]);
    assert.doesNotMatch(JSON.stringify(row), /pin-token|pin-refresh/);
    assert.doesNotMatch(JSON.stringify(engine.store.getConnection("acme", "pinterest")), /pin-token|pin-refresh/, "the login is encrypted at rest");
    const secrets = engine.store.readSecrets("acme", "pinterest");
    assert.deepEqual([secrets.access_token, secrets.refresh_token], ["pin-token", "pin-refresh"]);
    assert.ok(Math.abs(Date.parse(secrets.expires_at) - Date.now() - 30 * DAY) < 60_000);
    assert.ok(Math.abs(Date.parse(secrets.refresh_expires_at) - Date.now() - 60 * DAY) < 60_000);

    // The same account cannot be moved to a second brand by starting there.
    const second = await signIn("beta");
    assert.equal((await post(`${second}/link`, row0("beta"))).status, 409);
    assert.equal(connectionFor(engine, "beta"), undefined);

    // Signing in again without touching the board keeps the one that was chosen.
    const third = await signIn("acme");
    assert.match(await (await get(third)).text(), /<option value="102" selected>/);
    assert.ok((await post(`${third}/link`, row0("acme"))).status < 400);
    assert.equal(connectionFor(engine, "acme").board_id, "102");
  });
});

test("a Pinterest callback with a bad state, no nonce, or no session connects nothing", async () => {
  await withDesk(48823, async ({ base, begin, callback, pinterest }) => {
    const { authorize, nonce } = await begin("acme");
    const state = authorize.searchParams.get("state");
    for (const res of [await callback("forged", nonce), await callback(`${state}x`, nonce), await callback(state, "")]) {
      assert.ok(res.status >= 400, String(res.status));
    }
    const signedOut = await fetch(`${base}/connect/pinterest/callback?code=ok&state=${encodeURIComponent(state)}`, { headers: { cookie: nonce }, redirect: "manual" });
    assert.equal(signedOut.status, 401);
    assert.deepEqual(pinterest, [], "no code was exchanged");
    assert.equal((await callback(state, nonce)).status, 302);
    assert.ok((await callback(state, nonce)).status >= 400, "a state works once");
  });
});

test("the owner changes or refreshes the default board under Socials, for that brand only", async () => {
  await withDesk(48825, async ({ engine, get, post, signIn, account }) => {
    const path = await signIn("acme");
    await post(`${path}/link`, row0("acme"));
    assert.equal(connectionFor(engine, "acme").board_id, null, "two boards need a choice");
    const { post: pin } = await engine.createDraft({ profile_id: "acme", platform: "pinterest", description: "Soup", media_url: IMAGE });
    assert.equal(pin.board_id, null);
    const review = await (await get("/owner")).text();
    assert.match(review, /No Pinterest board chosen yet/);

    const form = "/workspace/pinterest/board";
    assert.equal((await post(form, { profile_id: "acme", board_id: "101" }, "https://evil.test")).status, 403);
    assert.equal((await post(form, { profile_id: "acme", board_id: "999" })).status, 400);
    assert.equal(connectionFor(engine, "acme").board_id, null);
    assert.equal((await post(form, { profile_id: "acme", board_id: "101" })).status, 303);
    assert.deepEqual([connectionFor(engine, "acme").board_name, engine.store.getPost(pin.id).board_id], ["Recipes", "101"], "a waiting Pin gets the board");
    assert.match(await (await get("/?tab=socials&brand=acme")).text(), /<option value="101" selected>Recipes/);
    assert.match(await (await get("/owner")).text(), /Board: Recipes/);

    account.boards = [RECIPES, { id: "103", name: "Fresh <b>" }];
    assert.equal((await post(form, { profile_id: "acme", action: "refresh" })).status, 303);
    const page = await (await get("/?tab=socials&brand=acme")).text();
    assert.match(page, /<option value="101" selected>/);
    assert.match(page, /Fresh &lt;b&gt;/);
    assert.doesNotMatch(page, /Travel/);
    assert.equal((await post(form, { profile_id: "beta", board_id: "101" })).status, 409, "Beta has no Pinterest account");
  });
});

test("reconnecting renews the same account's login, keeps its board, and leaves other brands alone", async () => {
  await withDesk(48827, async ({ engine, begin, callback }) => {
    for (const [brand, id, board] of [["acme", "1", TRAVEL], ["beta", "2", BETA_BOARD]]) {
      engine.store.saveConnection({ profile_id: brand, platform: "pinterest", pinterest_user_id: id, account_label: brand, boards: [board], board_id: board.id, board_name: board.name, status: "needs_reconnect" }, { access_token: `old-${brand}` });
    }
    const { authorize, nonce } = await begin("acme", "/reconnect/pinterest?brand=acme");
    const back = await callback(authorize.searchParams.get("state"), nonce);
    assert.ok(back.status < 400, await back.clone().text());
    const row = connectionFor(engine, "acme");
    assert.deepEqual([row.status, row.board_id, engine.store.readSecrets("acme", "pinterest").access_token], ["connected", "102", "pin-token"]);
    assert.equal(engine.store.getConnection("acme", "pinterest").boards.length, 2);
    assert.deepEqual([connectionFor(engine, "beta").status, engine.store.readSecrets("beta", "pinterest").access_token], ["needs_reconnect", "old-beta"]);
  });
});

test("disconnecting Pinterest removes its login and leaves the brand's other accounts", async () => {
  await withDesk(48829, async ({ engine, post }) => {
    engine.store.saveConnection({ profile_id: "acme", platform: "pinterest", pinterest_user_id: "1", account_label: "@a", boards: [RECIPES] }, { access_token: "t" });
    engine.store.saveConnection({ profile_id: "acme", platform: "youtube", channel_id: "UC1", account_label: "Channel" }, { access_token: "y" });
    const res = await post("/workspace/disconnect", { profile_id: "acme", platform: "pinterest", confirm: "1" });
    assert.ok(res.status < 400, await res.clone().text());
    assert.deepEqual(engine.store.listConnections("acme").map((row) => row.platform), ["youtube"]);
    assert.ok(!engine.store.readSecrets("acme", "pinterest")?.access_token);
  });
});

test("without Pinterest credentials nothing offers it and starting it fails cleanly", async () => {
  await withDesk(48831, async ({ get, engine }) => {
    const socials = await (await get("/?tab=socials&brand=acme")).text();
    assert.doesNotMatch(socials, /provider=pinterest/);
    assert.match(socials, /More platforms \(LinkedIn, X, TikTok, Pinterest/);
    const res = await get("/connect/start?provider=pinterest&brand=acme");
    assert.ok(res.status >= 400 && res.status < 500, String(res.status));
    assert.match(await res.text(), /not set up/);
    assert.equal((await refused(engine.createDraft({ profile_id: "acme", platform: "pinterest", description: "x", media_url: IMAGE }))).code, "invalid_platform");
    await withClient(engine, { POSTPATH_NO_BROWSER: "1" }, async (client) => {
      const { tools } = await client.listTools();
      const create = tools.find((row) => row.name === "create_draft").inputSchema.properties;
      assert.deepEqual([create.platform.enum, create.board_id, create.link, create.alt_text], [["facebook", "instagram"], undefined, undefined, undefined]);
      assert.doesNotMatch(JSON.stringify(tools) + client.getInstructions(), /Pinterest/);
    });
  }, { envExtra: {} });
});

test("a server that loses its Pinterest credentials sends no Pin", async () => {
  await withPinterest(async ({ settings, draft, approve, engine, calls, read }) => {
    const post = await draft();
    await approve(post, { scheduled_at: new Date(START).toISOString() });
    delete settings.POSTPATH_PINTEREST_CLIENT_SECRET;
    await engine.publishDue();
    assert.deepEqual([read(post.id).status, connectionFor(engine, "acme").status], ["failed", "connected"]);
    assert.ok(!calls.some((call) => call.url.endsWith("/pins")));
  });
});

test("board lists follow every bookmark, even past an empty page, and stop when one repeats", async () => {
  const config = oauthConfig(APP);
  const asked = [];
  const pages = { "": { items: [], bookmark: "a" }, a: { items: [RECIPES], bookmark: "b" }, b: { items: [TRAVEL, { id: "../x", name: "bad" }], bookmark: "b" } };
  const fetchImpl = async (url) => {
    asked.push(new URL(url).searchParams.get("bookmark") || "");
    return reply(200, pages[asked.at(-1)]);
  };
  assert.deepEqual(await listPinterestBoards("t", config, fetchImpl), [RECIPES, TRAVEL]);
  assert.deepEqual(asked, ["", "a", "b"]);
});

test("an image Pin waits for approval, then goes out with its real Pin address", async () => {
  await withPinterest(async ({ engine, draft, approve, pins, read }) => {
    const post = await draft({ link_url: "https://example.com/soup", alt_text: "A bowl of soup" });
    assert.deepEqual([post.board_id, post.board_name], ["101", "Recipes"], "the default board is saved on the draft");
    assert.throws(() => engine.assertApprovedForAssistant(read(post.id)));
    assert.equal(pins().length, 0);
    await approve(post);
    const [call] = pins();
    assert.deepEqual([call.url, call.method, call.headers.authorization], [`${API}/pins`, "POST", "Bearer token-acme"]);
    assert.deepEqual(call.json, {
      board_id: "101",
      title: "Soup",
      description: "Warm soup",
      link: "https://example.com/soup",
      alt_text: "A bowl of soup",
      media_source: { source_type: "image_url", url: IMAGE },
    });
    const saved = read(post.id);
    assert.deepEqual([saved.status, saved.platform_post_id, saved.published_url], ["published", PIN, `https://www.pinterest.com/pin/${PIN}/`]);
  });
});

test("an uploaded image is sent inside the Pin", async () => {
  await withPinterest(async ({ engine, draft, approve, pins, read }) => {
    const { asset } = await engine.stageMedia({ filename: "a.png", bytes_base64: PNG.toString("base64"), mime: "image/png" });
    const post = await draft({ media: [asset.id], media_url: undefined, title: "", description: "Just words" });
    await approve(post);
    assert.deepEqual(pins()[0].json, {
      board_id: "101",
      description: "Just words",
      media_source: { source_type: "image_base64", content_type: "image/png", data: PNG.toString("base64") },
    });
    assert.equal(read(post.id).status, "published");
  });
});

test("the sandbox address is used for every call when it is set", async () => {
  const sandbox = "https://api-sandbox.pinterest.com/v5";
  await withPinterest(async ({ draft, approve, calls, pins }) => {
    await approve(await draft());
    assert.equal(pins().length, 1);
    assert.ok(calls.every((call) => call.url.startsWith(`${sandbox}/`)), calls.map((call) => call.url).join());
  }, { env: { ...APP, POSTPATH_PINTEREST_API_BASE: sandbox } });
});

test("changing the board, link, or alt text voids the approval; changing the default board does not redirect a Pin", async () => {
  for (const change of [{ board_id: "102" }, { link_url: "https://example.com/b" }, { alt_text: "New" }]) {
    await withPinterest(async ({ engine, draft, approve, pins, read }) => {
      const post = await draft();
      await approve(post, { scheduled_at: new Date(START + DAY).toISOString() });
      await engine.updateDraft({ post_id: post.id, ...change });
      assert.throws(() => engine.assertApprovedForAssistant(read(post.id)));
      await engine.publishDue();
      assert.equal(pins().length, 0);
    });
  }
  await withPinterest(async ({ engine, draft, approve, pins }) => {
    await approve(await draft(), { scheduled_at: new Date(START).toISOString() });
    await engine.setPinterestBoard({ profile_id: "acme", board_id: "102" });
    await engine.publishDue();
    assert.equal(pins()[0].json.board_id, "101", "it goes where the owner approved it");
    assert.equal((await draft({ description: "Next" })).board_id, "102");
  });
});

test("a board that is gone sends waiting Pins to the new default, which needs a new approval", async () => {
  const extra = (href) => (href.includes("/boards?") ? reply(200, { items: [TRAVEL] }) : null);
  await withPinterest(async ({ engine, draft, approve, clock, pins, read }) => {
    const at = new Date(START + DAY).toISOString();
    const post = await draft();
    await approve(post, { scheduled_at: at });
    await engine.setPinterestBoard({ profile_id: "acme" });
    const moved = read(post.id);
    assert.deepEqual([moved.board_id, moved.scheduled_at], ["102", at]);
    assert.throws(() => engine.assertApprovedForAssistant(moved));
    clock.now += 2 * DAY;
    await engine.publishDue();
    assert.equal(pins().length, 0);
  }, { extra });
});

test("a Pin without a board cannot be approved", async () => {
  await withPinterest(async ({ engine, draft, approve, pins }) => {
    engine.store.saveBoards("acme", { boards: [RECIPES, TRAVEL], board_id: null, board_name: null });
    const made = await engine.createDraft({ profile_id: "acme", platform: "pinterest", description: "x", media_url: IMAGE, allow_duplicate: true });
    assert.match(made.board_note, /no default Pinterest board/);
    assert.equal((await refused(approve(made.post))).code, "board_required");
    const practice = await engine.createDraft({ profile_id: "acme", platform: "pinterest", description: "Practice", sample_only: true });
    await engine.ownerDecide({ post_id: practice.post.id, decision: "approve" });
    await approve(await draft({ board_id: "102", media_url: IMAGE.replace(/(\.[a-z0-9]+)$/i, "-ok$1"), description: "Ready pin" }));
    assert.deepEqual(pins().map((call) => call.json.board_id), ["102"]);
  });
});

test("bad boards, links, and attachments are refused without changing the saved draft", async () => {
  const extra = (href) => (href.includes("/boards?") ? reply(200, { items: [RECIPES, TRAVEL] }) : null);
  await withPinterest(async ({ engine, draft, read }) => {
    for (const board_id of ["201", "999", "../pins"]) assert.equal((await refused(draft({ board_id }))).code, "invalid_board", board_id);
    for (const link_url of ["javascript:alert(1)", "example.com", "https://user:pw@example.com/"]) assert.equal((await refused(draft({ link_url }))).code, "invalid_link");
    const facebook = (fields) => refused(engine.createDraft({ profile_id: "acme", platform: "facebook", caption: "x", ...fields }));
    assert.equal((await facebook({ board_id: "101" })).code, "invalid_board");
    assert.equal((await facebook({ alt_text: "x" })).code, "invalid_alt_text");
    assert.equal((await facebook({ link_url: "https://example.com" })).code, "invalid_link");
    const post = await draft();
    const before = read(post.id);
    for (const change of [{ board_id: "201" }, { media_url: "https://example.com/a.mp4" }]) {
      await refused(engine.updateDraft({ post_id: post.id, description: "Changed", ...change }));
      assert.deepEqual(read(post.id), before);
    }
  }, { extra });
});

for (const [status, name] of [[429, "a rate limit"], [503, "an outage"]]) {
  test(`Pinterest: ${name} (${status}) is tried again after 2, 10, and 30 minutes, then fails`, async () => {
    await withPinterest(async ({ engine, clock, draft, approve, pins, read }) => {
      const post = await draft();
      await approve(post, { scheduled_at: new Date(START).toISOString() });
      for (const minutes of [2, 10, 30]) {
        const { results } = await engine.publishDue();
        assert.equal(results[0].retry_at, new Date(clock.now + minutes * 60_000).toISOString());
        assert.equal(read(post.id).status, "scheduled");
        assert.equal((await engine.publishDue()).count, 0);
        clock.now += minutes * 60_000;
      }
      await engine.publishDue();
      assert.deepEqual([read(post.id).status, pins().length], ["failed", 4]);
    }, { answer: () => reply(status, { code: 8, message: "Busy" }) });

    let failures = 1;
    await withPinterest(async ({ engine, clock, draft, approve, pins, read }) => {
      const post = await draft();
      await approve(post, { scheduled_at: new Date(START).toISOString() });
      await engine.publishDue();
      clock.now += 2 * 60_000;
      await engine.publishDue();
      await engine.publishDue();
      assert.deepEqual([read(post.id).status, pins().length], ["published", 2]);
    }, { answer: () => (failures-- > 0 ? reply(status, { code: 8, message: "Busy" }) : created()) });
  });
}

test("a Pin that may already be live is never sent twice", async () => {
  const dropped = () => { throw new TypeError("fetch failed", { cause: { code: "ECONNRESET" } }); };
  for (const answer of [() => reply(504, { message: "timeout" }), () => new Response("<html>bad gateway</html>", { status: 502 }), () => reply(201), dropped]) {
    await withPinterest(async ({ engine, clock, draft, approve, pins, read }) => {
      const post = await draft();
      await approve(post, { scheduled_at: new Date(START).toISOString() });
      await engine.publishDue();
      clock.now += DAY;
      await engine.publishDue();
      assert.deepEqual([read(post.id).status, pins().length], ["delivery_uncertain", 1]);
    }, { answer });
  }
});

test("an ordinary refusal is not retried, and an ended login asks for a reconnect", async () => {
  await withPinterest(async ({ engine, draft, approve, pins, read }) => {
    const post = await draft();
    await approve(post, { scheduled_at: new Date(START).toISOString() });
    await engine.publishDue();
    assert.deepEqual([read(post.id).status, pins().length], ["failed", 1]);
  }, { answer: () => reply(400, { code: 1, message: "Invalid image" }) });

  await withPinterest(async ({ engine, draft, approve }) => {
    await approve(await draft()).catch(() => {});
    assert.equal(connectionFor(engine, "acme").status, "needs_reconnect");
    assert.equal(connectionFor(engine, "beta").status, "connected");
  }, { answer: () => reply(401, { code: 2, message: "Authentication failed." }) });
});

test("an expired login is renewed with its refresh token, and needs a reconnect when it cannot be", async () => {
  const expired = { expires_at: new Date(START - DAY).toISOString(), refresh_token: "r1" };
  const renew = (status, body) => (href) => (href.endsWith("/oauth/token") ? reply(status, body) : null);
  await withPinterest(async ({ engine, calls, draft, approve, pins }) => {
    await approve(await draft());
    const token = calls.find((call) => call.url === `${API}/oauth/token`);
    assert.equal(token.headers.authorization, BASIC);
    assert.deepEqual(Object.fromEntries(new URLSearchParams(token.body)), { grant_type: "refresh_token", refresh_token: "r1", continuous_refresh: "true" });
    assert.equal(pins()[0].headers.authorization, "Bearer renewed");
    const secrets = engine.store.readSecrets("acme", "pinterest");
    assert.deepEqual([secrets.access_token, secrets.refresh_token, secrets.expires_at], ["renewed", "r2", new Date(START + 30 * DAY).toISOString()]);
    assert.equal(engine.store.readSecrets("beta", "pinterest").access_token, "token-beta");
  }, { extra: renew(200, { access_token: "renewed", refresh_token: "r2", expires_in: 2_592_000 }), secrets: expired });

  for (const options of [{ extra: renew(401, { code: 2 }), secrets: expired }, { secrets: { expires_at: expired.expires_at } }]) {
    await withPinterest(async ({ engine, draft, approve, pins }) => {
      await approve(await draft()).catch(() => {});
      assert.equal(pins().length, 0);
      assert.equal(connectionFor(engine, "acme").status, "needs_reconnect");
    }, options);
  }

  // An outage while renewing happens before the Pin exists, so trying again is safe.
  await withPinterest(async ({ engine, draft, approve, pins, read }) => {
    const post = await draft();
    await approve(post, { scheduled_at: new Date(START).toISOString() });
    await engine.publishDue();
    assert.deepEqual([read(post.id).status, pins().length, connectionFor(engine, "acme").status], ["scheduled", 0, "connected"]);
  }, { extra: renew(503, {}), secrets: expired });
});

test("each brand pins only to its own Pinterest account and boards", async () => {
  await withPinterest(async ({ engine, clock, draft, approve, pins, read }) => {
    await approve(await draft({ profile_id: "beta", description: "From Beta" }));
    assert.deepEqual([pins()[0].json.board_id, pins()[0].headers.authorization], ["201", "Bearer token-beta"]);

    // Even a draft altered in storage to name another brand's board goes nowhere.
    const tampered = await draft({ description: "Wrong board" });
    engine.store.savePost({ ...read(tampered.id), board_id: "201" });
    assert.equal((await refused(approve(tampered))).code, "board_required");
    assert.equal(pins().length, 1);

    // Approved for one account, then the brand's account is swapped: the approval does not carry over.
    const post = await draft({ description: "For the first account" });
    await approve(post, { scheduled_at: new Date(START + 31 * DAY).toISOString() });
    const swap = () => engine.store.saveConnection({ ...engine.store.getConnection("acme", "pinterest"), pinterest_user_id: "3" }, { access_token: "token-other", expires_at: new Date(START + 60 * DAY).toISOString() });
    assert.throws(swap, { code: "account_swap_cooldown" });
    clock.now += 31 * DAY;
    swap();
    await engine.publishDue();
    assert.equal(pins().length, 1);
    assert.notEqual(read(post.id).status, "published");

    // With no Pinterest of its own, a brand cannot borrow another's.
    await engine.upsertProfile({ id: "gamma", name: "gamma" });
    assert.equal((await refused(draft({ profile_id: "gamma", board_id: "101" }))).code, "not_connected");
    const orphan = await draft({ profile_id: "gamma" });
    assert.equal((await refused(approve(orphan))).code, "board_required");
    assert.equal(pins().length, 1);
  });
});

test("assistants can draft Pins and list one brand's boards, but not approve or choose the default", async () => {
  await withPinterest(async ({ engine, pins }) => {
    await withClient(engine, APP, async (client, call) => {
      const { tools } = await client.listTools();
      const shape = (name) => tools.find((row) => row.name === name).inputSchema.properties;
      assert.deepEqual(shape("create_draft").platform.enum, ["facebook", "instagram", "pinterest"]);
      for (const name of ["create_draft", "update_draft"]) for (const field of ["board_id", "title", "link", "alt_text"]) assert.ok(shape(name)[field], `${name}.${field}`);
      assert.deepEqual(shape("connect_socials").network.enum, ["meta", "pinterest"]);
      assert.match(client.getInstructions(), /Pinterest publishes image Pins/);
      assert.ok(!tools.some((row) => /board/.test(row.name)));

      const accounts = await call("list_accounts", { profile_id: "acme" });
      assert.match(accounts.text, /Recipes[\s\S]*Travel/);
      assert.doesNotMatch(accounts.text, /Beta board|token-/);
      const pin = { profile_id: "acme", platform: "pinterest", description: "Soup", media_url: IMAGE };
      const made = await call("create_draft", { ...pin, title: "T", link: "https://example.com/s", alt_text: "Bowl", board_id: "102" });
      assert.equal(made.failed, false, made.text);
      const post = engine.store.listPosts().find((row) => row.platform === "pinterest");
      assert.deepEqual([post.link_url, post.alt_text, post.board_name], ["https://example.com/s", "Bowl", "Travel"]);
      assert.equal((await call("update_draft", { post_id: post.id, link: "", board_id: "" })).failed, false);
      assert.deepEqual([engine.store.getPost(post.id).link_url, engine.store.getPost(post.id).board_name], [null, "Recipes"]);
      assert.equal((await call("create_draft", { ...pin, description: "d".repeat(801) })).failed, true);
      assert.equal((await call("publish_post", { post_id: post.id })).failed, true, "Review needs the owner");
      assert.equal((await call("schedule_post", { post_id: post.id, scheduled_at: new Date(START + DAY).toISOString() })).failed, true);
      assert.equal(pins().length, 0);
    });
  });
});

test("the health check reports a Pinterest login that ended", async () => {
  await withPinterest(async ({ engine }) => {
    await engine.checkAccountHealth({ profile_id: "acme" });
    assert.equal(connectionFor(engine, "acme").status, "needs_reconnect");
    assert.equal(connectionFor(engine, "beta").status, "connected");
  }, { extra: (href) => (href.endsWith("/user_account") ? reply(401, { code: 2 }) : null) });
  await withPinterest(async ({ engine }) => {
    await engine.checkAccountHealth({ profile_id: "acme" });
    assert.equal(connectionFor(engine, "acme").status, "connected", "an outage is not an ended login");
  }, { extra: (href) => (href.endsWith("/user_account") ? reply(503, {}) : null) });
});

test("Pinterest's own limits: one image, no video, 100 and 800 characters", async () => {
  const check = (fields) => validateDraftForPublish({ platform: "pinterest", description: "Hi", media_url: IMAGE, ...fields });
  assert.equal(check({}).ok, true);
  assert.equal(check({ media_url: null }).ok, false);
  assert.equal(check({ media_url: "http://example.com/a.jpg" }).ok, false);
  assert.equal(check({ media_url: "https://example.com/a.mp4", media_content_type: "video/mp4" }).ok, false);
  assert.equal(check({ media: ["asset_1", "asset_2"], media_content_type: "image/png" }).ok, false);
  assert.equal(check({ media: ["asset_1"], media_url: null, media_content_type: "image/gif" }).ok, false);
  await withPinterest(async ({ draft, approve, pins }) => {
    const post = await draft({ title: "t".repeat(150), description: "d".repeat(900) });
    assert.deepEqual([post.title.length, post.description.length], [100, 800], "the owner approves exactly what is sent");
    await approve(post);
    assert.deepEqual([pins()[0].json.title.length, pins()[0].json.description.length], [100, 800]);
  });
});

test("content hashes of posts without a board or alt text are unchanged", () => {
  const post = { profile_id: "acme", platform: "facebook", caption: "x" };
  assert.equal(draftContentHash(post), draftContentHash({ ...post, board_id: null, alt_text: null }));
  assert.notEqual(draftContentHash(post), draftContentHash({ ...post, board_id: "1" }));
  assert.notEqual(draftContentHash(post), draftContentHash({ ...post, alt_text: "a" }));
});

test("the old Pinterest variable names are gone", () => {
  for (const file of ["../src/oauth/providers.js", "../src/envFile.js", "../src/desk/server.js"]) {
    assert.doesNotMatch(readFileSync(new URL(file, import.meta.url), "utf8"), /PINTEREST_APP_(ID|SECRET)/);
  }
});
