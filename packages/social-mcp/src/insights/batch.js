// One-call batch folder scheduling. Stages local media into the PostPath media folder and
// creates drafts. Review-mode networks (the default) only ever get drafts with a proposed time.
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, lstatSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, delimiter, extname, isAbsolute, join, resolve, sep } from "node:path";
import { homedir, tmpdir } from "node:os";
import { mcpError } from "../errors.js";
import { PLATFORMS } from "../home.js";
import { networkMode } from "../autoPost.js";
import { addDays, assertTimezone, formatInZone, weekdayOf, zonedParts, zonedTimeToUtc } from "./tz.js";

export const SUPPORTED_MEDIA = {
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
};
const MAX_FILE_BYTES = 1024 * 1024 * 1024;
const MAX_FILES = 200;
const MEDIA_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,180}$/;

function isInside(candidate, root) {
  const prefix = root.endsWith(sep) ? root : root + sep;
  return candidate === root || candidate.startsWith(prefix);
}

/**
 * Folders a batch may read. Defaults to /workspace, the user's home, and the OS temp dir
 * (tests). Override with POSTPATH_BATCH_ROOTS (delimiter-separated absolute paths).
 */
export function allowedBatchRoots(env = process.env) {
  const raw = String(env.POSTPATH_BATCH_ROOTS || "").trim();
  const list = raw ? raw.split(delimiter) : ["/workspace", homedir(), tmpdir()];
  const roots = [];
  for (const item of list.map((x) => x.trim()).filter(Boolean)) {
    if (!isAbsolute(item)) continue;
    try {
      roots.push(realpathSync(resolve(item)));
    } catch {
      // A configured root that does not exist cannot contain anything.
    }
  }
  return [...new Set(roots)];
}

function resolveFolder(folderPath, mediaRoot, roots) {
  const raw = String(folderPath || "");
  if (!raw || raw.includes("\0")) throw mcpError("invalid_folder", "folder_path is required.", 400);
  if (raw.split(/[/\\]+/).includes("..")) throw mcpError("invalid_folder", "folder_path must not contain parent (..) segments.", 400);
  if (!isAbsolute(raw)) throw mcpError("invalid_folder", "folder_path must be an absolute path.", 400);
  const requested = resolve(raw);
  // Containment on the requested path first, then again on the canonical path so a
  // symlink inside an allowed root cannot point outside it.
  if (!roots.some((root) => isInside(requested, root))) {
    throw mcpError("folder_not_allowed", "folder_path must be inside an allowed folder (" + roots.join(", ") + ").", 403);
  }
  let real;
  try {
    real = realpathSync(requested);
  } catch {
    throw mcpError("folder_missing", "folder_path does not exist.", 404);
  }
  if (!roots.some((root) => isInside(real, root))) {
    throw mcpError("folder_not_allowed", "folder_path resolves outside the allowed folders.", 403);
  }
  if (!statSync(real).isDirectory()) throw mcpError("invalid_folder", "folder_path must be a folder.", 400);
  let root;
  try {
    root = realpathSync(resolve(mediaRoot));
  } catch {
    root = resolve(mediaRoot);
  }
  if (isInside(real, root)) {
    throw mcpError("invalid_folder", "folder_path must be outside the PostPath media folder.", 400);
  }
  return real;
}

/** Canonical path of one plain file directly inside folder, or null if it is unsafe. */
function containedFile(folder, name) {
  if (typeof name !== "string" || !name || name !== basename(name) || name === "." || name === ".." || name.includes("\0") || /[/\\]/.test(name)) return null;
  const candidate = join(folder, name);
  try {
    if (!lstatSync(candidate).isFile()) return null; // no symlinks, dirs, or devices
    const real = realpathSync(candidate);
    if (!isInside(real, folder) || real === folder) return null;
    return real;
  } catch {
    return null;
  }
}

function readSidecar(folder, base) {
  const jsonPath = join(folder, base + ".json");
  const txtPath = join(folder, base + ".txt");
  try {
    const jsonReal = containedFile(folder, base + ".json");
    if (jsonReal) {
      const data = JSON.parse(readFileSync(jsonReal, "utf8"));
      if (data && typeof data === "object") return { kind: "json", data };
    }
  } catch {
    return { kind: "json", error: "Sidecar " + base + ".json is not valid JSON." };
  }
  const txtReal = containedFile(folder, base + ".txt");
  if (txtReal) {
    return { kind: "txt", data: { caption: readFileSync(txtReal, "utf8").trim() } };
  }
  return null;
}

