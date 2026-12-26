import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { rmSync } from "node:fs";
import { test } from "node:test";
import { applyStripeEvent, canUseCommandCenter } from "../src/billing.js";
import { buildCommandCenterBrief } from "../src/commandCenter.js";
import { createEngine } from "../src/engine.js";
import { postpathInstructions } from "../src/mcp/instructions.js";
import { createSocialMcpServer } from "../src/mcp/tools.js";
import { createRuntime } from "../src/runtime.js";
import { googleLoginFetch, googleSignIn, tempHome, withSelfServeDesk } from "./helpers/selfServeDesk.js";

const NOW = Date.parse("2026-12-25T15:00:00.000Z");
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const at = (ms) => new Date(NOW + ms).toISOString();

const PRICES = {
  STRIPE_PRICE_STARTER: "price_starter",
  STRIPE_PRICE_GROWTH: "price_growth",
  STRIPE_PRICE_AGENCY: "price_agency",
  STRIPE_PRICE_BRAND_COMMAND_CENTER: "price_bcc",
};

function subscription(prices, { type = "updated", id = "sub_main", status = "active", metadata = {} } = {}) {
  return {
    type: `customer.subscription.${type}`,
    data: { object: { id, status, customer: "cus_1", metadata, items: { data: prices.map((price) => ({ price: { id: price } })) } } },
  };
}
const apply = (event, billing = {}) => applyStripeEvent(event, billing, PRICES);
const entitled = (billing, id = "t1") => canUseCommandCenter(billing, id);

async function withEngine(options, fn) {
  const home = tempHome("postpath-cc-");
  const clock = { now: NOW };
  const engine = createEngine({ home, env: { POSTPATH_NO_BROWSER: "1" }, now: () => clock.now, ...options });
  try {
    await fn(engine, clock);
  } finally {
    await engine.oauth.stop();
    rmSync(home, { recursive: true, force: true });
  }
}

function connect(engine, profile_id, platform, status = "connected") {
  engine.store.saveConnection(
    { profile_id, platform, account_id: `${profile_id}-${platform}`, account_label: profile_id, status: "connected" },
    { access_token: "secret-access-token", page_access_token: "secret-access-token" },
  );
  if (status !== "connected") engine.store.markConnectionStatus(profile_id, platform, { status, reason: "expired" });
}

/** Saves a post in a given state. approved posts go through the owner's decision like real ones. */
let addPostCount = 0;
async function addPost(engine, profile_id, { platform = "facebook", caption = `Hello ${++addPostCount}`, approved = false, ...patch } = {}) {
  const { post } = await engine.createDraft({ profile_id, platform, caption, ...(patch.scheduled_at && Date.parse(patch.scheduled_at) > NOW ? { scheduled_at: patch.scheduled_at } : {}) });
  const saved = engine.store.savePost({ ...engine.store.getPost(post.id), ...patch });
  if (approved) await engine.ownerDecide({ post_id: saved.id, decision: "approve", ...(saved.scheduled_at ? { scheduled_at: saved.scheduled_at } : {}) });
  if (patch.scheduled_at) engine.store.savePost({ ...engine.store.getPost(saved.id), scheduled_at: patch.scheduled_at, status: patch.status || engine.store.getPost(saved.id).status });
  return engine.store.getPost(saved.id);
}

test("Price IDs decide the plan and the add-on, whatever the checkout metadata says", () => {
  const starter = apply(subscription(["price_starter"], { metadata: { postpath_tier: "growth" } }));
  assert.equal(starter.plan, "pro");
  assert.equal(starter.bcc_enabled, false);
  assert.equal(entitled(starter), false);

  const added = apply(subscription(["price_starter", "price_bcc"], { metadata: { postpath_tier: "brand_command_center" } }), starter);
  assert.equal(added.plan, "pro");
  assert.equal(added.max_brands, 3);
  assert.equal(added.bcc_enabled, true);
  assert.equal(entitled(added), true);

  const removed = apply(subscription(["price_starter"], { metadata: { postpath_tier: "starter", bcc: "1" } }), added);
  assert.equal(removed.plan, "pro");
  assert.equal(removed.bcc_enabled, false);
  assert.equal(entitled(removed), false);
});

