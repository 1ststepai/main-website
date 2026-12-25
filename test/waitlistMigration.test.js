import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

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
