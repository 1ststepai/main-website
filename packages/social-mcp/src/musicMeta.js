import { execFileSync } from "node:child_process";

function clean(value, max) {
  return String(value || "")
    .trim()
    .slice(0, max);
}

/** Optional music metadata from the caller, the uploaded asset, or ffprobe tags when that tool is present. */
export function resolveMusicMeta(input = {}, { store, mediaPath } = {}) {
  let music_track = clean(input.music_track, 160);
  let audio_fingerprint = clean(input.audio_fingerprint, 160);
  const assetId = Array.isArray(input.media) ? input.media[0] : "";
  const asset = assetId ? store?.getAsset?.(assetId) : null;
  if (!music_track) music_track = clean(asset?.music_track, 160);
  if (!audio_fingerprint) audio_fingerprint = clean(asset?.audio_fingerprint, 160);
  if (!audio_fingerprint && Array.isArray(input.media)) {
    for (const id of input.media) {
      const row = store?.getAsset?.(id);
      if (row?.audio_fingerprint) {
        audio_fingerprint = clean(row.audio_fingerprint, 160);
        break;
      }
    }
  }
  const file = mediaPath || asset?.media_path || input.media_path || "";
  if ((!music_track || !audio_fingerprint) && file) {
    const probed = probeMusicTags(file);
    if (!music_track) music_track = probed.music_track;
    if (!audio_fingerprint) audio_fingerprint = probed.audio_fingerprint;
  }
  return {
    ...(music_track ? { music_track } : {}),
    ...(audio_fingerprint ? { audio_fingerprint } : {}),
  };
}

function probeMusicTags(file) {
  try {
    const raw = execFileSync(
      "ffprobe",
      ["-v", "quiet", "-print_format", "json", "-show_format", "-show_streams", file],
      { timeout: 2500, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    );
    const parsed = JSON.parse(raw);
    const audioTags = (parsed.streams || []).find((row) => row.codec_type === "audio")?.tags || {};
    const tags = { ...(parsed.format?.tags || {}), ...audioTags };
    const title = clean(tags.title || tags.TITLE || tags.music || "", 120);
    const artist = clean(tags.artist || tags.ARTIST || "", 80);
    const music_track = [artist, title].filter(Boolean).join(" — ");
    const audio_fingerprint = clean(tags.fingerprint || tags.AUDIO_FINGERPRINT || tags.acoustid || "", 160);
    return { music_track, audio_fingerprint };
  } catch {
    return { music_track: "", audio_fingerprint: "" };
  }
}
