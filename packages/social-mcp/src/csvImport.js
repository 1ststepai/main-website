/**
 * Zero-AI bulk CSV parser and preview for PostPath drafts.
 * Quoted commas and newlines stay inside their cells.
 */
import { livePlatforms } from "./livePlatforms.js";
import { getPlatformPublishStatus } from "./platformReadiness.js";
import { DEFAULT_TIMEZONE, nextBestSlotIso, postFormat, scoreDraft } from "./qualityScorer.js";
import { spaceScheduledAt } from "./scheduleGuard.js";

export const CSV_COLUMNS = ["brand", "profile_id", "platform", "caption", "title", "description", "tags", "media_url", "scheduled_at", "evergreen"];

export const SAMPLE_CSV = `brand,platform,caption,title,description,tags,media_url,scheduled_at,evergreen
Acme Coffee,facebook,"Saturday espresso flight is ready for the neighborhood regulars.","",,"coffee,espresso",, ,true
Acme Coffee,instagram,"New seasonal latte, poured slow. Save this for your next visit. #coffee #latte #local","",,"coffee,latte",https://example.com/latte.jpg,,true
`;

function pushCsvRow(rows, row) {
  if (row.some((value) => String(value).trim())) rows.push(row);
}

function consumeQuoted(source, index, cell) {
  const ch = source[index];
  if (ch !== '"') return { cell: cell + ch, index, quoted: true };
  if (source[index + 1] === '"') return { cell: `${cell}"`, index: index + 1, quoted: true };
  return { cell, index, quoted: false };
}

function csvRows(source) {
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (quoted) {
      const next = consumeQuoted(source, i, cell);
      cell = next.cell;
      i = next.index;
      quoted = next.quoted;
      continue;
    }
    if (ch === '"') {
      quoted = true;
      continue;
    }
    if (ch === ",") {
      row.push(cell);
      cell = "";
      continue;
    }
    if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && source[i + 1] === "\n") i += 1;
      row.push(cell);
      pushCsvRow(rows, row);
      row = [];
      cell = "";
      continue;
    }
    cell += ch;
  }
  row.push(cell);
  pushCsvRow(rows, row);
  return rows;
}

export function parseCsv(text) {
  const rows = csvRows(String(text || "").replace(/^\uFEFF/, ""));
  if (!rows.length) return { headers: [], records: [] };
  const reserved = new Set(["_row", "row", "__proto__", "constructor", "prototype"]);
  const headers = rows[0].map((header) => String(header || "").trim().toLowerCase().replace(/\s+/g, "_"));
  const records = rows.slice(1).map((values, index) => {
    const record = {};
    headers.forEach((header, col) => {
      if (!header || reserved.has(header)) return;
      record[header] = values[col] == null ? "" : String(values[col]);
    });
    record._row = index + 2;
    return record;
  });
  return { headers, records };
}

