import assert from "node:assert/strict";
import { test } from "node:test";
import { workspacePage, resolveWorkspaceTab } from "../src/pages.js";

function page(tab, extra = {}) {
  return workspacePage({
    tab,
    profiles: [{ id: "acme", name: "Acme Coffee" }],
    connections: [],
    pendingCount: 3,
    userEmail: "ada@example.com",
    notifications: { email: "ada@example.com", prefs: { problems: true, daily_recap: true } },
    trial: { plan: "free", max_brands: 1 },
    ...extra,
  });
}

test("desktop primary nav keeps every tab route and parks setup links in the account menu", () => {
  const html = page("command-center");
  const nav = html.match(/<nav class="nav"[\s\S]*?<\/nav>/)?.[0] || "";
  for (const label of ["Command Center", "Calendar", "Approvals", "Accounts", "Connect AI"]) {
    assert.match(nav, new RegExp(label));
  }
  assert.doesNotMatch(nav, /Live Studio/);
  assert.doesNotMatch(html, /href="\/workspace\/live"/);
  assert.doesNotMatch(nav, /Get Started|Billing|Settings|Socials/);
  assert.match(html, /href="\/\?tab=command-center"/);
  assert.match(html, /href="\/\?tab=calendar"/);
  assert.match(html, /href="\/owner"/);
  assert.match(html, /href="\/\?tab=accounts"/);
  assert.match(html, /href="\/\?tab=ai"/);
  assert.doesNotMatch(html, /class="menu more-menu/);
  assert.match(html, /class="account-anchor desk-only"[\s\S]*Get Started[\s\S]*Guide[\s\S]*Settings[\s\S]*Billing/);
  assert.match(html, /class="plan plan-credit-pill"/);
  assert.match(html, /compose-launch[\s\S]*New Post/);
  assert.doesNotMatch(html, /\+ New Post/);
  assert.doesNotMatch(html, /\+ \+/);
  assert.match(html, /class="count">3/);
});

test("mobile chrome keeps a five-item bottom bar and a More sheet", () => {
  const html = page("queue");
  assert.match(html, /class="phone-nav"/);
  assert.match(html, /phone-nav[\s\S]*Command[\s\S]*Calendar[\s\S]*Approvals[\s\S]*Accounts[\s\S]*More/);
  assert.match(html, /<dialog class="phone-sheet" id="phone-more"/);
  assert.match(html, /aria-modal="true"/);
  assert.match(html, /data-phone-more/);
  assert.doesNotMatch(html, /phone-menu/);
  const nav = html.match(/<nav class="phone-nav"[\s\S]*?<\/nav>/)?.[0] || "";
  const sheet = html.match(/<dialog class="phone-sheet" id="phone-more"[\s\S]*?<\/dialog>/)?.[0] || "";
  assert.doesNotMatch(nav, /<dialog/);
  assert.match(html, /<\/nav>\s*<dialog class="phone-sheet"/);
  assert.match(html, /compose-launch[\s\S]*Post/);
  assert.match(sheet, /Sign out/);
  assert.match(sheet, /Appearance/);
  assert.doesNotMatch(sheet, /Socials/);
  assert.match(html, /viewport-fit=cover/);
  assert.doesNotMatch(html, /by 1stStep\.ai/);
  assert.match(html, /<span>PostPath<\/span>/);
  assert.doesNotMatch(html, /href="\/workspace\/live"/);
  assert.doesNotMatch(html.match(/<dialog class="phone-sheet" id="phone-more"[\s\S]*?<\/dialog>/)?.[0] || "", /Live Studio/);
});

test("Live Studio nav returns only when the feature flag is explicitly on", () => {
  const html = page("command-center", { env: { POSTPATH_LIVE_STUDIO_ENABLED: "true" }, liveStudio: true });
  const nav = html.match(/<nav class="nav"[\s\S]*?<\/nav>/)?.[0] || "";
  assert.match(nav, /Live Studio/);
  assert.match(html, /href="\/workspace\/live"/);
  const sheet = html.match(/<dialog class="phone-sheet" id="phone-more"[\s\S]*?<\/dialog>/)?.[0] || "";
  assert.match(sheet, /Live Studio/);
});

test("Accounts stays selected on Socials and More is not dual-selected", () => {
  const html = page("socials");
  const nav = html.match(/<nav class="phone-nav"[\s\S]*?<\/nav>/)?.[0] || "";
  assert.match(nav, /href="\/\?tab=accounts[^"]*"[^>]*aria-current="page"/);
  assert.doesNotMatch(nav, /phone-more-btn[^>]*aria-current="page"/);
  assert.equal((nav.match(/aria-current="page"/g) || []).length, 1);
});

test("More is the only selected phone tab on settings", () => {
  const html = page("settings");
  const nav = html.match(/<nav class="phone-nav"[\s\S]*?<\/nav>/)?.[0] || "";
  assert.match(nav, /phone-more-btn[^>]*aria-current="page"/);
  assert.equal((nav.match(/aria-current="page"/g) || []).length, 1);
  assert.match(html, /<h1>Settings<\/h1>/);
});

test("tab aliases resolve to the existing workspace tabs", () => {
  assert.equal(resolveWorkspaceTab("get-started"), "start");
  assert.equal(resolveWorkspaceTab("connect-ai"), "ai");
  assert.equal(resolveWorkspaceTab("approvals"), "queue");
  assert.equal(resolveWorkspaceTab("channels"), "socials");
  assert.match(page("get-started"), /Get Started|Create your first brand|Connect your socials|You're all set/);
  assert.match(page("socials"), /Accounts and Socials/);
  assert.match(page("accounts"), /Accounts and Socials/);
});
