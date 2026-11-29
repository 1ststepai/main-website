import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

function containerWidth(viewportWidth, { wrap = 1120, gutter = 48 } = {}) {
  return Math.min(wrap, viewportWidth - gutter);
}

function containerLeft(viewportWidth, options) {
  return (viewportWidth - containerWidth(viewportWidth, options)) / 2;
}

test("the desktop hero stays on the same container as the nav at 1440, 1280, and 1024", async () => {
  const html = await source("index.html");
  const css = await source("src/home-v3.css");
  const hero = html.slice(html.indexOf('<section class="hero"'), html.indexOf("</section>", html.indexOf('<section class="hero"')));

  assert.match(hero, /class="wrap hero-grid"/);
  assert.match(css, /--wrap:\s*1120px/);
  assert.match(css, /\.wrap\{width:min\(var\(--wrap\),calc\(100% - 48px\)\);margin-inline:auto\}/);
  assert.match(css, /\.nav-in\{width:min\(var\(--wrap\),calc\(100% - 48px\)\)/);
  assert.match(css, /@media \(min-width:901px\)\{[\s\S]*?\.hero-grid\{width:min\(var\(--wrap\),calc\(100% - 48px\)\);margin-inline:auto\}/);
  assert.doesNotMatch(css, /\.hero-grid\{width:100%\}/);

  // Both the nav and the hero grid use --wrap with a 48px desktop gutter, so
  // their left edges match at these widths. At 1440 that inset is 160px.
  assert.equal(containerWidth(1440), 1120);
  assert.equal(containerLeft(1440), 160);
  assert.equal(containerLeft(1280), 80);
  assert.equal(containerLeft(1024), 24);
});
