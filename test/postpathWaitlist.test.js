import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createPostpathWaitlistHandler } from "../api/postpath-waitlist.js";
import {
  countWaitlistLeads,
  insertWaitlistLead,
  listWaitlistLeads,
  isWaitlistHoneypotTriggered,
  normalizeWaitlistLead,
  readWaitlistConfig,
  waitlistEmailKey,
  waitlistIndexKey,
  waitlistLeadKey,
} from "../lib/postpath/waitlist.js";
import { resetRateLimit } from "../lib/http/rateLimit.js";

const lead = {
  brand: "postpath",
  email: "alex@studio.com",
  primary_ai_client: "Claude",
  use_case: "Solo creator",
  referrer: "https://example.com",
  source: "hero",
  utm_source: "launch",
};

const kvEnv = {
  KV_REST_API_URL: "https://kv.example.test",
  KV_REST_API_TOKEN: "test-kv-token",
};

const upstashEnv = {
  UPSTASH_REDIS_REST_URL: "https://upstash.example.test",
  UPSTASH_REDIS_REST_TOKEN: "test-upstash-token",
};

let ip = 0;
function mockRes() {
  return {
    statusCode: 200,
    headers: {},
    setHeader(name, value) {
      this.headers[name] = value;
    },
    getHeader(name) {
      return this.headers[name];
    },
    end(value = "") {
      this.body = value ? JSON.parse(value) : null;
    },
  };
}

async function invoke(body = lead, extra = {}, options = {}) {
  const req = {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-real-ip": `198.51.100.${(++ip % 200) + 1}`,
      host: "postpath.dev",
    },
    body,
    ...extra,
  };
  const res = mockRes();
  await createPostpathWaitlistHandler(options)(req, res);
  return res;
}

function createMemoryKv({ url = "https://kv.example.test", token = "test-kv-token" } = {}) {
  const values = new Map();
  const zsets = new Map();
  const commands = [];

  async function fetchImpl(requestUrl, options) {
    assert.equal(requestUrl, url);
    assert.equal(options.headers.Authorization, `Bearer ${token}`);
    const command = JSON.parse(options.body);
    commands.push(command);
    const [op, key, ...rest] = command;

    if (op === "GET") {
      return jsonResult(values.has(key) ? values.get(key) : null);
    }
    if (op === "SET") {
      const value = rest[0];
      const nx = rest.includes("NX");
      if (nx && values.has(key)) {
        return jsonResult(null);
      }
      values.set(key, String(value));
      return jsonResult("OK");
    }
    if (op === "DEL") {
      values.delete(key);
      return jsonResult(1);
    }
    if (op === "ZADD") {
      const score = Number(rest[0]);
      const member = rest[1];
      const set = zsets.get(key) || new Map();
      set.set(member, score);
      zsets.set(key, set);
      return jsonResult(1);
    }
    if (op === "ZCARD") {
      return jsonResult((zsets.get(key) || new Map()).size);
    }
    if (op === "ZREVRANGE") {
      const members = [...(zsets.get(key) || new Map()).entries()]
        .sort((a, b) => b[1] - a[1])
        .map(([member]) => member);
      return jsonResult(members);
    }
    throw new Error(`Unexpected KV command ${op}`);
  }

  return { values, zsets, commands, fetchImpl };
}

function jsonResult(result) {
  return {
    ok: true,
    status: 200,
    json: async () => ({ result }),
  };
}

test("waitlist normalization accepts valid intent fields and rejects bad input", () => {
  assert.equal(normalizeWaitlistLead({ ...lead, email: " Alex@Studio.com " }).email, "alex@studio.com");
  assert.throws(() => normalizeWaitlistLead({ ...lead, email: "bad" }), (error) => error.code === "invalid_email");
  assert.throws(() => normalizeWaitlistLead({ ...lead, primary_ai_client: "Bard" }), (error) => error.code === "invalid_ai_client");
  assert.throws(() => normalizeWaitlistLead({ ...lead, use_case: "Enterprise" }), (error) => error.code === "invalid_use_case");
});

test("waitlist normalization accepts email-only Early Access signups", () => {
  const saved = normalizeWaitlistLead({ brand: "postpath", email: "free@brand.com" });
  assert.equal(saved.email, "free@brand.com");
  assert.equal(saved.primary_ai_client, null);
  assert.equal(saved.use_case, null);
});