test("a Billing Portal upgrade and downgrade keep plan and access in step", () => {
  const metadata = { postpath_tier: "starter" };
  const growth = apply(subscription(["price_growth"], { metadata }), { plan: "pro", subscription_status: "active" });
  assert.equal(growth.plan, "agency");
  assert.equal(growth.max_brands, 15);
  assert.equal(entitled(growth), true);
  const agency = apply(subscription(["price_agency"], { metadata }), growth);
  assert.equal(agency.plan, "scale");
  assert.equal(entitled(agency), true);
  const back = apply(subscription(["price_starter"], { metadata }), agency);
  assert.equal(back.plan, "pro");
  assert.equal(entitled(back), false);
  const gone = apply(subscription(["price_starter"], { type: "deleted" }), back);
  assert.equal(gone.plan, "free");
  assert.equal(entitled(gone), false);
});

test("the add-on as its own subscription never moves the plan", () => {
  const starter = { plan: "pro", max_brands: 3, subscription_status: "active", bcc_enabled: false };
  const added = apply(subscription(["price_bcc"], { type: "created", id: "sub_bcc" }), starter);
  assert.deepEqual([added.plan, added.max_brands, added.bcc_enabled, added.bcc_subscription_id], ["pro", 3, true, "sub_bcc"]);

  const renewed = apply(subscription(["price_starter"]), added);
  assert.equal(renewed.bcc_enabled, true, "an update to the plan subscription leaves the separate add-on alone");

  const unpaid = apply({ type: "invoice.payment_failed", data: { object: { subscription: "sub_bcc" } } }, added);
  assert.deepEqual([unpaid.plan, unpaid.subscription_status, unpaid.bcc_enabled], ["pro", "active", false]);

  const canceled = apply(subscription(["price_bcc"], { type: "deleted", id: "sub_bcc" }), added);
  assert.deepEqual([canceled.plan, canceled.subscription_status, canceled.bcc_enabled, canceled.bcc_subscription_id], ["pro", "active", false, null]);
});

test("canUseCommandCenter reads stored plan names and needs a paid status", () => {
  assert.equal(canUseCommandCenter(null, "owner"), true);
  assert.equal(entitled(null), false);
  for (const plan of ["agency", "scale"]) assert.equal(entitled({ plan, subscription_status: "active" }), true, plan);
  assert.equal(entitled({ plan: "agency", subscription_status: "trialing" }), true);
  for (const subscription_status of ["past_due", "canceled", undefined]) assert.equal(entitled({ plan: "agency", subscription_status, bcc_enabled: true }), false);
  assert.equal(entitled({ plan: "trial", subscription_status: "trialing", bcc_enabled: false }), false);
});

test("attention is ranked: reconnect, failed, approval, collision, silent", async () => {
  await withEngine({}, async (engine) => {
    for (const [id, name] of [["harbor", "Harbor Fitness"], ["northside", "Northside Coffee"], ["quiet", "Quiet Brand"]]) await engine.upsertProfile({ id, name });
    connect(engine, "harbor", "facebook");
    connect(engine, "harbor", "instagram");
    connect(engine, "northside", "facebook");
    connect(engine, "northside", "instagram", "needs_reconnect");
    await addPost(engine, "northside", { platform: "instagram", status: "on_hold", scheduled_at: at(DAY) });
    await addPost(engine, "harbor", { approved: true, status: "failed", error: { code: "upload_failed", message: "Upload stopped at /var/lib/postpath/media/a.mp4 https://graph.example/x?access_token=abc" } });
    await addPost(engine, "northside", { status: "delivery_uncertain" });
    const later = await addPost(engine, "harbor", { caption: "Later", scheduled_at: at(3 * DAY) });
    const sooner = await addPost(engine, "northside", { caption: "Sooner", scheduled_at: at(DAY) });
    await addPost(engine, "harbor", { platform: "instagram", caption: "Harbor morning reel", approved: true, status: "scheduled", scheduled_at: at(2 * DAY) });
    await addPost(engine, "harbor", { platform: "instagram", caption: "Harbor evening reel", approved: true, status: "scheduled", scheduled_at: at(2 * DAY + HOUR) });

    const brief = buildCommandCenterBrief(engine);
    assert.deepEqual(brief.attention.map((row) => row.priority), [1, 2, 2, 3, 3, 4, 5]);
    assert.deepEqual(brief.attention.map((row) => row.kind).filter((kind, index, all) => all.indexOf(kind) === index).sort(), [
      "approval_needed", "delivery_uncertain", "failed_post", "reconnect_needed", "schedule_collision", "silent_brand",
    ]);
    assert.equal(brief.attention[0].count, 1);
    assert.deepEqual(brief.attention.filter((row) => row.kind === "approval_needed").map((row) => row.post_id), [sooner.id, later.id]);
    assert.equal(brief.attention.at(-1).profile_id, "quiet");
    assert.match(brief.attention.at(-1).action.prompt, /Quiet Brand/);
    for (const row of [...brief.attention, ...brief.upcoming, ...brief.brands]) assert.ok(row.profile_id);

    const text = JSON.stringify(brief);
    assert.doesNotMatch(text, /\/var\/lib|access_token|secret-access-token|\/approve\/|graph\.example/);
    assert.ok(brief.attention.filter((row) => row.excerpt).every((row) => row.excerpt.length <= 80));
  });
});

