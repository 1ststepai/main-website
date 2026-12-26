import assert from "node:assert/strict";
import { test } from "node:test";
import { accountsHref, accountsReturnPath, buildAccountsHub, parseAccountsState } from "../src/accountsHub.js";
import { accountsHubBody } from "../src/accountsHubPage.js";
import { workspacePage } from "../src/pages.js";
import { withTeamDesk } from "./helpers/teamDesk.js";

const acme = { id: "acme", name: "Acme Coffee" };
const harbor = { id: "harbor", name: "Harbor Fitness" };

function hub(extra = {}) {
  return buildAccountsHub({
    profiles: [acme, harbor],
    connections: [
      { profile_id: "acme", platform: "facebook", account_label: "Acme Page", status: "connected", updated_at: "2026-12-20T12:00:00.000Z" },
      { profile_id: "acme", platform: "instagram", account_label: "@acmecoffee", status: "needs_reconnect", status_reason: "The login expired.", updated_at: "2026-12-21T12:00:00.000Z" },
      { profile_id: "harbor", platform: "youtube", account_label: "Harbor Channel", status: "connected", connected_at: "2026-12-18T12:00:00.000Z" },
    ],
    configured: { linkedin: true, pinterest: true, tiktok: true },
    ...extra,
  });
}

test("accountsHref keeps brand, platform, and attention in the address", () => {
  assert.equal(accountsHref(), "/?tab=accounts");
  assert.equal(accountsHref({ brandId: "acme", platform: "instagram", attention: true }), "/?tab=accounts&brand=acme&platform=instagram&attention=1");
  assert.equal(accountsReturnPath("/?tab=accounts&brand=acme"), "/?tab=accounts&brand=acme");
  assert.equal(accountsReturnPath("/?tab=socials"), "");
  assert.equal(accountsReturnPath("https://evil.example/?tab=accounts"), "");
});

test("parseAccountsState drops unknown brands and platforms", () => {
  const state = parseAccountsState(new URLSearchParams("brand=rival&platform=snapchat&attention=1"), { brandIds: ["acme"] });
  assert.deepEqual(state, { brandId: "", platform: "all", attention: true });
  const known = parseAccountsState(new URLSearchParams("brand=acme&platform=tiktok"), { brandIds: ["acme", "harbor"] });
  assert.equal(known.brandId, "acme");
  assert.equal(known.platform, "tiktok");
});

test("the hub lists all six platforms for every brand and never invents another workspace", () => {
  const model = hub();
  assert.equal(model.rows.length, 12);
  assert.deepEqual([...new Set(model.rows.map((row) => row.platform))], ["facebook", "instagram", "youtube", "linkedin", "tiktok", "pinterest"]);
  assert.equal(model.health.connected, 2);
  assert.equal(model.health.needs_reconnect, 1);
  assert.equal(model.health.not_connected, 9);
  assert.equal(model.next.kind, "reconnect");
  assert.match(model.next.text, /Instagram/);
  const leaked = buildAccountsHub({
    profiles: [acme],
    connections: [
      { profile_id: "acme", platform: "facebook", account_label: "Acme Page", status: "connected" },
      { profile_id: "rival", platform: "facebook", account_label: "Rival Page", status: "connected" },
    ],
  });
  assert.equal(leaked.rows.some((row) => row.account_label === "Rival Page" || row.profile_id === "rival"), false);
});

test("filters keep brand, platform, and needs-attention rows", () => {
  const brand = hub({ params: "brand=acme" });
  assert.equal(brand.rows.every((row) => row.profile_id === "acme"), true);
  assert.equal(brand.rows.length, 6);
  const platform = hub({ params: "platform=youtube" });
  assert.equal(platform.rows.every((row) => row.platform === "youtube"), true);
  const attention = hub({ params: "attention=1" });
  assert.deepEqual(attention.rows.map((row) => `${row.profile_id}:${row.platform}`), ["acme:instagram"]);
});

