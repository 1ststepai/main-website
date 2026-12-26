/**
 * PostPath Live Studio: browser ingest, FFmpeg multistream relay, encrypted RTMP destinations,
 * overlays, named presets, unified chat, and post-stream review drafts.
 *
 * Stream keys stay encrypted at rest. Public rows only ever show the last four characters.
 */
import { spawn } from "node:child_process";
import { accessSync, constants, existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { decryptJson, encryptJson } from "./crypto.js";
import { mcpError } from "./errors.js";
import { livePlatforms } from "./livePlatforms.js";
import { platformIsLive } from "./platformReadiness.js";
import { sniffMediaMime, storedMediaName } from "./mediaAssets.js";
import { scoreDraft } from "./qualityScorer.js";

export const LIVE_PLATFORMS_RTMP = Object.freeze(["youtube", "facebook", "linkedin", "custom_rtmp"]);
export const LIVE_STUDIO_COMING_SOON = "Live Studio is coming soon.";

/** Live Studio stays off unless POSTPATH_LIVE_STUDIO_ENABLED is explicitly "true" or "1". */
export function liveStudioEnabled(env = process.env) {
  const raw = String(env?.POSTPATH_LIVE_STUDIO_ENABLED || "").trim().toLowerCase();
  return raw === "true" || raw === "1";
}

export function isRemovedLivePlatform(platform) {
  return String(platform || "").trim().toLowerCase() === "x";
}
export const LIVE_OVERLAY_KINDS = Object.freeze(["lower_third", "ticker", "banner", "slate"]);
export const LIVE_LAYOUTS = Object.freeze(["screen", "pip", "side", "webcam", "slate"]);
export const LIVE_PIP_CORNERS = Object.freeze(["br", "bl", "tr", "tl"]);
export const SWING_TRADE_PROS_BRAND = "swing-trade-pros";
export const SWING_TRADE_PROS_PRESET_NAME = "Sunday Swing Trade Pros — Bitcoin Live";
export const FFMPEG_MISSING_MESSAGE =
  "FFmpeg is not installed on this PostPath server. Install the ffmpeg package, then start the broadcast again. Local studio preview and recording still work in the browser.";
export const YOUTUBE_LIVE_HUMAN_COPY =
  "YouTube Live starts only when a signed-in person clicks Go Live in Live Studio after reviewing the broadcast.";
export const YOUTUBE_CLIP_REVIEW_COPY = "YouTube clips from Live Studio wait in the Approval Queue until a person approves them.";

export function isYoutubeLivePlatform(platform) {
  return String(platform || "").trim().toLowerCase() === "youtube";
}

export function withoutYoutubeLiveRows(rows = []) {
  return (Array.isArray(rows) ? rows : []).filter((row) => !isYoutubeLivePlatform(row?.platform) && !isRemovedLivePlatform(row?.platform));
}

export function mcpSafeLiveBroadcast(broadcast) {
  if (!broadcast) return null;
  const destinations = withoutYoutubeLiveRows(broadcast.destinations);
  const health = broadcast.health
    ? {
        ...broadcast.health,
        destinations: withoutYoutubeLiveRows(broadcast.health.destinations),
        active_destinations: withoutYoutubeLiveRows(broadcast.health.destinations).filter((row) => row.status === "connected").length,
      }
    : broadcast.health;
  if (health) {
    delete health.youtube_live_chat_id;
    delete health.youtube_broadcast_id;
  }
  return { ...broadcast, destinations, health };
}

const STREAM_KEY_PURPOSE = "live:stream-key";
const RTMP_URL_RE = /^rtmps?:\/\/[A-Za-z0-9.-]+(?::\d{1,5})?(?:\/[A-Za-z0-9._~:/?#[\]@!$&'()*+,;=%-]*)?$/;
const STREAM_KEY_RE = /^[A-Za-z0-9._~:/?#@!$&'()*+,;=%-]{4,512}$/;
const INJECT_RE = /[\s\\'"|;<>`$]|&&|\|\||\$\(|\n|\r/;
const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
const DEFAULT_ACCENT = "#34d399";
const SWING_ACCENT = "#10b981";

export function createLiveStudioTables(sqlite) {
  sqlite.exec(`CREATE TABLE IF NOT EXISTS live_destinations (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    brand_id TEXT NOT NULL,
    platform TEXT NOT NULL,
    label TEXT NOT NULL,
    rtmp_url TEXT NOT NULL,
    encrypted_stream_key TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`);
  sqlite.exec(`CREATE INDEX IF NOT EXISTS live_destinations_brand ON live_destinations(workspace_id, brand_id)`);
  sqlite.exec(`CREATE TABLE IF NOT EXISTS live_broadcasts (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    brand_id TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT,
    status TEXT NOT NULL,
    started_at TEXT,
    ended_at TEXT,
    duration_sec INTEGER,
    destinations_json TEXT,
    recording_asset_id TEXT,
    clip_draft_ids_json TEXT,
    health_json TEXT,
    created_at TEXT NOT NULL
  )`);
  sqlite.exec(`CREATE INDEX IF NOT EXISTS live_broadcasts_brand ON live_broadcasts(workspace_id, brand_id, created_at)`);
  sqlite.exec(`CREATE TABLE IF NOT EXISTS live_overlays (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    brand_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    title TEXT,
    subtitle TEXT,
    accent_color TEXT,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  )`);
  sqlite.exec(`CREATE INDEX IF NOT EXISTS live_overlays_brand ON live_overlays(workspace_id, brand_id, sort_order)`);
  sqlite.exec(`CREATE TABLE IF NOT EXISTS live_presets (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    brand_id TEXT NOT NULL,
    name TEXT NOT NULL,
    layout TEXT NOT NULL,
    pip_corner TEXT,
    lower_third_title TEXT,
    lower_third_subtitle TEXT,
    ticker_text TEXT,
    slate_text TEXT,
    accent_color TEXT,
    destination_ids_json TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`);
  sqlite.exec(`CREATE INDEX IF NOT EXISTS live_presets_brand ON live_presets(workspace_id, brand_id, name)`);
  sqlite.exec(`CREATE TABLE IF NOT EXISTS live_chat (
    id TEXT PRIMARY KEY,
    broadcast_id TEXT NOT NULL,
    platform TEXT NOT NULL,
    author TEXT NOT NULL,
    avatar TEXT,
    text TEXT NOT NULL,
    timestamp TEXT NOT NULL
  )`);
  sqlite.exec(`CREATE INDEX IF NOT EXISTS live_chat_broadcast ON live_chat(broadcast_id, timestamp)`);
}

export function maskStreamKey(key) {
  const value = String(key || "");
  if (!value) return "";
  const last4 = value.slice(-4);
  return `${"•".repeat(Math.max(4, Math.min(12, value.length - 4)))}${last4}`;
}

export function assertRtmpUrl(value) {
  const url = String(value || "").trim();
  if (!url) throw mcpError("invalid_rtmp", "Enter an RTMP or RTMPS ingest URL.");
  if (INJECT_RE.test(url) || url.includes("://") === false) {
    throw mcpError("invalid_rtmp", "RTMP URLs cannot include spaces, quotes, or shell characters.");
  }
  if (!/^rtmps?:\/\//i.test(url)) {
    throw mcpError("invalid_rtmp", "Live destinations must use rtmp:// or rtmps://.");
  }
  if (/^(file|http|https|ftp|concat|pipe|unix|data|javascript):/i.test(url)) {
    throw mcpError("invalid_rtmp", "Live destinations must use rtmp:// or rtmps://.");
  }
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw mcpError("invalid_rtmp", "That RTMP URL is not valid.");
  }
  if (!["rtmp:", "rtmps:"].includes(parsed.protocol)) {
    throw mcpError("invalid_rtmp", "Live destinations must use rtmp:// or rtmps://.");
  }
  if (!parsed.hostname || parsed.username || parsed.password) {
    throw mcpError("invalid_rtmp", "RTMP URLs must include a host and cannot embed credentials.");
  }
  if (!RTMP_URL_RE.test(url)) {
    throw mcpError("invalid_rtmp", "That RTMP URL contains characters PostPath will not send to FFmpeg.");
  }
  return url.replace(/\/+$/, "");
}

export function assertStreamKey(value) {
  const key = String(value || "").trim();
  if (!key) throw mcpError("invalid_stream_key", "Enter the stream key for this destination.");
  if (INJECT_RE.test(key) || !STREAM_KEY_RE.test(key)) {
    throw mcpError("invalid_stream_key", "Stream keys cannot include spaces, quotes, or shell characters.");
  }
  return key;
}

export function joinRtmpTarget(rtmpUrl, streamKey) {
  const base = assertRtmpUrl(rtmpUrl);
  const key = assertStreamKey(streamKey);
  return `${base}/${key}`;
}

export function escapeTeeTarget(target) {
  return String(target).replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/\[/g, "\\[").replace(/\]/g, "\\]");
}

export const MAX_LIVE_DESTINATIONS = 4;
export const LIVE_CODEC_MESSAGE = "Use Chrome or Edge for zero-lag live streaming.";

/** Default 1-vCPU relay: copy the browser H.264/AAC stream. Never re-encode with libx264. */
export function ffmpegCopyArgs() {
  return ["-c", "copy"];
}

/**
 * Builds one FFmpeg argv that stream-copies the browser MP4 to every destination.
 * FLV/RTMP needs Annex B H.264, so each live output gets the mp4-to-annex-b filter.
 * The local recording stays a normal MP4 copy. Tee cannot apply that filter per slave.
 */
export function buildFfmpegTeeCommand({
  inputFormat = "mp4",
  destinations = [],
  recordingPath = "",
  listenUrl = "",
} = {}) {
  if (destinations.length > MAX_LIVE_DESTINATIONS) {
    throw mcpError("live_destination_limit", `Live Studio can send to at most ${MAX_LIVE_DESTINATIONS} destinations at once.`);
  }
  if (inputFormat && inputFormat !== "mp4" && !listenUrl) {
    throw mcpError("live_codec_unsupported", LIVE_CODEC_MESSAGE, 400);
  }
  const args = ["-hide_banner", "-loglevel", "warning", "-fflags", "+genpts"];
  if (listenUrl) {
    args.push("-listen", "1", "-i", assertRtmpUrl(listenUrl.split("/").slice(0, -1).join("/") || listenUrl));
  } else {
    args.push("-f", "mp4", "-i", "pipe:0");
  }
  for (const dest of destinations) {
    const target = dest.target || joinRtmpTarget(dest.rtmp_url, dest.stream_key);
    if (!/^rtmps?:\/\//i.test(target) || INJECT_RE.test(target)) {
      throw mcpError("invalid_rtmp", "Refusing to pass an unsafe destination to FFmpeg.");
    }
    args.push(
      "-map", "0:v?",
      "-map", "0:a?",
      ...ffmpegCopyArgs(),
      "-bsf:v", "h264_mp4toannexb",
      "-tag:v", "0",
      "-flvflags", "no_duration_filesize",
      "-f", "flv",
      target,
    );
  }
  if (recordingPath) {
    if (INJECT_RE.test(recordingPath) || recordingPath.includes("..")) {
      throw mcpError("invalid_media", "Recording path is not safe.");
    }
    args.push("-map", "0:v?", "-map", "0:a?", ...ffmpegCopyArgs(), "-f", "mp4", recordingPath);
  }
  if (!destinations.length && !recordingPath) {
    args.push("-map", "0:v?", "-map", "0:a?", ...ffmpegCopyArgs(), "-f", "null", "-");
  }
  return args;
}

const liveRelayRegistry = new Set();
let liveRelaySignalUsers = 0;

function processStillRunning(proc) {
  return Boolean(proc) && proc.exitCode == null && proc.signalCode == null;
}

export function killLiveProcess(proc) {
  if (!processStillRunning(proc)) return;
  try {
    proc.stdin?.end?.();
  } catch {
    // stdin may already be closed.
  }
  try {
    proc.kill("SIGTERM");
  } catch {
    // Process may already have exited.
  }
  const timer = setTimeout(() => {
    try {
      if (processStillRunning(proc)) proc.kill("SIGKILL");
    } catch {
      // Ignore a second kill after exit.
    }
  }, 3000);
  timer.unref?.();
  proc.once?.("exit", () => clearTimeout(timer));
}

export function registerLiveRelay(proc) {
  if (proc) liveRelayRegistry.add(proc);
}

export function unregisterLiveRelay(proc) {
  liveRelayRegistry.delete(proc);
}

export function shutdownAllLiveRelays() {
  for (const proc of [...liveRelayRegistry]) killLiveProcess(proc);
  liveRelayRegistry.clear();
}

function onLiveRelaySignal() {
  // Kill leftover FFmpeg relays, but never exit here. The desk SIGTERM handler
  // must finish desk.stop() and the in-flight publish drain first.
  shutdownAllLiveRelays();
}

export function retainLiveRelaySignals() {
  liveRelaySignalUsers += 1;
  if (liveRelaySignalUsers !== 1) return;
  process.on("SIGTERM", onLiveRelaySignal);
  process.on("SIGINT", onLiveRelaySignal);
}

export function releaseLiveRelaySignals() {
  liveRelaySignalUsers = Math.max(0, liveRelaySignalUsers - 1);
  if (liveRelaySignalUsers !== 0) return;
  process.off("SIGTERM", onLiveRelaySignal);
  process.off("SIGINT", onLiveRelaySignal);
}

export function liveRelayCount() {
  return liveRelayRegistry.size;
}

/** Swallow stdin/stdout/stderr/process errors so a closed RTMP destination cannot crash Node. */
export function guardLiveProcessStreams(proc, onError = () => {}) {
  if (!proc) return;
  const swallow = (error) => {
    try {
      onError(error);
    } catch {
      // The relay session may already be gone.
    }
  };
  proc.on?.("error", swallow);
  for (const stream of [proc.stdin, proc.stdout, proc.stderr]) {
    stream?.on?.("error", swallow);
  }
}

/** Live Studio always launches the PATH `ffmpeg` binary. Callers cannot choose the executable. */
export const FFMPEG_COMMAND = "ffmpeg";

export function safeFfmpegBin() {
  return FFMPEG_COMMAND;
}

function ffmpegExecutableOnPath(pathValue = process.env.PATH || "") {
  const names = process.platform === "win32" ? ["ffmpeg.exe", "ffmpeg.cmd", "ffmpeg"] : [FFMPEG_COMMAND];
  for (const dir of String(pathValue).split(delimiter)) {
    if (!dir || dir.includes("\0")) continue;
    for (const name of names) {
      try {
        accessSync(join(dir, name), constants.X_OK);
        return true;
      } catch {
        // Keep looking through PATH. A missing binary is a normal laptop and test state.
      }
    }
  }
  return false;
}

export function detectFfmpeg() {
  if (ffmpegExecutableOnPath()) {
    return { available: true, bin: FFMPEG_COMMAND, version: "FFmpeg ready" };
  }
  return { available: false, bin: FFMPEG_COMMAND, version: "", message: FFMPEG_MISSING_MESSAGE };
}

export function brandAccentColor(profile, memory) {
  const fromMemory = String(memory?.accent_color || memory?.accent || "").trim();
  if (HEX_COLOR_RE.test(fromMemory)) return fromMemory;
  if (String(profile?.id || "") === SWING_TRADE_PROS_BRAND) return SWING_ACCENT;
  const seed = String(profile?.id || profile?.name || "postpath");
  let hash = 0;
  for (const ch of seed) hash = (hash * 33 + ch.charCodeAt(0)) >>> 0;
  const hue = hash % 360;
  return hslToHex(hue, 62, 48) || DEFAULT_ACCENT;
}

function hslToHex(h, s, l) {
  const sat = s / 100;
  const light = l / 100;
  const a = sat * Math.min(light, 1 - light);
  const f = (n) => {
    const k = (n + h / 30) % 12;
    const color = light - a * Math.max(Math.min(k - 3, 9 - k, 1), -1);
    return Math.round(255 * color)
      .toString(16)
      .padStart(2, "0");
  };
  return `#${f(0)}${f(8)}${f(4)}`;
}

function clipText(value, max) {
  return String(value || "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

function parseJson(value, fallback) {
  try {
    return value ? JSON.parse(value) : fallback;
  } catch {
    return fallback;
  }
}

function publicDestination(row, last4) {
  return {
    id: row.id,
    workspace_id: row.workspace_id,
    brand_id: row.brand_id,
    platform: row.platform,
    label: row.label,
    rtmp_url: row.rtmp_url,
    stream_key_masked: last4 ? `••••${last4}` : "••••",
    enabled: Boolean(row.enabled),
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function emptyHealth(extra = {}) {
  return {
    status: "idle",
    uptime_sec: 0,
    bytes_in: 0,
    estimated_kbps: 0,
    active_destinations: 0,
    destinations: [],
    last_error: "",
    ffmpeg: extra.ffmpeg || { available: false, message: FFMPEG_MISSING_MESSAGE },
    ...extra,
  };
}

export function createLiveStudio({
  store,
  engine,
  env = process.env,
  fetchImpl = fetch,
  now = () => Date.now(),
  tenantId = "owner",
  spawnImpl = spawn,
  ffmpegProbe = null,
} = {}) {
  if (!store?.sqlite) throw mcpError("live_store_missing", "Live Studio needs the PostPath SQLite store.", 500);
  createLiveStudioTables(store.sqlite);
  const sqlite = store.sqlite;
  const sessions = new Map();
  const chatSockets = new Map();
  const readFfmpeg = () => (typeof ffmpegProbe === "function" ? ffmpegProbe() : detectFfmpeg());
  let ffmpegInfo = readFfmpeg();

  const stamp = () => new Date(now()).toISOString();
  const workspaceId = () => String(tenantId || engine?.tenantId || "owner");

  function requireBrand(brandId) {
    const profile = store.getProfile(brandId);
    if (!profile) throw mcpError("unknown_profile", "Unknown brand. Create the brand first.", 404);
    return profile;
  }

  function decryptKey(envelope) {
    const payload = decryptJson(envelope, STREAM_KEY_PURPOSE, store.key);
    return String(payload?.key || "");
  }

  function last4Of(envelope) {
    try {
      return decryptKey(envelope).slice(-4);
    } catch {
      return "";
    }
  }

  function destinationRow(id) {
    return sqlite.prepare("SELECT * FROM live_destinations WHERE id = ? AND workspace_id = ?").get(String(id || ""), workspaceId()) || null;
  }

  function broadcastRow(id) {
    return sqlite.prepare("SELECT * FROM live_broadcasts WHERE id = ? AND workspace_id = ?").get(String(id || ""), workspaceId()) || null;
  }

  function publicBroadcast(row) {
    if (!row) return null;
    return {
      id: row.id,
      workspace_id: row.workspace_id,
      brand_id: row.brand_id,
      title: row.title,
      description: row.description || "",
      status: row.status,
      started_at: row.started_at,
      ended_at: row.ended_at,
      duration_sec: row.duration_sec,
      destinations: parseJson(row.destinations_json, []),
      recording_asset_id: row.recording_asset_id,
      clip_draft_ids: parseJson(row.clip_draft_ids_json, []),
      health: parseJson(row.health_json, emptyHealth({ ffmpeg: ffmpegInfo })),
      created_at: row.created_at,
    };
  }

  function saveBroadcast(row) {
    sqlite
      .prepare(
        `INSERT INTO live_broadcasts(id, workspace_id, brand_id, title, description, status, started_at, ended_at, duration_sec, destinations_json, recording_asset_id, clip_draft_ids_json, health_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET title=excluded.title, description=excluded.description, status=excluded.status, started_at=excluded.started_at, ended_at=excluded.ended_at, duration_sec=excluded.duration_sec, destinations_json=excluded.destinations_json, recording_asset_id=excluded.recording_asset_id, clip_draft_ids_json=excluded.clip_draft_ids_json, health_json=excluded.health_json`,
      )
      .run(
        row.id,
        row.workspace_id,
        row.brand_id,
        row.title,
        row.description || "",
        row.status,
        row.started_at || null,
        row.ended_at || null,
        row.duration_sec ?? null,
        row.destinations_json || "[]",
        row.recording_asset_id || null,
        row.clip_draft_ids_json || "[]",
        row.health_json || "{}",
        row.created_at,
      );
    return row;
  }

  function listDestinations({ brand_id } = {}) {
    const brand = brand_id ? requireBrand(brand_id) : null;
    const rows = brand
      ? sqlite.prepare("SELECT * FROM live_destinations WHERE workspace_id = ? AND brand_id = ? ORDER BY created_at").all(workspaceId(), brand.id)
      : sqlite.prepare("SELECT * FROM live_destinations WHERE workspace_id = ? ORDER BY created_at").all(workspaceId());
    return rows
      .filter((row) => !isRemovedLivePlatform(row.platform))
      .map((row) => publicDestination(row, last4Of(row.encrypted_stream_key)));
  }

  function assertCustomDestinationOwner(platform, actorRole) {
    if (String(platform || "") === "custom_rtmp" && String(actorRole || "owner") !== "owner") {
      throw mcpError("role_forbidden", "Only the workspace owner can add or use a custom stream destination.", 403);
    }
  }

  function upsertDestination(input = {}) {
    const brand = requireBrand(input.brand_id || input.profile_id);
    store.assertProfileWritable(brand.id);
    const platform = String(input.platform || "").trim();
    if (isRemovedLivePlatform(platform) || !LIVE_PLATFORMS_RTMP.includes(platform)) {
      throw mcpError("invalid_platform", "Choose YouTube, Facebook, LinkedIn, or Custom RTMP.");
    }
    assertCustomDestinationOwner(platform, input.actor_role);
    if (input.id) {
      const existingCustom = destinationRow(input.id);
      if (existingCustom) assertCustomDestinationOwner(existingCustom.platform, input.actor_role);
    }
    const rtmpUrl = assertRtmpUrl(input.rtmp_url);
    const existing = input.id ? destinationRow(input.id) : null;
    if (input.id && !existing) throw mcpError("not_found", "That live destination was not found.", 404);
    const streamKey = input.stream_key != null && String(input.stream_key).trim() ? assertStreamKey(input.stream_key) : existing ? decryptKey(existing.encrypted_stream_key) : "";
    if (!streamKey) throw mcpError("invalid_stream_key", "Enter the stream key for this destination.");
    const id = existing?.id || store.newId("ldst");
    const nowStamp = stamp();
    const encrypted = encryptJson({ key: streamKey }, STREAM_KEY_PURPOSE, store.key);
    sqlite
      .prepare(
        `INSERT INTO live_destinations(id, workspace_id, brand_id, platform, label, rtmp_url, encrypted_stream_key, enabled, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET platform=excluded.platform, label=excluded.label, rtmp_url=excluded.rtmp_url, encrypted_stream_key=excluded.encrypted_stream_key, enabled=excluded.enabled, updated_at=excluded.updated_at`,
      )
      .run(
        id,
        workspaceId(),
        brand.id,
        platform,
        clipText(input.label || platform, 80) || platform,
        rtmpUrl,
        encrypted,
        input.enabled === false || input.enabled === 0 ? 0 : 1,
        existing?.created_at || nowStamp,
        nowStamp,
      );
    return publicDestination(destinationRow(id), streamKey.slice(-4));
  }

  function deleteDestination(id, input = {}) {
    const row = destinationRow(id);
    if (!row) throw mcpError("not_found", "That live destination was not found.", 404);
    assertCustomDestinationOwner(row.platform, input.actor_role);
    sqlite.prepare("DELETE FROM live_destinations WHERE id = ? AND workspace_id = ?").run(row.id, workspaceId());
    return { ok: true, id: row.id };
  }

  function listOverlays({ brand_id } = {}) {
    const brand = requireBrand(brand_id);
    seedBrandStudio(brand);
    return sqlite
      .prepare("SELECT * FROM live_overlays WHERE workspace_id = ? AND brand_id = ? ORDER BY sort_order, created_at")
      .all(workspaceId(), brand.id);
  }

  function upsertOverlay(input = {}) {
    const brand = requireBrand(input.brand_id || input.profile_id);
    store.assertProfileWritable(brand.id);
    const kind = String(input.kind || "").trim();
    if (!LIVE_OVERLAY_KINDS.includes(kind)) throw mcpError("invalid_overlay", "Choose lower_third, ticker, banner, or slate.");
    const existing = input.id
      ? sqlite.prepare("SELECT * FROM live_overlays WHERE id = ? AND workspace_id = ?").get(String(input.id), workspaceId())
      : null;
    if (input.id && !existing) throw mcpError("not_found", "That overlay was not found.", 404);
    const accent = HEX_COLOR_RE.test(String(input.accent_color || "")) ? input.accent_color : brandAccentColor(brand, store.brandMemory.view(brand));
    const id = existing?.id || store.newId("lovl");
    sqlite
      .prepare(
        `INSERT INTO live_overlays(id, workspace_id, brand_id, kind, title, subtitle, accent_color, sort_order, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET kind=excluded.kind, title=excluded.title, subtitle=excluded.subtitle, accent_color=excluded.accent_color, sort_order=excluded.sort_order`,
      )
      .run(
        id,
        workspaceId(),
        brand.id,
        kind,
        clipText(input.title, 80),
        clipText(input.subtitle, 160),
        accent,
        Number.isFinite(Number(input.sort_order)) ? Number(input.sort_order) : existing?.sort_order || 0,
        existing?.created_at || stamp(),
      );
    return sqlite.prepare("SELECT * FROM live_overlays WHERE id = ?").get(id);
  }

  function deleteOverlay(id) {
    const row = sqlite.prepare("SELECT * FROM live_overlays WHERE id = ? AND workspace_id = ?").get(String(id || ""), workspaceId());
    if (!row) throw mcpError("not_found", "That overlay was not found.", 404);
    sqlite.prepare("DELETE FROM live_overlays WHERE id = ? AND workspace_id = ?").run(row.id, workspaceId());
    return { ok: true, id: row.id };
  }

  function publicPreset(row) {
    return {
      id: row.id,
      workspace_id: row.workspace_id,
      brand_id: row.brand_id,
      name: row.name,
      layout: row.layout,
      pip_corner: row.pip_corner || "br",
      lower_third_title: row.lower_third_title || "",
      lower_third_subtitle: row.lower_third_subtitle || "",
      ticker_text: row.ticker_text || "",
      slate_text: row.slate_text || "",
      accent_color: row.accent_color || DEFAULT_ACCENT,
      destination_ids: parseJson(row.destination_ids_json, []),
      created_at: row.created_at,
      updated_at: row.updated_at,
    };
  }

  function seedBrandStudio(profile) {
    if (!profile?.id) return { seeded: false };
    if (profile.id !== SWING_TRADE_PROS_BRAND) return { seeded: false };
    const existing = sqlite
      .prepare("SELECT id FROM live_presets WHERE workspace_id = ? AND brand_id = ? LIMIT 1")
      .get(workspaceId(), profile.id);
    if (existing) return { seeded: false, reason: "exists" };
    const memory = store.brandMemory.view(profile);
    const accent = brandAccentColor(profile, memory);
    const nowStamp = stamp();
    const presetId = store.newId("lprs");
    sqlite
      .prepare(
        `INSERT INTO live_presets(id, workspace_id, brand_id, name, layout, pip_corner, lower_third_title, lower_third_subtitle, ticker_text, slate_text, accent_color, destination_ids_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        presetId,
        workspaceId(),
        profile.id,
        SWING_TRADE_PROS_PRESET_NAME,
        "pip",
        "br",
        "Professor Node",
        "Swing Trade Pros · Sunday Bitcoin & Market Analysis",
        "SWING TRADE PROS LIVE  •  Sunday Bitcoin & Crypto Chart Analysis  •  Drop your ticker requests in chat  •  Educational chart analysis — not financial advice",
        "Starting Soon — Swing Trade Pros Sunday Bitcoin Live",
        accent,
        "[]",
        nowStamp,
        nowStamp,
      );
    const overlays = [
      ["lower_third", "Professor Node", "Swing Trade Pros · Sunday Bitcoin & Market Analysis", 0],
      ["ticker", "SWING TRADE PROS LIVE  •  Sunday Bitcoin & Crypto Chart Analysis  •  Drop your ticker requests in chat  •  Educational chart analysis — not financial advice", "", 1],
      ["slate", "Starting Soon — Swing Trade Pros Sunday Bitcoin Live", "We'll be right back", 2],
    ];
    for (const [kind, title, subtitle, order] of overlays) {
      sqlite
        .prepare(
          `INSERT INTO live_overlays(id, workspace_id, brand_id, kind, title, subtitle, accent_color, sort_order, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(store.newId("lovl"), workspaceId(), profile.id, kind, title, subtitle, accent, order, nowStamp);
    }
    return { seeded: true, preset_id: presetId };
  }

  function listPresets({ brand_id } = {}) {
    const brand = requireBrand(brand_id);
    seedBrandStudio(brand);
    return sqlite
      .prepare("SELECT * FROM live_presets WHERE workspace_id = ? AND brand_id = ? ORDER BY created_at")
      .all(workspaceId(), brand.id)
      .map(publicPreset);
  }

  function upsertPreset(input = {}) {
    const brand = requireBrand(input.brand_id || input.profile_id);
    store.assertProfileWritable(brand.id);
    seedBrandStudio(brand);
    const existing = input.id
      ? sqlite.prepare("SELECT * FROM live_presets WHERE id = ? AND workspace_id = ?").get(String(input.id), workspaceId())
      : null;
    if (input.id && !existing) throw mcpError("not_found", "That studio preset was not found.", 404);
    const layout = LIVE_LAYOUTS.includes(input.layout) ? input.layout : existing?.layout || "pip";
    const pip = LIVE_PIP_CORNERS.includes(input.pip_corner) ? input.pip_corner : existing?.pip_corner || "br";
    const accent = HEX_COLOR_RE.test(String(input.accent_color || ""))
      ? input.accent_color
      : existing?.accent_color || brandAccentColor(brand, store.brandMemory.view(brand));
    const destIds = Array.isArray(input.destination_ids) ? input.destination_ids.map(String).slice(0, 12) : parseJson(existing?.destination_ids_json, []);
    const id = existing?.id || store.newId("lprs");
    const nowStamp = stamp();
    sqlite
      .prepare(
        `INSERT INTO live_presets(id, workspace_id, brand_id, name, layout, pip_corner, lower_third_title, lower_third_subtitle, ticker_text, slate_text, accent_color, destination_ids_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET name=excluded.name, layout=excluded.layout, pip_corner=excluded.pip_corner, lower_third_title=excluded.lower_third_title, lower_third_subtitle=excluded.lower_third_subtitle, ticker_text=excluded.ticker_text, slate_text=excluded.slate_text, accent_color=excluded.accent_color, destination_ids_json=excluded.destination_ids_json, updated_at=excluded.updated_at`,
      )
      .run(
        id,
        workspaceId(),
        brand.id,
        clipText(input.name || existing?.name || "Studio preset", 80) || "Studio preset",
        layout,
        pip,
        clipText(input.lower_third_title ?? existing?.lower_third_title, 80),
        clipText(input.lower_third_subtitle ?? existing?.lower_third_subtitle, 160),
        clipText(input.ticker_text ?? existing?.ticker_text, 280),
        clipText(input.slate_text ?? existing?.slate_text, 160),
        accent,
        JSON.stringify(destIds),
        existing?.created_at || nowStamp,
        nowStamp,
      );
    return publicPreset(sqlite.prepare("SELECT * FROM live_presets WHERE id = ?").get(id));
  }

  function deletePreset(id) {
    const row = sqlite.prepare("SELECT * FROM live_presets WHERE id = ? AND workspace_id = ?").get(String(id || ""), workspaceId());
    if (!row) throw mcpError("not_found", "That studio preset was not found.", 404);
    sqlite.prepare("DELETE FROM live_presets WHERE id = ? AND workspace_id = ?").run(row.id, workspaceId());
    return { ok: true, id: row.id };
  }

  function listBroadcasts({ brand_id } = {}) {
    const rows = brand_id
      ? sqlite.prepare("SELECT * FROM live_broadcasts WHERE workspace_id = ? AND brand_id = ? ORDER BY created_at DESC").all(workspaceId(), requireBrand(brand_id).id)
      : sqlite.prepare("SELECT * FROM live_broadcasts WHERE workspace_id = ? ORDER BY created_at DESC").all(workspaceId());
    return rows.map(publicBroadcast);
  }

  function createBroadcast(input = {}) {
    const brand = requireBrand(input.brand_id || input.profile_id);
    store.assertProfileWritable(brand.id);
    seedBrandStudio(brand);
    const dests = listDestinations({ brand_id: brand.id }).filter((row) => row.enabled);
    const row = {
      id: store.newId("lbdc"),
      workspace_id: workspaceId(),
      brand_id: brand.id,
      title: clipText(input.title || `${brand.name} Live`, 120) || "Live broadcast",
      description: clipText(input.description, 2000),
      status: "draft",
      started_at: null,
      ended_at: null,
      duration_sec: null,
      destinations_json: JSON.stringify(dests.map((row) => ({ id: row.id, platform: row.platform, label: row.label }))),
      recording_asset_id: null,
      clip_draft_ids_json: "[]",
      health_json: JSON.stringify(emptyHealth({ ffmpeg: ffmpegInfo, status: "draft" })),
      created_at: stamp(),
    };
    saveBroadcast(row);
    return publicBroadcast(row);
  }

  function healthOf(broadcastId) {
    const row = broadcastRow(broadcastId);
    if (!row) throw mcpError("not_found", "That broadcast was not found.", 404);
    const session = sessions.get(row.id);
    const health = session ? snapshotHealth(session, row) : parseJson(row.health_json, emptyHealth({ ffmpeg: ffmpegInfo }));
    return { broadcast_id: row.id, status: row.status, ...health, ffmpeg: ffmpegInfo };
  }

  function snapshotHealth(session, row) {
    const started = session.startedAt || Date.parse(row.started_at || "") || now();
    const elapsed = Math.max(0, (now() - started) / 1000);
    const windowMs = Math.max(1000, now() - (session.windowStartedAt || started));
    const kbps = Math.round(((session.windowBytes || 0) * 8) / windowMs);
    return {
      status: session.status || row.status,
      uptime_sec: Math.round(elapsed),
      bytes_in: session.bytesIn || 0,
      estimated_kbps: kbps,
      active_destinations: (session.destinations || []).filter((item) => item.status === "connected").length,
      destinations: session.destinations || [],
      last_error: session.lastError || "",
      recording_path: session.recordingPath ? true : false,
    };
  }

  function persistHealth(session, row) {
    const health = snapshotHealth(session, row);
    row.health_json = JSON.stringify(health);
    saveBroadcast(row);
    broadcastHealth(row.id, health);
    return health;
  }

  function broadcastHealth(broadcastId, health) {
    const sockets = chatSockets.get(broadcastId);
    if (!sockets) return;
    const payload = JSON.stringify({ type: "health", health });
    for (const socket of sockets) {
      try {
        socket.sendText(payload);
      } catch {
        sockets.delete(socket);
      }
    }
  }

  function markDestination(session, id, status, lastError = "") {
    const item = session.destinations.find((row) => row.id === id);
    if (!item) return;
    item.status = status;
    item.last_error = lastError;
  }

  function killProcess(proc) {
    killLiveProcess(proc);
  }

  function redactRelayText(text) {
    return String(text || "").replace(/rtmps?:\/\/\S+/gi, "rtmps://[destination]").slice(0, 240);
  }

  function markAllDestinationsFailed(session, reason) {
    if (!session.destinations.length) return;
    if (session.destinations.every((dest) => dest.status === "error")) {
      session.status = "error";
      session.lastError = session.lastError || reason;
      const row = broadcastRow(session.broadcastId);
      if (row && row.status === "live") {
        row.status = "error";
        persistHealth(session, row);
      }
    }
  }

  function noteRelayStderr(session, text) {
    const raw = String(text || "");
    if (/error|failed|connection refused|timed out|incompatible/i.test(raw)) {
      session.lastError = redactRelayText(raw);
    }
    if (/Tag avc1 incompatible/i.test(raw)) {
      for (const dest of session.destinations) {
        markDestination(session, dest.id, "error", "This destination did not accept the video.");
      }
    }
    for (const dest of session.destinations) {
      const hostHit = dest.host && raw.includes(dest.host);
      const labelHit = dest.label && raw.includes(dest.label);
      if ((hostHit || labelHit) && /error|failed|refused|timed out|incompatible/i.test(raw)) {
        markDestination(session, dest.id, "error", redactRelayText(raw));
      }
    }
    markAllDestinationsFailed(session, "None of the live destinations accepted the stream.");
  }

  function ignoreStreamError(session, error) {
    const code = error?.code || "";
    session.lastError = session.lastError || (code === "EPIPE" || code === "ERR_STREAM_DESTROYED"
      ? "A live destination closed the stream."
      : "The live relay hit a stream error.");
  }

  function guardProcessStreams(session, proc) {
    guardLiveProcessStreams(proc, (error) => ignoreStreamError(session, error));
  }

  function attachProcess(session, proc, label) {
    session.processes.push(proc);
    registerLiveRelay(proc);
    guardProcessStreams(session, proc);
    proc.stderr?.on?.("data", (chunk) => {
      noteRelayStderr(session, chunk);
    });
    proc.on?.("exit", (code) => {
      unregisterLiveRelay(proc);
      session.processes = session.processes.filter((item) => item !== proc);
      if (session.status === "live" && label === "relay") {
        const allFailed = session.destinations.length > 0 && session.destinations.every((dest) => dest.status === "error");
        if ((code && code !== 0) || allFailed) {
          session.status = "error";
          session.lastError = session.lastError || (allFailed
            ? "None of the live destinations accepted the stream."
            : `The live relay exited with code ${code}.`);
          const row = broadcastRow(session.broadcastId);
          if (row) {
            row.status = "error";
            persistHealth(session, row);
          }
        }
      }
    });
  }

  function startRelay(session, destinations, recordingPath, inputFormat) {
    ffmpegInfo = readFfmpeg();
    if (!ffmpegInfo.available) {
      session.lastError = FFMPEG_MISSING_MESSAGE;
      session.destinations = destinations.map((dest) => ({
        id: dest.id,
        platform: dest.platform,
        label: dest.label,
        status: "error",
        last_error: FFMPEG_MISSING_MESSAGE,
      }));
      return { started: false, ffmpeg: ffmpegInfo };
    }
    const args = buildFfmpegTeeCommand({
      inputFormat,
      destinations: destinations.map((dest) => ({
        rtmp_url: dest.rtmp_url,
        stream_key: dest.stream_key,
      })),
      recordingPath,
    });
    const proc = spawnImpl(FFMPEG_COMMAND, args, { stdio: ["pipe", "ignore", "pipe"], shell: false });
    session.relay = proc;
    attachProcess(session, proc, "relay");
    session.destinations = destinations.map((dest) => {
      let host = "";
      try {
        host = new URL(dest.rtmp_url).hostname;
      } catch {
        host = "";
      }
      return {
        id: dest.id,
        platform: dest.platform,
        label: dest.label,
        host,
        status: "connected",
        last_error: "",
      };
    });
    return { started: true, ffmpeg: ffmpegInfo };
  }

  function startBroadcast(id, input = {}) {
    const row = broadcastRow(id);
    if (!row) throw mcpError("not_found", "That broadcast was not found.", 404);
    if (row.status === "live") return publicBroadcast(row);
    if (row.status === "ended") throw mcpError("invalid_status", "This broadcast already ended. Create a new one to go live again.", 409);
    const brand = requireBrand(row.brand_id);
    store.assertProfileWritable(brand.id);
    const enabled = sqlite
      .prepare("SELECT * FROM live_destinations WHERE workspace_id = ? AND brand_id = ? AND enabled = 1")
      .all(workspaceId(), brand.id);
    const selectedIds = Array.isArray(input.destination_ids) ? new Set(input.destination_ids.map(String)) : null;
    const chosen = enabled.filter((dest) => !isRemovedLivePlatform(dest.platform) && (!selectedIds || selectedIds.has(dest.id)));
    if (input.rights_confirmed !== true) {
      throw mcpError("live_rights_required", "Confirm you have the rights to broadcast and record this stream before Go Live.", 403);
    }
    if (chosen.some((dest) => dest.platform === "custom_rtmp")) {
      assertCustomDestinationOwner("custom_rtmp", input.actor_role);
    }
    if (chosen.some((dest) => isYoutubeLivePlatform(dest.platform)) && input.human_initiated !== true) {
      throw mcpError("youtube_live_human_required", YOUTUBE_LIVE_HUMAN_COPY, 403);
    }
    if (chosen.length > MAX_LIVE_DESTINATIONS) {
      throw mcpError("live_destination_limit", `Live Studio can send to at most ${MAX_LIVE_DESTINATIONS} destinations at once.`);
    }
    if (input.input_format && input.input_format !== "mp4") {
      throw mcpError("live_codec_unsupported", LIVE_CODEC_MESSAGE, 400);
    }
    const secrets = chosen.map((dest) => ({
      ...dest,
      stream_key: decryptKey(dest.encrypted_stream_key),
    }));
    const liveDir = join(store.homePaths.mediaDir, "live");
    mkdirSync(liveDir, { recursive: true, mode: 0o700 });
    const recordingPath = join(liveDir, `${row.id}.mp4`);
    const session = {
      broadcastId: row.id,
      status: "live",
      startedAt: now(),
      bytesIn: 0,
      windowBytes: 0,
      windowStartedAt: now(),
      lastError: "",
      destinations: [],
      processes: [],
      recordingPath,
      inputFormat: "mp4",
      ingest: input.ingest === "rtmp" ? "rtmp" : "browser",
    };
    sessions.set(row.id, session);
    const relay = startRelay(session, secrets, recordingPath, session.inputFormat);
    row.status = session.status === "error" || relay.started === false ? "error" : "live";
    if (row.status === "error") session.status = "error";
    row.started_at = stamp();
    row.destinations_json = JSON.stringify(chosen.map((dest) => ({ id: dest.id, platform: dest.platform, label: dest.label })));
    persistHealth(session, row);
    const ingestUrl =
      session.ingest === "rtmp"
        ? `rtmp://127.0.0.1:${Number(env.POSTPATH_LIVE_RTMP_PORT || 1935)}/live/${row.id}`
        : "";
    return {
      ...publicBroadcast(broadcastRow(row.id)),
      ffmpeg: relay.ffmpeg,
      ingest_url: ingestUrl,
      websocket_path: `/api/live/broadcasts/${encodeURIComponent(row.id)}/ingest`,
    };
  }

  function writeChunk(broadcastId, chunk) {
    const session = sessions.get(String(broadcastId || ""));
    if (!session || session.status !== "live") return false;
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk || []);
    session.bytesIn += buf.length;
    session.windowBytes += buf.length;
    if (now() - session.windowStartedAt > 4000) {
      session.windowBytes = buf.length;
      session.windowStartedAt = now();
    }
    try {
      session.relay?.stdin?.write?.(buf);
    } catch (error) {
      ignoreStreamError(session, error);
      session.lastError = "The live relay stopped accepting media.";
      session.status = "error";
    }
    const row = broadcastRow(session.broadcastId);
    if (row) persistHealth(session, row);
    return true;
  }

  function stopSession(session) {
    if (!session) return;
    session.status = session.status === "error" ? "error" : "ended";
    for (const proc of session.processes) killProcess(proc);
    session.processes = [];
    session.relay = null;
  }

  function saveRecordingAsset(broadcast, filePath, mimeHint) {
    if (!filePath || !existsSync(filePath)) return null;
    const size = statSync(filePath).size;
    if (size < 1) return null;
    const mime = mimeHint || (filePath.endsWith(".webm") ? "video/webm" : "video/mp4");
    const id = store.newId("asset");
    const asset = {
      id,
      profile_id: broadcast.brand_id,
      filename: storedMediaName(`${broadcast.id}.${mime === "video/webm" ? "webm" : "mp4"}`),
      mime,
      size,
      media_path: filePath,
      created_at: stamp(),
    };
    store.saveAsset(asset);
    return asset;
  }

  async function extractCover(recordingPath, destPath) {
    ffmpegInfo = readFfmpeg();
    if (!ffmpegInfo.available || !recordingPath || !existsSync(recordingPath)) return null;
    await new Promise((resolve) => {
      const proc = spawnImpl(FFMPEG_COMMAND, ["-y", "-ss", "1", "-i", recordingPath, "-frames:v", "1", destPath], {
        stdio: ["ignore", "ignore", "ignore"],
        shell: false,
      });
      const timer = setTimeout(() => {
        killProcess(proc);
        resolve();
      }, 8000);
      proc.on?.("exit", () => {
        clearTimeout(timer);
        resolve();
      });
      proc.on?.("error", () => {
        clearTimeout(timer);
        resolve();
      });
    });
    return existsSync(destPath) ? destPath : null;
  }

  function clipCaptions(brand, broadcast, kind) {
    const title = broadcast.title || `${brand.name} Live`;
    if (kind === "short") {
      return {
        title: `${title} highlight`.slice(0, 100),
        caption: `${title} — a short clip from the live broadcast. Watch the full replay on the channel.`,
        description: `${broadcast.description || title}\n\nClip from the PostPath Live Studio broadcast.`,
      };
    }
    return {
      title: `${title} replay`.slice(0, 100),
      caption: `${title} replay. Thanks for watching live.`,
      description: `${broadcast.description || title}\n\nFull replay from the PostPath Live Studio broadcast.`,
    };
  }

  async function queueClips(broadcastId, input = {}) {
    const row = broadcastRow(broadcastId);
    if (!row) throw mcpError("not_found", "That broadcast was not found.", 404);
    if (!engine?.createDraft) throw mcpError("live_engine_missing", "Live Studio cannot create drafts without the PostPath engine.", 500);
    const brand = requireBrand(row.brand_id);
    const available = livePlatforms(env);
    const connections = store.listConnections(brand.id).filter((item) => !item.status || item.status === "connected");
    let platforms = [...new Set(connections.map((item) => item.platform).filter((platform) => available.includes(platform) && platformIsLive(platform, { env })))];
    if (input.mcp === true || input.source === "mcp") {
      platforms = platforms.filter((platform) => !isYoutubeLivePlatform(platform));
    }
    const recordingId = input.recording_asset_id || row.recording_asset_id;
    const recording = recordingId ? store.getAsset(recordingId) : null;
    const coverId = input.thumbnail_asset_id || null;
    const draftIds = [];
    for (const platform of platforms) {
      for (const kind of ["replay", "short"]) {
        const copy = clipCaptions(brand, row, kind);
        try {
          const created = await engine.createDraft({
            profile_id: brand.id,
            platform,
            title: copy.title,
            description: copy.description,
            caption: copy.caption,
            media: recording ? [recording.id] : [],
            media_path: recording?.media_path,
            media_content_type: recording?.mime,
            thumbnail_asset_id: coverId || undefined,
            idempotency_key: `live:${row.id}:${platform}:${kind}`,
          });
          const post = created.post;
          if (platform === "tiktok" && post) {
            post.tiktok_publish_mode = "inbox";
            const scored = scoreDraft(post, { brand, memory: store.brandMemory.view(brand), now: now() });
            post.quality_score = scored;
            store.savePost(post);
          }
          if (isYoutubeLivePlatform(platform) && post) {
            post.status = "draft";
            post.approval = null;
            post.scheduled_at = null;
            post.schedule_bound = false;
            post.human_approval_required = true;
            post.hold_reason = YOUTUBE_CLIP_REVIEW_COPY;
            store.savePost(post);
          }
          if (post?.id) draftIds.push(post.id);
        } catch (error) {
          if (error?.code !== "invalid_platform" && error?.code !== "invalid_attachment" && error?.code !== "platform_not_live") throw error;
        }
      }
    }
    row.clip_draft_ids_json = JSON.stringify(draftIds);
    saveBroadcast(row);
    return { broadcast: publicBroadcast(broadcastRow(row.id)), draft_ids: draftIds, drafts: draftIds.map((id) => engine.store.getPost(id)).filter(Boolean) };
  }

  async function endBroadcast(id, input = {}) {
    const row = broadcastRow(id);
    if (!row) throw mcpError("not_found", "That broadcast was not found.", 404);
    const session = sessions.get(row.id);
    if (session) stopSession(session);
    const ended = now();
    const started = Date.parse(row.started_at || "") || ended;
    row.status = session?.status === "error" ? "error" : "ended";
    row.ended_at = stamp();
    row.duration_sec = Math.max(0, Math.round((ended - started) / 1000));
    clearChat(row.id);
    let recording = null;
    if (input.recording_path) {
      recording = saveRecordingAsset(row, input.recording_path, input.recording_mime || "video/mp4");
    } else if (input.recording_bytes) {
      throw mcpError("invalid_media", "Live recordings must be streamed to disk.", 400);
    } else if (session?.recordingPath) {
      recording = saveRecordingAsset(row, session.recordingPath, "video/mp4");
    }
    if (recording) row.recording_asset_id = recording.id;
    let coverId = input.thumbnail_asset_id || null;
    if (!coverId && recording?.media_path) {
      const coverPath = join(store.homePaths.mediaDir, "live", `${row.id}-cover.jpg`);
      const extracted = await extractCover(recording.media_path, coverPath);
      if (extracted) {
        const cover = {
          id: store.newId("asset"),
          profile_id: row.brand_id,
          filename: storedMediaName(`${row.id}-cover.jpg`),
          mime: "image/jpeg",
          size: statSync(extracted).size,
          media_path: extracted,
          created_at: stamp(),
        };
        store.saveAsset(cover);
        coverId = cover.id;
      }
    } else if (input.thumbnail_bytes) {
      const mime = sniffMediaMime(input.thumbnail_bytes);
      if (mime && mime.startsWith("image/")) {
        const coverPath = join(store.homePaths.mediaDir, "live", `${row.id}-thumb.${mime === "image/png" ? "png" : "jpg"}`);
        mkdirSync(join(store.homePaths.mediaDir, "live"), { recursive: true, mode: 0o700 });
        writeFileSync(coverPath, input.thumbnail_bytes);
        const cover = {
          id: store.newId("asset"),
          profile_id: row.brand_id,
          filename: storedMediaName(`${row.id}-thumb`),
          mime,
          size: input.thumbnail_bytes.length,
          media_path: coverPath,
          created_at: stamp(),
        };
        store.saveAsset(cover);
        coverId = cover.id;
      }
    }
    if (session) persistHealth(session, row);
    else saveBroadcast(row);
    sessions.delete(row.id);
    const queued = input.queue_clips === false ? { draft_ids: [] } : await queueClips(row.id, { recording_asset_id: row.recording_asset_id, thumbnail_asset_id: coverId, source: "browser" });
    return { ...publicBroadcast(broadcastRow(row.id)), clip_draft_ids: queued.draft_ids, cover_asset_id: coverId };
  }

  function addSimulatedComment(broadcastId, input = {}) {
    const row = broadcastRow(broadcastId);
    if (!row) throw mcpError("not_found", "That broadcast was not found.", 404);
    const comment = {
      id: store.newId("lcht"),
      broadcast_id: row.id,
      platform: clipText(input.platform || "studio", 24) || "studio",
      author: clipText(input.author || "Studio guest", 80) || "Studio guest",
      avatar: "",
      text: clipText(input.text, 500),
      timestamp: stamp(),
    };
    if (!comment.text) throw mcpError("invalid_input", "Enter a comment to show in the studio.");
    sqlite
      .prepare("INSERT INTO live_chat(id, broadcast_id, platform, author, avatar, text, timestamp) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(comment.id, comment.broadcast_id, comment.platform, comment.author, comment.avatar, comment.text, comment.timestamp);
    return comment;
  }

  async function pollYouTubeChat(brandId, broadcast) {
    const secrets = store.readSecrets(brandId, "youtube");
    const token = secrets?.access_token || secrets?.accessToken;
    const liveChatId = parseJson(broadcast.health_json, {})?.youtube_live_chat_id;
    if (!token || !liveChatId) return [];
    try {
      const url = new URL("https://www.googleapis.com/youtube/v3/liveChat/messages");
      url.searchParams.set("liveChatId", liveChatId);
      url.searchParams.set("part", "snippet,authorDetails");
      url.searchParams.set("maxResults", "50");
      const response = await fetchImpl(url, { headers: { authorization: `Bearer ${token}` } });
      const payload = await response.json();
      return (payload.items || []).map((item) => ({
        id: item.id,
        platform: "youtube",
        author: item.authorDetails?.displayName || "YouTube viewer",
        avatar: "",
        text: item.snippet?.displayMessage || "",
        timestamp: item.snippet?.publishedAt || stamp(),
      }));
    } catch {
      return [];
    }
  }

  async function pollFacebookChat(brandId, broadcast) {
    const secrets = store.readSecrets(brandId, "facebook") || store.readSecrets(brandId, "meta");
    const token = secrets?.page_access_token || secrets?.access_token;
    const videoId = parseJson(broadcast.health_json, {})?.facebook_live_video_id;
    if (!token || !videoId) return [];
    try {
      const url = new URL(`https://graph.facebook.com/v21.0/${encodeURIComponent(videoId)}/comments`);
      url.searchParams.set("fields", "id,from,message,created_time");
      url.searchParams.set("access_token", token);
      const response = await fetchImpl(url);
      const payload = await response.json();
      return (payload.data || []).map((item) => ({
        id: item.id,
        platform: "facebook",
        author: item.from?.name || "Facebook viewer",
        avatar: "",
        text: item.message || "",
        timestamp: item.created_time || stamp(),
      }));
    } catch {
      return [];
    }
  }

  function purgeExpiredChat() {
    const cutoff = new Date(now() - 24 * 60 * 60 * 1000).toISOString();
    sqlite.prepare("DELETE FROM live_chat WHERE timestamp < ?").run(cutoff);
  }

  function clearChat(broadcastId) {
    const row = broadcastRow(broadcastId);
    if (!row) throw mcpError("not_found", "That broadcast was not found.", 404);
    sqlite.prepare("DELETE FROM live_chat WHERE broadcast_id = ?").run(row.id);
    return { ok: true, broadcast_id: row.id, cleared: true };
  }

  async function listChat(broadcastId) {
    const row = broadcastRow(broadcastId);
    if (!row) throw mcpError("not_found", "That broadcast was not found.", 404);
    purgeExpiredChat();
    const local = sqlite.prepare("SELECT id, platform, author, avatar, text, timestamp FROM live_chat WHERE broadcast_id = ? ORDER BY timestamp").all(row.id);
    const remote = [...(await pollYouTubeChat(row.brand_id, row)), ...(await pollFacebookChat(row.brand_id, row))];
    const merged = [...local, ...remote].filter((item) => item.text);
    merged.sort((a, b) => String(a.timestamp).localeCompare(String(b.timestamp)));
    return { broadcast_id: row.id, comments: merged };
  }

  function studioState(brandId) {
    const brand = requireBrand(brandId);
    const seed = seedBrandStudio(brand);
    const memory = store.brandMemory.view(brand);
    return {
      brand: {
        id: brand.id,
        name: brand.name,
        logo_url: brand.logo_url || `/brand-logo/${encodeURIComponent(brand.id)}`,
        accent_color: brandAccentColor(brand, memory),
        monogram: String(brand.name || brand.id).trim().charAt(0).toUpperCase() || "P",
      },
      destinations: listDestinations({ brand_id: brand.id }),
      overlays: listOverlays({ brand_id: brand.id }),
      presets: listPresets({ brand_id: brand.id }),
      broadcasts: listBroadcasts({ brand_id: brand.id }).slice(0, 8),
      ffmpeg: ffmpegInfo,
      seeded_preset: seed,
    };
  }

  function attachSocket(broadcastId, socket) {
    const id = String(broadcastId || "");
    if (!chatSockets.has(id)) chatSockets.set(id, new Set());
    chatSockets.get(id).add(socket);
  }

  function detachSocket(broadcastId, socket) {
    chatSockets.get(String(broadcastId || ""))?.delete(socket);
  }

  function hostDisconnected(broadcastId) {
    const session = sessions.get(String(broadcastId || ""));
    if (!session) return;
    stopSession(session);
    sessions.delete(session.broadcastId);
    const row = broadcastRow(session.broadcastId);
    if (row && row.status === "live") {
      row.status = session.status === "error" ? "error" : "ended";
      row.ended_at = stamp();
      persistHealth(session, row);
    }
  }

  function shutdown() {
    for (const session of sessions.values()) stopSession(session);
    sessions.clear();
    chatSockets.clear();
    shutdownAllLiveRelays();
  }

  function busy() {
    return sessions.size > 0;
  }

  return {
    ffmpegStatus: () => {
      ffmpegInfo = readFfmpeg();
      return ffmpegInfo;
    },
    listDestinations,
    listDestinationsForMcp: (input = {}) => withoutYoutubeLiveRows(listDestinations(input)),
    upsertDestination,
    deleteDestination,
    listOverlays,
    upsertOverlay,
    deleteOverlay,
    listPresets,
    upsertPreset,
    deletePreset,
    seedBrandStudio,
    listBroadcasts,
    createBroadcast,
    getBroadcast: (id) => publicBroadcast(broadcastRow(id)),
    getBroadcastForMcp: (id) => {
      const broadcast = mcpSafeLiveBroadcast(publicBroadcast(broadcastRow(id)));
      if (!broadcast) return null;
      const clipDraftIds = (broadcast.clip_draft_ids || []).filter((draftId) => {
        const post = store.getPost(draftId);
        return Boolean(post) && !isYoutubeLivePlatform(post.platform);
      });
      return { ...broadcast, clip_draft_ids: clipDraftIds };
    },
    startBroadcast,
    endBroadcast,
    queueClips,
    queueClipsForMcp: async (id, input = {}) => {
      const result = await queueClips(id, { ...input, mcp: true, source: "mcp" });
      return {
        ...result,
        broadcast: mcpSafeLiveBroadcast(result.broadcast),
        drafts: (result.drafts || []).filter((post) => !isYoutubeLivePlatform(post.platform)),
        draft_ids: (result.drafts || []).filter((post) => !isYoutubeLivePlatform(post.platform)).map((post) => post.id),
      };
    },
    healthOf,
    healthOfForMcp: (id) => {
      const health = healthOf(id);
      return {
        ...health,
        destinations: withoutYoutubeLiveRows(health.destinations),
        active_destinations: withoutYoutubeLiveRows(health.destinations).filter((row) => row.status === "connected").length,
      };
    },
    writeChunk,
    listChat,
    clearChat,
    addSimulatedComment,
    studioState,
    attachSocket,
    detachSocket,
    hostDisconnected,
    shutdown,
    busy,
    buildFfmpegTeeCommand,
  };
}