test("collisions need the same brand, the same network, and 60 minutes or less", async () => {
  await withEngine({}, async (engine) => {
    await engine.upsertProfile({ id: "harbor", name: "Harbor" });
    await engine.upsertProfile({ id: "northside", name: "Northside" });
    const collisions = () => buildCommandCenterBrief(engine).attention.filter((row) => row.kind === "schedule_collision");
    await addPost(engine, "harbor", { scheduled_at: at(DAY) });
    await addPost(engine, "harbor", { platform: "instagram", scheduled_at: at(DAY) });
    await addPost(engine, "northside", { scheduled_at: at(DAY) });
    await addPost(engine, "harbor", { caption: "61 minutes later", scheduled_at: at(DAY + 61 * 60_000) });
    assert.equal(collisions().length, 0);
    await addPost(engine, "harbor", { caption: "60 minutes later", scheduled_at: at(DAY - HOUR) });
    assert.equal(collisions().length, 1);
    assert.equal(collisions()[0].count, 2);
  });
});

test("a brand is silent only with nothing published or lined up within 7 days", async () => {
  await withEngine({}, async (engine, clock) => {
    await engine.upsertProfile({ id: "harbor", name: "Harbor" });
    const silent = () => buildCommandCenterBrief(engine).brands[0].silent;
    assert.equal(silent(), true);
    const old = await addPost(engine, "harbor", { status: "published", published_at: at(-8 * DAY) });
    assert.equal(silent(), true);
    engine.store.savePost({ ...engine.store.getPost(old.id), published_at: at(-6 * DAY) });
    assert.equal(silent(), false);
    clock.now += 2 * DAY;
    assert.equal(silent(), true);
    await addPost(engine, "harbor", { approved: true, status: "scheduled", scheduled_at: at(4 * DAY) });
    assert.equal(silent(), false);
  });
});

test("one read serves every brand and post, and any write drops it", async () => {
  await withEngine({}, async (engine, clock) => {
    for (let index = 0; index < 6; index += 1) {
      await engine.upsertProfile({ id: `brand-${index}`, name: `Brand ${index}` });
      await addPost(engine, `brand-${index}`);
    }
    let reads = 0;
    const { store } = engine;
    const readWorkspace = store.readWorkspace;
    store.readWorkspace = () => ((reads += 1), readWorkspace());
    for (const name of ["listProfiles", "listConnections", "listPosts", "getPost", "getProfile", "getConnection"]) {
      const original = store[name];
      store[name] = () => assert.fail(`${name} re-reads the vault`);
      store[name].restore = () => (store[name] = original);
    }
    engine.checkAccountHealth = () => assert.fail("no live health checks");

    assert.equal(buildCommandCenterBrief(engine).attention_total, 12);
    buildCommandCenterBrief(engine, { profile_id: "brand-2", days: 14 });
    assert.equal(reads, 1);
    clock.now += 46_000;
    buildCommandCenterBrief(engine);
    assert.equal(reads, 2, "it expires on its own");

    for (const name of ["listProfiles", "listConnections", "listPosts", "getPost", "getProfile", "getConnection"]) store[name].restore();
    await engine.upsertProfile({ id: "brand-6", name: "Brand 6" });
    assert.equal(buildCommandCenterBrief(engine).brand_count, 7);
    assert.equal(reads, 3);
  });
});