function containedDest(mediaRoot, mediaName) {
  if (mediaName !== basename(mediaName) || !MEDIA_NAME.test(mediaName)) throw mcpError("invalid_media", "Could not build a safe media name.");
  const root = resolve(mediaRoot);
  const dest = resolve(root, mediaName);
  if (!isInside(dest, root) || dest === root) throw mcpError("invalid_media", "Media destination escaped the PostPath media folder.");
  return dest;
}

function hashFile(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function cleanTags(value) {
  const list = Array.isArray(value) ? value : typeof value === "string" ? value.split(/[\s,]+/) : [];
  return list.map((t) => String(t).trim()).filter(Boolean).map((t) => (t.startsWith("#") ? t : "#" + t)).slice(0, 30);
}

function applyTemplate(template, vars) {
  return String(template).replace(/\{(title|caption|filename|basename|index)\}/g, (_, key) => String(vars[key] ?? ""));
}

/** Compute posting slots. Returns [{ iso, local, source }]. */
export function computeSlots({ count, startDate, postsPerDay, timezone, bestTimes, now }) {
  const perDay = Math.max(1, Math.min(10, Number(postsPerDay) || 1));
  let start;
  if (startDate) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(startDate).trim());
    if (!m) throw mcpError("invalid_date", "start_date must be YYYY-MM-DD.", 400);
    start = { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) };
  } else {
    start = addDays(zonedParts(now, timezone), 1);
  }
  const windows = Array.isArray(bestTimes?.windows) ? bestTimes.windows : [];
  const source = bestTimes?.source || "fallback";
  const slots = [];
  let day = start;
  let guard = 0;
  while (slots.length < count && guard < 400) {
    guard += 1;
    const wd = weekdayOf(day);
    let hours;
    if (windows.length) {
      const todays = windows.filter((w) => w.weekday === wd).map((w) => w.hour);
      const ranked = windows.map((w) => w.hour);
      hours = [...new Set([...todays, ...ranked])].slice(0, perDay).sort((a, b) => a - b);
    } else {
      hours = Array.from({ length: perDay }, (_, i) => 9 + i * 3).filter((h) => h <= 21);
    }
    for (const hour of hours) {
      if (slots.length >= count) break;
      const ms = zonedTimeToUtc({ ...day, hour, minute: 0 }, timezone);
      if (ms <= now) continue;
      slots.push({ iso: new Date(ms).toISOString(), local: formatInZone(ms, timezone), source });
    }
    day = addDays(day, 1);
  }
  return slots;
}

