import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { awaitsApproval } from "../src/approval.js";
import { commandCenterBody, commandCenterState } from "../src/commandCenterPage.js";
import { workspacePage } from "../src/pages.js";

const here = dirname(fileURLToPath(import.meta.url));
const css = readFileSync(join(here, "../src/desk/public/assets/workspace.css"), "utf8");
const workspaceJs = readFileSync(join(here, "../src/desk/public/workspace.js"), "utf8");
const composerJs = readFileSync(join(here, "../src/desk/public/assets/composer.js"), "utf8");

const profiles = [
  { id: "acme", name: "Acme Coffee" },
  { id: "north", name: "Northside" },
];

test("failed posts stay out of pending approvals and Approve All", () => {
  assert.equal(awaitsApproval({ status: "failed", approval: { status: "pending" } }), false);
  assert.equal(awaitsApproval({ status: "draft" }), true);

  const html = workspacePage({
    tab: "queue",
    ownerSignedIn: true,
    profiles,
    pendingItems: [
      { kind: "post", id: "draft-1", content_hash: "h1", profile_id: "acme", platform: "facebook", text: "Waiting draft", approval_url: "/approve/a", connected: true, publishing_on: true },
      { kind: "post", id: "fail-1", status: "failed", content_hash: "h2", profile_id: "acme", platform: "facebook", text: "Broken send", approval_url: "/approve/f", connected: true, publishing_on: true },
    ],
    posts: [
      { id: "draft-1", profile_id: "acme", platform: "facebook", status: "draft", caption: "Waiting draft" },
      { id: "fail-1", profile_id: "acme", platform: "facebook", status: "failed", caption: "Broken send", error: { code: "meta_auth_failed", message: "Session expired" } },
    ],
  });

  const pendingStart = html.indexOf('class="queue-board"');
  const pending = html.slice(pendingStart, html.indexOf("</section>", pendingStart));
  assert.match(pending, /Waiting draft/);
  assert.doesNotMatch(pending, /Broken send/);
  assert.match(html, /Approve all &amp; publish · <span data-approve-count>1<\/span>/);
  assert.doesNotMatch(html, /name="id_1"/);
  assert.match(html, /id="needs-attention"/);
  assert.match(html, /Needs attention/);
  assert.match(html, /Broken send/);
  assert.match(html, /Session expired|connection expired|did not publish/i);
  assert.match(html, />Retry</);
  assert.match(html, />Reconnect account</);
  assert.match(html, />Move to draft</);
  assert.ok(html.indexOf("Needs attention") < html.indexOf("Waiting draft"));
});

test("send back confirmation stays at the top with a copyable rewrite prompt", () => {
  const html = workspacePage({
    tab: "queue",
    ownerSignedIn: true,
    profiles,
    done: "sent-back",
    donePost: "p2",
    pendingItems: [],
    posts: [
      {
        id: "p2",
        profile_id: "acme",
        platform: "facebook",
        status: "draft",
        caption: "Needs work",
        approval: { status: "rejected", reason: "off_brand", feedback_note: "Make it warmer." },
      },
    ],
  });
  assert.match(html, /id="sent-back-banner"/);
  assert.match(html, /Sent back to AI/);
  assert.match(html, /Copy rewrite prompt/);
  assert.match(html, /href="#needs-revision"/);
  assert.ok(html.indexOf("sent-back-banner") < html.indexOf("needs-revision"));
});