test("a write from another connection to the same vault also drops the snapshot", async () => {
  await withEngine({}, async (engine) => {
    await engine.upsertProfile({ id: "harbor", name: "Harbor" });
    assert.equal(buildCommandCenterBrief(engine).brand_count, 1);
    const other = createEngine({ home: engine.store.homePaths.root, env: { POSTPATH_NO_BROWSER: "1" }, now: () => NOW });
    await other.upsertProfile({ id: "northside", name: "Northside" });
    assert.equal(buildCommandCenterBrief(engine).brand_count, 2);
    await other.oauth.stop();
  });
});

const call = async (engine, name, args = {}) => {
  const { server } = createSocialMcpServer({ engine });
  const result = await server._registeredTools[name].handler({ ...args });
  return JSON.parse(result.content[0].text);
};

test("command_center_brief is read-only, bounded, and filters by plain brand name", async () => {
  await withEngine({}, async (engine) => {
    const { server } = createSocialMcpServer({ engine });
    assert.equal(server._registeredTools.command_center_brief.annotations.readOnlyHint, true);
    await engine.upsertProfile({ id: "harbor-fitness", name: "Harbor Fitness", voice: "Upbeat" });
    await engine.upsertProfile({ id: "northside", name: "Northside Coffee" });
    for (let index = 0; index < 30; index += 1) await addPost(engine, "harbor-fitness", { caption: `Post ${index} ${"long ".repeat(40)}`, scheduled_at: at(DAY + index * 2 * HOUR) });

    const all = await call(engine, "command_center_brief", { days: 7 });
    assert.deepEqual([all.ok, all.entitled, all.brand_count], [true, true, 2]);
    assert.deepEqual([all.attention.length, all.upcoming.length, all.upcoming_total], [10, 25, 30]);
    assert.ok(all.upcoming.every((row) => row.excerpt.length <= 80 && row.profile_id && row.next_tool));
    assert.equal(all.brands[0].voice, "Upbeat");

    const one = await call(engine, "command_center_brief", { profile_id: "northside coffee", days: 7 });
    assert.equal(one.profile_id, "northside");
    assert.deepEqual(one.brands.map((row) => row.name), ["Northside Coffee"]);
    assert.equal(one.upcoming_total, 0);

    const missing = await call(engine, "command_center_brief", { profile_id: "Acme", days: 7 });
    assert.equal(missing.ok, false);
    assert.match(JSON.stringify(missing), /Harbor Fitness, Northside Coffee/);

    const status = await call(engine, "status");
    assert.deepEqual(status.command_center, { entitled: true, attention_count: all.attention_total });
  });
});

test("command_center_brief checks the plan on every call", async () => {
  const policy = { plan: "pro", subscription_status: "active", bcc_enabled: false };
  await withEngine({ tenantId: "t1", getCommandCenterPolicy: () => policy }, async (engine) => {
    await engine.upsertProfile({ id: "harbor", name: "Harbor" });
    const refused = await call(engine, "command_center_brief", { days: 7 });
    assert.deepEqual([refused.ok, refused.entitled, refused.code], [false, false, "upgrade_required"]);
    assert.match(refused.billing_url, /\/\?tab=billing$/);
    assert.equal(refused.attention, undefined);
    assert.deepEqual((await call(engine, "status")).command_center, { entitled: false, attention_count: null });
    policy.bcc_enabled = true;
    assert.equal((await call(engine, "command_center_brief", { days: 7 })).entitled, true);
    policy.subscription_status = "past_due";
    assert.equal((await call(engine, "command_center_brief", { days: 7 })).code, "upgrade_required");
  });
});