export function createBatchScheduler({ store, engine, insights, now = () => Date.now(), env = process.env }) {
  const mediaRoot = store.homePaths.mediaDir;

  function ledger() {
    const section = store.readSection("batchLedger");
    return section.files && typeof section.files === "object" ? section.files : {};
  }

  function recordLedger(key, entry) {
    store.updateSection("batchLedger", (data) => {
      data.files = data.files && typeof data.files === "object" ? data.files : {};
      data.files[key] = entry;
      return true;
    });
  }

  async function batchScheduleFolder(input = {}) {
    const profile = store.getProfile(String(input.profile_id || ""));
    if (!profile) throw mcpError("unknown_profile", "Unknown profile. Call upsert_profile first.", 404);
    const folder = resolveFolder(input.folder_path, mediaRoot, allowedBatchRoots(env));
    const timezone = assertTimezone(input.timezone);
    const dryRun = input.dry_run === true;
    const force = input.force === true;
    const useBestTimes = input.use_best_times !== false;
    const postsPerDay = input.posts_per_day === undefined ? 1 : Number(input.posts_per_day);
    if (!Number.isInteger(postsPerDay) || postsPerDay < 1 || postsPerDay > 10) {
      throw mcpError("invalid_request", "posts_per_day must be a whole number from 1 to 10.", 400);
    }

    let platforms = Array.isArray(input.platforms) && input.platforms.length ? input.platforms.map((p) => String(p).toLowerCase()) : null;
    if (!platforms) {
      const presets = profile.presets?.platforms;
      platforms = Array.isArray(presets) && presets.length ? [...presets] : ["youtube", "facebook", "instagram"];
    }
    platforms = [...new Set(platforms)];
    const bad = platforms.filter((p) => !PLATFORMS.includes(p));
    if (bad.length) throw mcpError("invalid_platform", "Unknown network: " + bad.join(", ") + ".", 400);
    const connected = new Set(store.listConnections(profile.id).map((c) => c.platform));

    const entries = readdirSync(folder, { withFileTypes: true })
      .filter((d) => d.isFile() && SUPPORTED_MEDIA[extname(d.name).toLowerCase()] && !d.name.startsWith("."))
      .map((d) => d.name)
      .filter((name) => containedFile(folder, name) !== null)
      .sort((a, b) => a.localeCompare(b, "en"));
    if (entries.length > MAX_FILES) throw mcpError("too_many_files", "A batch can hold at most " + MAX_FILES + " media files.", 400);

    const known = ledger();
    const skipped = [];
    const errored = [];
    const candidates = [];
    const seenInRun = new Set();
    for (const name of entries) {
      const path = containedFile(folder, name);
      if (!path) {
        errored.push({ file: name, reason: "file is not a plain file inside the folder" });
        continue;
      }
      const st = statSync(path);
      if (st.size < 1) {
        errored.push({ file: name, reason: "empty file" });
        continue;
      }
      if (st.size > MAX_FILE_BYTES) {
        errored.push({ file: name, reason: "file is larger than 1 GB" });
        continue;
      }
      const base = basename(name, extname(name));
      const sidecar = readSidecar(folder, base);
      if (sidecar?.error) {
        errored.push({ file: name, reason: sidecar.error });
        continue;
      }
      const hash = hashFile(path);
      const key = profile.id + "|" + path + "|" + hash;
      const pathKey = profile.id + "|" + path;
      const previous = known[key] || Object.entries(known).find(([k]) => k.startsWith(pathKey + "|"))?.[1];
      if (!force && (previous || seenInRun.has(hash))) {
        skipped.push({
          file: name,
          reason: seenInRun.has(hash) ? "duplicate of another file in this folder" : "already staged" + (previous?.draft_ids?.length ? " as " + previous.draft_ids.join(", ") : ""),
          draft_ids: previous?.draft_ids || [],
        });
        continue;
      }
      seenInRun.add(hash);
      candidates.push({ name, path, base, size: st.size, mtime_ms: Math.round(st.mtimeMs), hash, key, sidecar });
    }

    // Slots
    let bestTimes = null;
    if (useBestTimes) {
      const primary = platforms.find((p) => connected.has(p)) || platforms[0];
      bestTimes = await insights.getBestTime({ profile_id: profile.id, platform: primary, timezone });
    }
    const slots = computeSlots({ count: candidates.length, startDate: input.start_date, postsPerDay, timezone, bestTimes, now: now() });

    const globalTags = cleanTags(input.hashtags);
    const modes = Object.fromEntries(platforms.map((p) => [p, networkMode(store, profile.id, p)]));
    const staged = [];

    for (let i = 0; i < candidates.length; i += 1) {
      const item = candidates[i];
      const slot = slots[i] || null;
      const meta = item.sidecar?.data || {};
      let itemPlatforms = platforms;
      if (Array.isArray(meta.platforms) && meta.platforms.length) {
        const wanted = meta.platforms.map((p) => String(p).toLowerCase());
        const unknown = wanted.filter((p) => !platforms.includes(p));
        if (unknown.length) {
          errored.push({ file: item.name, reason: "sidecar asks for networks outside this batch: " + unknown.join(", ") });
          continue;
        }
        itemPlatforms = [...new Set(wanted)];
      }
      const title = String(meta.title || item.base.replace(/[_-]+/g, " ")).slice(0, 100);
      let caption = String(meta.caption || meta.description || "");
      if (input.caption_template) {
        caption = applyTemplate(input.caption_template, { title, caption, filename: item.name, basename: item.base, index: i + 1 });
      } else if (!caption) {
        caption = title;
      }
      const tags = [...new Set([...cleanTags(meta.hashtags || meta.tags), ...globalTags])].slice(0, 30);
      const ext = extname(item.name).toLowerCase();
      const plan = {
        file: item.name,
        sidecar: item.sidecar?.kind || null,
        platforms: itemPlatforms,
        title,
        caption: caption.slice(0, 2200),
        hashtags: tags,
        proposed_time: slot?.iso || null,
        proposed_time_local: slot?.local || null,
        time_source: slot?.source || null,
      };
      if (dryRun) {
        staged.push({ ...plan, dry_run: true, networks: itemPlatforms.map((p) => ({ platform: p, mode: modes[p], connected: connected.has(p) })) });
        continue;
      }
      try {
        // Stage into the media folder under a content-addressed, safe name.
        const safeBase = item.base.replace(/[^A-Za-z0-9._-]/g, "").replace(/^\.+/, "").slice(0, 60) || "clip";
        const mediaName = "batch-" + item.hash.slice(0, 12) + "-" + safeBase + ext;
        if (!MEDIA_NAME.test(mediaName)) throw mcpError("invalid_media", "Could not build a safe media name.");
        const dest = containedDest(mediaRoot, mediaName);
        if (!existsSync(dest)) copyFileSync(item.path, dest);

        const draftInput = {
          profile_id: profile.id,
          title,
          caption: plan.caption,
          description: String(meta.description || plan.caption).slice(0, 5000),
          tags,
          media_path: mediaName,
          media_content_type: SUPPORTED_MEDIA[ext],
          source: "mcp",
          drafted_by: input.drafted_by,
        };
        if (itemPlatforms.length === 1) draftInput.platform = itemPlatforms[0];
        else draftInput.platforms = itemPlatforms;
        const created = await engine.createDraft(draftInput);
        const posts = created.posts && created.posts.length ? created.posts : [created.post].filter(Boolean);
        const networks = [];
        const draftIds = [];
        for (const post of posts) {
          const mode = networkMode(store, profile.id, post.platform);
          const stamp = new Date(now()).toISOString();
          const fresh = store.getPost(post.id);
          fresh.proposed_time = slot?.iso || null;
          fresh.proposed_time_local = slot?.local || null;
          fresh.batch = { folder, file: item.name, sha256: item.hash, staged_at: stamp };
          fresh.updated_at = stamp;
          let outcome = "approval_queue";
          // Only where the owner turned auto-post on for this brand + network does the item become a
          // scheduled post. Everything else stays a draft in the approval queue with a proposed time.
          const clash =
            slot &&
            store
              .listPosts({ profileId: profile.id, status: "scheduled" })
              .some((row) => row.id !== fresh.id && row.platform === fresh.platform && row.scheduled_at === slot.iso);
          if (mode === "auto" && slot && !clash && !engine.pilotOn?.()) {
            fresh.status = "scheduled";
            fresh.scheduled_at = slot.iso;
            outcome = "scheduled_auto_post";
          }
          store.savePost(fresh);
          draftIds.push(post.id);
          networks.push({ platform: post.platform, post_id: post.id, mode, outcome, status: fresh.status });
        }
        if (created.bundle?.id) {
          const bundle = store.getBundle(created.bundle.id);
          if (bundle) {
            bundle.proposed_time = slot?.iso || null;
            bundle.proposed_time_local = slot?.local || null;
            store.saveBundle(bundle);
          }
        }
        recordLedger(item.key, { profile_id: profile.id, path: item.path, sha256: item.hash, size: item.size, mtime_ms: item.mtime_ms, draft_ids: draftIds, staged_at: new Date(now()).toISOString() });
        staged.push({ ...plan, media_path: mediaName, bundle_id: created.bundle?.id || null, draft_ids: draftIds, networks });
      } catch (error) {
        errored.push({ file: item.name, reason: String(error?.message || "staging failed").slice(0, 300) });
      }
    }

    const queued = staged.flatMap((s) => s.networks || []).filter((n) => n.outcome === "approval_queue").length;
    const scheduled = staged.flatMap((s) => s.networks || []).filter((n) => n.outcome === "scheduled_auto_post").length;
    return {
      profile_id: profile.id,
      folder_path: folder,
      timezone,
      dry_run: dryRun,
      platforms,
      posting_modes: modes,
      files_found: entries.length,
      counts: { staged: staged.length, skipped: skipped.length, errored: errored.length, in_approval_queue: queued, scheduled_auto_post: scheduled },
      time_source: useBestTimes ? bestTimes?.source || "fallback" : "even_spread",
      best_time_note: bestTimes?.note || null,
      staged,
      skipped,
      errored,
      message: dryRun
        ? "Dry run: nothing was staged or saved."
        : scheduled
          ? "Items for review-mode networks are drafts in the approval queue with a proposed time. Items for auto-post networks were scheduled."
          : "All items are drafts in the approval queue with a proposed time. Nothing is published until the owner approves it on the PostPath desk.",
    };
  }

  return { batchScheduleFolder };
}
