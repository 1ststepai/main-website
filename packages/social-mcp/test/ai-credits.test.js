import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { test } from "node:test";
import { creditPackSessionPaid, monthlyAllowanceForPlan } from "../src/aiCredits.js";
import { assertSafeAiBaseUrl, downloadImage } from "../src/aiProviders.js";
import { createEngine } from "../src/engine.js";
import { workspacePage } from "../src/pages.js";
import { serverOwnerCookie, tempHome, withSelfServeDesk } from "./helpers/selfServeDesk.js";

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

function jsonResponse(payload, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => "application/json" },
    json: async () => payload,
    arrayBuffer: async () => PNG,
  };
}

async function withEngine(fn, { plan = "free", env = {}, fetchImpl, now, lookupImpl } = {}) {
  const home = tempHome("postpath-ai-credits-");
  const clock = { now: now || Date.parse("2026-12-15T12:00:00.000Z") };
  const billing = { plan };
  const engine = createEngine({
    home,
    env: { POSTPATH_NO_BROWSER: "1", ...env },
    now: () => clock.now,
    lookupImpl,
    fetchImpl: fetchImpl || (async () => jsonResponse({ choices: [{ message: { content: '{"caption":"Hello","title":"Hi","hashtags":["#postpath"]}' } }] })),
    getBillingPolicy: () => ({ plan: billing.plan, max_brands: 50 }),
  });
  try {
    await engine.upsertProfile({ id: "acme", name: "Acme Coffee", voice: "Warm and local." });
    await fn(engine, { home, clock, billing });
  } finally {
    await engine.oauth.stop();
    rmSync(home, { recursive: true, force: true });
  }
}

test("plan credit allowances stay hard-capped at 0 / 100 / 500 / 1500", () => {
  assert.equal(monthlyAllowanceForPlan("free"), 0);
  assert.equal(monthlyAllowanceForPlan("pro"), 100);
  assert.equal(monthlyAllowanceForPlan("starter"), 100);
  assert.equal(monthlyAllowanceForPlan("trial"), 100);
  assert.equal(monthlyAllowanceForPlan("agency"), 500);
  assert.equal(monthlyAllowanceForPlan("growth"), 500);
  assert.equal(monthlyAllowanceForPlan("scale"), 1500);
});

test("hosted generation cannot overrun the monthly hard cap or go negative", async () => {
  await withEngine(
    async (engine) => {
      engine.getAiCredits();
      engine.store.sqlite.prepare("UPDATE ai_credit_balances SET monthly_used = 100 WHERE workspace_id = ?").run(engine.tenantId);
      await assert.rejects(() => engine.generatePostCopy({ profile_id: "acme", topic: "latte" }), /hosted credits left|Free plan|own AI key/i);
      const snap = engine.getAiCredits();
      assert.equal(snap.monthly_used, 100);
      assert.equal(snap.total_remaining, 0);
      assert.ok(snap.monthly_used <= snap.monthly_allowance);
      assert.ok(snap.bonus_credits >= 0);
    },
    { plan: "pro", env: { OPENAI_API_KEY: "test-hosted-placeholder" } },
  );
});

test("hosted credits deduct monthly allowance before bonus credits", async () => {
  await withEngine(
    async (engine) => {
      engine.getAiCredits();
      engine.store.sqlite.prepare("UPDATE ai_credit_balances SET monthly_used = 99, bonus_credits = 10 WHERE workspace_id = ?").run(engine.tenantId);
      const first = await engine.generatePostCopy({ profile_id: "acme", topic: "latte" });
      assert.equal(first.credits_spent, 1);
      let snap = engine.getAiCredits();
      assert.equal(snap.monthly_used, 100);
      assert.equal(snap.bonus_credits, 10);
      const second = await engine.generatePostCopy({ profile_id: "acme", topic: "mocha" });
      assert.equal(second.credits_spent, 1);
      snap = engine.getAiCredits();
      assert.equal(snap.monthly_used, 100);
      assert.equal(snap.bonus_credits, 9);
    },
    { plan: "pro", env: { OPENAI_API_KEY: "test-hosted-placeholder" } },
  );
});

