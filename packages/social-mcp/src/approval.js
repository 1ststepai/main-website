import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { mcpError } from "./errors.js";

const APPROVAL_TTL_MS = 30 * 60 * 1000;

function ownSignedAssetId(url) {
  const match = /\/media\/assets\/([^/?#]+)/.exec(String(url || ""));
  return match ? decodeURIComponent(match[1]) : "";
}

function youtubeHashableMediaUrl(post, media) {
  const url = post?.media_url || "";
  // Signed workspace URLs expire and are reminted at publish time. Hash the stable asset or file instead.
  if (media.length || ownSignedAssetId(url) || post?.media_path) return "";
  return url;
}

function youtubeHashableThumbnailUrl(post) {
  if (post?.thumbnail_asset_id || ownSignedAssetId(post?.thumbnail_url)) return "";
  return post?.thumbnail_url || "";
}

export function draftContentHash(post) {
  const media = Array.isArray(post?.media) ? post.media.map(String) : [];
  const youtube = post?.platform === "youtube";
  const payload = {
    profile_id: post?.profile_id || "",
    platform: post?.platform || "",
    title: post?.title || "",
    description: post?.description || "",
    caption: post?.caption || "",
    tags: Array.isArray(post?.tags) ? post.tags : [],
    privacy_status: post?.privacy_status || "",
    ...(post?.made_with_ai ? { made_with_ai: true } : {}),
    ...(post?.made_for_kids ? { made_for_kids: true } : {}),
    media_path: post?.media_path || "",
    media_url: youtube ? youtubeHashableMediaUrl(post, media) : post?.media_url || "",
    media,
    scheduled_at: post?.schedule_bound ? post?.scheduled_at || "" : "",
    destination: post?.destination || null,
    // Only when present, so approvals given before these fields existed stay valid.
    ...(post?.link_url ? { link_url: post.link_url } : {}),
    ...(post?.music_track ? { music_track: post.music_track } : {}),
    ...(post?.audio_fingerprint ? { audio_fingerprint: post.audio_fingerprint } : {}),
    ...(post?.board_id ? { board_id: post.board_id } : {}),
    ...(post?.alt_text ? { alt_text: post.alt_text } : {}),
    ...(post?.tiktok_publish_mode ? { tiktok_publish_mode: post.tiktok_publish_mode } : {}),
    ...(post?.tiktok_privacy_level ? { tiktok_privacy_level: post.tiktok_privacy_level } : {}),
    ...(post?.tiktok_allow_comment ? { tiktok_allow_comment: true } : {}),
    ...(post?.tiktok_allow_duet ? { tiktok_allow_duet: true } : {}),
    ...(post?.tiktok_allow_stitch ? { tiktok_allow_stitch: true } : {}),
    ...(post?.tiktok_commercial_disclosure ? { tiktok_commercial_disclosure: true } : {}),
    ...(post?.tiktok_your_brand ? { tiktok_your_brand: true } : {}),
    ...(post?.tiktok_branded_content ? { tiktok_branded_content: true } : {}),
    ...(post?.thumbnail_asset_id ? { thumbnail_asset_id: post.thumbnail_asset_id } : {}),
    ...(youtube
      ? youtubeHashableThumbnailUrl(post)
        ? { thumbnail_url: youtubeHashableThumbnailUrl(post) }
        : {}
      : post?.thumbnail_url
        ? { thumbnail_url: post.thumbnail_url }
        : {}),
    ...(post?.cover_timestamp_ms != null && post?.cover_timestamp_ms !== "" ? { cover_timestamp_ms: post.cover_timestamp_ms } : {}),
    ...(post?.thumbnail_overlay_text ? { thumbnail_overlay_text: post.thumbnail_overlay_text } : {}),
    ...(post?.youtube_category_id ? { youtube_category_id: post.youtube_category_id } : {}),
    ...(post?.youtube_playlist_id ? { youtube_playlist_id: post.youtube_playlist_id } : {}),
    ...(post?.human_approval_required ? { human_approval_required: true } : {}),
  };
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

function safeEqual(left, right) {
  const a = Buffer.from(String(left));
  const b = Buffer.from(String(right));
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function signApprovalToken(fields, key) {
  const payload = {
    post_id: fields.post_id,
    content_hash: fields.content_hash,
    exp: fields.exp || Date.now() + APPROVAL_TTL_MS,
    nonce: fields.nonce || randomBytes(8).toString("hex"),
  };
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = createHmac("sha256", key).update(`approve:${body}`).digest("base64url");
  return `${body}.${sig}`;
}

/** allowExpired only lets the review page keep what the owner typed. An expired link never approves or saves anything. */
export function verifyApprovalToken(token, key, { allowExpired = false } = {}) {
  const [body, sig, extra] = String(token || "").split(".");
  if (!body || !sig || extra) throw mcpError("invalid_approval", "This approval link is not valid.", 400);
  const expected = createHmac("sha256", key).update(`approve:${body}`).digest("base64url");
  if (!safeEqual(sig, expected)) throw mcpError("invalid_approval", "This approval link is not valid.", 400);
  let payload;
  try {
    payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  } catch {
    throw mcpError("invalid_approval", "This approval link is not valid.", 400);
  }
  if (!payload?.post_id || !payload?.content_hash) {
    throw mcpError("invalid_approval", "This approval link is not valid.", 400);
  }
  if (Number(payload.exp) < Date.now()) {
    if (allowExpired) return { ...payload, expired: true };
    throw mcpError("approval_expired", "This approval link expired. Ask the assistant for a new one.", 410);
  }
  return payload;
}

/** True once a second Approve must leave the post alone. */
export function approvalAlreadySettled(post) {
  if (!post) return false;
  if (["publishing", "published", "handed_off", "delivery_uncertain"].includes(post.status)) return true;
  return approvalIsValid(post);
}

export function approvalIsValid(post) {
  if (!post?.approval?.content_hash || post.approval.status !== "approved") return false;
  if (post.approval.content_hash !== draftContentHash(post)) return false;
  if (post.platform === "youtube") {
    const approval = post.approval;
    if (approval.source !== "web_ui") return false;
    if (approval.by === "client" || approval.approver === "client" || approval.approver === "unknown") return false;
    if (!approval.approver || !approval.approved_at || !approval.profile_id || !approval.action) return false;
    if (!approval.channel && !approval.destination?.channel_id) return false;
  }
  return true;
}

/** Still waiting for the owner. Failed posts need recovery, not another approval. A rejected draft leaves the queue until it is edited. */
export function awaitsApproval(post) {
  if (!["draft", "scheduled"].includes(post.status)) return false;
  if (post.approval?.status === "rejected" && post.approval.content_hash === draftContentHash(post)) return false;
  return !approvalIsValid(post);
}

export function accountActionHash(action) {
  const payload = {
    id: action?.id || "",
    profile_id: action?.profile_id || "",
    platform: action?.platform || "",
    kind: action?.kind || "",
    summary: action?.summary || "",
    payload: action?.payload || {},
  };
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

export function approvalUrl(base, token) {
  return `${String(base).replace(/\/$/, "")}/approve/${encodeURIComponent(token)}`;
}

export { APPROVAL_TTL_MS };

/** False once a brand is connected to a different Page or channel than the one the post was approved for. */
export function destinationMatches(post, connection) {
  const locked = post.approval?.destination;
  if (!locked) return true;
  return ["page_id", "instagram_id", "channel_id", "person_urn", "pinterest_user_id", "open_id"].every((key) => !locked[key] || !connection[key] || String(locked[key]) === String(connection[key]));
}
