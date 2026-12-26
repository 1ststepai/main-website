import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { clientApprovalPage, clientNotePage } from "../src/clientPage.js";
import { createDeskServer } from "../src/desk/server.js";
import { createEngine } from "../src/engine.js";
import { workspacePage, workspaceSignInPage, themeToggle } from "../src/pages.js";
import { applyThemeToHtml, normalizeTheme, themeCookieHeader, themeColorFor, themeFromRequest } from "../src/theme.js";

test("theme preference normalizes to light, dark, or system", () => {
  assert.equal(normalizeTheme("light"), "light");
  assert.equal(normalizeTheme("DARK"), "dark");
  assert.equal(normalizeTheme("system"), "system");
  assert.equal(normalizeTheme("neon"), "dark");
  assert.equal(normalizeTheme(""), "dark");
});

test("theme cookie and HTML stamping avoid a wrong first paint", () => {
  assert.match(themeCookieHeader("light"), /postpath_theme=light/);
  assert.match(themeCookieHeader("system", { secure: true }), /Secure/);
  const html = applyThemeToHtml('<!doctype html><html lang="en" data-theme="dark"><meta name="theme-color" content="#060913">', "light");
  assert.match(html, /data-theme="light"/);
  assert.match(html, /name="theme-color" content="#f8fafc"/);
  assert.equal(themeColorFor("light"), "#f8fafc");
  assert.equal(themeFromRequest({ headers: { cookie: "postpath_theme=system" } }), "system");
});

test("workspace, sign-in, and client pages expose an accessible theme toggle under CSP", () => {
  const pages = [
    workspacePage({ tab: "settings", profiles: [{ id: "acme", name: "Acme" }], userEmail: "ada@example.com", notifications: { email: "ada@example.com", prefs: { problems: true } }, theme: "light" }),
    workspaceSignInPage({ googleEnabled: true, mailEnabled: true }),
    clientApprovalPage({
      path: "/c/tok",
      formKey: "k",
      clientName: "Sam",
      brandName: "Acme",
      item: { platform: "facebook", text: "Hello", scheduled_at: "2099-01-01T12:00:00.000Z" },
      expiresAt: "2099-01-02T12:00:00.000Z",
    }),
    clientNotePage("approved", { cardPath: "/c/tok/card" }),
  ];
  for (const html of pages) {
    assert.match(html, /data-theme="(?:light|dark|system)"/);
    assert.match(html, /data-theme-set="light"/);
    assert.match(html, /data-theme-set="dark"/);
    assert.match(html, /data-theme-set="system"/);
    assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)/);
    assert.doesNotMatch(html, /\son[a-z]+=/i);
  }
  assert.match(themeToggle({ current: "light" }), /aria-pressed="true"[^>]*>[\s\S]*Light/);
});

test("desk HTML responses honor the theme cookie", async () => {
  const home = mkdtempSync(join(tmpdir(), "postpath-theme-"));
  const env = { POSTPATH_NO_BROWSER: "1", SOCIAL_MCP_DESK_PORT: "48491", SOCIAL_MCP_OAUTH_PORT: "48492" };
  const engine = createEngine({ home, env });
  const desk = createDeskServer({ engine, env, port: 48491 });
  try {
    await desk.start({ open: false });
    const res = await fetch("http://127.0.0.1:48491/workspace", { headers: { cookie: "postpath_theme=light" } });
    const html = await res.text();
    assert.equal(res.status, 200);
    assert.match(html, /data-theme="light"/);
    assert.match(html, /name="theme-color" content="#f8fafc"/);
    assert.match(html, /data-theme-set="light"/);
  } finally {
    await desk.stop?.();
    rmSync(home, { recursive: true, force: true });
  }
});