test("an AI can propose a time on create_draft and the approval covers it", async () => {
  await withEngine({}, async (engine) => {
    await engine.upsertProfile({ id: "harbor", name: "Harbor" });
    const draft = await call(engine, "create_draft", { profile_id: "harbor", platform: "facebook", caption: "Hi", scheduled_at: "2026-12-27T09:00:00-05:00" });
    assert.equal(draft.post.scheduled_at, "2026-12-27T14:00:00.000Z");
    assert.equal(draft.post.status, "draft");
    assert.match(draft.schedule_note, /Nothing is scheduled until/);
    await engine.ownerDecide({ post_id: draft.post.id, decision: "approve" });
    engine.assertApprovedForAssistant(engine.store.getPost(draft.post.id));

    await call(engine, "update_draft", { post_id: draft.post.id, scheduled_at: "2026-12-28T14:00:00Z" });
    assert.throws(() => engine.assertApprovedForAssistant(engine.store.getPost(draft.post.id)), /approval/);

    for (const scheduled_at of ["2026-12-27T09:00:00", "2026-12-20T09:00:00Z", "tomorrow"]) {
      const bad = await call(engine, "create_draft", { profile_id: "harbor", platform: "facebook", caption: `Bad ${scheduled_at}`, scheduled_at });
      assert.equal(bad.ok, false, scheduled_at);
    }
  });
});

test("rejecting a draft with a proposed time takes it out of the queue", async () => {
  await withEngine({}, async (engine) => {
    await engine.upsertProfile({ id: "harbor", name: "Harbor" });
    const post = await addPost(engine, "harbor", { scheduled_at: at(DAY) });
    assert.equal(engine.listPendingApprovals().items.length, 1);
    await engine.ownerDecide({ post_id: post.id, decision: "reject" });
    assert.equal(engine.listPendingApprovals().items.length, 0);
    assert.equal(buildCommandCenterBrief(engine).upcoming_total, 0);
  });
});

test("instructions tell every AI to find the brand itself and never ask for an id", async () => {
  const text = postpathInstructions({});
  assert.match(text, /Never ask the user for a profile_id, brand ID, or slug/);
  assert.match(text, /never make them search for their brand/);
  assert.match(text, /only 1 brand, use it automatically/);
  assert.match(text, /match the brand by its plain-English name/);
  assert.match(text, /from status, or from command_center_brief when it is available/);
  await withEngine({}, async (engine) => {
    const { server } = createSocialMcpServer({ engine });
    for (const name of ["status", "command_center_brief"]) {
      assert.match(server._registeredTools[name].description, /never ask the user for a profile_id, brand ID, or slug/i, name);
    }
  });
});

test("the runtime keeps a bounded number of workspaces in memory", async () => {
  const home = tempHome("postpath-cc-lru-");
  const env = { POSTPATH_NO_BROWSER: "1", POSTPATH_MULTI_TENANT: "true", POSTPATH_PUBLIC_BASE_URL: "https://mcp.postpath.test", POSTPATH_OWNER_PIN: "owner-pin-lru", POSTPATH_MAX_ENGINES: "3" };
  const runtime = createRuntime({ home, env });
  try {
    const ids = Array.from({ length: 6 }, (_, index) => runtime.tenants.createTenant({ name: `T${index}`, email: `t${index}@example.com`, pin: `pin-number-${index}` }).tenant.id);
    const first = runtime.engineFor(ids[0]);
    await first.upsertProfile({ id: "kept", name: "Kept" });
    for (const id of ids) runtime.engineFor(id);
    assert.ok(runtime.cachedEngineCount() <= 3, `${runtime.cachedEngineCount()} engines`);
    const again = runtime.engineFor(ids[0]);
    assert.notEqual(again, first);
    assert.equal(again.store.getProfile("kept").name, "Kept");
  } finally {
    await runtime.stop();
    rmSync(home, { recursive: true, force: true });
  }
});

const tenantFor = (runtime, email) => runtime.tenants.listTenants().find((row) => row.email === email).id;
const page = (base, path, cookie, init = {}) => fetch(`${base}${path}`, { redirect: "manual", ...init, headers: { cookie, accept: "text/html", origin: base, ...init.headers } });

