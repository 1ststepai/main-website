import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { encryptJson } from "../src/crypto.js";
import { createRuntime } from "../src/runtime.js";
import { createTenantRuntime } from "../src/tenants.js";
import { dueReminderKeys, startTrialFields } from "../src/trial.js";
import { createMailer, trialReminderTemplate } from "../src/mailer.js";
import { applyStripeEvent, createCheckoutSessionDraft } from "../src/billing.js";

function tempHome() {
  return mkdtempSync(join(tmpdir(), "postpath-trial-"));
}

function hostedEnv(nowHome) {
  return {
    SOCIAL_MCP_HOME: nowHome,
    POSTPATH_MULTI_TENANT: "true",
    POSTPATH_PUBLIC_BASE_URL: "https://mcp.postpath.test",
    POSTPATH_OWNER_PIN: "owner-pin",
    POSTPATH_NO_BROWSER: "1",
  };
}

test("trial starts on first Meta/Google link and then allows 3 brands", async () => {
  const home = tempHome();
  const env = hostedEnv(home);
  const runtime = createRuntime({ home, env });
  try {
    const created = runtime.tenants.createTenant({ name: "Trial Co", pin: "trial-pin", email: "trial@example.com", email_normalized: "trial@example.com" });
    assert.equal(created.tenant.plan, "free");
    assert.equal(created.tenant.max_brands, 1);
    runtime.tenants.bindOAuthIdentity({ tenantId: created.tenant.id, provider: "meta", accountId: "meta-trial-1" });
    const started = runtime.tenants.getTenant(created.tenant.id);
    assert.equal(started.plan, "trial");
    assert.equal(started.max_brands, 3);
    assert.equal(started.trial_conversion_status, "active");
    const engine = runtime.engineFor(created.tenant.id);
    await engine.upsertProfile({ id: "one", name: "One" });
    await engine.upsertProfile({ id: "two", name: "Two" });
    await engine.upsertProfile({ id: "three", name: "Three" });
    await assert.rejects(() => engine.upsertProfile({ id: "four", name: "Four" }), /limited to 3/);
  } finally {
    await runtime.stop();
    rmSync(home, { recursive: true, force: true });
  }
});

test("expired trial downgrades to Free and marks extra brands read-only", async () => {
  const home = tempHome();
  let nowMs = Date.parse("2026-01-01T00:00:00.000Z");
  const env = hostedEnv(home);
  const runtime = createRuntime({ home, env, now: () => nowMs });
  try {
    const created = runtime.tenants.createTenant({ name: "Expire Co", pin: "trial-pin", email: "expire@example.com", email_normalized: "expire@example.com" });
    runtime.tenants.bindOAuthIdentity({ tenantId: created.tenant.id, provider: "meta", accountId: "meta-expire-1" });
    const engine = runtime.engineFor(created.tenant.id);
    await engine.upsertProfile({ id: "one", name: "One" });
    await engine.upsertProfile({ id: "two", name: "Two" });
    nowMs = Date.parse("2026-02-02T00:00:00.000Z");
    const expired = runtime.tenants.getTenant(created.tenant.id);
    assert.equal(expired.plan, "free");
    assert.equal(expired.max_brands, 1);
    assert.equal(expired.trial_conversion_status, "expired");
    engine.store.applyReadOnlyOverflow();
    const profiles = engine.store.listProfiles();
    assert.equal(profiles.filter((row) => !row.read_only).length, 1);
    assert.equal(profiles.filter((row) => row.read_only).length, 1);
    await assert.rejects(() => engine.createDraft({ profile_id: "two", platform: "facebook", caption: "nope" }), /read-only/);
    await engine.createDraft({ profile_id: "one", platform: "facebook", caption: "still writable" });
  } finally {
    await runtime.stop();
    rmSync(home, { recursive: true, force: true });
  }
});