test("failed hosted provider calls refund the reserved credits", async () => {
  await withEngine(
    async (engine) => {
      await assert.rejects(() => engine.generatePostCopy({ profile_id: "acme", topic: "latte" }), /upstream down|provider|failed|empty/i);
      const snap = engine.getAiCredits();
      assert.equal(snap.monthly_used, 0);
      assert.equal(snap.total_remaining, 100);
    },
    {
      plan: "pro",
      env: { OPENAI_API_KEY: "test-hosted-placeholder" },
      fetchImpl: async () => jsonResponse({ error: { message: "upstream down" } }, 502),
    },
  );
});

test("BYOK generation spends 0 credits and never stores or returns the plaintext key", async () => {
  const secret = "test-provider-placeholder-1234";
  await withEngine(
    async (engine) => {
      const saved = await engine.saveAiKey({ provider: "openai", api_key: secret });
      assert.equal(saved.configured, true);
      assert.equal(saved.masked, "••••1234");
      assert.equal(JSON.stringify(saved).includes(secret), false);
      const row = engine.store.sqlite.prepare("SELECT encrypted_key FROM workspace_ai_keys WHERE provider = 'openai'").get();
      assert.equal(String(row.encrypted_key).includes(secret), false);
      assert.match(row.encrypted_key, /^smcp_enc_v1\./);
      const copy = await engine.generatePostCopy({ profile_id: "acme", topic: "latte", provider: "openai" });
      assert.equal(copy.billing, "byok");
      assert.equal(copy.credits_spent, 0);
      const snap = engine.getAiCredits();
      assert.equal(snap.monthly_used, 0);
      assert.equal(JSON.stringify(snap).includes(secret), false);
      assert.equal(snap.byok[0].masked, "••••1234");
      assert.equal(snap.byok[0].configured, true);
    },
    { plan: "free" },
  );
});

test("Stripe top-up webhook grants non-expiring bonus credits once per session", async () => {
  await withEngine(async (engine) => {
    const first = engine.grantAiBonusCredits({ sessionId: "cs_pack_1", credits: 250 });
    assert.equal(first.granted, true);
    assert.equal(first.bonus_credits, 250);
    const again = engine.grantAiBonusCredits({ sessionId: "cs_pack_1", credits: 250 });
    assert.equal(again.duplicate, true);
    assert.equal(engine.getAiCredits().bonus_credits, 250);
    const log = engine.getAiCredits().usage.find((row) => row.action_type === "topup");
    assert.equal(log.credits_delta, 250);
  });
});

test("period rollover resets monthly_used and keeps bonus credits", async () => {
  await withEngine(
    async (engine, { clock }) => {
      engine.getAiCredits();
      engine.store.sqlite
        .prepare("UPDATE ai_credit_balances SET monthly_used = 40, bonus_credits = 12, period_end = ? WHERE workspace_id = ?")
        .run("2026-12-01T00:00:00.000Z", engine.tenantId);
      clock.now = Date.parse("2026-12-15T12:00:00.000Z");
      const snap = engine.getAiCredits();
      assert.equal(snap.monthly_used, 0);
      assert.equal(snap.bonus_credits, 12);
      assert.equal(snap.monthly_allowance, 500);
      assert.ok(Date.parse(snap.period_end) > clock.now);
    },
    { plan: "agency" },
  );
});

test("hosted image generation saves a PostPath media asset", async () => {
  await withEngine(
    async (engine) => {
      const result = await engine.generatePostImage({ profile_id: "acme", prompt: "latte art", aspect_ratio: "1:1" });
      assert.equal(result.credits_spent, 5);
      assert.ok(result.asset_id);
      const asset = engine.store.getAsset(result.asset_id);
      assert.equal(asset.mime, "image/png");
      assert.equal(engine.getAiCredits().monthly_used, 5);
    },
    {
      plan: "pro",
      env: { OPENAI_API_KEY: "test-hosted-placeholder" },
      fetchImpl: async () => jsonResponse({ data: [{ b64_json: PNG.toString("base64") }] }),
    },
  );
});

test("custom AI URLs and image downloads block private, loopback, and mapped addresses", async () => {
  await assert.rejects(() => assertSafeAiBaseUrl("https://127.0.0.1/v1", { provider: "openai" }), /private|local|https/i);
  await assert.rejects(() => assertSafeAiBaseUrl("https://169.254.169.254/latest", { provider: "openai" }), /private|local/i);
  await assert.rejects(() => assertSafeAiBaseUrl("https://[::ffff:127.0.0.1]/v1", { provider: "openai" }), /private|local/i);
  await assert.rejects(() => assertSafeAiBaseUrl("http://127.0.0.1:11434", { provider: "ollama" }), /https|local/i);
  await assert.rejects(
    () =>
      assertSafeAiBaseUrl("https://models.example/v1", {
        provider: "openai",
        lookupImpl: async () => [{ address: "10.0.0.8", family: 4 }],
      }),
    /private|local/i,
  );
  assert.equal(await assertSafeAiBaseUrl("http://127.0.0.1:11434", { provider: "ollama", env: { POSTPATH_ALLOW_LOCAL_OLLAMA: "true" } }), "http://127.0.0.1:11434");
  await assert.rejects(() => downloadImage("https://127.0.0.1/secret.png", async () => jsonResponse({})), /private|public https/i);
});

