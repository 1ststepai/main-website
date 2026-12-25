import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createEngine } from "../src/engine.js";
import { isMetaAuthFailure } from "../src/accountHealth.js";

function tempHome() {
  return mkdtempSync(join(tmpdir(), "postpath-health-"));
}

test("dead Meta token flips Facebook/Instagram out of connected", async () => {
  const home = tempHome();
  const fetchImpl = async () => ({
    ok: false,
    status: 401,
    headers: { get: () => "" },
    text: async () =>
      JSON.stringify({
        error: {
          message: "Error validating access token: The session is invalid because the user changed their password.",
          type: "OAuthException",
          code: 190,
        },
      }),
  });
  const engine = createEngine({ home, fetchImpl, env: { POSTPATH_NO_BROWSER: "1" } });
  try {
    await engine.upsertProfile({ id: "acme", name: "Acme" });
    engine.store.saveConnection(
      {
        profile_id: "acme",
        platform: "facebook",
        account_label: "Acme Page",
        page_id: "page1",
        instagram_id: "ig1",
      },
      { page_access_token: "dead-token" },
    );
    engine.store.saveConnection(
      {
        profile_id: "acme",
        platform: "instagram",
        account_label: "@acme",
        page_id: "page1",
        instagram_id: "ig1",
      },
      { page_access_token: "dead-token" },
    );

    const listedBefore = await engine.listAccounts("acme");
    assert.equal(listedBefore.connections.every((row) => row.status === "connected"), true);

    const draft = await engine.createDraft({
      profile_id: "acme",
      platform: "facebook",
      caption: "Should fail auth",
      media_url: "https://cdn.example.com/reel.mp4",
    });
    await engine.ownerDecide({ post_id: draft.post.id, decision: "approve" });
    await assert.rejects(() => engine.publishPost({ post_id: draft.post.id }), /session is invalid|password|190|Facebook|Reconnect|reconnected/i);

    const listed = await engine.listAccounts("acme");
    const facebook = listed.connections.find((row) => row.platform === "facebook");
    assert.equal(facebook.status, "needs_reconnect");
    assert.match(facebook.status_reason, /session is invalid|password|access token/i);
    assert.ok(facebook.status_changed_at);

    const status = engine.publicStatus();
    assert.equal(status.connections.find((row) => row.platform === "facebook").status, "needs_reconnect");

    const health = await engine.checkAccountHealth({ profile_id: "acme" });
    assert.equal(health.connections.find((row) => row.platform === "instagram").status, "needs_reconnect");
    assert.equal(isMetaAuthFailure({ payload: { error: { code: 190, message: "invalid" } } }), true);
  } finally {
    await engine.oauth.stop();
    rmSync(home, { recursive: true, force: true });
  }
});

test("YouTube invalid_grant marks the account needs_reconnect", async () => {
  const home = tempHome();
  const fetchImpl = async (url) => {
    if (String(url).includes("oauth2.googleapis.com/token")) {
      return {
        ok: false,
        status: 400,
        headers: { get: () => "" },
        text: async () => JSON.stringify({ error: "invalid_grant", error_description: "Token has been expired or revoked." }),
      };
    }
    return { ok: false, status: 500, headers: { get: () => "" }, text: async () => "{}" };
  };
  const engine = createEngine({
    home,
    fetchImpl,
    env: { POSTPATH_NO_BROWSER: "1", GOOGLE_OAUTH_CLIENT_ID: "gid", GOOGLE_OAUTH_CLIENT_SECRET: "gsecret" },
  });
  try {
    await engine.upsertProfile({ id: "acme", name: "Acme" });
    engine.store.saveConnection(
      { profile_id: "acme", platform: "youtube", account_label: "Acme YT", channel_id: "ch1" },
      { refresh_token: "dead-refresh", access_token: "old", expires_at: "2000-01-01T00:00:00.000Z" },
    );
    const health = await engine.checkAccountHealth({ profile_id: "acme" });
    assert.equal(health.connections[0].status, "needs_reconnect");
    assert.match(health.connections[0].status_reason, /expired|revoked|invalid/i);
  } finally {
    await engine.oauth.stop();
    rmSync(home, { recursive: true, force: true });
  }
});
