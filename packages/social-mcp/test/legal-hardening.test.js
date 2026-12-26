import assert from "node:assert/strict";
import { test } from "node:test";
import { checkoutConsentPage, workspacePage, workspaceSignInPage } from "../src/pages.js";
import { googleLoginFetch, googleSignIn, withSelfServeDesk } from "./helpers/selfServeDesk.js";

test("workspace AI key, top-up, checkout, CSV, and sign-in show the legal micro-disclosures", async () => {
  const settings = workspacePage({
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
      topup: { available: true, label: "Buy 250 credits ($15)" },
    },
  });
  assert.match(settings, /Your key is stored encrypted and used to send your requests to your selected provider, whose terms and charges apply\. You can remove it anytime\./);
  assert.match(settings, /250 AI Credits — \$15 one-time purchase\. Does not renew automatically\./);

  const billing = workspacePage({
    tab: "billing",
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
      topup: { available: true, label: "Buy 250 credits ($15)" },
    },
  });
  assert.match(billing, /250 AI Credits — \$15 one-time purchase\. Does not renew automatically\./);

  const checkout = checkoutConsentPage({ tierId: "starter" });
  assert.match(checkout, /Billed monthly until you cancel anytime in Billing → Manage billing\./);
  assert.match(checkout, /renew automatically every month/);

  const signIn = workspaceSignInPage({ allowPublicSignup: true, googleEnabled: true, mailEnabled: true });
  assert.match(signIn, /<h1>Sign in to PostPath<\/h1>/);
  assert.doesNotMatch(signIn, /by 1stStep\.ai/);

  const fetchImpl = googleLoginFetch({
    extra: async (href) => {
      if (href.includes("api.resend.com")) return { ok: true, json: async () => ({ id: "msg" }) };
      throw new Error(`unexpected fetch ${href}`);
    },
  });
  await withSelfServeDesk({ port: 49641, fetchImpl }, async ({ base, runtime }) => {
    const { cookie } = await googleSignIn(base, { next: "/" });
    const engine = runtime.engineFor(runtime.tenants.tenantIdForEmail("ada@example.com"));
    await engine.upsertProfile({ id: "acme", name: "Acme Coffee" });
    const csvHtml = await (await fetch(`${base}/workspace/compose?tab=csv&brand=acme`, { headers: { cookie, accept: "text/html" } })).text();
    assert.match(csvHtml, /Import doesn't check copyright\. You confirm you have rights to every caption and media file in this file\./);
  });
});
