/**
 * Hosted AI credits and BYOK keys for a PostPath workspace.
 * Monthly allowances are hard-capped. BYOK and MCP never spend hosted credits.
 */
import { decryptJson, encryptJson } from "./crypto.js";
import { mcpError } from "./errors.js";
import { scoreDraft } from "./qualityScorer.js";
import {
  CREDIT_PACK_CREDITS,
  CREDIT_PACK_USD,
  IMAGE_CREDIT_COST,
  TEXT_CREDIT_COST,
  assertSafeAiBaseUrl,
  defaultImageModel,
  defaultTextModel,
  generateProviderImage,
  generateProviderText,
  hostedImageConfig,
  hostedTextConfig,
  normalizeProvider,
  parseCopyPayload,
} from "./aiProviders.js";

export { CREDIT_PACK_CREDITS, CREDIT_PACK_USD, IMAGE_CREDIT_COST, TEXT_CREDIT_COST };

const PLAN_ALLOWANCES = Object.freeze({
  free: 0,
  trial: 100,
  starter: 100,
  pro: 100,
  growth: 500,
  agency: 500,
  scale: 1500,
});

const KEY_PURPOSE = (provider) => `ai-key:${provider}`;

export function monthlyAllowanceForPlan(plan) {
  const key = String(plan || "free").trim().toLowerCase();
  return PLAN_ALLOWANCES[key] ?? 0;
}

export function planTierId(plan) {
  const key = String(plan || "free").trim().toLowerCase();
  if (key === "pro" || key === "starter" || key === "trial") return key === "trial" ? "trial" : "starter";
  if (key === "growth" || key === "agency") return "growth";
  if (key === "scale") return "agency";
  return "free";
}

export function createAiCreditTables(sqlite) {
  sqlite.exec(`CREATE TABLE IF NOT EXISTS ai_credit_balances (
    workspace_id TEXT PRIMARY KEY,
    plan_tier TEXT NOT NULL,
    monthly_allowance INTEGER NOT NULL,
    monthly_used INTEGER NOT NULL,
    bonus_credits INTEGER NOT NULL,
    period_start TEXT NOT NULL,
    period_end TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`);
  sqlite.exec(`CREATE TABLE IF NOT EXISTS ai_credit_usage_log (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    brand_id TEXT,
    action_type TEXT NOT NULL,
    credits_delta INTEGER NOT NULL,
    provider TEXT,
    model TEXT,
    created_at TEXT NOT NULL
  )`);
  sqlite.exec(`CREATE INDEX IF NOT EXISTS ai_credit_usage_workspace ON ai_credit_usage_log(workspace_id, created_at)`);
  sqlite.exec(`CREATE TABLE IF NOT EXISTS workspace_ai_keys (
    workspace_id TEXT NOT NULL,
    provider TEXT NOT NULL,
    encrypted_key TEXT NOT NULL,
    base_url TEXT,
    default_model TEXT,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (workspace_id, provider)
  )`);
  sqlite.exec(`CREATE TABLE IF NOT EXISTS ai_credit_topups (
    session_id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    credits INTEGER NOT NULL,
    created_at TEXT NOT NULL
  )`);
  addTopupColumn(sqlite, "payment_intent", "TEXT");
  addTopupColumn(sqlite, "refunded", "INTEGER NOT NULL DEFAULT 0");
}

function addTopupColumn(sqlite, name, ddl) {
  const cols = sqlite.prepare("PRAGMA table_info(ai_credit_topups)").all().map((row) => row.name);
  if (!cols.includes(name)) sqlite.exec(`ALTER TABLE ai_credit_topups ADD COLUMN ${name} ${ddl}`);
}

function iso(ms) {
  return new Date(ms).toISOString();
}

function monthBounds(nowMs) {
  const date = new Date(nowMs);
  const start = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
  const end = Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
  return { start: iso(start), end: iso(end) };
}

function maskSecret(value) {
  const text = String(value || "");
  if (!text) return "";
  if (text.length <= 4) return "••••";
  return `••••${text.slice(-4)}`;
}

function remainingOf(row) {
  const monthly = Math.max(0, Number(row.monthly_allowance) - Number(row.monthly_used));
  const bonus = Math.max(0, Number(row.bonus_credits));
  return { monthly_remaining: monthly, bonus_credits: bonus, total_remaining: monthly + bonus };
}