test("generation uses the requested brand profile_id", async () => {
  let seen = "";
  await withEngine(
    async (engine) => {
      await engine.upsertProfile({ id: "bakery", name: "Corner Bakery", voice: "Flour and morning light." });
      const result = await engine.generatePostCopy({ profile_id: "bakery", topic: "sourdough" });
      assert.equal(result.profile_id, "bakery");
      assert.match(seen, /Corner Bakery/);
      assert.doesNotMatch(seen, /Acme Coffee/);
    },
    {
      plan: "pro",
      env: { OPENAI_API_KEY: "test-hosted-placeholder" },
      fetchImpl: async (_url, opts) => {
        seen = String(opts?.body || "");
        return jsonResponse({ choices: [{ message: { content: '{"caption":"Fresh loaf","title":"Bread","hashtags":[]}' } }] });
      },
    },
  );
});

test("image credits refund when saving the generated asset fails", async () => {
  await withEngine(
    async (engine) => {
      await assert.rejects(() => engine.generatePostImage({ profile_id: "acme", prompt: "latte art" }), /signature|media|image/i);
      assert.equal(engine.getAiCredits().monthly_used, 0);
    },
    {
      plan: "pro",
      env: { OPENAI_API_KEY: "test-hosted-placeholder" },
      fetchImpl: async () => jsonResponse({ data: [{ b64_json: Buffer.from("not-an-image").toString("base64") }] }),
    },
  );
});

test("mid-month plan switches keep monthly_used instead of resetting spent credits", async () => {
  await withEngine(
    async (engine, { billing }) => {
      engine.getAiCredits();
      engine.store.sqlite.prepare("UPDATE ai_credit_balances SET monthly_used = 40 WHERE workspace_id = ?").run(engine.tenantId);
      billing.plan = "pro";
      let snap = engine.getAiCredits();
      assert.equal(snap.monthly_allowance, 100);
      assert.equal(snap.monthly_used, 40);
      billing.plan = "agency";
      snap = engine.getAiCredits();
      assert.equal(snap.monthly_allowance, 500);
      assert.equal(snap.monthly_used, 40);
    },
    { plan: "agency" },
  );
});

