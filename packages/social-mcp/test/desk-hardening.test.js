import assert from "node:assert/strict";
import { test } from "node:test";
import { signApprovalToken } from "../src/approval.js";
import { parseCookies } from "../src/cookies.js";
import { sendPostNotifications, workspaceActivitySummary } from "../src/notifications.js";
import { assertEmailLimit, clientIp, resetRateLimits } from "../src/rateLimit.js";
import { trialReminderTemplate } from "../src/mailer.js";
import { startTrialFields } from "../src/trial.js";
import { ORIGIN, PNG, withTeamDesk } from "./helpers/teamDesk.js";

const DAY = 86_400_000;

test("one person can only ask for a few sign-in links an hour, and cannot use up someone else's", async () => {
  resetRateLimits();
  for (const email of ["sam@gmail.com", "SAM@gmail.com", "s.a.m@gmail.com", "sam+x@gmail.com", "sam@googlemail.com"]) assertEmailLimit(email, "magic-link", 5, 1000);
  assert.throws(() => assertEmailLimit("sam@gmail.com", "magic-link", 5, 1000), { code: "rate_limited" });
  assertEmailLimit("ana@gmail.com", "magic-link", 5, 1000);
  resetRateLimits();

  await withTeamDesk(49871, async ({ base, mail }) => {
    const ask = (ip) => fetch(`${base}/auth/email`, { method: "POST", headers: { "x-forwarded-for": ip }, body: new URLSearchParams({ email: "target@example.com" }) });
    for (let n = 1; n <= 5; n += 1) assert.equal((await ask("203.0.113.1")).status, 200);
    const blocked = await ask("203.0.113.1");
    assert.equal(blocked.status, 429);
    assert.match(await blocked.text(), /Too many requests/);
    for (let n = 2; n <= 26; n += 1) assert.equal((await ask(`203.0.113.${n}`)).status, 200, "the person themselves can still sign in");
    assert.equal((await ask("203.0.113.99")).status, 429, "many computers together still cannot flood an inbox");
    assert.equal(mail.length, 30);
  }, { envExtra: { POSTPATH_TRUST_PROXY: "true" } });
});

test("forwarded addresses count only behind a proxy the operator turned on", () => {
  const from = (remoteAddress, on) => clientIp({ socket: { remoteAddress }, headers: { "x-forwarded-for": "9.9.9.9, 203.0.113.7" } }, on ? { POSTPATH_TRUST_PROXY: "true" } : {});
  for (const proxy of ["127.0.0.1", "10.0.0.4", "172.17.0.1", "::ffff:192.168.1.2", "fd12::1"]) {
    assert.equal(from(proxy, true), "203.0.113.7", proxy);
    assert.notEqual(from(proxy, false), "203.0.113.7", `${proxy} with the setting off`);
  }
  for (const stranger of ["198.51.100.4", "172.32.0.1", "2001:db8::1"]) assert.equal(from(stranger, true), stranger);
});

test("a broken cookie is ignored instead of failing the page", async () => {
  assert.deepEqual({ ...parseCookies("a=1; bad=%E0%A4%A; b=two%20words; lone") }, { a: "1", b: "two words" });
  await withTeamDesk(49873, async ({ open, workspace }) => {
    assert.equal((await open("/workspace", "postpath_tenant=%E0%A4%A; postpath_owner=%")).status, 200);
    const { cookie } = await workspace("owner@acme.com");
    assert.match(await (await open("/owner", `other=%E0%A4%A; ${cookie}`)).text(), /Pending approvals/);
  });
});

test("pages lock down plugins, base addresses, and where forms go", async () => {
  await withTeamDesk(49875, async ({ open, workspace }) => {
    const { cookie } = await workspace("owner@acme.com");
    for (const [path, who] of [["/workspace", ""], ["/", cookie], ["/owner", cookie], ["/nothing-here", cookie]]) {
      const csp = (await open(path, who)).headers.get("content-security-policy") || "";
      for (const rule of ["base-uri 'none'", "object-src 'none'", "frame-ancestors 'none'", "form-action 'self' https://checkout.stripe.com https://billing.stripe.com"]) assert.ok(csp.includes(rule), `${path}: ${rule}`);
    }
  });
});

