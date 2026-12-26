import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { encryptJson } from "../src/crypto.js";
import { createDeskServer } from "../src/desk/server.js";
import { createEngine } from "../src/engine.js";
import { discoveredAccountRows, matchConnectedAccounts } from "../src/p0/mapping.js";
import { connectPage } from "../src/pages.js";

const CONNECT_JS = readFileSync(new URL("../src/desk/public/connect.js", import.meta.url), "utf8");
const BRANDS = { postpath: "PostPath", skillsprout: "SkillSprout", swing: "Swing Trade Pros", parsippany: "Parsippany Cleaning Pros", firststep: "1stStep" };
const MAPPED = [
  { id: "p-skill", name: "SkillSprout", instagram_id: "ig-skill", instagram_username: "skillsproutworksheets", brand: "skillsprout" },
  { id: "p-swing", name: "Swing Trade Pros", instagram_id: "ig-swing", instagram_username: "swing_trade_pros", brand: "swing" },
  { id: "p-pars", name: "Parsippany Cleaning Pros", instagram_id: "ig-pars", instagram_username: "parsippanycleaningpros", brand: "parsippany" },
  { id: "p-first", name: "1ststep.ai", instagram_id: "ig-first", instagram_username: "1ststep.ai", brand: "firststep" },
];
const NEW_PAGE = { id: "p-post", name: "PostPath", instagram_id: "ig-post", instagram_username: "postpath.dev" };

/** A workspace with four brands mapped on both networks, and a connect link made for PostPath, which has nothing connected. */
async function withConnectLink(port, run, { mapped = MAPPED, pages = [...mapped, NEW_PAGE] } = {}) {
  void port;
  const home = mkdtempSync(join(tmpdir(), "postpath-connect-map-"));
  const env = { POSTPATH_NO_BROWSER: "1", SOCIAL_MCP_DESK_PORT: "0", SOCIAL_MCP_OAUTH_PORT: "0" };
  const engine = createEngine({ home, env });
  const desk = createDeskServer({ engine, env, port: 0 });
  let base = "http://127.0.0.1:0";
  try {
    for (const [id, name] of Object.entries(BRANDS)) await engine.upsertProfile({ id, name });
    for (const page of mapped) {
      const ids = { profile_id: page.brand, page_id: page.id, instagram_id: page.instagram_id };
      engine.store.saveConnection({ ...ids, platform: "facebook", account_label: page.name }, { page_access_token: "old" });
      if (page.instagram_id) engine.store.saveConnection({ ...ids, platform: "instagram", account_label: `@${page.instagram_username}` }, { page_access_token: "old" });
    }
    const id = engine.store.newId("disc");
    const found = pages.map((page) => ({ ...page, access_token: "fresh" }));
    engine.store.saveDiscovery({
      id,
      profile_id: "postpath",
      network: "meta",
      status: "discovered",
      accounts: discoveredAccountRows({ network: "meta", pages: found, profiles: engine.store.listProfiles(), fallbackProfileId: "postpath" }),
      secrets_enc: encryptJson({ user_token: "u", pages: found }, "discovery", engine.store.key),
    });
    const started = await desk.start({ open: false });
    base = `http://127.0.0.1:${started.port}`;
    await run({
      engine,
      open: () => fetch(`${base}/connect/${id}`).then((res) => res.text()),
      save: (fields) =>
        fetch(`${base}/connect/${id}/link`, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded", origin: base, accept: "text/html" },
          body: new URLSearchParams(fields),
        }),
    });
  } finally {
    await desk.stop();
    rmSync(home, { recursive: true, force: true });
  }
}

/** The rows as the browser first shows them. */
function readRows(html) {
  return [...html.matchAll(/<tr data-account-row="([^"]*)">([^]*?)<\/tr>/g)].map(([, key, row]) => ({
    key,
    brand: /<option value="([^"]*)" selected>/.exec(row)[1],
    brands: [...row.matchAll(/<option value="([^"]*)"/g)].map((match) => match[1]),
    picked: /type="checkbox"[^>]* checked/.test(row),
    badge: /Already connected to ([^<]+)</.exec(row)?.[1] || "",
    hidden: Object.fromEntries([...row.matchAll(/type="hidden" name="([^"]+)" value="([^"]*)"/g)].map((match) => [match[1], match[2]])),
    index: /name="pick_(\d+)"/.exec(row)[1],
  }));
}

const rowOf = (rows, text) => rows.find((row) => row.key.startsWith(`${text} `));