async function growthWorkspace({ base, runtime }) {
  const { cookie } = await googleSignIn(base);
  const id = tenantFor(runtime, "ada@example.com");
  runtime.tenants.updateTenant(id, { plan: "agency", max_brands: 15, subscription_status: "active", trial_conversion_status: "converted" });
  const engine = runtime.engineFor(id);
  await engine.upsertProfile({ id: "harbor", name: "Harbor <Fitness>" });
  await engine.upsertProfile({ id: "northside", name: "Northside Coffee" });
  connect(engine, "harbor", "facebook");
  const soon = new Date(Date.now() + DAY).toISOString();
  const { post } = await engine.createDraft({ profile_id: "harbor", platform: "facebook", caption: "Kettlebell <b>basics</b>", scheduled_at: soon });
  return { cookie, engine, post, id };
}

test("Command Center is home for a set-up multi-brand workspace and shows every band", async () => {
  await withSelfServeDesk({ port: 49921, fetchImpl: googleLoginFetch() }, async (desk) => {
    const { cookie, post } = await growthWorkspace(desk);
    const home = await page(desk.base, "/", cookie).then((res) => res.text());
    assert.match(home, /<h1>Command Center<\/h1>/);
    const html = await page(desk.base, "/?tab=command-center", cookie).then((res) => res.text());
    for (const band of ["Total Brands", "Waiting Approval", "Scheduled This Week", "Avg Quality Score", "Needs attention", "Your brands", "Top posts", "Coming up"]) assert.match(html, new RegExp(band));
    assert.match(html, /Waiting on approval|Needs attention|On track|No posts lately/);
    assert.match(html, /Review 1 draft|Open Calendar|Open brand/);
    assert.match(html, /data-local-time/);
    assert.match(html, /href="\/\?tab=command-center&amp;brand=harbor&amp;range=30d"/);
    assert.match(html, /href="\/\?tab=command-center" aria-current="page"/);
    assert.match(html, /data-utc="/);
    assert.ok(html.includes(`/owner/review/${post.id}?return=${encodeURIComponent("/?tab=command-center&range=30d")}`));
    assert.match(html, /Harbor &lt;Fitness&gt;/);
    assert.doesNotMatch(html, /<b>basics|\/approve\/|[Aa]pprove all|href="https:\/\/mcp\.postpath\.test/);

    const one = await page(desk.base, "/?tab=command-center&brand=northside&days=14", cookie).then((res) => res.text());
    assert.match(one, /<h1>Northside Coffee<\/h1>/);
    assert.doesNotMatch(one, /Kettlebell/);
    const start = await page(desk.base, "/?tab=start", cookie).then((res) => res.text());
    assert.doesNotMatch(start, /<h1>Command Center<\/h1>/);
  });
});

test("the review link mints a fresh approval and comes back to the Command Center", async () => {
  await withSelfServeDesk({ port: 49923, fetchImpl: googleLoginFetch() }, async (desk) => {
    const { cookie, engine, post } = await growthWorkspace(desk);
    const review = `/owner/review/${post.id}?return=${encodeURIComponent("/?tab=command-center")}`;

    const signedOut = await page(desk.base, review, "");
    const signIn = await signedOut.text();
    assert.ok(signIn.includes(`next=${encodeURIComponent(review)}`), "signing in leads back to the review");
    assert.doesNotMatch(signIn, /\/approve\/|Kettlebell/);

    const minted = await page(desk.base, review, cookie);
    const approval = minted.headers.get("location");
    assert.match(approval, /^\/approve\/[^?]+\?return=%2F%3Ftab%3Dcommand-center$/);
    const form = await page(desk.base, approval, cookie).then((res) => res.text());
    assert.match(form, /Back to Command Center/);
    const action = /<form method="post" action="([^"]+)"/.exec(form)[1];
    assert.match(action, /^\/approve\/[^?]+\?return=%2F%3Ftab%3Dcommand-center$/);

    const done = await page(desk.base, action, cookie, { method: "POST", body: new URLSearchParams({ decision: "reject" }) });
    assert.equal(done.status, 303);
    assert.equal(done.headers.get("location"), "/?tab=command-center&reviewed=rejected");
    assert.equal(engine.store.getPost(post.id).approval.status, "rejected");
    assert.match(await page(desk.base, done.headers.get("location"), cookie).then((res) => res.text()), /Rejected\. Nothing was published/);

    const { post: second } = await engine.createDraft({ profile_id: "harbor", platform: "facebook", caption: "Second", scheduled_at: new Date(Date.now() + DAY).toISOString() });
    const link = (await page(desk.base, `/owner/review/${second.id}?return=${encodeURIComponent("https://evil.example/")}`, cookie)).headers.get("location");
    assert.match(link, /\?return=%2F%3Ftab%3Dcommand-center$/, "an outside return address is dropped");
    const approved = await page(desk.base, link, cookie, { method: "POST", body: new URLSearchParams({ decision: "approve" }) });
    assert.equal(approved.headers.get("location"), "/?tab=command-center&reviewed=scheduled");
    assert.equal(engine.store.getPost(second.id).status, "scheduled");
  });
});