test("an unexpected error never shows its details", async () => {
  const logged = [];
  const { error } = console;
  console.error = (...args) => logged.push(args.join(" "));
  try {
    await withTeamDesk(49877, async ({ open, workspace, base }) => {
      const { cookie, engine } = await workspace("owner@acme.com");
      engine.store.listProfiles = () => { throw new Error("SQLITE_IOERR /var/lib/postpath/key.bin"); };
      const page = await open("/owner", cookie);
      assert.equal(page.status, 500);
      const html = await page.text();
      assert.match(html, /Something went wrong on our side/);
      assert.doesNotMatch(html, /SQLITE|\/var\/lib/);
      const api = await fetch(`${base}/api/status`, { headers: { cookie } });
      assert.equal(api.status, 500);
      assert.doesNotMatch(await api.text(), /SQLITE|\/var\/lib/);
      assert.ok(logged.some((line) => line.includes("SQLITE_IOERR")), "the real reason is in the log");

      assert.equal((await open("/approve/%E0%A4%A", cookie)).status, 400);
    });
  } finally {
    console.error = error;
  }
});

test("only PostPath's own pages can change posts or use the API", async () => {
  await withTeamDesk(49879, async ({ base, post, workspace }) => {
    const { cookie, draft } = await workspace("owner@acme.com");
    const row = await draft();
    const elsewhere = { origin: "https://evil.example" };
    assert.equal((await post(`/posts/${row.id}/restore`, {}, cookie, elsewhere)).status, 403);
    for (const path of ["/api/profile", "/api/draft", "/api/not-a-route"]) assert.equal((await post(path, {}, cookie, elsewhere)).status, 403, path);
    const bare = await fetch(`${base}/api/profile`, { method: "POST", headers: { cookie, "content-type": "application/json" }, body: "{}" });
    assert.equal(bare.status, 403, "no Origin at all");
    assert.equal((await post("/api/install-cursor", {}, cookie)).status, 404, "it writes to the server's own disk, not the visitor's");
    const broken = await fetch(`${base}/api/profile`, { method: "POST", headers: { cookie, origin: ORIGIN, "content-type": "application/json" }, body: "{nope" });
    assert.equal(broken.status, 400);
  });
});