/** What the browser submits: hidden fields and brands for every row, and a pick for each ticked one. */
function formFields(rows) {
  return Object.assign({}, ...rows.map((row) => ({ ...row.hidden, [`profile_id_${row.index}`]: row.brand, ...(row.picked ? { [`pick_${row.index}`]: "1" } : {}) })));
}

/** Runs the real connect.js on a rendered page, with just enough DOM for it. `storage` outlives a reload. */
function openInBrowser(html, storage) {
  const listeners = {};
  const on = (name) => ({ addEventListener: (type, handler) => (listeners[`${name}:${type}`] = handler) });
  const [, connectId, saved] = /<tbody data-connect-id="([^"]*)"( data-saved)?>/.exec(html);
  const rows = readRows(html).map((row) => {
    const select = { value: row.brand, options: row.brands.map((value) => ({ value })) };
    const box = { checked: row.picked };
    const el = { dataset: { accountRow: row.key }, hidden: false, querySelector: (selector) => (selector === "select" ? select : box) };
    const changed = () => listeners["table:change"]({ target: { closest: () => el } });
    return {
      key: row.key,
      el,
      state: () => [select.value, box.checked],
      choose: (brand) => {
        select.value = brand;
        changed();
      },
      tick: (checked) => {
        box.checked = checked;
        changed();
      },
    };
  });
  runInNewContext(CONNECT_JS, {
    document: {
      querySelector: () => ({ dataset: { connectId, ...(saved ? { saved: "" } : {}) }, ...on("table") }),
      querySelectorAll: () => rows.map((row) => row.el),
      getElementById: (id) => on(id),
    },
    sessionStorage: { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value), removeItem: (key) => storage.delete(key) },
  });
  return {
    row: (text) => rowOf(rows, text),
    acceptAll: () => listeners["accept-matches:click"](),
    search: (value) => listeners["account-filter:input"]({ target: { value } }),
  };
}

test("connected accounts open on their own brand, badged and unticked, whatever their handle or the link's brand", async () => {
  await withConnectLink(47151, async ({ open }) => {
    const rows = readRows(await open());
    assert.equal(rows.length, 10);
    for (const page of MAPPED) {
      for (const name of [page.name, `@${page.instagram_username}`]) {
        const row = rowOf(rows, name);
        assert.deepEqual([row.brand, row.picked, row.badge], [page.brand, false, BRANDS[page.brand]], name);
      }
    }
    for (const name of ["PostPath", "@postpath.dev"]) {
      const row = rowOf(rows, name);
      assert.deepEqual([row.brand, row.picked, row.badge], ["postpath", true, ""], name);
    }
  });
});

test("a YouTube channel already connected opens on its own brand", () => {
  const accounts = discoveredAccountRows({ network: "youtube", channels: [{ channel_id: "ch1", title: "Lessons" }, { channel_id: "ch2", title: "New" }], profiles: [], fallbackProfileId: "postpath" });
  const [known, fresh] = matchConnectedAccounts(accounts, [{ profile_id: "skillsprout", platform: "youtube", channel_id: "ch1" }]);
  assert.deepEqual([known.connected_profile_id, known.suggested_profile_id], ["skillsprout", "skillsprout"]);
  assert.deepEqual([fresh.connected_profile_id, fresh.suggested_profile_id], [undefined, "postpath"]);
});

test("a new account is matched through its connected Page, and never onto a brand that already uses another account", () => {
  const connections = [{ profile_id: "swing", platform: "facebook", page_id: "p1" }, { profile_id: "postpath", platform: "facebook", page_id: "p9" }];
  const rows = [
    { platform: "instagram", instagram_id: "ig1", page_id: "p1", name: "@swing_trade_pros", suggested_profile_id: "postpath" },
    { platform: "facebook", page_id: "p2", name: "Side project", suggested_profile_id: "postpath" },
    { platform: "facebook", name: "No id", suggested_profile_id: "skillsprout" },
  ];
  const matched = matchConnectedAccounts(rows, [...connections, { profile_id: "harbor", platform: "facebook" }]);
  assert.deepEqual(matched.map((row) => row.suggested_profile_id), ["swing", "", "skillsprout"]);
  assert.ok(matched.every((row) => !row.connected_profile_id));
  assert.match(connectPage({ discovery: { id: "d", status: "discovered", accounts: [matched[1]] }, profiles: [] }), /<option value="unassigned" selected>/);
});

