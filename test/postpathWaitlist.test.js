import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createPostpathWaitlistHandler } from "../api/postpath-waitlist.js";
import { normalizeWaitlistLead, readWaitlistConfig } from "../lib/postpath/waitlist.js";
import { resetRateLimit } from "../lib/http/rateLimit.js";

const lead = {
  brand: "postpath",
  email: "alex@studio.com",
  primary_ai_client: "Claude",
  use_case: "Solo creator",
  referrer: "https://example.com",
  utm_source: "launch",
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

test("waitlist normalization accepts valid intent fields and rejects bad input", () => {
  assert.equal(normalizeWaitlistLead({ ...lead, email: " Alex@Studio.com " }).email, "alex@studio.com");
  assert.throws(() => normalizeWaitlistLead({ ...lead, email: "bad" }), (error) => error.code === "invalid_email");
  assert.throws(() => normalizeWaitlistLead({ ...lead, primary_ai_client: "Bard" }), (error) => error.code === "invalid_ai_client");
  assert.throws(() => normalizeWaitlistLead({ ...lead, use_case: "Enterprise" }), (error) => error.code === "invalid_use_case");
});

test("waitlist config prefers PostPath-specific Supabase env vars", () => {
  const config = readWaitlistConfig({
    SUPABASE_URL: "https://shared.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "shared",
    POSTPATH_SUPABASE_URL: "https://postpath.supabase.co",
    POSTPATH_SUPABASE_SERVICE_ROLE_KEY: "postpath",
  });
  assert.equal(config.url, "https://postpath.supabase.co");
  assert.equal(config.key, "postpath");
});

test("waitlist handler validates, stores, and treats duplicates as success", async () => {
  resetRateLimit();
  assert.equal((await invoke()).statusCode, 503);

  const calls = [];
  const env = {
    SUPABASE_URL: "https://example.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "service-role-test",
  };
  const created = await invoke(lead, {}, {
    env,
    fetchImpl: async (url, options) => {
      calls.push({ url, options, body: JSON.parse(options.body) });
      return { ok: true, status: 201, json: async () => ({}) };
    },
  });
  assert.equal(created.statusCode, 201);
  assert.equal(created.body.ok, true);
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

test("waitlist handler enforces method, JSON, and validation", async () => {
  resetRateLimit();
  assert.equal((await invoke(lead, { method: "GET" })).statusCode, 405);
  assert.equal((await invoke(lead, { headers: { "content-type": "text/plain", host: "postpath.dev" } })).statusCode, 415);
  assert.equal((await invoke({ ...lead, email: "nope" })).statusCode, 400);
  assert.equal((await invoke(lead, { method: "OPTIONS" })).statusCode, 204);
});

test("waitlist migration enables RLS and a brand/email unique index", async () => {
  const sql = await readFile(new URL("../supabase/migrations/20261219_create_waitlist_leads.sql", import.meta.url), "utf8");
  assert.match(sql, /create table if not exists public\.waitlist_leads/);
  assert.match(sql, /waitlist_leads_brand_email_uidx/);
  assert.match(sql, /lower\(email\)/);
  assert.match(sql, /enable row level security/);
  assert.match(sql, /service_role/);
});
