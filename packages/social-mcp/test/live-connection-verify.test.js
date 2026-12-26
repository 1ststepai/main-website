import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  isMetaConnectionFailure,
  probeMetaConnection,
  probeYouTubeToken,
  summarizeVerifyResults,
} from "../src/accountHealth.js";
import { freshnessCopy, relativeCheckAge } from "../src/accountsHub.js";
import { createEngine } from "../src/engine.js";
import { gateEngineForExternal } from "../src/mcp/youtubeGate.js";
import { withSelfServeDesk } from "./helpers/selfServeDesk.js";
import { withTeamDesk } from "./helpers/teamDesk.js";

function tempHome() {
  return mkdtempSync(join(tmpdir(), "postpath-live-verify-"));
}

function jsonResponse(status, payload) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => "" },
    text: async () => JSON.stringify(payload),
    json: async () => payload,
  };
}

test("relative freshness copy stays plain English", () => {
  const now = Date.parse("2026-12-26T12:04:00.000Z");
  assert.equal(relativeCheckAge("2026-12-26T12:00:00.000Z", now), "4m ago");
  assert.equal(freshnessCopy({ status: "connected" }, now), "Not checked yet");
  assert.equal(freshnessCopy({ status: "connected", last_verified_at: "2026-12-26T12:00:00.000Z" }, now), "Live · checked 4m ago");
  assert.equal(
    freshnessCopy({ status: "needs_reconnect", last_verify_error: "Instagram needs a security check before PostPath can use it." }, now),
    "Needs reconnect — Instagram needs a security check before PostPath can use it.",
  );
});

test("Facebook and Instagram live pings hit the stored account ids", async () => {
  const seen = [];
  const fetchImpl = async (url) => {
    seen.push(String(url));
    return jsonResponse(200, { id: "ok" });
  };
  const facebook = await probeMetaConnection({ platform: "facebook", token: "page-token", pageId: "page-1", fetchImpl });
  const instagram = await probeMetaConnection({ platform: "instagram", token: "page-token", instagramId: "ig-9", fetchImpl });
  assert.equal(facebook.ok, true);
  assert.equal(instagram.ok, true);
  assert.match(seen[0], /\/v22\.0\/page-1\?fields=id,name/);
  assert.match(seen[1], /\/v22\.0\/ig-9\?fields=id,username/);
  assert.equal(seen.every((href) => href.includes("access_token=page-token")), true);
});

test("Meta 190 and checkpoint failures need reconnect; 503 does not", async () => {
  const dead = await probeMetaConnection({
    platform: "instagram",
    token: "dead",
    instagramId: "ig-1",
    fetchImpl: async () =>
      jsonResponse(401, { error: { message: "Error validating access token: session is invalid", type: "OAuthException", code: 190 } }),
  });
  assert.equal(dead.ok, false);
  assert.equal(dead.transient, undefined);
  assert.equal(dead.status, "needs_reconnect");
  assert.match(dead.last_verify_error, /no longer valid|Reconnect Instagram/i);

  const checkpoint = await probeMetaConnection({
    platform: "instagram",
    token: "held",
    instagramId: "ig-1",
    fetchImpl: async () => jsonResponse(403, { error: { message: "User checkpoint required", code: 368, error_subcode: 459 } }),
  });
  assert.equal(checkpoint.status, "needs_reconnect");
  assert.match(checkpoint.last_verify_error, /security check|suspended|restricted|denied access/i);
  assert.equal(isMetaConnectionFailure({ payload: { error: { code: 368, message: "checkpoint" } }, status: 403 }), true);

  const blip = await probeMetaConnection({
    platform: "facebook",
    token: "live",
    pageId: "page-1",
    fetchImpl: async () => jsonResponse(503, { error: { message: "temporary" } }),
  });
  assert.equal(blip.transient, true);
  assert.equal(blip.status, "connected");
});

