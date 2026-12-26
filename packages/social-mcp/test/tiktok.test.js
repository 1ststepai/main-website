import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { draftContentHash } from "../src/approval.js";
import { createEngine } from "../src/engine.js";
import { tiktokConfigured } from "../src/livePlatforms.js";
import { createSocialMcpServer } from "../src/mcp/tools.js";
import { oauthConfig, TIKTOK_SCOPES } from "../src/oauth/providers.js";
import { tiktokRedirectUri } from "../src/publicUrl.js";
import { fetchTikTokUser, normalizeTikTokOptions, queryCreatorInfo, tiktokSecrets, waitForPublishStatus } from "../src/publish/tiktok.js";
import { validateDraftForPublish } from "../src/publish/validate.js";
import { cookieValue, googleLoginFetch, googleSignIn, withSelfServeDesk } from "./helpers/selfServeDesk.js";

const START = Date.parse("2026-12-26T15:00:00.000Z");
const DAY = 86_400_000;
const APP = { POSTPATH_TIKTOK_CLIENT_KEY: "tt-key", POSTPATH_TIKTOK_CLIENT_SECRET: "tt-secret", TIKTOK_DIRECT_POST_APPROVED: "true" };
const API = "https://open.tiktokapis.com/v2";
const OPEN_ACME = "oid-acme";
const OPEN_BETA = "oid-beta";
const PUBLISH_ID = "v_pub_file~v2.123456789";
const VIDEO_ID = "7123456789012345678";
const UPLOAD = "https://upload.example.tiktokapis.com/video";
/** Minimal ISO BMFF so stageMedia accepts the bytes as video/mp4. */
const TINY_MP4 = Buffer.from([
  0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0x00, 0x00, 0x02, 0x00, 0x69, 0x73, 0x6f, 0x6d, 0x6d, 0x70, 0x34, 0x31,
]);

const CREATOR = {
  creator_avatar_url: "https://example.com/a.jpg",
  creator_username: "acmecooks",
  creator_nickname: "Acme Cooks",
  privacy_level_options: ["PUBLIC_TO_EVERYONE", "MUTUAL_FOLLOW_FRIENDS", "SELF_ONLY"],
  comment_disabled: false,
  duet_disabled: true,
  stitch_disabled: false,
  max_video_post_duration_sec: 60,
};

const reply = (status, body = {}) => new Response(JSON.stringify(body), { status });
const ok = (data = {}) => reply(200, { data, error: { code: "ok", message: "" } });
const refused = async (work) => work.then(() => assert.fail("should have been refused"), (error) => error);
const connectionFor = (engine, brand) => engine.store.listConnections(brand).find((row) => row.platform === "tiktok");

const APPROVE = {
  publish_mode: "direct",
  privacy_level: "PUBLIC_TO_EVERYONE",
  allow_comment: "1",
  music_confirmation: "1",
};

