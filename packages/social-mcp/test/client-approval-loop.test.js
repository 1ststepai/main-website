import assert from "node:assert/strict";
import { readFileSync, rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { test } from "node:test";
import vm from "node:vm";
import { createClientLinkStore } from "../src/clientLinks.js";
import { CTA_SHOWN, GROWTH_SCOPE, REF_COOKIE, SIGNUP_REF } from "../src/growth.js";
import { cookieValue, tempHome } from "./helpers/selfServeDesk.js";
import { soon, withTeamDesk } from "./helpers/teamDesk.js";

const CARD = /data-client-card|Approved in 1 tap|Run your own brand|utm_source/;
const LINK = "https://postpath.dev/?utm_source=client_approve&amp;utm_medium=product_loop";
const DAY = 86_400_000;
const month = () => new Date().toISOString().slice(0, 7);
const total = (desk, name) => desk.runtime.ownerEngine.store.readCounter(GROWTH_SCOPE, name, month());

/** The desk treats two drafts with the same words as one, so each needs its own. */
let drafts = 0;
const newDraft = (owner, fields = {}) => owner.draft({ caption: `Fresh beans, batch ${(drafts += 1)}`, ...fields });

async function clientLink({ open, post }, owner, row) {
  const page = await (await open(owner.reviewPath(row), owner.cookie)).text();
  const version = /name="version" value="([^"]+)"/.exec(page)[1];
  const html = await (await post("/owner/client-link", { post_id: row.id, version, days: "7", client_name: "Dana" }, owner.cookie)).text();
  const path = new URL(/<code id="client-link">([^<]+)</.exec(html)[1]).pathname;
  const opened = await (await open(path)).text();
  return { path, opened, form: /name="form" value="([^"]+)"/.exec(opened)[1] };
}

async function approve(desk, link) {
  const res = await desk.post(link.path, { decision: "approve", form: link.form, authorized: "1" });
  assert.equal(res.status, 303);
  return (await desk.open(link.path)).text();
}

test("the PostPath card appears only after a client approves, and never on the post", async () => {
  await withTeamDesk(49971, async (desk) => {
    const owner = await desk.workspace("maker@example.com");
    const row = await newDraft(owner, { scheduled_at: soon(5) });
    const link = await clientLink(desk, owner, row);
    assert.doesNotMatch(link.opened, CARD);
    const early = await desk.post(`${link.path}/shown`);
    assert.equal(early.status, 204);
    assert.equal(total(desk, CTA_SHOWN), 0, "nothing is counted before an approval");

    const done = await approve(desk, link);
    assert.ok(done.includes("Approved in 1 tap via PostPath. Nothing posts without your OK."));
    assert.ok(done.includes(`href="${LINK}"`));
    assert.match(done, /Run your own brand this way →/);
    assert.match(done, /<aside class="client-card"[^>]* hidden>/, "it stays hidden until the browser checks the 30 days");

    const changes = await clientLink(desk, owner, await newDraft(owner));
    const asked = await desk.post(changes.path, { decision: "changes", form: changes.form });
    assert.equal(asked.status, 303);
    assert.doesNotMatch(await (await desk.open(changes.path)).text(), CARD);
    await desk.post(`${changes.path}/shown`);
    assert.equal(total(desk, CTA_SHOWN), 0);

    const nowDraft = await newDraft(owner);
    owner.engine.store.savePost({ ...owner.engine.store.getPost(nowDraft.id), cadence_override: true });
    const now = await clientLink(desk, owner, nowDraft);
    await approve(desk, now);
    await desk.waitFor(() => desk.sent.length === 1);
    assert.doesNotMatch(decodeURIComponent(desk.sent[0]), /postpath|utm_/i);
  });
});

test("each approved link adds one to a total that holds nothing about the client", async () => {
  await withTeamDesk(49973, async (desk) => {
    const owner = await desk.workspace("maker@example.com");
    const link = await clientLink(desk, owner, await newDraft(owner, { scheduled_at: soon(5) }));
    await approve(desk, link);
    assert.equal((await desk.post(`${link.path}/shown`, {}, "", { origin: "https://evil.example" })).status, 403);
    assert.equal((await desk.open(`${link.path}/shown`)).status, 404);
    for (let tries = 0; tries < 3; tries += 1) {
      const res = await desk.post(`${link.path}/shown`);
      assert.equal(res.status, 204);
      assert.deepEqual(res.headers.getSetCookie(), []);
    }
    assert.equal(total(desk, CTA_SHOWN), 1);
  });
});