test("YouTube invalid_grant needs reconnect after the channels ping path", async () => {
  const seen = [];
  const probe = await probeYouTubeToken({
    secrets: { refresh_token: "dead", access_token: "old", expires_at: "2000-01-01T00:00:00.000Z" },
    oauth: { clientId: "gid", clientSecret: "gsecret" },
    fetchImpl: async (url) => {
      seen.push(String(url));
      if (String(url).includes("oauth2.googleapis.com/token")) {
        return jsonResponse(400, { error: "invalid_grant", error_description: "Token has been expired or revoked." });
      }
      return jsonResponse(500, {});
    },
  });
  assert.equal(probe.status, "needs_reconnect");
  assert.match(probe.last_verify_error, /revoked|expired|Reconnect YouTube/i);
  assert.equal(seen.some((href) => href.includes("youtube/v3/channels")), false);
});

test("YouTube live ping uses channels mine=true after a refresh", async () => {
  const seen = [];
  const probe = await probeYouTubeToken({
    secrets: { refresh_token: "rt", access_token: "old", expires_at: "2000-01-01T00:00:00.000Z" },
    oauth: { clientId: "gid", clientSecret: "gsecret" },
    now: Date.parse("2026-12-26T12:00:00.000Z"),
    fetchImpl: async (url) => {
      seen.push(String(url));
      if (String(url).includes("oauth2.googleapis.com/token")) {
        return jsonResponse(200, { access_token: "fresh", expires_in: 3600 });
      }
      if (String(url).includes("youtube/v3/channels?part=id&mine=true")) {
        return jsonResponse(200, { items: [{ id: "UC1" }] });
      }
      return jsonResponse(500, {});
    },
  });
  assert.equal(probe.ok, true);
  assert.equal(probe.secrets.access_token, "fresh");
  assert.equal(seen.some((href) => href.includes("channels?part=id&mine=true")), true);
});

test("engine verify records last_verified_at, flips Meta 190, and ignores a 503", async () => {
  const home = tempHome();
  const fetchImpl = async (url) => {
    const href = String(url);
    if (href.includes("graph.facebook.com") && href.includes("/page-live?")) return jsonResponse(200, { id: "page-live", name: "Live Page" });
    if (href.includes("graph.facebook.com") && href.includes("/ig-dead?")) {
      return jsonResponse(400, { error: { message: "Error validating access token", type: "OAuthException", code: 190 } });
    }
    if (href.includes("graph.facebook.com") && href.includes("/page-blip?")) return jsonResponse(503, { error: { message: "try later" } });
    return jsonResponse(200, { id: "ok" });
  };
  const engine = createEngine({ home, fetchImpl, env: { POSTPATH_NO_BROWSER: "1" }, now: () => Date.parse("2026-12-26T15:00:00.000Z") });
  try {
    await engine.upsertProfile({ id: "acme", name: "Acme" });
    engine.store.saveConnection({ profile_id: "acme", platform: "facebook", account_label: "Live Page", page_id: "page-live" }, { page_access_token: "live" });
    engine.store.saveConnection(
      { profile_id: "acme", platform: "instagram", account_label: "@dead", page_id: "page-live", instagram_id: "ig-dead" },
      { page_access_token: "dead" },
    );
    await engine.upsertProfile({ id: "harbor", name: "Harbor" });
    engine.store.saveConnection({ profile_id: "harbor", platform: "facebook", account_label: "Blip Page", page_id: "page-blip" }, { page_access_token: "blip" });

    const result = await engine.verifyLiveConnections();
    const facebook = engine.store.getConnection("acme", "facebook");
    const instagram = engine.store.getConnection("acme", "instagram");
    const blip = engine.store.getConnection("harbor", "facebook");
    assert.equal(facebook.status, "connected");
    assert.equal(facebook.last_verified_at, "2026-12-26T15:00:00.000Z");
    assert.equal(facebook.last_verify_error, null);
    assert.equal(instagram.status, "needs_reconnect");
    assert.match(instagram.last_verify_error, /Reconnect Instagram|no longer valid/i);
    assert.equal(blip.status, "connected");
    assert.equal(blip.last_verified_at, undefined);
    assert.match(blip.last_verify_warning, /could not be checked|try again/i);
    assert.equal(result.live, 1);
    assert.equal(result.needs_reconnect, 1);
    assert.equal(result.warnings, 1);
    assert.match(summarizeVerifyResults(result.connections).summary, /Verified 1 of 3 connections live/);
    const notices = engine.store.listNotices().filter((row) => row.kind === "needs_reconnect");
    assert.equal(notices.length, 1);
  } finally {
    await engine.oauth.stop();
    rmSync(home, { recursive: true, force: true });
  }
});