/** Two brands, each with its own TikTok account. `answer` can override init/status/upload. */
async function withTikTok(fn, { extra, env = APP, secrets = {}, creator = CREATOR } = {}) {
  const home = mkdtempSync(join(tmpdir(), "postpath-tiktok-"));
  const clock = { now: START };
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const href = String(url);
    const call = { url: href, method: init.method || "GET", headers: init.headers || {}, body: init.body };
    if (typeof init.body === "string" && init.body.startsWith("{")) {
      try {
        call.json = JSON.parse(init.body);
      } catch {
        /* binary or form */
      }
    }
    calls.push(call);
    const special = await extra?.(href, init, call);
    if (special) return special;
    if (href.startsWith(`${API}/user/info`)) {
      assert.doesNotMatch(href, /username/, "user.info.basic must not request username");
      return ok({ user: { open_id: OPEN_ACME, display_name: "Acme", avatar_url: "https://example.com/a.jpg" } });
    }
    if (href === `${API}/post/publish/creator_info/query/`) return ok(creator);
    if (href === `${API}/post/publish/video/init/` || href === `${API}/post/publish/inbox/video/init/`) {
      return ok({ publish_id: PUBLISH_ID, upload_url: UPLOAD });
    }
    if (href === UPLOAD) return new Response(null, { status: 200 });
    if (href === `${API}/post/publish/status/fetch/`) {
      return ok({ status: "PUBLISH_COMPLETE", publicaly_available_post_id: [VIDEO_ID] });
    }
    if (href === "https://open.tiktokapis.com/v2/oauth/token/") {
      return reply(200, {
        access_token: "fresh-token",
        refresh_token: "fresh-refresh",
        expires_in: 86_400,
        refresh_expires_in: 365 * DAY,
        open_id: OPEN_ACME,
        scope: TIKTOK_SCOPES.join(","),
      });
    }
    throw new Error(`unexpected fetch ${href}`);
  };
  const settings = { POSTPATH_NO_BROWSER: "1", ...env };
  const engine = createEngine({ home, env: settings, now: () => clock.now, fetchImpl });
  for (const [id, openId] of [
    ["acme", OPEN_ACME],
    ["beta", OPEN_BETA],
  ]) {
    await engine.upsertProfile({ id, name: id });
    engine.store.saveConnection(
      { profile_id: id, platform: "tiktok", open_id: openId, account_label: `@${id}` },
      {
        access_token: `token-${id}`,
        refresh_token: `refresh-${id}`,
        expires_at: new Date(START + DAY).toISOString(),
        open_id: openId,
        ...secrets,
      },
    );
  }
  const stage = async () => {
    const { asset } = await engine.stageMedia({
      filename: "clip.mp4",
      bytes_base64: TINY_MP4.toString("base64"),
      mime: "video/mp4",
    });
    return asset;
  };
  const draft = async (fields = {}) => {
    const asset = fields.media_path || fields.media ? null : await stage();
    return (
      await engine.createDraft({
        profile_id: "acme",
        platform: "tiktok",
        caption: "Dinner reel",
        ...(asset ? { media: [asset.id], media_content_type: "video/mp4" } : {}),
        ...fields,
      })
    ).post;
  };
  /** What the owner's Approve button does: post now, or keep the time it was given. */
  const approve = async (post, fields = {}) => {
    const { tiktok = APPROVE, ...rest } = fields;
    const decided = await engine.ownerDecide({ post_id: post.id, decision: "approve", tiktok, ...rest });
    return rest.scheduled_at ? decided : engine.publishPost({ post_id: post.id });
  };
  const inits = () => calls.filter((call) => call.url.includes("/video/init/"));
  const uploads = () => calls.filter((call) => call.url === UPLOAD);
  try {
    await fn({ settings, engine, clock, calls, draft, approve, stage, inits, uploads, read: (id) => engine.store.getPost(id) });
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
async function withDesk(port, fn, { envExtra = APP } = {}) {
  const tiktok = [];
  const extra = async (href, init = {}) => {
    tiktok.push({ href, init });
    if (href === "https://open.tiktokapis.com/v2/oauth/token/") {
      return reply(200, {
        access_token: "tt-token",
        refresh_token: "tt-refresh",
        expires_in: 86_400,
        refresh_expires_in: 365 * DAY,
        open_id: OPEN_ACME,
        scope: TIKTOK_SCOPES.join(","),
      });
    }
    if (href.startsWith(`${API}/user/info`)) {
      assert.doesNotMatch(href, /username/, "user.info.basic must not request username");
      return ok({
        user: { open_id: OPEN_ACME, display_name: "Acme Cooks", avatar_url: "https://example.com/a.jpg" },
      });
    }
    if (href === `${API}/post/publish/creator_info/query/`) return ok(CREATOR);
    if (href === `${API}/post/publish/video/init/` || href === `${API}/post/publish/inbox/video/init/`) {
      return ok({ publish_id: PUBLISH_ID, upload_url: UPLOAD });
    }
    if (href === UPLOAD) return new Response(null, { status: 200 });
    if (href === `${API}/post/publish/status/fetch/`) {
      return ok({ status: "PUBLISH_COMPLETE", publicaly_available_post_id: [VIDEO_ID] });
    }
    throw new Error(`unexpected fetch ${href}`);
  };
  await withSelfServeDesk({ port, envExtra, fetchImpl: googleLoginFetch({ extra }) }, async ({ base, runtime }) => {
    const { cookie } = await googleSignIn(base);
    const { id: tenantId } = runtime.tenantFromRequest({ headers: { cookie } });
    runtime.tenants.updateTenant(tenantId, {
      plan: "agency",
      max_brands: 15,
      subscription_status: "active",
      trial_conversion_status: "converted",
    });
    const engine = runtime.engineFor(tenantId);
    for (const [id, name] of [
      ["acme", "Acme"],
      ["beta", "Beta"],
    ])
      await engine.upsertProfile({ id, name });
    const get = (path, more = "") =>
      fetch(new URL(new URL(path, base).pathname + new URL(path, base).search, base), {
        headers: { cookie: `${cookie}; ${more}` },
        redirect: "manual",
      });
    /** Follows redirects to TikTok as a browser would, pressing the one start button a page offers. */
    const begin = async (brand, first = `/connect/start?provider=tiktok&brand=${brand}`) => {
      let nonce = "";
      let next = first;
      for (let hop = 0; hop < 6; hop += 1) {
        const res = await get(next, nonce);
        nonce = cookieValue(res, "postpath_oauth_nonce") || nonce;
        next = res.headers.get("location") || /href="(\/connect\/[^"]+\/start\?provider=tiktok)"/.exec(await res.text())?.[1];
        assert.ok(next, `no way on from hop ${hop}: ${res.status}`);
        if (next.startsWith("https://www.tiktok.com/")) return { authorize: new URL(next), nonce };
      }
      return assert.fail("never reached TikTok");
    };
    const callback = (state, nonce, code = "ok") => get(`/connect/tiktok/callback?code=${code}&state=${encodeURIComponent(state)}`, nonce);
    const post = (path, fields, origin = "https://mcp.postpath.test") =>
      fetch(`${base}${path}`, {
        method: "POST",
        headers: { cookie, origin, accept: "text/html" },
        body: new URLSearchParams(fields),
        redirect: "manual",
      });
    /** Signs in to TikTok from a brand and returns the mapping page's path. */
    const signIn = async (brand) => {
      const { authorize, nonce } = await begin(brand);
      const back = await callback(authorize.searchParams.get("state"), nonce);
      assert.equal(back.status, 302, await back.clone().text());
      return new URL(back.headers.get("location"), "http://x").pathname;
    };
    await fn({ base, engine, get, begin, callback, post, signIn, tiktok, cookie });
  });
}

