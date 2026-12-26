import assert from "node:assert/strict";
import { googleLoginFetch, googleSignIn, withSelfServeDesk } from "./selfServeDesk.js";

export const ORIGIN = "https://mcp.postpath.test";
const HOUR = 3_600_000;
/** Signed-out visitors get the sign-in page, whatever they asked for. */
export async function assertSignedOut(res, message) {
  assert.match(await res.text(), /<h1>Sign in to PostPath<\/h1>/, message);
}
const json = (payload, status = 200) => ({ ok: status < 400, status, json: async () => payload, text: async () => JSON.stringify(payload) });

/** 1x1 PNG */
export const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
export const soon = (hours) => new Date(Math.floor((Date.now() + hours * HOUR) / 60_000) * 60_000).toISOString();

/** One hosted desk several people can use, with a record of what was posted and what was emailed. */
export async function withTeamDesk(_port, fn, { envExtra = {}, network = null, google = null, metrics = null } = {}) {
  const sent = [];
  const mail = [];
  const state = { mailStatus: 200 };
  let person = {};
  const extra = async (href, opts) => {
    if (href.includes("api.resend.com")) {
      mail.push(JSON.parse(opts.body));
      return json({ id: `msg-${mail.length}` }, state.mailStatus);
    }
    if (metrics && /fields=followers_count|youtube\/v3\/(?:channels|videos)/.test(href)) return metrics(href);
    if (href.includes("/feed") || href.includes("/photos")) {
      sent.push(String(opts?.body));
      return json({ id: `page1_${sent.length}` });
    }
    if (href.includes("/me?")) return json({ id: "page1" });
    if (href.includes("graph.facebook.com")) return json({ permalink_url: "https://www.facebook.com/p/1" });
    if (network) return network(href, opts);
    throw new Error("unexpected fetch");
  };
  const fetchImpl = (url, opts) =>
    google && String(url).includes("oauth2.googleapis.com/token") ? google(url, opts) : googleLoginFetch({ ...person, extra })(url, opts);
  await withSelfServeDesk({ port: 0, fetchImpl, envExtra: { SOCIAL_MCP_DUE_INTERVAL_MS: String(HOUR), ...envExtra } }, async ({ base, runtime, home, desk, port: boundPort }) => {
    const { tenants } = runtime;
    /** Who Google says is signing in from now on. */
    const become = (email) => {
      person = { email, id: `gid-${email}`, name: email.split("@")[0] };
    };
    const signIn = async (email, next = "/") => {
      become(email);
      return (await googleSignIn(base, { next })).cookie;
    };
    const open = (path, cookie = "", headers = {}) => fetch(`${base}${path}`, { headers: { ...(cookie ? { cookie } : {}), accept: "text/html", ...headers }, redirect: "manual" });
    const post = (path, fields = {}, cookie = "", headers = {}) =>
      fetch(`${base}${path}`, {
        method: "POST",
        headers: { ...(cookie ? { cookie } : {}), origin: ORIGIN, accept: "text/html", "content-type": "application/x-www-form-urlencoded", ...headers },
        body: new URLSearchParams(fields),
        redirect: "manual",
      });
    /** A paid workspace with one brand and a connected Page. */
    const workspace = async (email, { plan = "agency", brand = "Acme Coffee", id = "acme" } = {}) => {
      const cookie = await signIn(email);
      const tenantId = tenants.tenantIdForEmail(email);
      tenants.updateTenant(tenantId, { plan, max_brands: 15, subscription_status: "active" });
      const engine = runtime.engineFor(tenantId);
      await engine.upsertProfile({ id, name: brand });
      engine.store.saveConnection({ profile_id: id, platform: "facebook", account_label: `${brand} Page`, page_id: "page1" }, { page_access_token: "token" });
      let draftCount = 0;
      const draft = async (fields = {}) => (await engine.createDraft({ profile_id: id, platform: "facebook", caption: `Fresh beans today ${++draftCount}`, ...fields })).post;
      const reviewPath = (row) => new URL(engine.approvalFields(engine.store.getPost(row.id)).approval_url).pathname;
      return { cookie, tenantId, engine, draft, reviewPath, saved: (row) => engine.store.getPost(row.id) };
    };
    const inviteToken = (email) => {
      const message = mail.findLast((row) => row.to[0] === email);
      return new URL(/https:\/\/\S+\/team\/join\?token=\S+/.exec(message.text)[0]).searchParams.get("token");
    };
    /** Invites through the page, joins from the email, and returns that person's session. */
    const join = async (owner, email, role) => {
      const invited = await post("/team/invite", { email, role }, owner.cookie);
      assert.equal(invited.status, 303, await invited.text());
      const joined = await post("/team/join", { token: inviteToken(email) });
      assert.equal(joined.status, 303, await joined.text());
      const cookie = joined.headers.getSetCookie().map((row) => row.split(";")[0]).filter((row) => row.startsWith("postpath_tenant=")).join("; ");
      const member = runtime.team.view(owner.tenantId).members.find((row) => row.email === email);
      return { cookie, member };
    };
    const waitFor = async (check) => {
      for (let tries = 0; tries < 300 && !check(); tries += 1) await new Promise((done) => setTimeout(done, 10));
      assert.ok(check(), "timed out");
    };
    await fn({ base, home, desk, runtime, tenants, state, sent, mail, become, signIn, open, post, workspace, inviteToken, join, waitFor, port: boundPort });
  });
}
