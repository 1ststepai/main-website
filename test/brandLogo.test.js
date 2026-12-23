import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  LOGO_SRC,
  LOGO_SRC_2X,
  LOGO_WIDTH,
  LOGO_HEIGHT,
  expandLogoMarks,
  logoImg,
} from "../src/brand/logo.js";

const root = new URL("../", import.meta.url);
const source = (path) => readFile(new URL(path, root), "utf8");

test("the nav logo lives in one module and expands to a crisp 2x mark", () => {
  assert.equal(LOGO_SRC, "/assets/firststep-logo.webp");
  assert.equal(LOGO_SRC_2X, "/assets/firststep-logo@2x.webp");
  const mark = logoImg();
  assert.match(mark, /src="\/assets\/firststep-logo\.webp"/);
  assert.match(mark, /srcset="\/assets\/firststep-logo\.webp 1x, \/assets\/firststep-logo@2x\.webp 2x"/);
  assert.match(mark, new RegExp(`width="${LOGO_WIDTH}"`));
  assert.match(mark, new RegExp(`height="${LOGO_HEIGHT}"`));
  const fromPng = expandLogoMarks('<img src="/assets/firststep-logo-transparent-cleaned.png" width="1147" height="946" alt="" decoding="async" />');
  assert.match(fromPng, /src="\/assets\/firststep-logo\.webp"/);
  assert.match(fromPng, /srcset="\/assets\/firststep-logo\.webp 1x, \/assets\/firststep-logo@2x\.webp 2x"/);
  assert.match(fromPng, /width="1147"/);
  assert.match(fromPng, /height="946"/);
  assert.doesNotMatch(fromPng, /\/\s*\/>/);
  const compact = expandLogoMarks('<img src="/assets/firststep-logo-transparent-cleaned.png" alt="" width="72" height="60">');
  assert.match(compact, /width="72"/);
  assert.match(compact, /height="60"/);
  const branded = expandLogoMarks('<img class="aivc-brand-mark" src="/assets/firststep-logo-transparent-cleaned.png" alt="1stStep.ai" />');
  assert.match(branded, /class="aivc-brand-mark"/);
  assert.match(branded, /alt="1stStep.ai"/);
});

test("public pages keep one canonical logo path and the plugin is wired once", async () => {
  const skip = new Set([".git", "node_modules", "dist"]);
  const files = [];
  async function walk(dir) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (skip.has(entry.name)) continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) await walk(path);
      else if (extname(entry.name) === ".html") files.push(path);
    }
  }
  await walk(fileURLToPath(root));
  let pngHits = 0;
  for (const file of files) {
    const html = await readFile(file, "utf8");
    assert.equal((html.match(/src="\/assets\/firststep-logo\.webp"/g) || []).length, 0, file);
    pngHits += (html.match(/src="\/assets\/firststep-logo-transparent-cleaned\.png"/g) || []).length;
  }
  assert.ok(pngHits >= 30, `expected canonical logo marks across pages, found ${pngHits}`);
  const moduleSource = await source("src/brand/logo.js");
  assert.equal((moduleSource.match(/\/assets\/firststep-logo\.webp/g) || []).length, 1);
  assert.match(await source("vite.config.js"), /firststepLogoPlugin/);
});
