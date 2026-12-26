/**
 * Upload-time inspection: file hash, picture size, video length, and an audio
 * fingerprint so reused background music is visible even without a track name.
 * ffprobe/ffmpeg are used when present and skipped cleanly in test sandboxes.
 */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { imageSize } from "./imageDecode.js";

const PROBE_MS = 4000;
const AUDIO_MS = 15000;
const AUDIO_WINDOW_SEC = 60;
const AUDIO_MAX_BUFFER = 4 * 1024 * 1024;
const SILENCE_RMS = 80;

function gcd(a, b) {
  let x = Math.abs(Math.round(a));
  let y = Math.abs(Math.round(b));
  while (y) {
    const next = x % y;
    x = y;
    y = next;
  }
  return x || 1;
}

export function aspectRatioOf(width, height) {
  const w = Number(width) || 0;
  const h = Number(height) || 0;
  if (w < 1 || h < 1) return "";
  const d = gcd(w, h);
  return `${w / d}:${h / d}`;
}

export function ratioValue(width, height) {
  const w = Number(width) || 0;
  const h = Number(height) || 0;
  return h ? w / h : 0;
}

export function sha256File(path) {
  try {
    return createHash("sha256").update(readFileSync(path)).digest("hex");
  } catch {
    return "";
  }
}

function runTool(bin, args, timeout, maxBuffer = 12 * 1024 * 1024) {
  try {
    return execFileSync(bin, args, {
      timeout,
      encoding: bin === "ffmpeg" && args.includes("s16le") ? null : "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      maxBuffer,
    });
  } catch {
    return null;
  }
}

function probeJson(path) {
  const raw = runTool("ffprobe", ["-v", "quiet", "-print_format", "json", "-show_format", "-show_streams", path], PROBE_MS);
  if (!raw) return null;
  try {
    return JSON.parse(String(raw));
  } catch {
    return null;
  }
}

function rmsOf(pcm) {
  if (!pcm || pcm.length < 4) return 0;
  const samples = Math.floor(pcm.length / 2);
  let sum = 0;
  for (let i = 0; i < samples; i += 1) {
    const sample = pcm.readInt16LE(i * 2);
    sum += sample * sample;
  }
  return Math.sqrt(sum / samples);
}

function audioFingerprint(path) {
  const pcm = runTool(
    "ffmpeg",
    ["-v", "error", "-t", String(AUDIO_WINDOW_SEC), "-i", path, "-vn", "-ac", "1", "-ar", "8000", "-f", "s16le", "pipe:1"],
    AUDIO_MS,
    AUDIO_MAX_BUFFER,
  );
  if (!pcm || !pcm.length) return { audio_fingerprint: "", silent_audio: false, broken_audio: true };
  const buf = Buffer.isBuffer(pcm) ? pcm : Buffer.from(pcm);
  const silent = rmsOf(buf) < SILENCE_RMS;
  return {
    audio_fingerprint: createHash("sha256").update(buf).digest("hex").slice(0, 40),
    silent_audio: silent,
    broken_audio: false,
  };
}

function videoMeta(path) {
  const probed = probeJson(path);
  if (!probed) {
    return {
      width: 0,
      height: 0,
      duration_sec: 0,
      has_audio: false,
      audio_fingerprint: "",
      silent_audio: false,
      broken_audio: false,
      probe_ok: false,
    };
  }
  const video = (probed.streams || []).find((row) => row.codec_type === "video") || {};
  const audio = (probed.streams || []).find((row) => row.codec_type === "audio");
  const width = Number(video.width) || 0;
  const height = Number(video.height) || 0;
  const duration = Number(probed.format?.duration || video.duration) || 0;
  const hasAudio = Boolean(audio);
  const finger = hasAudio ? audioFingerprint(path) : { audio_fingerprint: "", silent_audio: false, broken_audio: false };
  return {
    width,
    height,
    duration_sec: Math.round(duration * 100) / 100,
    has_audio: hasAudio,
    ...finger,
    probe_ok: true,
  };
}

function imageMeta(path) {
  try {
    const size = imageSize(readFileSync(path));
    return { width: size.width || 0, height: size.height || 0 };
  } catch {
    return { width: 0, height: 0 };
  }
}

