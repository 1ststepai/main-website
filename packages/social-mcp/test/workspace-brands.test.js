import assert from "node:assert/strict";
import { test } from "node:test";
import { googleLoginFetch, googleSignIn, withSelfServeDesk } from "./helpers/selfServeDesk.js";
import { workspacePage } from "../src/pages.js";
import { createEngine } from "../src/engine.js";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PUBLIC_ORIGIN = "https://mcp.postpath.test";

function ownerForm(base, path, cookie, fields = {}) {
  return fetch(`${base}${path}`, {
    method: "POST",
    headers: { cookie, origin: PUBLIC_ORIGIN, accept: "text/html", "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(fields),
    redirect: "manual",
  });
}

test("Growth workspaces can add a second brand from the Socials tab", async () => {
  const fetchImpl = googleLoginFetch({ email: "growth@example.com", name: "Growth", id: "gid-growth" });
  await withSelfServeDesk({ port: 49911, fetchImpl }, async ({ base, runtime }) => {
    const { cookie } = await googleSignIn(base, { next: "/" });
    const tenantId = runtime.tenants.tenantIdForEmail("growth@example.com");
    runtime.tenants.updateTenant(tenantId, { plan: "agency", max_brands: 15, subscription_status: "active" });

    const created = await ownerForm(base, "/workspace/brand", cookie, { name: "Northside Coffee", voice: "Warm and local." });
    assert.equal(created.status, 303);
    const second = await ownerForm(base, "/workspace/brand", cookie, { name: "Harbor Fitness", voice: "Coach voice." });
    assert.equal(second.status, 303);
    assert.match(second.headers.get("location") || "", /tab=socials/);

    const socials = await fetch(`${base}/?tab=socials`, { headers: { cookie, accept: "text/html" } }).then((res) => res.text());
    assert.match(socials, /Northside Coffee/);
    assert.match(socials, /Harbor Fitness/);
    assert.match(socials, /\+ Add brand/);
    assert.match(socials, /Connect<span class="sr-only"> Facebook &amp; Instagram for /);
    assert.match(socials, /data-confirm="You&#39;re about to connect Facebook &amp; Instagram to /);
    assert.doesNotMatch(socials, /href="\/\?tab=developer">Developer</);
    assert.doesNotMatch(socials, /Developer details/);
    const ai = await fetch(`${base}/?tab=ai`, { headers: { cookie, accept: "text/html" } }).then((res) => res.text());
    assert.match(ai, /Advanced setup[^]*href="\/\?tab=developer">Developer details</, "it moved into Advanced setup");
  });
});

test("Free workspaces cannot add a second brand and see an upgrade link", async () => {
  const fetchImpl = googleLoginFetch({ email: "free@example.com", name: "Free", id: "gid-free" });
  await withSelfServeDesk({ port: 49912, fetchImpl }, async ({ base, runtime }) => {
    const { cookie } = await googleSignIn(base, { next: "/" });
    const first = await ownerForm(base, "/workspace/brand", cookie, { name: "Only Brand" });
    assert.equal(first.status, 303);

    const blocked = await ownerForm(base, "/workspace/brand", cookie, { name: "Second Brand" });
    assert.equal(blocked.status, 200);
    const html = await blocked.text();
    assert.match(html, /limited to 1 brand/);
    assert.match(html, /Upgrade to add another brand/);
    assert.match(html, /\/billing\/checkout\?tier=starter/);

    const tenantId = runtime.tenants.tenantIdForEmail("free@example.com");
    const engine = runtime.engineFor(tenantId);
    assert.equal(engine.store.listProfiles().length, 1);
  });
});

test("Agency billing hides upgrade links and shows the current plan", async () => {
  const fetchImpl = googleLoginFetch({ email: "agency@example.com", name: "Agency", id: "gid-agency" });
  await withSelfServeDesk({ port: 49913, fetchImpl }, async ({ base, runtime }) => {
    const { cookie } = await googleSignIn(base, { next: "/" });
    const tenantId = runtime.tenants.tenantIdForEmail("agency@example.com");
    runtime.tenants.updateTenant(tenantId, {
      plan: "scale",
      max_brands: 50,
      subscription_status: "active",
      stripe_customer_id: "cus_agency",
    });
    const billing = await fetch(`${base}/?tab=billing`, { headers: { cookie, accept: "text/html" } }).then((res) => res.text());
    assert.match(billing, /You are on the <strong>Agency<\/strong> plan/);
    assert.match(billing, /Manage billing/);
    assert.doesNotMatch(billing, /Upgrade to Starter|Upgrade to Growth|Upgrade to Agency/);
  });
});

test("single-brand connect and approve stay click-through, with the brand named for screen readers", () => {
  const html = workspacePage({
    tab: "socials",
    profiles: [{ id: "acme", name: "Acme Coffee" }],
    connections: [],
    trial: { plan: "free", max_brands: 1 },
  });
  assert.match(html, />Connect<span class="sr-only"> Facebook &amp; Instagram for Acme Coffee<\/span>/);
  assert.doesNotMatch(html, /data-confirm="You're about to connect/);
  assert.match(html, /Upgrade to add another brand/);

  const queue = workspacePage({
    tab: "queue",
    profiles: [{ id: "acme", name: "Acme Coffee" }],
    pendingItems: [{ kind: "post", id: "p1", content_hash: "abc", profile_id: "acme", platform: "facebook", title: "Hello", approval_url: "/approve/x" }],
  });
  assert.match(queue, /Review &amp; approve<span class="sr-only"> for Acme Coffee<\/span>/);
  assert.doesNotMatch(queue, /data-confirm="Publish this post/);
  assert.match(html, /Warning: turning on Auto-post lets your AI publish to Acme Coffee without waiting for your click/);
  assert.doesNotMatch(queue, /action="\/owner\/trust"/);
});

test("MCP status and desk status omit server filesystem paths", async () => {
  const home = mkdtempSync(join(tmpdir(), "postpath-status-"));
  const engine = createEngine({ home, env: { POSTPATH_NO_BROWSER: "1" } });
  try {
    const status = engine.publicStatus();
    const encoded = JSON.stringify(status);
    assert.equal(status.home, undefined);
    assert.equal(status.media_dir, undefined);
    assert.doesNotMatch(encoded, /\/var\/lib\/postpath|media_dir|"home":/);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("hosted robots.txt is public and points at the marketing sitemap", async () => {
  const fetchImpl = googleLoginFetch({ email: "bot@example.com", id: "gid-bot" });
  await withSelfServeDesk({ port: 49914, fetchImpl }, async ({ base }) => {
    const robots = await fetch(`${base}/robots.txt`);
    assert.equal(robots.status, 200);
    const text = await robots.text();
    assert.match(text, /Disallow: \/workspace/);
    assert.match(text, /Disallow: \/owner/);
    assert.match(text, /Sitemap: https:\/\/postpath\.dev\/sitemap\.xml/);
  });
});

test("Connect AI tab uses plain-English install steps and copy buttons", () => {
  const html = workspacePage({ tab: "ai", mcpUrl: "https://mcp.postpath.dev/mcp", mcpConsentAt: "2026-12-26T00:00:00.000Z" });
  assert.match(html, /Copy Link/);
  assert.match(html, /Copy Starter Prompt/);
  assert.match(html, />Grok</);
  assert.match(html, />Gemini</);
  assert.match(html, /Claude/);
  assert.match(html, /ChatGPT/);
  assert.match(html, /Cursor/);
  assert.match(html, /same Google account or email you use for PostPath/);
  assert.doesNotMatch(html, /same Google account — no API keys/);
});