export function createAiStudio({
  store,
  env = process.env,
  fetchImpl = fetch,
  now = () => Date.now(),
  tenantId = "owner",
  getPlan = () => "free",
  saveGeneratedAsset,
  lookupImpl,
} = {}) {
  const sqlite = store.sqlite;
  createAiCreditTables(sqlite);
  const workspaceId = String(tenantId || "owner");

  function currentPlan() {
    return String(getPlan() || "free");
  }

  function logUsage({ brandId = "", actionType, creditsDelta, provider = "", model = "" }) {
    sqlite
      .prepare(
        `INSERT INTO ai_credit_usage_log(id, workspace_id, brand_id, action_type, credits_delta, provider, model, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(store.newId("aic"), workspaceId, brandId || "", actionType, creditsDelta, provider || "", model || "", iso(now()));
  }

  function readBalanceRow() {
    return sqlite.prepare("SELECT * FROM ai_credit_balances WHERE workspace_id = ?").get(workspaceId) || null;
  }

  function writeBalance(row) {
    sqlite
      .prepare(
        `INSERT INTO ai_credit_balances(workspace_id, plan_tier, monthly_allowance, monthly_used, bonus_credits, period_start, period_end, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(workspace_id) DO UPDATE SET
           plan_tier = excluded.plan_tier,
           monthly_allowance = excluded.monthly_allowance,
           monthly_used = excluded.monthly_used,
           bonus_credits = excluded.bonus_credits,
           period_start = excluded.period_start,
           period_end = excluded.period_end,
           updated_at = excluded.updated_at`,
      )
      .run(
        workspaceId,
        row.plan_tier,
        row.monthly_allowance,
        row.monthly_used,
        row.bonus_credits,
        row.period_start,
        row.period_end,
        row.updated_at,
      );
  }

  function syncBalanceUnlocked() {
    const plan = currentPlan();
    const allowance = monthlyAllowanceForPlan(plan);
    const tier = planTierId(plan);
    const bounds = monthBounds(now());
    const stamp = iso(now());
    let row = readBalanceRow();
    if (!row) {
      row = {
        workspace_id: workspaceId,
        plan_tier: tier,
        monthly_allowance: allowance,
        monthly_used: 0,
        bonus_credits: 0,
        period_start: bounds.start,
        period_end: bounds.end,
        updated_at: stamp,
      };
      writeBalance(row);
      return row;
    }
    let changed = false;
    if (Date.parse(row.period_end) <= now()) {
      logUsage({ actionType: "reset", creditsDelta: 0, provider: "postpath", model: tier });
      row.monthly_used = 0;
      row.period_start = bounds.start;
      row.period_end = bounds.end;
      changed = true;
    }
    if (row.plan_tier !== tier || Number(row.monthly_allowance) !== allowance) {
      row.plan_tier = tier;
      row.monthly_allowance = allowance;
      changed = true;
    }
    if (changed) {
      row.updated_at = stamp;
      writeBalance(row);
    }
    return row;
  }

  function withImmediate(fn) {
    sqlite.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      sqlite.exec("COMMIT");
      return result;
    } catch (error) {
      sqlite.exec("ROLLBACK");
      throw error;
    }
  }

  function publicKeys() {
    return sqlite
      .prepare("SELECT provider, encrypted_key, base_url, default_model, updated_at FROM workspace_ai_keys WHERE workspace_id = ?")
      .all(workspaceId)
      .map((row) => {
        let last4 = "";
        try {
          const secret = decryptJson(row.encrypted_key, KEY_PURPOSE(row.provider), store.key);
          last4 = maskSecret(secret?.api_key || secret?.base_url || "");
        } catch {
          last4 = "••••";
        }
        return {
          provider: row.provider,
          configured: true,
          masked: last4,
          base_url: row.base_url || "",
          default_model: row.default_model || "",
          updated_at: row.updated_at,
        };
      });
  }

  function readStoredKey(provider) {
    const row = sqlite
      .prepare("SELECT * FROM workspace_ai_keys WHERE workspace_id = ? AND provider = ?")
      .get(workspaceId, provider);
    if (!row) return null;
    const secret = decryptJson(row.encrypted_key, KEY_PURPOSE(provider), store.key);
    return {
      provider,
      api_key: String(secret?.api_key || ""),
      base_url: row.base_url || secret?.base_url || "",
      default_model: row.default_model || "",
    };
  }

  function pickByok({ kind, provider }) {
    const wanted = normalizeProvider(provider);
    if (wanted) {
      const stored = readStoredKey(wanted);
      if (stored && (stored.api_key || stored.base_url)) return stored;
    }
    const keys = sqlite.prepare("SELECT provider FROM workspace_ai_keys WHERE workspace_id = ?").all(workspaceId);
    for (const row of keys) {
      if (kind === "image" && (row.provider === "anthropic" || row.provider === "ollama")) continue;
      const stored = readStoredKey(row.provider);
      if (stored && (stored.api_key || stored.base_url)) return stored;
    }
    return null;
  }

  function snapshot() {
    const row = withImmediate(() => syncBalanceUnlocked());
    const remain = remainingOf(row);
    const usage = sqlite
      .prepare(
        `SELECT id, brand_id, action_type, credits_delta, provider, model, created_at
         FROM ai_credit_usage_log WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 20`,
      )
      .all(workspaceId);
    const keys = publicKeys();
    const hostedText = Boolean(hostedTextConfig(env));
    const hostedImage = Boolean(hostedImageConfig(env));
    const packPrice = String(env.POSTPATH_STRIPE_CREDIT_PACK_PRICE_ID || "").trim();
    return {
      plan_tier: row.plan_tier,
      monthly_allowance: Number(row.monthly_allowance),
      monthly_used: Number(row.monthly_used),
      monthly_remaining: remain.monthly_remaining,
      bonus_credits: remain.bonus_credits,
      total_remaining: remain.total_remaining,
      period_start: row.period_start,
      period_end: row.period_end,
      reset_at: row.period_end,
      hosted_text_ready: hostedText,
      hosted_image_ready: hostedImage,
      byok: keys,
      byok_configured: keys.length > 0,
      usage,
      topup: {
        credits: CREDIT_PACK_CREDITS,
        price_usd: CREDIT_PACK_USD,
        available: Boolean(packPrice),
        label: packPrice ? `Buy ${CREDIT_PACK_CREDITS} credits ($${CREDIT_PACK_USD})` : "Credit packs are not on sale yet",
      },
      costs: { copy: TEXT_CREDIT_COST, image: IMAGE_CREDIT_COST, byok: 0 },
    };
  }

  async function saveKey({ provider, api_key, apiKey, base_url, baseUrl, default_model, defaultModel } = {}) {
    const id = normalizeProvider(provider);
    if (!id) throw mcpError("invalid_ai_provider", "Choose OpenAI, Anthropic, xAI, Google, OpenRouter, or Ollama.");
    const key = String(api_key || apiKey || "").trim();
    const url = await assertSafeAiBaseUrl(base_url || baseUrl || "", { provider: id, env, lookupImpl });
    if (id === "ollama") {
      if (!url) throw mcpError("invalid_ai_key", "Paste your local Ollama URL, for example http://127.0.0.1:11434.");
    } else if (!key) {
      throw mcpError("invalid_ai_key", "Paste an API key. PostPath stores it encrypted and never shows it again.");
    }
    const encrypted = encryptJson({ api_key: key, base_url: url }, KEY_PURPOSE(id), store.key);
    sqlite
      .prepare(
        `INSERT INTO workspace_ai_keys(workspace_id, provider, encrypted_key, base_url, default_model, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(workspace_id, provider) DO UPDATE SET
           encrypted_key = excluded.encrypted_key,
           base_url = excluded.base_url,
           default_model = excluded.default_model,
           updated_at = excluded.updated_at`,
      )
      .run(workspaceId, id, encrypted, url, String(default_model || defaultModel || "").trim(), iso(now()));
    return { provider: id, configured: true, masked: maskSecret(key || url), base_url: url };
  }

  function deleteKey(provider) {
    const id = normalizeProvider(provider);
    if (!id) throw mcpError("invalid_ai_provider", "Unknown AI provider.");
    sqlite.prepare("DELETE FROM workspace_ai_keys WHERE workspace_id = ? AND provider = ?").run(workspaceId, id);
    return { provider: id, configured: false };
  }

  function deductHosted(cost, { brandId, actionType, provider, model }) {
    return withImmediate(() => {
      const row = syncBalanceUnlocked();
      const remain = remainingOf(row);
      if (remain.total_remaining < cost) {
        throw mcpError(
          "ai_credits_exhausted",
          row.plan_tier === "free"
            ? "The Free plan uses your own AI key, connected AI apps, or Canvas Studio. Add your own AI key in Settings or upgrade to Starter for 100 monthly credits."
            : `This workspace has ${remain.total_remaining} hosted credits left. Buy a top-up pack or add your own AI key in Settings.`,
          402,
        );
      }
      const fromMonthly = Math.min(remain.monthly_remaining, cost);
      const fromBonus = cost - fromMonthly;
      row.monthly_used = Number(row.monthly_used) + fromMonthly;
      row.bonus_credits = Number(row.bonus_credits) - fromBonus;
      if (row.monthly_used > row.monthly_allowance || row.bonus_credits < 0) {
        throw mcpError("ai_credits_exhausted", "Hosted credits cannot go below zero.", 402);
      }
      row.updated_at = iso(now());
      writeBalance(row);
      logUsage({ brandId, actionType, creditsDelta: -cost, provider, model });
      return { fromMonthly, fromBonus, cost, periodStart: row.period_start };
    });
  }

  function refundHosted(hold, { brandId, actionType, provider, model }) {
    if (!hold?.cost) return;
    withImmediate(() => {
      const row = syncBalanceUnlocked();
      if (hold.periodStart && hold.periodStart === row.period_start) {
        row.monthly_used = Math.max(0, Number(row.monthly_used) - Number(hold.fromMonthly || 0));
      }
      row.bonus_credits = Number(row.bonus_credits) + Number(hold.fromBonus || 0);
      row.updated_at = iso(now());
      writeBalance(row);
      logUsage({ brandId, actionType, creditsDelta: hold.cost, provider, model });
    });
  }

  function packCredits() {
    const fromEnv = Number(env.POSTPATH_CREDIT_PACK_CREDITS);
    return Number.isFinite(fromEnv) && fromEnv > 0 ? fromEnv : CREDIT_PACK_CREDITS;
  }

  function grantBonusCredits({ sessionId, paymentIntent = "", credits } = {}) {
    const id = String(sessionId || "").trim();
    const amount = packCredits();
    if (credits != null && Number(credits) !== amount) {
      // Ignore caller-supplied amounts. Pack size comes from server config only.
    }
    if (!id || !amount) throw mcpError("invalid_topup", "A paid credit pack session is required.");
    return withImmediate(() => {
      const seen = sqlite.prepare("SELECT session_id FROM ai_credit_topups WHERE session_id = ?").get(id);
      const row = syncBalanceUnlocked();
      if (seen) return { granted: false, duplicate: true, bonus_credits: Number(row.bonus_credits) };
      sqlite
        .prepare("INSERT INTO ai_credit_topups(session_id, workspace_id, credits, payment_intent, refunded, created_at) VALUES (?, ?, ?, ?, 0, ?)")
        .run(id, workspaceId, amount, String(paymentIntent || ""), iso(now()));
      row.bonus_credits = Number(row.bonus_credits) + amount;
      row.updated_at = iso(now());
      writeBalance(row);
      logUsage({ actionType: "topup", creditsDelta: amount, provider: "stripe", model: "credit_pack" });
      return { granted: true, duplicate: false, bonus_credits: Number(row.bonus_credits) };
    });
  }

  function clawbackBonusCredits({ sessionId = "", paymentIntent = "" } = {}) {
    return withImmediate(() => {
      const row = syncBalanceUnlocked();
      const topup = sessionId
        ? sqlite.prepare("SELECT * FROM ai_credit_topups WHERE session_id = ? AND workspace_id = ?").get(sessionId, workspaceId)
        : paymentIntent
          ? sqlite.prepare("SELECT * FROM ai_credit_topups WHERE payment_intent = ? AND workspace_id = ?").get(paymentIntent, workspaceId)
          : null;
      if (!topup || Number(topup.refunded)) {
        return { clawed_back: false, duplicate: Boolean(topup?.refunded), bonus_credits: Number(row.bonus_credits) };
      }
      const amount = Math.max(0, Number(topup.credits) || 0);
      row.bonus_credits = Math.max(0, Number(row.bonus_credits) - amount);
      row.updated_at = iso(now());
      writeBalance(row);
      sqlite.prepare("UPDATE ai_credit_topups SET refunded = 1 WHERE session_id = ?").run(topup.session_id);
      logUsage({ actionType: "topup", creditsDelta: -amount, provider: "stripe", model: "credit_pack_refund" });
      return { clawed_back: true, duplicate: false, bonus_credits: Number(row.bonus_credits) };
    });
  }

  function unavailableMessage({ kind }) {
    const hosted = kind === "image" ? hostedImageConfig(env) : hostedTextConfig(env);
    const credits = snapshot();
    if (!hosted) {
      return "Hosted AI keys are not enabled on this server yet. Use your own AI key or a connected AI app right now.";
    }
    if (credits.plan_tier === "free" || credits.total_remaining < (kind === "image" ? IMAGE_CREDIT_COST : TEXT_CREDIT_COST)) {
      return "The Free plan uses your own AI key, connected AI apps, or Canvas Studio. Add your own AI key in Settings or upgrade to Starter for 100 monthly credits.";
    }
    return "Hosted AI is unavailable right now. Add your own AI key or try again later.";
  }

  function brandContext(input = {}) {
    const profileId = input.profile_id || input.profileId || "";
    const profile = profileId ? store.getProfile(profileId) : store.listProfiles()[0];
    if (!profile) throw mcpError("unknown_profile", "Create a brand before generating copy or images.");
    const memory = store.brandMemory.view(profile);
    return { profile, memory };
  }

  function copyPrompt({ profile, memory, platform, topic, goal }) {
    const rules = (memory?.rules || []).filter((rule) => rule.status === "active").map((rule) => rule.text || rule.value).filter(Boolean);
    return {
      system:
        "You write social posts for PostPath. Return JSON only with keys caption, title, hook, and hashtags (array). Match the brand voice. Do not invent reviews, metrics, or guarantees.",
      prompt: [
        `Brand: ${profile.name || profile.id}`,
        profile.voice ? `Voice: ${profile.voice}` : "",
        memory?.voice ? `Brand Memory voice: ${memory.voice}` : "",
        rules.length ? `Owner rules: ${rules.join("; ")}` : "",
        `Platform: ${platform || "facebook"}`,
        `Topic: ${topic || "the brand's current offer"}`,
        goal ? `Goal: ${goal}` : "",
        "Write a platform-tuned caption. Keep YouTube titles under 100 characters.",
      ]
        .filter(Boolean)
        .join("\n"),
    };
  }

  async function runCopy(input = {}) {
    const { platform, topic, goal, provider } = input;
    const { profile, memory } = brandContext(input);
    const byok = pickByok({ kind: "copy", provider });
    const hosted = hostedTextConfig(env);
    const prompts = copyPrompt({ profile, memory, platform, topic, goal });
    let result;
    let creditsSpent = 0;
    let billing = "hosted";
    if (byok) {
      result = await generateProviderText({
        provider: byok.provider,
        apiKey: byok.api_key,
        model: byok.default_model || defaultTextModel(byok.provider),
        baseUrl: byok.base_url,
        ...prompts,
        fetchImpl,
        env,
        lookupImpl,
      });
      billing = "byok";
      logUsage({ brandId: profile.id, actionType: "byok_copy", creditsDelta: 0, provider: result.provider, model: result.model });
    } else if (hosted) {
      const hold = deductHosted(TEXT_CREDIT_COST, {
        brandId: profile.id,
        actionType: "copy",
        provider: hosted.provider,
        model: hosted.model,
      });
      try {
        result = await generateProviderText({
          provider: hosted.provider,
          apiKey: hosted.apiKey,
          model: hosted.model,
          ...prompts,
          fetchImpl,
          env,
          lookupImpl,
        });
        creditsSpent = TEXT_CREDIT_COST;
      } catch (error) {
        refundHosted(hold, { brandId: profile.id, actionType: "copy", provider: hosted.provider, model: hosted.model });
        throw error;
      }
    } else {
      throw mcpError("ai_unavailable", unavailableMessage({ kind: "copy" }), 402);
    }
    const parsed = parseCopyPayload(result.text);
    const quality = scoreDraft(
      {
        platform: platform || "facebook",
        title: parsed.title,
        caption: parsed.caption,
        description: parsed.caption,
        tags: parsed.hashtags,
      },
      { brand: profile, memory, now: now() },
    );
    return {
      ok: true,
      billing,
      credits_spent: creditsSpent,
      provider: result.provider,
      model: result.model,
      profile_id: profile.id,
      platform: platform || "facebook",
      ...parsed,
      quality_score: quality,
      credits: snapshot(),
    };
  }

  async function runImage(input = {}) {
    const { prompt, aspect_ratio, aspectRatio, provider } = input;
    const { profile, memory } = brandContext(input);
    const idea = String(prompt || "").trim();
    if (!idea) throw mcpError("invalid_ai_prompt", "Describe the image to generate.");
    const fullPrompt = [
      idea,
      profile.voice ? `Brand voice: ${profile.voice}` : "",
      memory?.voice ? `Brand Memory: ${memory.voice}` : "",
      "No fake logos, watermarks, or unreadable text.",
    ]
      .filter(Boolean)
      .join(". ");
    const byok = pickByok({ kind: "image", provider });
    const hosted = hostedImageConfig(env);
    let image;
    let creditsSpent = 0;
    let billing = "hosted";
    if (byok) {
      image = await generateProviderImage({
        provider: byok.provider,
        apiKey: byok.api_key,
        model: byok.default_model || defaultImageModel(byok.provider),
        baseUrl: byok.base_url,
        prompt: fullPrompt,
        aspectRatio: aspect_ratio || aspectRatio || "1:1",
        fetchImpl,
        env,
        lookupImpl,
      });
      billing = "byok";
      logUsage({ brandId: profile.id, actionType: "byok_image", creditsDelta: 0, provider: image.provider, model: image.model });
    } else if (hosted) {
      const hold = deductHosted(IMAGE_CREDIT_COST, {
        brandId: profile.id,
        actionType: "image",
        provider: hosted.provider,
        model: hosted.model,
      });
      try {
        image = await generateProviderImage({
          provider: hosted.provider,
          apiKey: hosted.apiKey,
          model: hosted.model,
          prompt: fullPrompt,
          aspectRatio: aspect_ratio || aspectRatio || "1:1",
          fetchImpl,
          env,
          lookupImpl,
        });
        creditsSpent = IMAGE_CREDIT_COST;
        const saved = saveImageAsset(profile, image);
        return imageResult({ billing, creditsSpent, image, profile, asset: saved });
      } catch (error) {
        refundHosted(hold, { brandId: profile.id, actionType: "image", provider: hosted.provider, model: hosted.model });
        throw error;
      }
    } else {
      throw mcpError("ai_unavailable", unavailableMessage({ kind: "image" }), 402);
    }
    const asset = saveImageAsset(profile, image);
    return {
      ok: true,
      billing,
      credits_spent: creditsSpent,
      provider: image.provider,
      model: image.model,
      profile_id: profile.id,
      asset_id: asset.id,
      preview_url: asset.public_url || `/media/assets/${asset.id}`,
      asset,
      credits: snapshot(),
    };
  }

  function saveImageAsset(profile, image) {
    if (typeof saveGeneratedAsset !== "function") throw mcpError("ai_unavailable", "Media storage is not ready.", 503);
    const mime = image.mime === "image/jpeg" || image.mime === "image/webp" ? image.mime : "image/png";
    const ext = mime === "image/jpeg" ? "jpg" : mime === "image/webp" ? "webp" : "png";
    return saveGeneratedAsset({
      filename: `ai-${profile.id}.${ext}`,
      mime,
      bytes: image.bytes,
      source: "ai_generate",
    });
  }

  function imageResult({ billing, creditsSpent, image, profile, asset }) {
    return {
      ok: true,
      billing,
      credits_spent: creditsSpent,
      provider: image.provider,
      model: image.model,
      profile_id: profile.id,
      asset_id: asset.id,
      preview_url: asset.public_url || `/media/assets/${asset.id}`,
      asset,
      credits: snapshot(),
    };
  }

  return {
    snapshot,
    saveKey,
    deleteKey,
    grantBonusCredits,
    clawbackBonusCredits,
    generateCopy: runCopy,
    generateImage: runImage,
    publicKeys,
    monthlyAllowanceForPlan,
  };
}

export function isCreditPackCheckout(event) {
  const object = event?.data?.object || {};
  return String(object?.metadata?.postpath_credit_pack || "") === "1";
}

export function creditPackCreditsFromSession(_object = {}, env = process.env) {
  const fromEnv = Number(env.POSTPATH_CREDIT_PACK_CREDITS);
  return Number.isFinite(fromEnv) && fromEnv > 0 ? fromEnv : CREDIT_PACK_CREDITS;
}

export function creditPackSessionPaid(object = {}) {
  return String(object.payment_status || "") === "paid";
}

export function isCreditPackRefund(event) {
  return String(event?.type || "") === "charge.refunded";
}