test("saving one new account leaves every mapped brand as it was, and the page then shows what was saved", async () => {
  await withConnectLink(47153, async ({ engine, open, save }) => {
    const before = structuredClone(MAPPED.flatMap((page) => ["facebook", "instagram"].map((platform) => engine.store.getConnection(page.brand, platform))));
    const rows = readRows(await open());
    rowOf(rows, "PostPath").picked = false;
    const saved = await save(formFields(rows));
    assert.equal(saved.status, 200, await saved.text());

    const connections = engine.store.listConnections();
    assert.equal(connections.length, 9);
    const added = connections.filter((row) => row.profile_id === "postpath");
    assert.deepEqual(added.map((row) => [row.platform, row.instagram_id, row.account_label]), [["instagram", "ig-post", "@postpath.dev"]]);
    assert.deepEqual(MAPPED.flatMap((page) => ["facebook", "instagram"].map((platform) => engine.store.getConnection(page.brand, platform))), before);

    const after = readRows(await open());
    assert.deepEqual([rowOf(after, "@swing_trade_pros").brand, rowOf(after, "@postpath.dev").badge], ["swing", "PostPath"]);
  });
});

test("ticking mapped accounts on their own brands reconnects them, and moving one to another brand is refused", async () => {
  await withConnectLink(47155, async ({ engine, open, save }) => {
    const rows = readRows(await open());
    const moved = rows.map((row) => ({ ...row, picked: row.key.startsWith("@swing_trade_pros "), brand: "postpath" }));
    const refused = await save(formFields(moved));
    assert.equal(refused.status, 409);
    assert.match(await refused.text(), /That Instagram account is already linked to another brand/);
    assert.equal(engine.store.getConnection("swing", "instagram").instagram_id, "ig-swing");
    assert.equal(engine.store.getConnection("postpath", "instagram"), null);

    const saved = await save(formFields(rows.map((row) => ({ ...row, picked: true }))));
    assert.equal(saved.status, 200, await saved.text());
    assert.equal(engine.store.listConnections().length, 10);
    assert.equal(engine.store.readSecrets("swing", "instagram").page_access_token, "fresh");
  });
});

test("a new Instagram account saves to its own brand even when its Page belongs to another one", async () => {
  const page = { id: "p-first", name: "1ststep.ai", brand: "firststep", instagram_id: null };
  const options = { mapped: [page], pages: [{ ...page, instagram_id: "ig-post", instagram_username: "postpath.dev" }] };
  await withConnectLink(47157, async ({ engine, open, save }) => {
    const rows = readRows(await open());
    const instagram = rowOf(rows, "@postpath.dev");
    assert.deepEqual([instagram.brand, instagram.badge], ["firststep", ""]);
    instagram.brand = "postpath";
    const saved = await save(formFields(rows));
    assert.equal(saved.status, 200, await saved.text());
    assert.equal(engine.store.getConnection("postpath", "instagram").instagram_id, "ig-post");
    assert.equal(engine.store.getConnection("firststep", "facebook").page_id, "p-first");
  }, options);
});

test("brand and tick edits survive a reload, a search, and Accept all matches, and end once saved", async () => {
  await withConnectLink(47159, async ({ open, save }) => {
    const html = await open();
    const storage = new Map();
    let page = openInBrowser(html, storage);
    page.row("PostPath").choose("unassigned");
    page.row("@postpath.dev").tick(false);
    page.row("@1ststep.ai").choose("skillsprout");
    const edited = () => {
      assert.deepEqual(page.row("PostPath").state(), ["unassigned", true]);
      assert.deepEqual(page.row("@postpath.dev").state(), ["postpath", false]);
      assert.deepEqual(page.row("@1ststep.ai").state(), ["skillsprout", false]);
    };
    edited();
    page = openInBrowser(html, storage);
    edited();
    assert.deepEqual(page.row("@swing_trade_pros").state(), ["swing", false], "a row nobody touched keeps the server's match");
    page.search("swing");
    assert.equal(page.row("PostPath").el.hidden, true);
    page.search("");
    page.acceptAll();
    edited();
    assert.deepEqual(page.row("@swing_trade_pros").state(), ["swing", true], "Accept all matches still includes untouched rows");

    const rows = readRows(html);
    assert.equal((await save(formFields(rows))).status, 200);
    page = openInBrowser(await open(), storage);
    assert.deepEqual(page.row("@1ststep.ai").state(), ["firststep", false]);
    assert.equal(storage.size, 0);
  });
});
