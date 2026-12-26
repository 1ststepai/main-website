import assert from "node:assert/strict";
import { test } from "node:test";
import { googleLoginFetch, googleSignIn, withSelfServeDesk } from "./helpers/selfServeDesk.js";

const ORIGIN = "https://mcp.postpath.test";

test("composer CSV tab, sample download, preview API, and evergreen controls render", async () => {
  const fetchImpl = googleLoginFetch({
    extra: async (href) => {
      if (href.includes("api.resend.com")) return { ok: true, json: async () => ({ id: "msg" }) };
      throw new Error(`unexpected fetch ${href}`);
    },
  });
  await withSelfServeDesk({ port: 49621, fetchImpl }, async ({ base, runtime }) => {
    const { cookie } = await googleSignIn(base, { next: "/" });
    const engine = runtime.engineFor(runtime.tenants.tenantIdForEmail("ada@example.com"));
    await engine.upsertProfile({ id: "acme", name: "Acme Coffee" });
    const open = (path) => fetch(`${base}${path}`, { headers: { cookie, accept: "text/html" } });
    const compose = await open("/workspace/compose?brand=acme");
    const html = await compose.text();
    assert.match(html, /Save as Evergreen/);
    assert.match(html, /Evergreen Vault/);
    assert.match(html, /Bulk CSV Import/);
    const csvPage = await open("/workspace/compose?tab=csv&brand=acme");
    const csvHtml = await csvPage.text();
    assert.match(csvHtml, /Download sample CSV/);
    assert.match(csvHtml, /Import All as Review Drafts/);
    assert.match(csvHtml, /data-csv-import/);
    const sample = await fetch(`${base}/workspace/compose/sample-csv`, { headers: { cookie } });
    assert.equal(sample.status, 200);
    assert.match(await sample.text(), /brand,platform,caption/);
    const preview = await fetch(`${base}/api/compose/import-csv?preview=1`, {
      method: "POST",
      headers: { cookie, origin: ORIGIN, accept: "application/json", "content-type": "application/json" },
      body: JSON.stringify({
        preview: true,
        csv: 'brand,platform,caption\nAcme Coffee,facebook,"Saturday espresso flight is ready for the neighborhood regulars."\n',
      }),
    });
    assert.equal(preview.status, 200);
    const payload = await preview.json();
    assert.equal(payload.valid_count, 1);
    assert.ok(payload.rows[0].quality_score >= 0);
  });
});