test("a late refund after monthly rollover does not decrement the new month", async () => {
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  let calls = 0;
  await withEngine(
    async (engine, { clock }) => {
      const pending = engine.generatePostCopy({ profile_id: "acme", topic: "latte" });
      for (let i = 0; i < 20 && engine.getAiCredits().monthly_used !== 1; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      assert.equal(engine.getAiCredits().monthly_used, 1);
      clock.now = Date.parse("2027-01-15T12:00:00.000Z");
      assert.equal(engine.getAiCredits().monthly_used, 0);
      const january = await engine.generatePostCopy({ profile_id: "acme", topic: "mocha" });
      assert.equal(january.credits_spent, 1);
      assert.equal(engine.getAiCredits().monthly_used, 1);
      release();
      await assert.rejects(() => pending, /upstream down|provider|failed/i);
      assert.equal(engine.getAiCredits().monthly_used, 1);
    },
    {
      plan: "pro",
      env: { OPENAI_API_KEY: "test-hosted-placeholder" },
      fetchImpl: async () => {
        calls += 1;
        if (calls === 1) {
          await gate;
          return jsonResponse({ error: { message: "upstream down" } }, 502);
        }
        return jsonResponse({ choices: [{ message: { content: '{"caption":"Hello","title":"Hi","hashtags":[]}' } }] });
      },
    },
  );
});

test("credit packs grant only when payment_status is paid and claw back on refund", async () => {
  assert.equal(creditPackSessionPaid({ payment_status: "paid" }), true);
  assert.equal(creditPackSessionPaid({ status: "complete", payment_status: "no_payment_required" }), false);
  await withEngine(async (engine) => {
    const granted = engine.grantAiBonusCredits({ sessionId: "cs_paid", paymentIntent: "pi_1", credits: 9999 });
    assert.equal(granted.bonus_credits, 250);
    const clawed = engine.clawbackAiBonusCredits({ paymentIntent: "pi_1" });
    assert.equal(clawed.clawed_back, true);
    assert.equal(engine.getAiCredits().bonus_credits, 0);
    const again = engine.clawbackAiBonusCredits({ paymentIntent: "pi_1" });
    assert.equal(again.duplicate, true);
  });
});

test("the owner workspace credit pill uses the Agency allowance, not Free", async () => {
  await withSelfServeDesk({ port: 49881 }, async ({ base, runtime }) => {
    const cookie = await serverOwnerCookie(base);
    const html = await fetch(`${base}/?tab=settings`, { headers: { cookie, accept: "text/html" } }).then((res) => res.text());
    assert.match(html, /class="plan plan-credit-pill"[^>]*>Agency · 1,500 credits</);
    assert.doesNotMatch(html, /ai-credit-pill/);
    assert.doesNotMatch(html, /Free · Your own AI key/);
    assert.doesNotMatch(html, /Credit packs are not on sale yet/);
    assert.match(html, /data-ai-url/);
    assert.match(html, /<details class="ai-advanced">/);
    assert.doesNotMatch(html, /<details class="ai-advanced" open>/);
    assert.match(html, /Advanced: Use your own AI key/);
    assert.match(html, /1 credit per post · 5 per image · resets monthly/);
    assert.equal(runtime.engineFor("owner").getAiCredits().monthly_allowance, 1500);
    assert.match(html, /class="ai-plan">Agency</);
  });
});

test("Settings leads with the monthly credit balance and keeps BYOK behind Advanced", () => {
  const paid = workspacePage({
    tab: "settings",
    profiles: [{ id: "acme", name: "Acme Coffee" }],
    connections: [],
    trial: { plan: "starter", max_brands: 3 },
    userEmail: "ada@example.com",
    aiCredits: {
      plan_tier: "starter",
      monthly_remaining: 80,
      monthly_allowance: 100,
      bonus_credits: 0,
      byok: [],
      byok_configured: false,
      topup: { available: true, label: "Buy 250 credits ($15)" },
    },
  });
  assert.match(paid, /class="ai-plan">Starter</);
  assert.match(paid, /<b>80<\/b> \/ 100 credits left this month/);
  assert.match(paid, /role="progressbar"/);
  assert.match(paid, /1 credit per post · 5 per image · resets monthly/);
  assert.match(paid, /Buy 250 credits \(\$15\)/);
  assert.match(paid, /<details class="ai-advanced">/);
  assert.doesNotMatch(paid, /<details class="ai-advanced" open>/);
  assert.doesNotMatch(paid, /Upgrade plan/);
  assert.doesNotMatch(paid, /Credit packs are not on sale yet/);

  const free = workspacePage({
    tab: "settings",
    profiles: [{ id: "acme", name: "Acme Coffee" }],
    connections: [],
    trial: { plan: "free", max_brands: 1 },
    userEmail: "ada@example.com",
    aiCredits: {
      plan_tier: "free",
      monthly_remaining: 0,
      monthly_allowance: 0,
      bonus_credits: 0,
      byok: [],
      topup: { available: false, label: "Credit packs are not on sale yet" },
    },
  });
  assert.match(free, /class="ai-plan">Free</);
  assert.match(free, /Upgrade plan/);
  assert.doesNotMatch(free, /Credit packs are not on sale yet/);
  assert.match(free, /<details class="ai-advanced">/);

  const keyed = workspacePage({
    tab: "settings",
    profiles: [{ id: "acme", name: "Acme Coffee" }],
    connections: [],
    trial: { plan: "free", max_brands: 1 },
    userEmail: "ada@example.com",
    aiCredits: {
      plan_tier: "free",
      monthly_remaining: 0,
      monthly_allowance: 0,
      bonus_credits: 0,
      byok: [{ provider: "openai", masked: "••••1234" }],
      byok_configured: true,
      topup: { available: false, label: "Credit packs are not on sale yet" },
    },
  });
  assert.match(keyed, /<details class="ai-advanced" open>/);
  assert.match(keyed, /Your key is stored encrypted and used to send your requests to your selected provider, whose terms and charges apply\. You can remove it anytime\./);
});