test("a workspace cannot open another workspace's review link", async () => {
  let email = "ada@example.com";
  const fetchImpl = (url, opts) => googleLoginFetch({ email, id: email })(url, opts);
  await withSelfServeDesk({ port: 49925, fetchImpl }, async (desk) => {
    const { post } = await growthWorkspace(desk);
    email = "grace@example.com";
    const { cookie } = await googleSignIn(desk.base);
    const res = await page(desk.base, `/owner/review/${post.id}`, cookie);
    assert.equal(res.status, 404);
    assert.equal(res.headers.get("location"), null);
  });
});

test("a workspace without access sees the preview and one-click checkout", async () => {
  const checkouts = [];
  const extra = async (href, opts) => {
    checkouts.push(String(opts.body));
    return { ok: true, status: 200, json: async () => ({ id: "cs_1", url: "https://checkout.stripe.com/c/pay/cs_1" }) };
  };
  const envExtra = { ...PRICES, STRIPE_SECRET_KEY: "sk_test_x", STRIPE_WEBHOOK_SECRET: "whsec_x", POSTPATH_STRIPE_LIVE: "true" };
  await withSelfServeDesk({ port: 49927, envExtra, fetchImpl: googleLoginFetch({ extra }) }, async ({ base, runtime }) => {
    const { cookie } = await googleSignIn(base);
    const id = tenantFor(runtime, "ada@example.com");
    const set = (patch) => runtime.tenants.updateTenant(id, patch);
    const preview = () => page(base, "/?tab=command-center", cookie).then((res) => res.text());

    set({ plan: "free", subscription_status: "canceled", trial_conversion_status: "expired" });
    assert.match(await preview(), /href="\/billing\/checkout\?tier=starter&amp;bcc=1"/);
    assert.match(await preview(), /Example with made-up brands/);

    set({ plan: "pro", subscription_status: "active", trial_conversion_status: "converted", stripe_customer_id: "cus_1" });
    assert.match(await preview(), /href="\/billing\/checkout\?tier=brand_command_center"/);
    const bought = await page(base, "/billing/checkout", cookie, { method: "POST", body: new URLSearchParams({ tier: "brand_command_center", renewal_consent: "1" }) });
    assert.equal(bought.headers.get("location"), "https://checkout.stripe.com/c/pay/cs_1");
    assert.match(checkouts[0], /price_bcc/);
    assert.doesNotMatch(checkouts[0], /price_starter/);

    const payload = JSON.stringify({ id: "evt_1", ...subscription(["price_bcc"], { type: "created", id: "sub_bcc", metadata: { tenant_id: id } }) });
    const stamp = Math.floor(Date.now() / 1000);
    const signature = createHmac("sha256", "whsec_x").update(`${stamp}.${payload}`).digest("hex");
    const hook = await fetch(`${base}/billing/webhook`, { method: "POST", headers: { "content-type": "application/json", "stripe-signature": `t=${stamp},v1=${signature}` }, body: payload });
    assert.equal(hook.status, 200);
    const tenant = runtime.tenants.getTenant(id);
    assert.deepEqual([tenant.plan, tenant.bcc_enabled], ["pro", true]);
    assert.match(await preview(), /<h1>Command Center<\/h1>/);

    const again = await page(base, "/billing/checkout?tier=brand_command_center", cookie);
    assert.equal(again.headers.get("location"), "/billing/portal");
    set({ bcc_enabled: false });
    assert.match(await preview(), /Update payment/);
    const unpaid = await page(base, "/billing/checkout?tier=brand_command_center", cookie);
    assert.equal(unpaid.headers.get("location"), "/billing/portal", "an unpaid add-on is not sold twice");
  });
});
