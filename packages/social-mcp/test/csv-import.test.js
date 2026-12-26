import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parseCsv, previewCsvImport } from "../src/csvImport.js";
import { createEngine } from "../src/engine.js";
import { minGapHours } from "../src/scheduleGuard.js";

const NOW = Date.parse("2026-12-23T15:00:00.000Z");

async function withEngine(fn) {
  const home = mkdtempSync(join(tmpdir(), "postpath-csv-"));
  const engine = createEngine({ home, env: { POSTPATH_NO_BROWSER: "1" }, now: () => NOW });
  try {
    await engine.upsertProfile({ id: "acme", name: "Acme Coffee", timezone: "America/New_York" });
    await fn(engine);
  } finally {
    await engine.oauth.stop();
    rmSync(home, { recursive: true, force: true });
  }
}

test("CSV parser keeps quoted commas and newlines", () => {
  const parsed = parseCsv('brand,platform,caption\nAcme Coffee,facebook,"Hello, regulars.\nSee you Saturday."\n');
  assert.equal(parsed.records.length, 1);
  assert.equal(parsed.records[0].caption, "Hello, regulars.\nSee you Saturday.");
});

test("missing columns and unknown brands are reported in preview", async () => {
  await withEngine(async (engine) => {
    const preview = previewCsvImport(engine, "platform,caption\nfacebook,Hello there friends of the shop.\n", { now: NOW });
    assert.ok(preview.missing_columns.includes("brand"));
    assert.equal(preview.rows[0].valid, false);
    const unknown = engine.previewCsvImport("brand,platform,caption\nNope,facebook,Hello there friends of the shop.\n");
    assert.match(unknown.rows[0].errors.join(" "), /matching brand/i);
  });
});

test("blank scheduled_at snaps into spaced peak windows and scores the row", async () => {
  await withEngine(async (engine) => {
    const csv = `brand,platform,caption,scheduled_at,evergreen
Acme Coffee,facebook,"Morning espresso is ready for the first wave of regulars today.",,true
Acme Coffee,facebook,"Afternoon pastry case is stocked for the second wave of regulars today.",,false
`;
    const preview = engine.previewCsvImport(csv);
    assert.equal(preview.valid_count, 2);
    assert.ok(preview.rows[0].scheduled_at);
    assert.ok(preview.rows[0].quality_score >= 0);
    const gap = Math.abs(Date.parse(preview.rows[1].scheduled_at) - Date.parse(preview.rows[0].scheduled_at)) / 36e5;
    assert.ok(gap >= minGapHours("facebook"), `gap was ${gap}`);
    const imported = await engine.importCsv(csv);
    assert.equal(imported.imported_count, 2);
    assert.equal(imported.published, 0);
    assert.equal(imported.review_only, true);
    for (const row of imported.imported) {
      assert.equal(engine.store.getPost(row.post_id).status, "draft");
    }
    assert.equal(engine.listEvergreen({ profile_id: "acme" }).items.length, 1);
  });
});

test("Instagram rows without media preview a warning", async () => {
  await withEngine(async (engine) => {
    const preview = engine.previewCsvImport("brand,platform,caption\nAcme Coffee,instagram,New seasonal latte poured slow for the morning rush.\n");
    assert.match(preview.rows[0].warnings.join(" "), /Instagram needs an image/i);
  });
});