export function parseTags(value) {
  return String(value || "")
    .split(/[,;]/)
    .map((tag) => tag.trim().replace(/^#/, ""))
    .filter(Boolean)
    .slice(0, 30);
}

function truthy(value) {
  return ["1", "true", "yes", "y", "on"].includes(String(value || "").trim().toLowerCase());
}

function matchBrand(profiles, record) {
  const asked = String(record.profile_id || record.brand || "").trim();
  if (!asked) return null;
  const folded = asked.toLowerCase();
  return (
    profiles.find((profile) => profile.id === asked) ||
    profiles.find((profile) => String(profile.name || "").toLowerCase() === folded) ||
    profiles.find((profile) => profile.id === folded) ||
    null
  );
}

function mediaWarning(platform, mediaUrl) {
  if (platform === "instagram" && !mediaUrl) return "Instagram needs an image or video. This row can still save as a Review draft, but it cannot publish until media is attached.";
  if ((platform === "youtube" || platform === "tiktok") && !mediaUrl) return `${platform === "youtube" ? "YouTube" : "TikTok"} needs a video file before this can publish.`;
  if (platform === "pinterest" && !mediaUrl) return "Pinterest needs an image before this can publish.";
  return "";
}

export function previewCsvImport(engine, csvText, { env = process.env, now = Date.now() } = {}) {
  const { headers, records } = parseCsv(csvText);
  const missing = ["platform", "caption"].filter((name) => !headers.includes(name) && !(name === "caption" && headers.includes("description")));
  if (!headers.includes("brand") && !headers.includes("profile_id")) missing.unshift("brand");
  const profiles = engine.store.listProfiles();
  const platforms = livePlatforms(env);
  const occupied = engine.store.listPosts().map((post) => ({ ...post }));
  const rows = records.map((record) => {
    const warnings = [];
    const errors = [];
    if (missing.length) errors.push(`Missing column${missing.length === 1 ? "" : "s"}: ${missing.join(", ")}.`);
    const profile = matchBrand(profiles, record);
    if (!profile) errors.push("No matching brand. Use the brand name or profile_id.");
    const platform = String(record.platform || "").trim().toLowerCase();
    if (!platform) errors.push("Platform is required.");
    else if (!platforms.includes(platform)) errors.push(`PostPath cannot draft for ${platform} on this workspace.`);
    else {
      const ready = getPlatformPublishStatus(platform, { env });
      if (!ready.live) errors.push(ready.reason);
    }
    const caption = String(record.caption || record.description || "").trim();
    const title = String(record.title || "").trim();
    const description = String(record.description || (platform === "youtube" || platform === "pinterest" ? caption : "")).trim();
    if (!caption && !title) errors.push("Caption or title is required.");
    const mediaUrl = String(record.media_url || "").trim();
    const warning = mediaWarning(platform, mediaUrl);
    if (warning) warnings.push(warning);
    if (platform === "youtube") warnings.push("YouTube Evergreen and CSV rows stay Review drafts. Auto-post never schedules YouTube.");
    let scheduledAt = String(record.scheduled_at || "").trim();
    if (scheduledAt && Number.isNaN(Date.parse(scheduledAt))) {
      errors.push("scheduled_at must be an ISO timestamp.");
      scheduledAt = "";
    }
    if (!scheduledAt && profile && platform && platforms.includes(platform)) {
      scheduledAt = nextBestSlotIso({
        platform,
        format: postFormat({ platform, media_url: mediaUrl }),
        now,
        timeZone: profile.timezone || DEFAULT_TIMEZONE,
      });
    }
    if (scheduledAt && profile && platform) {
      const spaced = spaceScheduledAt({
        posts: occupied,
        profile,
        platform,
        format: postFormat({ platform, media_url: mediaUrl }),
        scheduledAt,
        now,
      });
      if (spaced.schedule_adjusted) warnings.push(spaced.schedule_adjusted.reason);
      scheduledAt = spaced.scheduled_at;
    }
    const draft = {
      profile_id: profile?.id || "",
      platform,
      caption,
      title,
      description,
      tags: parseTags(record.tags),
      media_url: mediaUrl || null,
      scheduled_at: scheduledAt || null,
    };
    const score = profile && platform && platforms.includes(platform)
      ? scoreDraft(draft, {
          brand: profile,
          memory: engine.store.brandMemory.view(profile),
          now,
        })
      : { total: 0, bracket: "red" };
    if (profile && scheduledAt) {
      occupied.push({
        id: `csv-${record._row}`,
        profile_id: profile.id,
        platform,
        status: "draft",
        scheduled_at: scheduledAt,
      });
    }
    const valid = errors.length === 0;
    const preview = {
      row: record._row,
      brand: profile?.name || record.brand || record.profile_id || "",
      profile_id: profile?.id || "",
      platform,
      caption,
      title,
      description,
      tags: draft.tags,
      media_url: mediaUrl,
      scheduled_at: scheduledAt || null,
      evergreen: truthy(record.evergreen),
      quality_score: score.total,
      bracket: score.bracket,
      warnings,
      errors,
      valid,
    };
    return preview;
  });
  return {
    headers,
    missing_columns: missing,
    rows,
    valid_count: rows.filter((row) => row.valid).length,
    invalid_count: rows.filter((row) => !row.valid).length,
  };
}

export async function importCsvAsReviewDrafts(engine, csvText, { env = process.env } = {}) {
  const preview = previewCsvImport(engine, csvText, { env, now: engine.now() });
  const imported = [];
  const skipped = [];
  for (const row of preview.rows) {
    if (!row.valid) {
      skipped.push({ row: row.row, errors: row.errors });
      continue;
    }
    let created;
    try {
      created = await engine.createDraft({
        profile_id: row.profile_id,
        platform: row.platform,
        caption: row.caption,
        title: row.title,
        description: row.description,
        tags: row.tags,
        media_url: row.media_url || undefined,
        scheduled_at: row.scheduled_at || undefined,
        allow_duplicate: true,
        drafted_by: { source: "csv", client: "CSV import" },
        idempotency_key: `csv:${row.profile_id}:${row.platform}:${row.row}:${row.caption.slice(0, 40)}`,
      });
    } catch (error) {
      skipped.push({ row: row.row, errors: [error.message] });
      continue;
    }
    if (row.evergreen) {
      await engine.saveEvergreen({
        post_id: created.post.id,
        profile_id: row.profile_id,
        platform: row.platform,
        caption: created.post.caption,
        title: created.post.title,
        description: created.post.description,
        tags: created.post.tags,
        media: created.post.media,
        media_url: created.post.media_url,
      });
    }
    imported.push({
      row: row.row,
      post_id: created.post.id,
      status: created.post.status,
      scheduled_at: created.post.scheduled_at,
      evergreen: row.evergreen,
      quality_score: created.post.quality_score?.total ?? row.quality_score,
    });
  }
  return {
    imported,
    skipped,
    imported_count: imported.length,
    skipped_count: skipped.length,
    review_only: true,
    published: 0,
  };
}
