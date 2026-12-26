import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { test } from "node:test";
import { monthlyAllowanceForPlan } from "../src/aiCredits.js";
import { createEngine } from "../src/engine.js";
import { tempHome } from "./helpers/selfServeDesk.js";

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

async function withEngine(fn, { plan = "free", env = {}, fetchImpl, now } = {}) {
  const home = tempHome("postpath-ai-credits-");
  const clock = { now: now || Date.parse("2026-12-15T12:00:00.000Z") };
  const engine = createEngine({
    home,
    env: { POSTPATH_NO_BROWSER: "1", ...env },
    now: () => clock.now,
    fetchImpl: fetchImpl || (async () => jsonResponse({ choices: [{ message: { content: '{"caption":"Hello","title":"Hi","hashtags":["#postpath"]}' } }] })),
    getBillingPolicy: () => ({ plan, max_brands: 50 }),
  });
  try {
    await engine.upsertProfile({ id: "acme", name: "Acme Coffee", voice: "Warm and local." });
    await fn(engine, { home, clock });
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
      await assert.rejects(() => engine.generatePostCopy({ profile_id: "acme", topic: "latte" }), /hosted credits left|Free plan|BYOK/i);
      const snap = engine.getAiCredits();
      assert.equal(snap.monthly_used, 100);
      assert.equal(snap.total_remaining, 0);
      assert.ok(snap.monthly_used <= snap.monthly_allowance);
      assert.ok(snap.bonus_credits >= 0);
    },
    { plan: "pro", env: { OPENAI_API_KEY: "sk-hosted" } },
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
    { plan: "pro", env: { OPENAI_API_KEY: "sk-hosted" } },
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
      env: { OPENAI_API_KEY: "sk-hosted" },
      fetchImpl: async () => jsonResponse({ error: { message: "upstream down" } }, 502),
    },
  );
});

test("BYOK generation spends 0 credits and never stores or returns the plaintext key", async () => {
  const secret = "sk-live-secret-key-9876";
  await withEngine(
    async (engine) => {
      const saved = engine.saveAiKey({ provider: "openai", api_key: secret });
      assert.equal(saved.configured, true);
      assert.equal(saved.masked, "••••9876");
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
      assert.equal(snap.byok[0].masked, "••••9876");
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
      env: { OPENAI_API_KEY: "sk-hosted" },
      fetchImpl: async () => jsonResponse({ data: [{ b64_json: PNG.toString("base64") }] }),
    },
  );
});