test("Meta user ID cannot stack a second trial workspace", () => {
  const home = tempHome();
  const env = hostedEnv(home);
  const tenants = createTenantRuntime({ home, env });
  try {
    const a = tenants.createTenant({ name: "A", pin: "aaaa-pin", email: "a@example.com", email_normalized: "a@example.com" });
    const b = tenants.createTenant({ name: "B", pin: "bbbb-pin", email: "b@example.com", email_normalized: "b@example.com" });
    tenants.bindOAuthIdentity({ tenantId: a.tenant.id, provider: "meta", accountId: "meta-user-1" });
    assert.throws(
      () => tenants.bindOAuthIdentity({ tenantId: b.tenant.id, provider: "meta", accountId: "meta-user-1" }),
      /connected to another PostPath workspace/,
    );
    tenants.bindOAuthIdentity({ tenantId: a.tenant.id, provider: "google", accountId: "google-1" });
    assert.throws(
      () => tenants.bindOAuthIdentity({ tenantId: b.tenant.id, provider: "google", accountId: "google-1" }),
      /connected to another PostPath workspace/,
    );
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("linkDiscoveredAccounts uses the store brand-slot choke point", async () => {
  const home = tempHome();
  const env = hostedEnv(home);
  const runtime = createRuntime({ home, env });
  try {
    const created = runtime.tenants.createTenant({ name: "Link Co", pin: "trial-pin", email: "link@example.com", email_normalized: "link@example.com" });
    runtime.tenants.bindOAuthIdentity({ tenantId: created.tenant.id, provider: "meta", accountId: "meta-link-owner" });
    const engine = runtime.engineFor(created.tenant.id);
    await engine.upsertProfile({ id: "one", name: "One" });
    await engine.upsertProfile({ id: "two", name: "Two" });
    await engine.upsertProfile({ id: "three", name: "Three" });
    const discoveryId = engine.store.newId("disc");
    engine.store.saveDiscovery({
      id: discoveryId,
      profile_id: "one",
      network: "meta",
      status: "discovered",
      created_at: new Date().toISOString(),
      accounts: [{ kind: "facebook_page", page_id: "page-4", name: "Four" }],
      secrets_enc: encryptJson(
        {
          user_token: "u",
          meta_user_id: "meta-link-1",
          pages: [{ id: "page-4", name: "Four", access_token: "p", instagram_id: "" }],
        },
        "discovery",
        engine.store.key,
      ),
    });
    await assert.rejects(
      () => engine.linkDiscoveredAccounts({ discovery_id: discoveryId, links: [{ page_id: "page-4", profile_id: "four", facebook: true }] }),
      /limited to 3/,
    );

    const first = engine.store.newId("disc");
    engine.store.saveDiscovery({
      id: first,
      profile_id: "one",
      network: "youtube",
      status: "discovered",
      created_at: new Date().toISOString(),
      accounts: [{ kind: "youtube_channel", channel_id: "ch-shared", name: "Chan" }],
      secrets_enc: encryptJson(
        { access_token: "a", refresh_token: "r", channels: [{ channel_id: "ch-shared", title: "Chan", account_label: "Chan" }] },
        "discovery",
        engine.store.key,
      ),
    });
    await engine.linkDiscoveredAccounts({
      discovery_id: first,
      links: [{ channel_id: "ch-shared", profile_id: "one" }],
    });
    const second = engine.store.newId("disc");
    engine.store.saveDiscovery({
      id: second,
      profile_id: "two",
      network: "youtube",
      status: "discovered",
      created_at: new Date().toISOString(),
      accounts: [{ kind: "youtube_channel", channel_id: "ch-shared", name: "Chan" }],
      secrets_enc: encryptJson(
        { access_token: "a", refresh_token: "r", channels: [{ channel_id: "ch-shared", title: "Chan", account_label: "Chan" }] },
        "discovery",
        engine.store.key,
      ),
    });
    await assert.rejects(
      () => engine.linkDiscoveredAccounts({ discovery_id: second, links: [{ channel_id: "ch-shared", profile_id: "two" }] }),
      /already linked/,
    );
  } finally {
    await runtime.stop();
    rmSync(home, { recursive: true, force: true });
  }
});

test("day 7/23/28 reminders fire once", async () => {
  const started = Date.parse("2026-01-01T00:00:00.000Z");
  const tenant = { id: "user-1", name: "Reminder", ...startTrialFields(started), trial_reminders_sent: { day7: false, day23: false, day28: false } };
  assert.deepEqual(dueReminderKeys(tenant, started + 5 * 86400000), []);
  assert.deepEqual(dueReminderKeys(tenant, started + 6 * 86400000), ["day7"]);
  tenant.trial_reminders_sent.day7 = true;
  assert.deepEqual(dueReminderKeys(tenant, started + 10 * 86400000), []);
  assert.deepEqual(dueReminderKeys(tenant, started + 22 * 86400000), ["day23"]);
  tenant.trial_reminders_sent.day23 = true;
  assert.deepEqual(dueReminderKeys(tenant, started + 27 * 86400000), ["day28"]);
  tenant.trial_reminders_sent.day28 = true;
  assert.deepEqual(dueReminderKeys(tenant, started + 29 * 86400000), []);

  const mailer = createMailer({ env: {}, log: { info() {} } });
  const first = trialReminderTemplate({ day: 7, tenant, upgradeUrl: "/billing/checkout?tier=pro" });
  await mailer.send({ subject: first.subject, text: first.text, idempotencyKey: "user-1:day7" });
  await mailer.send({ subject: first.subject, text: first.text, idempotencyKey: "user-1:day7" });
  assert.equal(mailer.sent.length, 2);
  assert.equal(mailer.sent[0].dry_run, true);
});

test("checkout draft stays dry-run and webhooks convert the tenant", () => {
  const draft = createCheckoutSessionDraft({
    tier: "pro",
    bcc: true,
    env: { STRIPE_PRICE_STARTER: "price_pro", STRIPE_PRICE_BRAND_COMMAND_CENTER: "price_bcc" },
  });
  assert.equal(draft.submitted, false);
  assert.equal(draft.draft.payment_behavior, undefined);
  assert.equal(draft.draft.subscription_data.payment_behavior, undefined);
  assert.equal(draft.draft.line_items.length, 2);
  const converted = applyStripeEvent(
    { type: "checkout.session.completed", data: { object: { status: "complete", payment_status: "paid", metadata: { postpath_tier: "pro", bcc: "1" }, customer: "cus_1" } } },
    { plan: "trial", trial_conversion_status: "active" },
  );
  assert.equal(converted.plan, "pro");
  assert.equal(converted.max_brands, 3);
  assert.equal(converted.bcc_enabled, true);
  assert.equal(converted.trial_conversion_status, "converted");
  const failed = applyStripeEvent({ type: "invoice.payment_failed", data: { object: {} } }, converted);
  assert.equal(failed.subscription_status, "past_due");
});

test("connecting claims only accounts the sign-in manages and the person assigned, and a failed connect claims nothing", async () => {
  const home = tempHome();
  const runtime = createRuntime({ home, env: hostedEnv(home) });
  try {
    const workspace = async (name) => {
      const { tenant } = runtime.tenants.createTenant({ name, pin: "trial-pin", email: `${name}@example.com`, email_normalized: `${name}@example.com` });
      const engine = runtime.engineFor(tenant.id);
      await engine.upsertProfile({ id: "one", name: "One" });
      const connect = (pages, links) => {
        const id = engine.store.newId("disc");
        const signIn = { user_token: "u", meta_user_id: `meta-${name}`, pages: pages.map((page) => ({ id: page, name: page, access_token: "p", instagram_id: `ig-${page}` })) };
        engine.store.saveDiscovery({ id, profile_id: "one", network: "meta", status: "discovered", created_at: new Date().toISOString(), secrets_enc: encryptJson(signIn, "discovery", engine.store.key) });
        return engine.linkDiscoveredAccounts({ discovery_id: id, links });
      };
      return { connect, id: tenant.id };
    };
    const [a, b] = [await workspace("ana"), await workspace("ben")];
    const claims = (id) => Object.entries(JSON.parse(readFileSync(join(home, "tenants.json"), "utf8")).identities).filter(([, owner]) => owner === id).map(([identity]) => identity).sort();

    await a.connect(["mine", "spare"], [{ page_id: "mine", profile_id: "one", facebook: true }, { page_id: "spare", profile_id: "unassigned" }, { page_id: "not-mine", profile_id: "one" }]);
    assert.deepEqual(claims(a.id), ["meta:meta-ana", "page:mine"]);

    await assert.rejects(b.connect(["free", "mine"], [{ page_id: "free", profile_id: "one", facebook: true, instagram: true }, { page_id: "mine", profile_id: "two" }]), { code: "trial_identity_reuse" });
    assert.deepEqual(claims(b.id), []);
    await b.connect(["free", "not-mine"], [{ page_id: "free", profile_id: "one", facebook: true, instagram: true }]);
    assert.deepEqual(claims(b.id), ["instagram:ig-free", "meta:meta-ben", "page:free"]);
  } finally {
    await runtime.stop();
    rmSync(home, { recursive: true, force: true });
  }
});