test("an open Queue page renews its Approve links, and an old link still finds its post", async () => {
  await withTeamDesk(49881, async ({ open, post, signIn, workspace }) => {
    const { cookie, engine, draft, reviewPath, saved } = await workspace("owner@acme.com");
    const row = await draft();
    const tokenOf = (path) => decodeURIComponent(path.slice("/approve/".length));
    const old = signApprovalToken({ post_id: row.id, content_hash: engine.approvalFields(saved(row)).content_hash, exp: Date.now() - 60_000 }, engine.store.key);
    const renew = (token, who = cookie) => open(`/owner/approve-link?token=${encodeURIComponent(token)}`, who, { accept: "application/json" });

    const fresh = await renew(old);
    assert.equal(fresh.status, 200);
    const { path } = await fresh.json();
    assert.match(path, /^\/approve\//);
    assert.notEqual(tokenOf(path), old);
    assert.equal((await renew(`${old}x`)).status >= 400, true, "a made-up link is not renewed");
    assert.ok((await renew(old, await signIn("stranger@other.com"))).status >= 400, "another workspace cannot renew it");

    const visit = await open(`/approve/${encodeURIComponent(old)}`, cookie);
    assert.equal(visit.headers.get("location"), `/owner/review/${row.id}`);
    const late = await post(`/approve/${encodeURIComponent(old)}`, { decision: "approve" }, cookie);
    assert.equal(late.status, 410);
    assert.match(await late.text(), /nothing was sent yet[^]*Approve again/);
    assert.equal(saved(row).approval ?? null, null);

    await engine.updateDraft({ post_id: row.id, caption: "New words" });
    const changed = await renew(old);
    assert.equal(changed.status, 200, "a changed draft renews as stale so the queue can refresh");
    assert.equal((await changed.json()).stale, true);
    assert.equal((await post(reviewPath(row), { decision: "approve" }, cookie)).status, 200);
  });
});

test("video and images can be fetched in pieces, which iPhones need", async () => {
  await withTeamDesk(49883, async ({ base, workspace }) => {
    const { cookie, engine } = await workspace("owner@acme.com");
    const { asset } = await engine.stageMedia({ filename: "dot.png", bytes_base64: PNG, mime: "image/png" });
    const bytes = Buffer.from(PNG, "base64");
    const get = (range) => fetch(`${base}/media/assets/${asset.id}`, { headers: { cookie, ...(range ? { range } : {}) } });
    const whole = await get();
    assert.deepEqual([whole.status, whole.headers.get("accept-ranges"), Number(whole.headers.get("content-length"))], [200, "bytes", bytes.length]);
    for (const [range, start, end] of [["bytes=0-1", 0, 1], ["bytes=10-", 10, bytes.length - 1], ["bytes=-5", bytes.length - 5, bytes.length - 1], ["bytes=4-9999", 4, bytes.length - 1]]) {
      const part = await get(range);
      assert.equal(part.status, 206, range);
      assert.equal(part.headers.get("content-range"), `bytes ${start}-${end}/${bytes.length}`);
      assert.deepEqual(Buffer.from(await part.arrayBuffer()), bytes.subarray(start, end + 1), range);
    }
    const past = await get(`bytes=${bytes.length}-`);
    assert.deepEqual([past.status, past.headers.get("content-range")], [416, `bytes */${bytes.length}`]);
    assert.equal((await get("bytes=0-1,4-5")).status, 200, "several pieces at once are answered with the whole file");
  });
});

test("the daily recap lists a failure once, not every day until it is fixed", async () => {
  await withTeamDesk(49885, async ({ workspace }) => {
    const { engine } = await workspace("owner@acme.com");
    const evening = Date.parse("2026-12-25T18:00:00.000Z");
    const at = (days) => new Date(evening - days * DAY).toISOString();
    for (const [id, days] of [["post_old", 3], ["post_new", 0.2]]) {
      engine.store.savePost({ id, profile_id: "acme", platform: "facebook", caption: id, status: "failed", error: "Refused", created_at: at(4), updated_at: at(days) });
    }
    engine.store.saveNotifyState({ since: at(0), started_at: at(5), sent: {}, last_daily_recap_at: at(1.1) });
    const mail = [];
    const mailer = { send: async (message) => { mail.push(message); return { ok: true }; } };
    await sendPostNotifications({ engine, tenant: { id: "t", notify: {} }, email: "owner@acme.com", mailer, baseUrl: ORIGIN, now: () => evening });
    const recap = mail.find((message) => /daily recap/.test(message.subject));
    assert.match(recap.text, /post_new/);
    assert.doesNotMatch(recap.text, /post_old/);
    assert.equal(workspaceActivitySummary(engine).alerts.failed_posts.length, 2, "a connected AI still sees everything that is broken");
  });
});

test("trial reminders name the right plan and are only marked sent once they are", async (t) => {
  const started = Date.now();
  const mailTo = { day: 28, tenant: { name: "Acme" }, upgradeUrl: `${ORIGIN}/billing/checkout?tier=starter`, settingsUrl: `${ORIGIN}/?tab=settings` };
  for (const day of [7, 23, 28]) {
    const { subject, text } = trialReminderTemplate({ ...mailTo, day });
    assert.match(subject, /PostPath Starter trial/);
    assert.doesNotMatch(`${subject}${text}`, /PostPath Pro/);
    assert.ok(text.includes(mailTo.settingsUrl));
  }
  await withTeamDesk(49887, async ({ tenants, desk, state, mail, signIn }) => {
    await signIn("trial@example.com");
    const id = tenants.tenantIdForEmail("trial@example.com");
    tenants.updateTenant(id, { ...startTrialFields(Date.now() - 23 * DAY), trial_reminders_sent: {} });
    const marked = () => tenants.getTenant(id).trial_reminders_sent;
    state.mailStatus = 500;
    await desk.runPublishDue();
    assert.equal(mail.length, 1);
    assert.deepEqual(marked(), {}, "a refused email is tried again later");
    state.mailStatus = 200;
    await desk.runPublishDue();
    assert.equal(mail.length, 1, "not again on the very next check");
    t.mock.method(Date, "now", () => started + 16 * 60_000);
    await desk.runPublishDue();
    assert.equal(mail.length, 2, "only the newest reminder goes out, not the one missed on day 7");
    assert.match(mail[1].subject, /7 days left/);
    assert.deepEqual(marked(), { day7: true, day23: true });
    await desk.runPublishDue();
    assert.equal(mail.length, 2);
  });
});