const row0 = (brand, fields = {}) => ({
  pick_0: "1",
  profile_id_0: brand,
  platform_0: "tiktok",
  open_id_0: OPEN_ACME,
  ...fields,
});

test("TikTok needs both credentials and a callback on this server", () => {
  const base = { POSTPATH_PUBLIC_BASE_URL: "https://mcp.postpath.test" };
  assert.equal(tiktokConfigured(base), false);
  assert.equal(tiktokConfigured({ ...base, POSTPATH_TIKTOK_CLIENT_KEY: "x" }), false);
  assert.equal(tiktokConfigured({ ...base, POSTPATH_TIKTOK_CLIENT_SECRET: "x" }), false);
  assert.equal(tiktokConfigured({ ...base, ...APP }), true);
  assert.equal(tiktokRedirectUri(base), "https://mcp.postpath.test/connect/tiktok/callback");
  assert.equal(tiktokRedirectUri({ ...base, POSTPATH_TIKTOK_REDIRECT_URI: "https://evil.test/connect/tiktok/callback" }), "");
  assert.equal(tiktokRedirectUri({ ...base, POSTPATH_TIKTOK_REDIRECT_URI: "https://mcp.postpath.test/connect/linkedin/callback" }), "");
  assert.equal(tiktokConfigured({ ...base, ...APP, POSTPATH_TIKTOK_REDIRECT_URI: "https://evil.test/x" }), false);
  assert.deepEqual(oauthConfig({ ...base, ...APP }).tiktok.scopes, TIKTOK_SCOPES);
  assert.deepEqual(
    oauthConfig({ ...base, ...APP, POSTPATH_TIKTOK_SCOPES: "user.info.basic, video.publish" }).tiktok.scopes,
    ["user.info.basic", "video.publish"],
  );
});