test("external MCP verification hides YouTube connections and results", async () => {
  const home = tempHome();
  const seen = [];
  const engine = createEngine({
    home,
    fetchImpl: async (url) => {
      seen.push(String(url));
      return jsonResponse(200, { id: "ok", items: [{ id: "UC1" }] });
    },
    env: { POSTPATH_NO_BROWSER: "1", GOOGLE_OAUTH_CLIENT_ID: "gid", GOOGLE_OAUTH_CLIENT_SECRET: "gsecret" },
  });
  try {
    await engine.upsertProfile({ id: "acme", name: "Acme" });
    engine.store.saveConnection({ profile_id: "acme", platform: "facebook", account_label: "Acme", page_id: "page1" }, { page_access_token: "tok" });
    engine.store.saveConnection(
      { profile_id: "acme", platform: "youtube", account_label: "Secret YT", channel_id: "UC1" },
      { refresh_token: "rt", access_token: "ya29", expires_at: "2099-01-01T00:00:00.000Z" },
    );
    const gated = gateEngineForExternal(engine);
    const health = await gated.verifyLiveConnections({ profile_id: "acme" });
    assert.equal(health.connections.some((row) => row.platform === "youtube"), false);
    assert.equal(seen.some((href) => href.includes("youtube")), false);
    await assert.rejects(() => gated.verifyLiveConnections({ platform: "youtube" }), /YouTube|workspace/i);
    const owner = await engine.verifyLiveConnections({ profile_id: "acme" });
    assert.equal(owner.connections.some((row) => row.platform === "youtube"), true);
  } finally {
    await engine.oauth.stop();
    rmSync(home, { recursive: true, force: true });
  }
});

test("owner Accounts verify-all redirects with a summary banner", async () => {
  await withTeamDesk(0, async (desk) => {
    const owner = await desk.workspace("verify-owner@example.com", { brand: "Acme Coffee", id: "acme" });
    const page = await (await desk.open("/owner/accounts", owner.cookie)).text();
    assert.match(page, /Verify all connections/);
    assert.match(page, /Not checked yet/);
    const csrf = /name="csrf" value="([^"]+)"/.exec(page)?.[1];
    assert.ok(csrf);
    const verified = await desk.post("/owner/accounts/verify-all", { csrf }, owner.cookie);
    assert.equal(verified.status, 303);
    assert.match(verified.headers.get("location"), /^\/owner\/accounts\?/);
    const bannerPage = await (await desk.open(verified.headers.get("location"), owner.cookie)).text();
    assert.match(bannerPage, /Verified 1 of 1 connections live/);
    assert.match(bannerPage, /Live · checked/);
    const denied = await desk.post("/owner/accounts/verify-all", { csrf: "nope" }, owner.cookie);
    assert.equal(denied.status, 403);
  });
});

test("owner API can read and trigger verification", async () => {
  await withTeamDesk(0, async (desk) => {
    const owner = await desk.workspace("verify-api@example.com", { brand: "Acme Coffee", id: "acme" });
    const before = await fetch(`${desk.base}/api/accounts/verify`, { headers: { cookie: owner.cookie, accept: "application/json" } });
    assert.equal(before.status, 200);
    const listed = await before.json();
    assert.equal(listed.connections[0].last_verified_at, null);
    const ran = await fetch(`${desk.base}/api/accounts/verify`, {
      method: "POST",
      headers: { cookie: owner.cookie, origin: "https://mcp.postpath.test", accept: "application/json", "content-type": "application/json" },
      body: "{}",
    });
    assert.equal(ran.status, 200);
    const body = await ran.json();
    assert.equal(body.ok, true);
    assert.equal(body.live, 1);
    assert.ok(body.connections[0].last_verified_at);
  });
});

test("desk shutdown clears the verify interval without hanging", async () => {
  const started = Date.now();
  await withSelfServeDesk({ envExtra: { POSTPATH_VERIFY_INTERVAL_MS: "60000" } }, async () => {});
  assert.ok(Date.now() - started < 15_000);
});
