// Explicit disposable desktop fixture. No real home, credentials, OAuth or network publishing.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createEngine } from "../../src/engine.js";
import { createDeskServer } from "../../src/desk/server.js";

export async function startSchedulePreview() {
  const home = mkdtempSync(join(tmpdir(), "postpath-calendar-preview-"));
  const env = { CURSOR_MCP_CONFIG: join(home, "fixture-mcp.json"), POSTPATH_NO_BROWSER: "1", SOCIAL_MCP_DESK_PORT: "48461", SOCIAL_MCP_OAUTH_PORT: "48462", POSTPATH_BRAND_DASHBOARD_URL: "http://127.0.0.1:48530/" };
  const engine = createEngine({ home, env, fetchImpl: async () => { throw new Error("Network disabled in calendar fixture"); } });
  for (const [id, name, account] of [["alpha", "Alpha Studio", "alpha-page"], ["beta", "Beta Books", "beta-page"]]) {
    await engine.upsertProfile({ id, name });
    engine.store.saveConnection({ profile_id: id, platform: "facebook", account_label: `${name} Page`, page_id: account }, {});
  }
  engine.store.saveConnection({ profile_id: "alpha", platform: "instagram", account_label: "@alpha-studio", instagram_id: "alpha-ig" }, {});
  const date = new Date(); date.setHours(18, 30, 0, 0); if (+date <= Date.now()) date.setDate(date.getDate() + 1);
  for (const [brand, platform, title] of [["alpha", "facebook", "Behind the scenes: studio tour"], ["beta", "facebook", "Summer reading list"], ["alpha", "instagram", "A new chapter starts here"]]) {
    const { post } = await engine.createDraft({ profile_id: brand, platform, title, caption: `${title}\nFixture content only. Nothing will publish.` });
    await engine.schedulePost({ post_id: post.id, scheduled_at: date.toISOString() });
  }
  const review = await engine.createDraft({ profile_id: "beta", platform: "youtube", title: "Private clip needs a channel connection" });
  const failed = await engine.createDraft({ profile_id: "alpha", platform: "facebook", title: "Owner delivery check" });
  engine.store.savePost({ ...failed.post, status: "failed", delivery_uncertain: true, error: { code: "fixture_response_lost", message: "Fixture failure only. Check platform before retry." } });
  void review;
  const desk = createDeskServer({ engine, env, port: 48461 });
  await desk.start({ open: false }); desk.stopDueLoop();
  console.log("Disposable fixture: http://127.0.0.1:48461/ (due loop and network publishing disabled)");
  async function stop() { await desk.stop(); rmSync(home, { recursive: true, force: true }); }
  return { engine, desk, stop };
}

// A helper is imported by node --test discovery, so only start with this explicit flag.
if (process.argv.includes("--preview-calendar")) {
  const preview = await startSchedulePreview();
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, async () => { await preview.stop(); process.exit(0); });
}