test("waitlist config prefers KV or Upstash REST vars and falls back to PostPath Supabase", () => {
  const both = readWaitlistConfig({
    SUPABASE_URL: "https://shared.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "shared",
    POSTPATH_SUPABASE_URL: "https://postpath.supabase.co",
    POSTPATH_SUPABASE_SERVICE_ROLE_KEY: "postpath",
    KV_REST_API_URL: "https://kv.example.test",
    KV_REST_API_TOKEN: "test-kv-token",
  });
  assert.equal(both.backend, "kv");
  assert.equal(both.kvUrl, "https://kv.example.test");
  assert.equal(both.url, "https://postpath.supabase.co");

  const kv = readWaitlistConfig({
    SUPABASE_URL: "https://shared.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "shared",
    ...kvEnv,
  });
  assert.equal(kv.backend, "kv");
  assert.equal(kv.kvUrl, "https://kv.example.test");
  assert.equal(kv.configured, true);

  const upstash = readWaitlistConfig(upstashEnv);
  assert.equal(upstash.backend, "kv");
  assert.equal(upstash.kvUrl, "https://upstash.example.test");
  assert.equal(upstash.kvToken, "test-upstash-token");

  const prefixed = readWaitlistConfig({
    STORAGE_KV_REST_API_URL: "https://prefixed.example.test",
    STORAGE_KV_REST_API_TOKEN: "prefixed-token",
    KV_REST_API_READ_ONLY_TOKEN: "read-only-should-not-be-used",
  });
  assert.equal(prefixed.backend, "kv");
  assert.equal(prefixed.kvUrl, "https://prefixed.example.test");
  assert.equal(prefixed.kvToken, "prefixed-token");

  const longToken = `tok_${"a".repeat(600)}`;
  const untruncated = readWaitlistConfig({
    KV_REST_API_URL: "https://kv.example.test",
    KV_REST_API_TOKEN: longToken,
  });
  assert.equal(untruncated.kvToken, longToken);

  const supabase = readWaitlistConfig({
    POSTPATH_SUPABASE_URL: "https://postpath.supabase.co",
    POSTPATH_SUPABASE_SERVICE_ROLE_KEY: "postpath",
  });
  assert.equal(supabase.backend, "supabase");
  assert.equal(supabase.url, "https://postpath.supabase.co");
  assert.equal(supabase.key, "postpath");

  const missing = readWaitlistConfig({});
  assert.equal(missing.backend, null);
  assert.equal(missing.configured, false);
});

test("waitlist KV storage writes namespaced keys and preserves lead fields", async () => {
  const kv = createMemoryKv();
  const saved = await insertWaitlistLead(normalizeWaitlistLead(lead), {
    env: kvEnv,
    fetchImpl: kv.fetchImpl,
  });
  assert.equal(saved.duplicate, false);
  assert.match(saved.id, /^[0-9a-f-]{36}$/i);

  const record = JSON.parse(kv.values.get(waitlistLeadKey(saved.id)));
  assert.equal(record.id, saved.id);
  assert.equal(record.brand, "postpath");
  assert.equal(record.email, "alex@studio.com");
  assert.equal(record.primary_ai_client, "Claude");
  assert.equal(record.use_case, "Solo creator");
  assert.equal(record.referrer, "https://example.com");
  assert.equal(record.source, "hero");
  assert.equal(record.utm_source, "launch");
  assert.equal(record.utm_medium, null);
  assert.equal(record.utm_campaign, null);
  assert.equal(record.utm_content, null);
  assert.equal(record.created_at, saved.created_at);
  assert.equal(kv.values.get(waitlistEmailKey("postpath", "alex@studio.com")), saved.id);
  assert.equal(kv.zsets.get(waitlistIndexKey("postpath")).has(saved.id), true);
  assert.equal([...kv.values.keys()].every((key) => key.startsWith("postpath:waitlist:")), true);
  assert.equal(await countWaitlistLeads("postpath", { env: kvEnv, fetchImpl: kv.fetchImpl }), 1);
  assert.equal((await listWaitlistLeads("postpath", { env: kvEnv, fetchImpl: kv.fetchImpl }))[0].id, saved.id);
});

test("waitlist KV storage treats brand plus lowercase email as a duplicate", async () => {
  const kv = createMemoryKv();
  const first = await insertWaitlistLead(normalizeWaitlistLead(lead), {
    env: kvEnv,
    fetchImpl: kv.fetchImpl,
  });
  const duplicate = await insertWaitlistLead(normalizeWaitlistLead({ ...lead, email: "Alex@Studio.com" }), {
    env: kvEnv,
    fetchImpl: kv.fetchImpl,
  });
  assert.equal(first.duplicate, false);
  assert.equal(duplicate.duplicate, true);
  assert.equal(await countWaitlistLeads("postpath", { env: kvEnv, fetchImpl: kv.fetchImpl }), 1);
});

test("waitlist handler stores through KV and treats duplicates as success", async () => {
  resetRateLimit();
  const kv = createMemoryKv();
  const created = await invoke(lead, {}, { env: kvEnv, fetchImpl: kv.fetchImpl });
  assert.equal(created.statusCode, 201);
  assert.equal(created.body.ok, true);
  assert.equal(created.body.duplicate, false);

  const duplicate = await invoke({ ...lead, email: "ALEX@studio.com" }, {}, { env: kvEnv, fetchImpl: kv.fetchImpl });
  assert.equal(duplicate.statusCode, 200);
  assert.equal(duplicate.body.duplicate, true);
});