test("channel rows use the connected picture, then the brand logo, then the initial", () => {
  const model = buildAccountsHub({
    profiles: [
      { id: "acme", name: "Acme Coffee", logo_path: "/brand-logo/acme?v=logo" },
      { id: "harbor", name: "Harbor Fitness" },
    ],
    connections: [
      { profile_id: "acme", platform: "facebook", account_label: "Acme Page", status: "connected", avatar: "https://cdn.example.com/acme.jpg" },
      { profile_id: "acme", platform: "instagram", account_label: "@acmecoffee", status: "needs_reconnect" },
    ],
    configured: { linkedin: true, pinterest: true, tiktok: true },
  });
  const facebook = model.rows.find((row) => row.profile_id === "acme" && row.platform === "facebook");
  const instagram = model.rows.find((row) => row.profile_id === "acme" && row.platform === "instagram");
  const harborYoutube = model.rows.find((row) => row.profile_id === "harbor" && row.platform === "youtube");
  assert.match(facebook.avatar_path, /^\/brand-logo\/acme\?channel=facebook&v=/);
  assert.equal(instagram.avatar_path, "");
  assert.equal(harborYoutube.logo_path, "");

  const html = accountsHubBody({ model, manage: true });
  assert.match(html, /src="\/brand-logo\/acme\?channel=facebook&amp;v=[^"]+"/);
  assert.match(html, /data-avatar-fallback="\/brand-logo\/acme\?v=logo"/);
  assert.match(html, /src="\/brand-logo\/acme\?v=logo"/);
  assert.match(html, /hub-avatar mono avatar" aria-hidden="true">H</);
  assert.doesNotMatch(html, /https:\/\/cdn\.example\.com/);
  assert.doesNotMatch(html, /\son[a-z]+=/i);
});

test("Accounts Hub HTML shows health, filters, actions, and no tokens", () => {
  const model = hub();
  const html = accountsHubBody({ model, manage: true });
  assert.match(html, /<h1>Accounts<\/h1>/);
  assert.match(html, /Channel health/);
  assert.match(html, /Need reconnect/);
  assert.match(html, /All brands/);
  assert.match(html, /Needs attention/);
  assert.match(html, /@acmecoffee/);
  assert.match(html, /Needs reconnect/);
  assert.match(html, /Needs reconnect — The login expired/);
  assert.match(html, /Not checked yet/);
  assert.match(html, /Verify all connections/);
  assert.match(html, /action="\/owner\/accounts\/verify-all"/);
  assert.match(html, /href="\/reconnect\/meta\?brand=acme"/);
  assert.match(html, /href="\/connect\/start\?provider=youtube&amp;brand=acme"/);
  assert.match(html, /data-confirm="Disconnect Facebook and Instagram from Acme Coffee/);
  assert.match(html, /name="return" value="\/\?tab=accounts"/);
  assert.doesNotMatch(html, /page_access_token|secrets_enc|EAAG/);
  assert.doesNotMatch(html, /<script>|onclick=/i);

  const page = workspacePage({
    tab: "accounts",
    profiles: [acme, harbor],
    connections: [],
    accountsHub: { body: html },
    userEmail: "ada@example.com",
  });
  assert.match(page, /href="\/\?tab=accounts"/);
  assert.match(page, /aria-current="page"/);
  assert.match(page, /phone-nav[\s\S]*Accounts/);
});

test("desk Accounts tab is tenant-scoped and wires connect, reconnect, and disconnect", async () => {
  await withTeamDesk(48721, async (desk) => {
    const owner = await desk.workspace("accounts-owner@example.com", { brand: "Acme Coffee", id: "acme" });
    await owner.engine.upsertProfile({ id: "harbor", name: "Harbor Fitness" });
    owner.engine.store.saveConnection(
      { profile_id: "harbor", platform: "youtube", account_label: "Harbor Channel", channel_id: "ch-harbor" },
      { refresh_token: "secret-refresh-token-xyz" },
    );
    owner.engine.store.saveConnection(
      { profile_id: "acme", platform: "instagram", account_label: "@acmecoffee", page_id: "page-ig", instagram_id: "ig-acme", status: "needs_reconnect", status_reason: "The login expired." },
      { page_access_token: "secret-page-token-abc" },
    );
    const rival = await desk.workspace("accounts-rival@example.com", { brand: "Rival Co", id: "rival" });
    rival.engine.store.saveConnection(
      { profile_id: "rival", platform: "youtube", account_label: "Rival Secret Channel", channel_id: "ch-rival" },
      { refresh_token: "rival-token-should-never-leak" },
    );

    const page = async (path, cookie = owner.cookie) => {
      const res = await desk.open(path, cookie);
      assert.equal(res.status, 200, path);
      return res.text();
    };

    const all = await page("/?tab=accounts");
    assert.match(all, /<h1>Accounts<\/h1>/);
    assert.match(all, /Acme Coffee/);
    assert.match(all, /Harbor Fitness/);
    assert.match(all, /Harbor Channel/);
    assert.match(all, /@acmecoffee/);
    assert.match(all, /Needs reconnect/);
    assert.match(all, /Facebook/);
    assert.match(all, /Instagram/);
    assert.match(all, /YouTube/);
    assert.match(all, /LinkedIn/);
    assert.match(all, /TikTok/);
    assert.match(all, /Pinterest/);
    assert.doesNotMatch(all, /Rival Co|Rival Secret Channel|secret-refresh-token-xyz|secret-page-token-abc|rival-token-should-never-leak/);
    assert.match(all, /data-confirm="/);

    const brand = await page("/?tab=accounts&brand=harbor");
    assert.match(brand, /Harbor Channel/);
    assert.doesNotMatch(brand, /@acmecoffee/);

    const attention = await page("/?tab=accounts&attention=1");
    assert.match(attention, /@acmecoffee/);
    assert.doesNotMatch(attention, /Harbor Channel/);

    const rivalPage = await page("/?tab=accounts", rival.cookie);
    assert.match(rivalPage, /Rival Secret Channel/);
    assert.doesNotMatch(rivalPage, /Acme Coffee Page|Harbor Channel|@acmecoffee|secret-refresh-token-xyz|brand=acme|brand=harbor/);

    const gone = await desk.post("/workspace/disconnect", { profile_id: "harbor", platform: "youtube", return: "/?tab=accounts&brand=harbor" }, owner.cookie);
    assert.equal(gone.status, 303);
    assert.equal(gone.headers.get("location"), "/?tab=accounts&brand=harbor");
    assert.equal(owner.engine.store.getConnection("harbor", "youtube"), null);
    assert.ok(rival.engine.store.getConnection("rival", "youtube"), "disconnect stays inside the signed-in workspace");

    const stolen = await desk.post("/workspace/disconnect", { profile_id: "acme", platform: "facebook", return: "/?tab=accounts" }, rival.cookie);
    assert.equal(stolen.status, 303);
    assert.ok(owner.engine.store.listConnections("acme").some((row) => row.platform === "facebook"), "another tenant cannot disconnect this brand");
  });
});

test("members cannot open Accounts or disconnect a channel", async () => {
  await withTeamDesk(48723, async (desk) => {
    const owner = await desk.workspace("accounts-team@example.com");
    const editor = await desk.join(owner, "editor-accounts@example.com", "editor");
    const home = await (await desk.open("/", editor.cookie)).text();
    assert.doesNotMatch(home, /tab=accounts/);
    const asked = await (await desk.open("/?tab=accounts", editor.cookie)).text();
    assert.doesNotMatch(asked, /<h1>Accounts<\/h1>/);
    const blocked = await desk.post("/workspace/disconnect", { profile_id: "acme", platform: "facebook" }, editor.cookie);
    assert.equal(blocked.status, 403);
  });
});