test("the owner connects a TikTok account to one brand with PKCE", async () => {
  await withDesk(48921, async ({ engine, get, begin, callback, post, tiktok, signIn }) => {
    assert.match(await (await get("/?tab=socials&brand=acme")).text(), /provider=tiktok&(amp;)?brand=acme"[^>]*>Connect TikTok</);
    const { authorize, nonce } = await begin("acme");
    assert.equal(`${authorize.origin}${authorize.pathname}`, "https://www.tiktok.com/v2/auth/authorize/");
    assert.equal(authorize.searchParams.get("client_key"), "tt-key");
    assert.equal(authorize.searchParams.get("response_type"), "code");
    assert.equal(authorize.searchParams.get("redirect_uri"), "https://mcp.postpath.test/connect/tiktok/callback");
    assert.equal(authorize.searchParams.get("scope"), TIKTOK_SCOPES.join(","));
    assert.equal(authorize.searchParams.get("code_challenge_method"), "S256");
    const challenge = authorize.searchParams.get("code_challenge");
    assert.match(challenge, /^[\w-]{43}$/);
    assert.doesNotMatch(authorize.href, /tt-secret/);

    const back = await callback(authorize.searchParams.get("state"), nonce);
    assert.equal(back.status, 302, await back.clone().text());
    const token = tiktok.find((call) => call.href.endsWith("/oauth/token/"));
    assert.equal(token.init.method, "POST");
    const body = Object.fromEntries(new URLSearchParams(token.init.body));
    assert.equal(body.grant_type, "authorization_code");
    assert.equal(body.code, "ok");
    assert.equal(body.client_key, "tt-key");
    assert.equal(body.client_secret, "tt-secret");
    assert.equal(body.redirect_uri, "https://mcp.postpath.test/connect/tiktok/callback");
    assert.match(body.code_verifier, /^[\w-]{43}$/);
    assert.equal(createHash("sha256").update(body.code_verifier).digest("base64url"), challenge);

    const path = new URL(back.headers.get("location"), "http://x").pathname;
    const page = await (await get(path)).text();
    assert.match(page, /Acme Cooks/);
    assert.doesNotMatch(page, /@Acme Cooks/, "display names with spaces are not prefixed with @");
    assert.match(page, /name="open_id_0" value="oid-acme"/);
    assert.doesNotMatch(page, /<option value="beta"/, "another brand is not offered");
    assert.equal(connectionFor(engine, "acme"), undefined, "nothing is connected before the owner confirms");

    assert.equal((await post(`${path}/link`, row0("beta"))).status, 409);
    assert.deepEqual([connectionFor(engine, "acme"), connectionFor(engine, "beta")], [undefined, undefined]);

    const saved = await post(`${path}/link`, row0("acme"));
    assert.ok(saved.status < 400, await saved.clone().text());
    const row = connectionFor(engine, "acme");
    assert.deepEqual([row.open_id, row.account_label, row.status], [OPEN_ACME, "Acme Cooks", "connected"]);
    assert.doesNotMatch(JSON.stringify(row), /tt-token|tt-refresh/);
    assert.doesNotMatch(JSON.stringify(engine.store.getConnection("acme", "tiktok")), /tt-token|tt-refresh/, "the login is encrypted at rest");
    const secrets = engine.store.readSecrets("acme", "tiktok");
    assert.deepEqual([secrets.access_token, secrets.refresh_token, secrets.open_id], ["tt-token", "tt-refresh", OPEN_ACME]);

    const second = await signIn("beta");
    assert.equal((await post(`${second}/link`, row0("beta"))).status, 409);
    assert.equal(connectionFor(engine, "beta"), undefined);
  });
});

test("a TikTok callback with a bad state, no nonce, or no session connects nothing", async () => {
  await withDesk(48923, async ({ base, begin, callback, tiktok }) => {
    const { authorize, nonce } = await begin("acme");
    const state = authorize.searchParams.get("state");
    for (const res of [await callback("forged", nonce), await callback(`${state}x`, nonce), await callback(state, "")]) {
      assert.ok(res.status >= 400, String(res.status));
    }
    const signedOut = await fetch(`${base}/connect/tiktok/callback?code=ok&state=${encodeURIComponent(state)}`, {
      headers: { cookie: nonce },
      redirect: "manual",
    });
    assert.equal(signedOut.status, 401);
    assert.ok(!tiktok.some((call) => call.href.endsWith("/oauth/token/")), "no code was exchanged");
    assert.equal((await callback(state, nonce)).status, 302);
    assert.ok((await callback(state, nonce)).status >= 400, "a state works once");
  });
});

test("reconnecting renews the same account's login and leaves other brands alone", async () => {
  await withDesk(48925, async ({ engine, begin, callback }) => {
    for (const [brand, openId] of [
      ["acme", OPEN_ACME],
      ["beta", OPEN_BETA],
    ]) {
      engine.store.saveConnection(
        { profile_id: brand, platform: "tiktok", open_id: openId, account_label: brand, status: "needs_reconnect" },
        { access_token: `old-${brand}` },
      );
    }
    const { authorize, nonce } = await begin("acme", "/reconnect/tiktok?brand=acme");
    const back = await callback(authorize.searchParams.get("state"), nonce);
    assert.ok(back.status < 400, await back.clone().text());
    const row = connectionFor(engine, "acme");
    assert.deepEqual([row.status, engine.store.readSecrets("acme", "tiktok").access_token], ["connected", "tt-token"]);
    assert.deepEqual(
      [connectionFor(engine, "beta").status, engine.store.readSecrets("beta", "tiktok").access_token],
      ["needs_reconnect", "old-beta"],
    );
  });
});

test("disconnecting TikTok removes its login and leaves the brand's other accounts", async () => {
  await withDesk(48927, async ({ engine, post }) => {
    engine.store.saveConnection({ profile_id: "acme", platform: "tiktok", open_id: OPEN_ACME, account_label: "@a" }, { access_token: "t" });
    engine.store.saveConnection({ profile_id: "acme", platform: "youtube", channel_id: "UC1", account_label: "Channel" }, { access_token: "y" });
    const res = await post("/workspace/disconnect", { profile_id: "acme", platform: "tiktok", confirm: "1" });
    assert.ok(res.status < 400, await res.clone().text());
    assert.deepEqual(
      engine.store.listConnections("acme").map((row) => row.platform),
      ["youtube"],
    );
    assert.ok(!engine.store.readSecrets("acme", "tiktok")?.access_token);
  });
});

test("without TikTok credentials nothing offers it and starting it fails cleanly", async () => {
  await withDesk(
    48929,
    async ({ get, engine }) => {
      const socials = await (await get("/?tab=socials&brand=acme")).text();
      assert.doesNotMatch(socials, /provider=tiktok/);
      assert.match(socials, /More platforms \(LinkedIn, X, TikTok, Pinterest/);
      const res = await get("/connect/start?provider=tiktok&brand=acme");
      assert.ok(res.status >= 400 && res.status < 500, String(res.status));
      assert.match(await res.text(), /not set up/);
      assert.equal((await refused(engine.createDraft({ profile_id: "acme", platform: "tiktok", caption: "x" }))).code, "invalid_platform");
      await withClient(engine, { POSTPATH_NO_BROWSER: "1" }, async (client) => {
        const { tools } = await client.listTools();
        const create = tools.find((row) => row.name === "create_draft").inputSchema.properties;
        assert.deepEqual(create.platform.enum, ["facebook", "instagram"]);
        assert.doesNotMatch(JSON.stringify(tools) + client.getInstructions(), /TikTok/);
      });
    },
    { envExtra: {} },
  );
});

test("Approve requires privacy and music confirmation; interactions default off", () => {
  const creator = CREATOR;
  assert.equal(refusedSync(() => normalizeTikTokOptions({ publish_mode: "direct" }, creator)).code, "tiktok_privacy_required");
  assert.equal(
    refusedSync(() => normalizeTikTokOptions({ publish_mode: "direct", privacy_level: "PUBLIC_TO_EVERYONE" }, creator)).code,
    "tiktok_music_required",
  );
  assert.equal(
    refusedSync(() =>
      normalizeTikTokOptions(
        { publish_mode: "direct", privacy_level: "FOLLOWER_OF_CREATOR", music_confirmation: "1" },
        creator,
      ),
    ).code,
    "tiktok_privacy_invalid",
  );
  assert.equal(
    refusedSync(() =>
      normalizeTikTokOptions(
        {
          publish_mode: "direct",
          privacy_level: "SELF_ONLY",
          music_confirmation: "1",
          commercial_disclosure: "1",
          branded_content: "1",
        },
        creator,
      ),
    ).code,
    "tiktok_privacy_invalid",
  );
  assert.equal(
    refusedSync(() =>
      normalizeTikTokOptions(
        { publish_mode: "direct", privacy_level: "PUBLIC_TO_EVERYONE", music_confirmation: "1", commercial_disclosure: "1" },
        creator,
      ),
    ).code,
    "tiktok_commercial_required",
  );
  const options = normalizeTikTokOptions(
    { publish_mode: "direct", privacy_level: "PUBLIC_TO_EVERYONE", music_confirmation: "1", allow_comment: "1" },
    creator,
  );
  assert.deepEqual(options, {
    publish_mode: "direct",
    privacy_level: "PUBLIC_TO_EVERYONE",
    allow_comment: true,
    allow_duet: false,
    allow_stitch: false,
    commercial_disclosure: false,
    your_brand: false,
    branded_content: false,
    music_confirmation: true,
  });
  assert.equal(options.allow_duet, false, "duet stays off when the account disabled it");
  const inbox = normalizeTikTokOptions({ publish_mode: "inbox" }, creator);
  assert.equal(inbox.publish_mode, "inbox");
  assert.equal(inbox.privacy_level, "");
});

function refusedSync(work) {
  try {
    work();
    assert.fail("should have been refused");
  } catch (error) {
    return error;
  }
}

test("a Direct Post waits for approval, then uploads with FILE_UPLOAD and polls status", async () => {
  await withTikTok(async ({ engine, draft, approve, inits, uploads, calls, read }) => {
    const post = await draft();
    assert.throws(() => engine.assertApprovedForAssistant(read(post.id)));
    assert.equal(inits().length, 0);
    await approve(post, {
      tiktok: {
        publish_mode: "direct",
        privacy_level: "MUTUAL_FOLLOW_FRIENDS",
        allow_comment: "1",
        allow_stitch: "1",
        music_confirmation: "1",
      },
    });
    const [init] = inits();
    assert.equal(init.url, `${API}/post/publish/video/init/`);
    assert.equal(init.headers.authorization, "Bearer token-acme");
    assert.deepEqual(init.json, {
      post_info: {
        title: "Dinner reel",
        privacy_level: "MUTUAL_FOLLOW_FRIENDS",
        disable_comment: false,
        disable_duet: true,
        disable_stitch: false,
      },
      source_info: {
        source: "FILE_UPLOAD",
        video_size: TINY_MP4.length,
        chunk_size: TINY_MP4.length,
        total_chunk_count: 1,
      },
    });
    assert.equal(uploads().length, 1);
    assert.equal(uploads()[0].headers["content-range"], `bytes 0-${TINY_MP4.length - 1}/${TINY_MP4.length}`);
    const status = calls.find((call) => call.url === `${API}/post/publish/status/fetch/`);
    assert.deepEqual(status.json, { publish_id: PUBLISH_ID });
    const saved = read(post.id);
    assert.deepEqual(
      [saved.status, saved.platform_post_id, saved.published_url, saved.tiktok_privacy_level, saved.tiktok_allow_comment],
      ["published", VIDEO_ID, `https://www.tiktok.com/@/video/${VIDEO_ID}`, "MUTUAL_FOLLOW_FRIENDS", true],
    );
  });
});

test("Draft Inbox skips privacy and records the publish_id", async () => {
  await withTikTok(async ({ draft, approve, inits, read }) => {
    const post = await draft();
    await approve(post, { tiktok: { publish_mode: "inbox" } });
    assert.equal(inits()[0].url, `${API}/post/publish/inbox/video/init/`);
    assert.deepEqual(inits()[0].json, {
      source_info: {
        source: "FILE_UPLOAD",
        video_size: TINY_MP4.length,
        chunk_size: TINY_MP4.length,
        total_chunk_count: 1,
      },
    });
    const saved = read(post.id);
    assert.deepEqual([saved.status, saved.platform_post_id, saved.published_url, saved.tiktok_publish_mode], ["handed_off", PUBLISH_ID, null, "inbox"]);
  });
});

test("changing TikTok privacy voids the approval", async () => {
  await withTikTok(async ({ engine, draft, approve, inits, read }) => {
    const post = await draft();
    await approve(post, { scheduled_at: new Date(START + DAY).toISOString(), tiktok: APPROVE });
    const before = draftContentHash(read(post.id));
    const current = read(post.id);
    current.tiktok_privacy_level = "SELF_ONLY";
    engine.store.savePost(current);
    assert.notEqual(draftContentHash(read(post.id)), before);
    assert.throws(() => engine.assertApprovedForAssistant(read(post.id)));
    await engine.publishDue();
    assert.equal(inits().length, 0);
  });
});

test("a server that loses its TikTok credentials sends no video", async () => {
  await withTikTok(async ({ settings, draft, approve, engine, inits, read }) => {
    const post = await draft();
    await approve(post, { scheduled_at: new Date(START).toISOString(), tiktok: APPROVE });
    delete settings.POSTPATH_TIKTOK_CLIENT_SECRET;
    await engine.publishDue();
    assert.deepEqual([read(post.id).status, connectionFor(engine, "acme").status], ["failed", "connected"]);
    assert.equal(inits().length, 0);
  });
});

test("TikTok: a rate limit (429) is tried again after 2, 10, and 30 minutes, then fails", async () => {
  let attempts = 0;
  await withTikTok(
    async ({ engine, clock, draft, approve, read }) => {
      const post = await draft();
      await approve(post, { scheduled_at: new Date(START).toISOString(), tiktok: APPROVE });
      for (const minutes of [2, 10, 30]) {
        const { results } = await engine.publishDue();
        assert.equal(results[0].retry_at, new Date(clock.now + minutes * 60_000).toISOString());
        assert.equal(read(post.id).status, "scheduled");
        assert.equal((await engine.publishDue()).count, 0);
        clock.now += minutes * 60_000;
      }
      const { results } = await engine.publishDue();
      assert.equal(read(post.id).status, "failed");
      assert.ok(results[0].error);
      assert.equal(attempts, 4);
    },
    {
      extra: async (href) => {
        if (href === `${API}/post/publish/video/init/`) {
          attempts += 1;
          return reply(429, { error: { code: "rate_limit", message: "slow down" } });
        }
        return null;
      },
    },
  );
});

test("an uncertain publish after upload is never resent", async () => {
  await withTikTok(async ({ engine, draft, approve, read, clock }) => {
    const post = await draft();
    await approve(post, { scheduled_at: new Date(START).toISOString(), tiktok: APPROVE });
    const { publishTikTokVideo } = await import("../src/publish/tiktok.js");
    let statusCalls = 0;
    try {
      await publishTikTokVideo({
        post: read(post.id),
        connection: connectionFor(engine, "acme"),
        mediaRoot: engine.store.homePaths.mediaDir,
        secrets: engine.store.readSecrets("acme", "tiktok"),
        oauth: { clientKey: "tt-key", clientSecret: "tt-secret" },
        wait: async () => {},
        fetchImpl: async (url, init = {}) => {
          const href = String(url);
          if (href === `${API}/post/publish/creator_info/query/`) return ok(CREATOR);
          if (href === `${API}/post/publish/video/init/`) return ok({ publish_id: PUBLISH_ID, upload_url: UPLOAD });
          if (href === UPLOAD) return new Response(null, { status: 200 });
          if (href === `${API}/post/publish/status/fetch/`) {
            statusCalls += 1;
            return new Response("", { status: 502 });
          }
          throw new Error(`unexpected ${href}`);
        },
      });
      assert.fail("should have been uncertain");
    } catch (error) {
      assert.equal(error.code, "tiktok_publish_unconfirmed");
      assert.equal(error.unconfirmed, true);
      assert.ok(statusCalls >= 2);
    }
    // Engine path: once marked delivery_uncertain, publishDue must not send again.
    const saved = read(post.id);
    saved.status = "delivery_uncertain";
    engine.store.savePost(saved);
    clock.now += DAY;
    assert.equal((await engine.publishDue()).count, 0);
  });
});

test("the Approve page shows creator options and no silent public default", async () => {
  await withDesk(48931, async ({ engine, get, post, signIn }) => {
    const path = await signIn("acme");
    await post(`${path}/link`, row0("acme"));
    const { asset } = await engine.stageMedia({
      filename: "clip.mp4",
      bytes_base64: TINY_MP4.toString("base64"),
      mime: "video/mp4",
    });
    const { post: draft } = await engine.createDraft({
      profile_id: "acme",
      platform: "tiktok",
      caption: "Dinner",
      media: [asset.id],
      media_content_type: "video/mp4",
    });
    const approvePath = new URL(engine.approvalFields(draft).approval_url).pathname;
    const page = await (await get(approvePath)).text();
    assert.match(page, /Posting as Acme Cooks/);
    assert.match(page, /@acmecooks/);
    assert.match(page, /Direct Post/);
    assert.match(page, /Send to TikTok Drafts \/ Inbox/);
    assert.match(page, /Choose privacy level/);
    assert.match(page, /Allow Duet \(unavailable on this account\)/);
    assert.match(page, /Music Usage Confirmation/);
    assert.doesNotMatch(page, /<option value="PUBLIC_TO_EVERYONE" selected>/);
    assert.match(page, /data-tiktok-publish/);
  });
});

test("fetchTikTokUser requests basic fields only and labels without a bogus @", async () => {
  const seen = [];
  const user = await fetchTikTokUser("tok", async (url) => {
    seen.push(String(url));
    return ok({ user: { open_id: OPEN_ACME, display_name: "Acme Cooks", avatar_url: "https://example.com/a.jpg" } });
  });
  assert.equal(seen.length, 1);
  assert.match(seen[0], /fields=open_id,display_name,avatar_url$/);
  assert.doesNotMatch(seen[0], /username/);
  assert.deepEqual(
    [user.open_id, user.account_label, user.display_name, user.avatar],
    [OPEN_ACME, "Acme Cooks", "Acme Cooks", "https://example.com/a.jpg"],
  );

  const withHandle = await fetchTikTokUser("tok", async () =>
    ok({ user: { open_id: OPEN_ACME, display_name: "Acme Cooks", username: "acmecooks" } }),
  );
  assert.equal(withHandle.account_label, "@acmecooks");

  const openOnly = await fetchTikTokUser("tok", async () => ok({ user: { open_id: OPEN_ACME } }));
  assert.equal(openOnly.account_label, OPEN_ACME);

  const errors = [];
  const prior = console.error;
  console.error = (...args) => errors.push(args);
  try {
    await assert.rejects(
      () =>
        fetchTikTokUser("tok", async () =>
          reply(403, { error: { code: "scope_not_authorized", message: "nope" } }),
        ),
      (error) => error.code === "oauth_failed" && error.statusCode === 502,
    );
  } finally {
    console.error = prior;
  }
  assert.equal(errors.length, 1);
  assert.deepEqual(errors[0].slice(0, 3), ["[postpath] TikTok user info failed", 403, "scope_not_authorized"]);
  assert.ok(!errors.flat().includes("tok"), "access token must not appear in the log");
  assert.doesNotMatch(JSON.stringify(errors), /Bearer|access_token|client_secret/i);
});

test("queryCreatorInfo and waitForPublishStatus helpers", async () => {
  const creator = await queryCreatorInfo({
    secrets: { access_token: "t", expires_at: new Date(Date.now() + DAY).toISOString() },
    oauth: { clientKey: "k", clientSecret: "s" },
    fetchImpl: async () => ok(CREATOR),
  });
  assert.deepEqual(creator.privacy_level_options, CREATOR.privacy_level_options);

  let n = 0;
  const done = await waitForPublishStatus({
    publishId: "p1",
    accessToken: "t",
    wait: async () => {},
    fetchImpl: async () => {
      n += 1;
      if (n < 2) return ok({ status: "PROCESSING_UPLOAD" });
      return ok({ status: "SEND_TO_USER_INBOX" });
    },
  });
  assert.equal(done.status, "SEND_TO_USER_INBOX");
});

test("tiktokSecrets keeps a prior refresh token when TikTok omits a new one", () => {
  const next = tiktokSecrets({ access_token: "a2", expires_in: 60, open_id: "o" }, START, { refresh_token: "r1", open_id: "o" });
  assert.equal(next.refresh_token, "r1");
  assert.equal(next.access_token, "a2");
});

test("MCP exposes TikTok only when configured", async () => {
  await withTikTok(async ({ engine }) => {
    await withClient(engine, { POSTPATH_NO_BROWSER: "1", ...APP }, async (client) => {
      const { tools } = await client.listTools();
      const create = tools.find((row) => row.name === "create_draft").inputSchema.properties;
      assert.ok(create.platform.enum.includes("tiktok"));
      assert.match(client.getInstructions(), /TikTok publishes videos/);
    });
  });
});

test("validate refuses non-video TikTok attachments", () => {
  assert.equal(validateDraftForPublish({ platform: "tiktok", media_path: "a.mp4", media_content_type: "image/png" }).ok, false);
  assert.equal(validateDraftForPublish({ platform: "tiktok", media_path: "a.mp4", media_content_type: "video/mp4" }).ok, true);
});