test("waitlist handler stores through Upstash REST env vars", async () => {
  resetRateLimit();
  const kv = createMemoryKv({ url: "https://upstash.example.test", token: "test-upstash-token" });
  const created = await invoke(lead, {}, { env: upstashEnv, fetchImpl: kv.fetchImpl });
  assert.equal(created.statusCode, 201);
  assert.equal(created.body.ok, true);
  assert.equal(created.body.duplicate, false);
  assert.equal(await countWaitlistLeads("postpath", { env: upstashEnv, fetchImpl: kv.fetchImpl }), 1);
});

test("waitlist handler still supports explicit PostPath Supabase storage", async () => {
  resetRateLimit();
  const calls = [];
  const env = {
    POSTPATH_SUPABASE_URL: "https://example.supabase.co",
    POSTPATH_SUPABASE_SERVICE_ROLE_KEY: "service-role-test",
  };
  const created = await invoke(lead, {}, {
    env,
    fetchImpl: async (url, options) => {
      calls.push({ url, options, body: JSON.parse(options.body) });
      return { ok: true, status: 201, json: async () => ({}) };
    },
  });
  assert.equal(created.statusCode, 201);
  assert.equal(calls[0].url, "https://example.supabase.co/rest/v1/waitlist_leads");
  assert.equal(calls[0].body.brand, "postpath");
  assert.equal(calls[0].options.headers.Authorization, "Bearer service-role-test");

  const duplicate = await invoke(lead, {}, {
    env,
    fetchImpl: async () => ({
      ok: false,
      status: 409,
      json: async () => ({ code: "23505", message: "duplicate key" }),
    }),
  });
  assert.equal(duplicate.statusCode, 200);
  assert.equal(duplicate.body.duplicate, true);
});

test("waitlist handler returns 503 when neither KV nor PostPath Supabase is configured", async () => {
  resetRateLimit();
  const unavailable = await invoke(lead, {}, { env: {} });
  assert.equal(unavailable.statusCode, 503);
  assert.equal(unavailable.body.code, "waitlist_unavailable");
  assert.equal(JSON.stringify(unavailable.body).includes("TOKEN"), false);
});

test("waitlist handler ignores honeypot submissions without writing storage", async () => {
  resetRateLimit();
  const kv = createMemoryKv();
  assert.equal(isWaitlistHoneypotTriggered({ ...lead, company_website: "https://spam.test" }), true);
  const trapped = await invoke({ ...lead, company_website: "https://spam.test" }, {}, { env: kvEnv, fetchImpl: kv.fetchImpl });
  assert.equal(trapped.statusCode, 200);
  assert.equal(trapped.body.ok, true);
  assert.equal(kv.commands.length, 0);
});

test("waitlist handler rejects oversized bodies", async () => {
  resetRateLimit();
  const oversized = await invoke({ ...lead, referrer: "x".repeat(5000) }, {}, { env: kvEnv });
  assert.equal(oversized.statusCode, 413);
  assert.equal(oversized.body.code, "payload_too_large");
});

test("waitlist handler returns 502 when KV rejects the write", async () => {
  resetRateLimit();
  const failed = await invoke(lead, {}, {
    env: kvEnv,
    fetchImpl: async () => ({
      ok: false,
      status: 500,
      json: async () => ({ error: "unavailable" }),
    }),
  });
  assert.equal(failed.statusCode, 502);
  assert.equal(failed.body.code, "waitlist_unavailable");
});

test("waitlist handler enforces method, JSON, and validation", async () => {
  resetRateLimit();
  assert.equal((await invoke(lead, { method: "GET" }, { env: {} })).statusCode, 405);
  assert.equal((await invoke(lead, { headers: { "content-type": "text/plain", host: "postpath.dev" } }, { env: {} })).statusCode, 415);
  assert.equal((await invoke({ ...lead, email: "nope" }, {}, { env: {} })).statusCode, 400);
  assert.equal((await invoke(lead, { method: "OPTIONS" }, { env: {} })).statusCode, 204);
});

test("waitlist migration enables RLS and a brand/email unique index", async () => {
  const sql = await readFile(new URL("../supabase/migrations/20261219_create_waitlist_leads.sql", import.meta.url), "utf8");
  assert.match(sql, /create table if not exists public\.waitlist_leads/);
  assert.match(sql, /waitlist_leads_brand_email_uidx/);
  assert.match(sql, /lower\(email\)/);
  assert.match(sql, /enable row level security/);
  assert.match(sql, /service_role/);
  const emailOnly = await readFile(new URL("../supabase/migrations/20261224_waitlist_email_only.sql", import.meta.url), "utf8");
  assert.match(emailOnly, /alter column primary_ai_client drop not null/);
  assert.match(emailOnly, /alter column use_case drop not null/);
});
