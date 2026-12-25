import assert from "node:assert/strict";
import { test } from "node:test";
import { createMailer, renderEmailHtml } from "../src/mailer.js";

const hostile = `Acme on Instagram: "<script>alert(1)</script><img src=x onerror='go()'> & <a href="https://evil.test">click</a>"`;

test("email HTML escapes subject, body, and button text", () => {
  const html = renderEmailHtml({
    subject: "</title><script>s()</script>",
    text: hostile,
    cta: { label: "<b>Go</b>", url: 'https://mcp.postpath.test/owner?a="><script>u()</script>' },
  });
  assert.doesNotMatch(html, /<script|<img src=x|<a href="https:\/\/evil\.test|<b>Go/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(html, /onerror=&#39;go\(\)&#39;&gt; &amp; &lt;a href=&quot;https:\/\/evil\.test&quot;/);
  assert.match(html, /&lt;b&gt;Go&lt;\/b&gt;/);
  assert.equal(html.match(/<a /g).length, 2);
});

test("email HTML has the logo header, the button, and the settings footer", () => {
  const html = renderEmailHtml({
    subject: "Draft waiting",
    text: "One draft.\n\nPostPath by 1stStep.ai\nChoose which emails you get: https://mcp.postpath.test/?tab=settings",
    cta: { label: "Review in Approval Queue", url: "https://mcp.postpath.test/owner" },
  });
  assert.match(html, /bgcolor="#060913"/);
  assert.match(html, /<img src="https:\/\/postpath\.dev\/assets\/postpath\/postpath-mark-512\.png" width="32" height="32"/);
  assert.match(html, />PostPath<\/td>/);
  assert.match(html, /<a href="https:\/\/mcp\.postpath\.test\/owner"[^>]*>Review in Approval Queue<\/a>/);
  assert.match(html, /<a href="https:\/\/mcp\.postpath\.dev\/\?tab=settings"[^>]*>Email alert settings<\/a>/);
  assert.doesNotMatch(html, /Choose which emails you get/);
  assert.equal(html.match(/PostPath by 1stStep\.ai/g).length, 1);
});

test("email HTML drops buttons that are not absolute web links", () => {
  for (const url of ["javascript:alert(1)", "data:text/html,x", "/billing/checkout", undefined]) {
    const html = renderEmailHtml({ subject: "s", text: "t", cta: { label: "Nope", url } });
    assert.doesNotMatch(html, /Nope|javascript:|data:text/, String(url));
  }
});

test("Resend gets the unchanged plain text alongside the HTML", async () => {
  const calls = [];
  const mailer = createMailer({
    env: { POSTPATH_MAIL_LIVE: "true", RESEND_API_KEY: "test-key" },
    fetchImpl: async (_url, init) => {
      calls.push(JSON.parse(init.body));
      return { ok: true, json: async () => ({ id: "mail-1" }) };
    },
  });
  await mailer.send({ to: "owner@example.com", subject: "Hello", text: hostile });
  assert.equal(calls[0].text, hostile);
  assert.match(calls[0].html, /^<!doctype html>/);
  assert.doesNotMatch(calls[0].html, /<script/);
});