export function inspectMediaFile(path, mime = "") {
  const media_sha256 = sha256File(path);
  const kind = String(mime || "");
  if (kind.startsWith("image/")) {
    const size = imageMeta(path);
    return {
      media_sha256,
      content_sha256: media_sha256,
      width: size.width,
      height: size.height,
      aspect_ratio: aspectRatioOf(size.width, size.height),
      duration_sec: 0,
      has_audio: false,
      audio_fingerprint: "",
      silent_audio: false,
      broken_audio: false,
    };
  }
  if (kind.startsWith("video/")) {
    const meta = videoMeta(path);
    return {
      media_sha256,
      content_sha256: media_sha256,
      width: meta.width,
      height: meta.height,
      aspect_ratio: aspectRatioOf(meta.width, meta.height),
      duration_sec: meta.duration_sec,
      has_audio: meta.has_audio,
      audio_fingerprint: meta.audio_fingerprint,
      silent_audio: meta.silent_audio,
      broken_audio: meta.has_audio && meta.broken_audio,
    };
  }
  return {
    media_sha256,
    content_sha256: media_sha256,
    width: 0,
    height: 0,
    aspect_ratio: "",
    duration_sec: 0,
    has_audio: false,
    audio_fingerprint: "",
    silent_audio: false,
    broken_audio: false,
  };
}

function recentEnough(stamp, now, windowMs) {
  const when = Date.parse(stamp || "");
  return Boolean(when) && now - when <= windowMs;
}

function assetUsedByBrand(asset, posts, profileId) {
  if (!profileId) return true;
  if (asset.profile_id && asset.profile_id === profileId) return true;
  return (posts || []).some((post) => post.profile_id === profileId && (post.media || []).includes(asset.id));
}

/** Warnings shown at upload and again when a draft attaches the file. */
export function uploadWarnings({
  asset,
  assets = [],
  posts = [],
  profileId = "",
  now = Date.now(),
  windowMs = 14 * 24 * 60 * 60 * 1000,
} = {}) {
  const warnings = [];
  if (!asset) return warnings;
  const hash = asset.media_sha256 || asset.content_sha256 || "";
  if (hash) {
    const twin = (assets || []).find(
      (row) =>
        row &&
        row.id !== asset.id &&
        !row.pending &&
        (row.media_sha256 || row.content_sha256) === hash &&
        assetUsedByBrand(row, posts, profileId),
    );
    if (twin) warnings.push("This file was already uploaded for this brand. Attach the earlier copy, or pick a different photo or video.");
  }
  const finger = String(asset.audio_fingerprint || "").trim();
  if (finger) {
    const musicHit = (posts || []).find((post) => {
      if (!post || post.sample_only || post.deleted) return false;
      if (profileId && post.profile_id !== profileId) return false;
      if (!["draft", "scheduled", "publishing", "published", "on_hold"].includes(post.status)) return false;
      if (post.status === "published" && !recentEnough(post.published_at || post.updated_at, now, windowMs)) return false;
      return String(post.audio_fingerprint || "") === finger;
    });
    if (musicHit) {
      warnings.push(`This video uses the same background music as a recent post (${musicHit.id}). Pick a different track.`);
    }
  }
  if (String(asset.mime || "").startsWith("video/")) {
    if (asset.silent_audio) warnings.push("This video has a silent audio track. Add sound, or confirm the silence is intended.");
    else if (asset.broken_audio) warnings.push("This video's audio track could not be read. Re-export the file with a working soundtrack.");
    else if (asset.has_audio === false && asset.duration_sec) {
      warnings.push("This video has no audio track. Add sound if the platform expects it.");
    }
  }
  const ratio = asset.aspect_ratio || aspectRatioOf(asset.width, asset.height);
  if (ratio && String(asset.mime || "").startsWith("video/")) {
    const value = ratioValue(asset.width, asset.height);
    if (value && (value < 0.5 || value > 1.91)) {
      warnings.push(`This video is ${ratio}. Most feeds want 9:16, 4:5, 1:1, or 16:9.`);
    }
  }
  if (Number(asset.duration_sec) > 60 && String(asset.mime || "").startsWith("video/")) {
    warnings.push(`This video is ${Math.round(asset.duration_sec)} seconds. Shorts, Reels, and TikTok usually stay at 60 seconds or less.`);
  }
  return [...new Set(warnings)];
}

export function applyInspection(asset, inspection) {
  if (!asset || !inspection) return asset;
  Object.assign(asset, inspection);
  return asset;
}
