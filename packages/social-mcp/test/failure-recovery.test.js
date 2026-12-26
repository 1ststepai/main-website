import assert from "node:assert/strict";
import { test } from "node:test";
import { classifyPostFailure, FAILURE_CATEGORIES } from "../src/failureRecovery.js";

const TIKTOK_APP = {
  POSTPATH_TIKTOK_CLIENT_KEY: "tt-key",
  POSTPATH_TIKTOK_CLIENT_SECRET: "tt-secret",
};

function failed(fields) {
  return { id: "post_1", profile_id: "acme", status: "failed", caption: "Hello", ...fields };
}

test("every recovery category is classified", () => {
  const cases = [
    [{ platform: "tiktok", error: { code: "platform_not_live", message: "TikTok publishing isn't live yet" } }, "platform_not_live", TIKTOK_APP],
    [{ platform: "linkedin", error: { code: "linkedin_auth_failed", message: "LinkedIn needs to be connected again." } }, "auth_expired"],
    [{ platform: "facebook", error: { code: "permission_denied", message: "Permission denied" }, }, "permission_denied"],
    [{ platform: "facebook", error: { code: "validation_failed", message: "Post is too long for Facebook" } }, "too_long"],
    [{ platform: "instagram", error: { code: "invalid_media", message: "Instagram requires at least 1 image or video." } }, "missing_media"],
    [{ platform: "instagram", error: { code: "invalid_media", message: "Instagram could not use the image or video on this post." } }, "invalid_media"],
    [{ platform: "facebook", error: { code: "duplicate_post", message: "Duplicate content" } }, "duplicate_content"],
    [{ platform: "facebook", error: { code: "publish_failed", message: "Too many calls", status: 429 } }, "rate_limited"],
    [{ platform: "facebook", error: { code: "publish_failed", message: "Service unavailable", status: 503 } }, "temporary_outage"],
    [{ platform: "snapchat", error: { code: "snapchat_api_restricted", message: "Snapchat publishing requires Marketing API approval." } }, "platform_not_live"],
    [{ platform: "facebook", error: { code: "publish_failed", message: "The network said no." } }, "unknown"],
  ];
  const seen = new Set();
  for (const [post, category, env] of cases) {
    const recovery = classifyPostFailure(failed(post), { env: env || {} });
    assert.equal(recovery.category, category, `${post.platform} ${post.error.message}`);
    assert.ok(recovery.title);
    assert.ok(recovery.explanation);
    assert.ok(recovery.solution);
    seen.add(recovery.category);
  }
  for (const category of FAILURE_CATEGORIES) assert.equal(seen.has(category) || category === "platform_restricted", true, category);
});

test("TikTok not-live recovery never offers Retry", () => {
  const recovery = classifyPostFailure(
    failed({ platform: "tiktok", error: { code: "tiktok_audit_hold", message: "Direct Post audit pending" } }),
    { env: TIKTOK_APP },
  );
  assert.equal(recovery.category, "platform_not_live");
  assert.equal(recovery.title, "TikTok isn't live yet");
  assert.equal(recovery.primaryAction.id, "move_to_drafts");
  assert.equal(recovery.secondaryAction.id, "copy_text");
  assert.notEqual(recovery.primaryAction.id, "retry");
  assert.notEqual(recovery.secondaryAction?.id, "retry");
});

test("expired auth offers Reconnect and Retry", () => {
  const recovery = classifyPostFailure(failed({ platform: "linkedin", error: { code: "needs_reconnect", message: "Reconnect LinkedIn" } }));
  assert.equal(recovery.primaryAction.id, "reconnect");
  assert.match(recovery.primaryAction.label, /Reconnect LinkedIn/);
  assert.match(recovery.primaryAction.href, /\/reconnect\/linkedin/);
  assert.equal(recovery.secondaryAction.id, "retry");
});

test("rate limit and outage offer reschedule then retry", () => {
  for (const error of [
    { code: "publish_failed", message: "rate limit exceeded", status: 429 },
    { code: "publish_failed", message: "temporary outage", status: 503 },
  ]) {
    const recovery = classifyPostFailure(failed({ platform: "facebook", error }));
    assert.equal(recovery.primaryAction.id, "reschedule_hour");
    assert.equal(recovery.secondaryAction.id, "retry");
  }
});

test("too long and duplicate send the owner to the editor", () => {
  assert.equal(classifyPostFailure(failed({ platform: "facebook", error: { message: "Post is too long for Facebook" } })).primaryAction.id, "edit");
  assert.equal(classifyPostFailure(failed({ platform: "facebook", error: { code: "duplicate_post", message: "duplicate" } })).primaryAction.label, "Edit & Fix Post");
});

test("media problems open the editor on media", () => {
  const missing = classifyPostFailure(failed({ platform: "instagram", error: { message: "Instagram needs an image or video" } }));
  assert.equal(missing.category, "missing_media");
  assert.match(missing.primaryAction.href, /focus=media/);
  const invalid = classifyPostFailure(failed({ platform: "pinterest", error: { code: "invalid_media", message: "unsupported media type" } }));
  assert.equal(invalid.primaryAction.id, "add_media");
});

test("permission and restriction point at the account", () => {
  const denied = classifyPostFailure(failed({ platform: "facebook", error: { message: "permission denied", status: 403 } }));
  assert.equal(denied.category, "permission_denied");
  assert.equal(denied.primaryAction.id, "check_account");
  const restricted = classifyPostFailure(failed({ platform: "facebook", error: { message: "This account cannot post branded content" } }));
  assert.equal(restricted.category, "platform_restricted");
  assert.equal(restricted.primaryAction.id, "check_account");
});