test("only an Agency workspace can hide PostPath on client pages", async () => {
  await withTeamDesk(49975, async (desk) => {
    const owner = await desk.workspace("maker@example.com");
    const field = () => desk.tenants.getTenant(owner.tenantId).hide_client_approval_branding;
    const save = (fields, cookie = owner.cookie) => desk.post("/team/client-branding", fields, cookie);

    assert.equal((await save({ hide: "1" })).status, 403, "Growth cannot turn it off");
    assert.equal(field(), undefined);
    const growthPage = await (await desk.open("/?tab=team", owner.cookie)).text();
    assert.match(growthPage, /Agency workspaces can turn this branding off/);
    assert.doesNotMatch(growthPage, /action="\/team\/client-branding"/);

    desk.tenants.updateTenant(owner.tenantId, { hide_client_approval_branding: true });
    const growth = await clientLink(desk, owner, await newDraft(owner, { scheduled_at: soon(5) }));
    assert.match(growth.opened, /PostPath<\/title>/);
    assert.match(await approve(desk, growth), CARD, "a leftover setting does nothing on Growth");

    desk.tenants.updateTenant(owner.tenantId, { plan: "scale", hide_client_approval_branding: false });
    const shown = await clientLink(desk, owner, await newDraft(owner, { scheduled_at: soon(5) }));
    assert.match(await approve(desk, shown), CARD, "Agency shows it until the owner turns it off");

    const saved = await save({ hide: "1" });
    assert.equal(saved.headers.get("location"), "/?tab=team&done=branding");
    assert.match(await (await desk.open("/?tab=team", owner.cookie)).text(), /name="hide" value="1" checked/);
    const hidden = await clientLink(desk, owner, await newDraft(owner, { scheduled_at: soon(5) }));
    assert.doesNotMatch(hidden.opened, /PostPath<\/title>|class="brand/);
    const done = await approve(desk, hidden);
    assert.doesNotMatch(done, CARD);
    assert.doesNotMatch(done, /PostPath/);
    await desk.post(`${hidden.path}/shown`);
    assert.equal(total(desk, CTA_SHOWN), 0);

    const editor = await desk.join(owner, "sam@example.com", "editor");
    assert.equal((await save({}, editor.cookie)).status, 403, "only an owner changes it");
    assert.equal(field(), true);
    assert.equal((await save({})).status, 303);
    assert.equal(field(), false);

    desk.tenants.updateTenant(owner.tenantId, { hide_client_approval_branding: true, plan: "agency" });
    assert.match(await (await desk.open(hidden.path)).text(), CARD, "a downgrade brings it back");
  });
});

test("a new workspace counts once when it began at the client approval card", async () => {
  await withTeamDesk(49977, async (desk) => {
    const arrive = async (query) => cookieValue(await desk.open(`/workspace${query}`), REF_COOKIE);
    const TAGS = "utm_source=client_approve&utm_medium=product_loop";
    assert.equal(await arrive(""), "");
    assert.equal(await arrive("?utm_source=client_approve"), "");
    assert.equal(await arrive("?utm_source=x&utm_medium=product_loop"), "");
    const ref = await arrive(`?plan=growth&${TAGS}`);
    assert.equal(ref, `${REF_COOKIE}=client_approve`);

    const signUp = async (email, cookie) => {
      await desk.signIn("warm-up@example.com");
      const start = await desk.open("/auth/google?next=/");
      const google = new URL(start.headers.get("location")).searchParams;
      desk.become(email);
      return desk.open(`/auth/google/callback?code=${google.get("nonce")}&state=${encodeURIComponent(google.get("state"))}`, [cookieValue(start, "postpath_login_nonce"), cookie].join("; "));
    };
    await signUp("plain@example.com", "");
    assert.equal(total(desk, SIGNUP_REF), 0);
    const first = await signUp("client@example.com", ref);
    assert.ok(desk.tenants.tenantIdForEmail("client@example.com"));
    assert.match(first.headers.getSetCookie().join("\n"), new RegExp(`${REF_COOKIE}=;.*Max-Age=0`));
    assert.equal(total(desk, SIGNUP_REF), 1);
    await signUp("client@example.com", ref);
    await signUp("owner@example.com", ref);
    assert.equal(total(desk, SIGNUP_REF), 1, "a returning person or the owner is not a new workspace");
  });
});

test("a browser shows the card once in 30 days, and not at all without storage", () => {
  const source = readFileSync(new URL("../src/desk/public/workspace.js", import.meta.url), "utf8");
  const start = source.indexOf("const DAY_MS");
  const code = source.slice(start, source.indexOf("function checkedAgo"));
  assert.ok(start > 0 && code.includes("showClientCard"));
  const clock = { now: Date.parse("2026-12-25T12:00:00Z") };
  const visit = (localStorage) => {
    const card = { hidden: true, dataset: { clientCard: "/client-approve/t/shown" } };
    const calls = [];
    vm.runInNewContext(code, {
      localStorage,
      Date: { now: () => clock.now },
      document: { querySelectorAll: () => [card] },
      fetch: async (path, opts) => calls.push([path, opts.method]),
    });
    assert.equal(calls.length, card.hidden ? 0 : 1, "only a card that was shown is reported");
    return !card.hidden;
  };
  const saved = new Map();
  const storage = { getItem: (key) => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value) };
  assert.equal(visit(storage), true);
  assert.equal(visit(storage), false);
  clock.now += 30 * DAY - 1;
  assert.equal(visit(storage), false);
  clock.now += 1;
  assert.equal(visit(storage), true);
  const blocked = () => {
    throw new Error("blocked");
  };
  assert.equal(visit({ getItem: blocked, setItem: blocked }), false);
  assert.equal(visit({ getItem: () => null, setItem: blocked }), false);
});

test("a client link file from the previous version gains the new column", () => {
  const home = tempHome("postpath-client-card-");
  const options = { home, key: Buffer.alloc(32, 7) };
  try {
    createClientLinkStore(options).close();
    const db = new DatabaseSync(join(home, "client-links.sqlite"));
    db.exec("ALTER TABLE client_links DROP COLUMN cta_shown_at");
    db.close();
    const links = createClientLinkStore(options);
    const { link } = links.create({ tenantId: "t1", post: { id: "post_1", profile_id: "acme", platform: "facebook", status: "draft", caption: "Hi" } });
    assert.equal(links.markCtaShown(link), false, "not approved yet");
    assert.equal(links.claim(link, { decision: "approve" }), true);
    assert.equal(links.markCtaShown(link), true);
    assert.equal(links.markCtaShown(link), false);
    links.close();
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