test("mobile CSS keeps card menus, composer actions, tap targets, and the tab bar usable", () => {
  assert.match(css, /\.queue-card, \.queue-card\.reveal \{[^}]*overflow: visible;[^}]*animation: none;/);
  assert.match(css, /\.queue-more \.pop \{[\s\S]*position: fixed;[\s\S]*z-index: 60;/);
  assert.match(css, /\.queue-more \.pop a, \.queue-more \.pop button, \.pop a, \.pop button \{ min-height: 48px; \}/);
  assert.match(css, /\.compose-save \{\s*position: static;[\s\S]*border-top: 1px solid var\(--line-strong\);\s*background: var\(--surface\);/);
  assert.match(css, /body:has\(\.composer\) \.page-head p \{ display: none; \}/);
  assert.match(css, /\.composer \{ padding-bottom: calc\(1\.25rem \+ env\(safe-area-inset-bottom, 0px\)\); \}/);
  assert.match(css, /html:has\(\.compose-save\) \{ scroll-padding-bottom: calc\(var\(--tabbar-h\)/);
  assert.match(css, /html:has\(\.phone-nav\) \.wrap \{ padding-bottom: calc\(var\(--tabbar-h\) \+ env\(safe-area-inset-bottom, 0px\) \+ 56px\); \}/);
  assert.match(css, /\.phone-nav > a, \.phone-nav > \.phone-more-btn \{[\s\S]*font-size: 0\.75rem;/);
  assert.match(css, /html:has\(\.phone-brand\) \.cal-brand-pills/);
  assert.match(css, /hub-pills\[aria-label="Filter by brand"\] \{ display: none; \}/);
  assert.match(css, /\.suggest-item \.btn, \.media-tools \.btn, \.chip-pill, \.attention-actions \.btn/);
});

test("copy and mobile listeners guard missing nodes and clipboard denial", () => {
  assert.match(workspaceJs, /document\.execCommand\("copy"\)/);
  assert.match(workspaceJs, /navigator\.clipboard\?\.writeText/);
  assert.match(workspaceJs, /revealSelectablePrompt/);
  assert.doesNotMatch(workspaceJs, /Copy failed/);
  assert.match(workspaceJs, /form\.querySelector\("\[data-discard\]"\)\?\.addEventListener/);
  assert.match(workspaceJs, /panel\.querySelector\("summary"\)\?\.addEventListener/);
  assert.match(workspaceJs, /label\?\.closest\("\[data-when\]"\)/);
  assert.match(composerJs, /if \(!caption \|\| !platform \|\| !brand \|\| !dropzone \|\| !fileInput \|\| !mediaList\) return;/);
  assert.match(composerJs, /dropzone\?\.addEventListener/);
  assert.match(composerJs, /caption\?\.addEventListener/);
});

test("composer markup still exposes brand and platform pickers above the save bar", () => {
  const source = readFileSync(join(here, "../src/desk/composerPage.js"), "utf8");
  assert.match(source, /data-composer-brand/);
  assert.match(source, /data-composer-platform/);
  assert.match(source, /class="composer-actions compose-save"/);
  assert.ok(source.indexOf("data-composer-brand") < source.indexOf("compose-save"));
  assert.ok(source.indexOf("data-score-board") < source.indexOf("compose-save"));
});

test("Command Center does not say numbers are unread after published counts exist", () => {
  const brief = {
    brands: [
      {
        profile_id: "acme",
        name: "Acme Coffee",
        channels: [{ platform: "facebook", status: "connected" }],
        pending_count: 0,
        queued_count: 0,
        scheduled_week_count: 0,
        content_mix: [],
        draft_pending_count: 0,
        account_change_count: 0,
      },
    ],
    waiting_approval: 0,
    scheduled_this_week: 0,
    avg_quality_score: null,
    days: 7,
    upcoming: [],
    upcoming_total: 0,
    attention: [],
  };
  const html = commandCenterBody({
    brief,
    brands: [{ id: "acme", name: "Acme Coffee" }],
    state: commandCenterState(new URLSearchParams(), ""),
    portfolio: {
      days: 30,
      published: 2,
      measured_at: null,
      networks: [],
      brands: new Map([["acme", [{ posts: 2, platform: "facebook", connection: "connected", followers: { value: 10, note: "" }, views: { value: 40, note: "" }, likes: { value: 3, note: "" }, comments: { value: 1, note: "" }, notes: [] }]]]),
      top: [],
    },
  });
  assert.doesNotMatch(html, /Numbers have not been read yet/);
  assert.match(html, /Published counts are shown below/);
});
