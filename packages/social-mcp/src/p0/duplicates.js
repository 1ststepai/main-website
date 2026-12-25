import { createHash } from "node:crypto";
import { mcpError } from "../errors.js";

export const DUPLICATE_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

export function contentMediaHash(post) {
  const media = Array.isArray(post?.media) ? post.media.map(String).join(",") : "";
  const payload = [
    post?.caption || "",
    post?.title || "",
    post?.description || "",
    post?.media_url || "",
    post?.media_path || "",
    media,
    post?.privacy_status || "",
    ...(post?.link_url ? [post.link_url] : []),
    // The same image can go to two boards on purpose.
    ...(post?.board_id ? [`board:${post.board_id}`] : []),
    ...(post?.alt_text ? [`alt:${post.alt_text}`] : []),
  ].join("\n");
  return createHash("sha256").update(payload).digest("hex");
}

export function accountKey(connection, post) {
  return String(
    connection?.page_id ||
      connection?.instagram_id ||
      connection?.channel_id ||
      connection?.person_urn ||
      connection?.pinterest_user_id ||
      post?.destination?.page_id ||
      post?.destination?.instagram_id ||
      post?.destination?.channel_id ||
      post?.destination?.person_urn ||
      post?.destination?.pinterest_user_id ||
      post?.platform ||
      "",
  );
}

export function findDuplicatePost({ posts, post, connection, now = Date.now(), windowMs = DUPLICATE_WINDOW_MS }) {
  const hash = contentMediaHash(post);
  const account = accountKey(connection, post);
  return (posts || []).find((row) => {
    if (!row || row.id === post.id) return false;
    if (row.sample_only) return false;
    if (row.profile_id !== post.profile_id) return false;
    if (row.platform !== post.platform) return false;
    if (!["published", "scheduled", "handed_off", "publishing", "delivery_uncertain"].includes(row.status)) return false;
    const stamp = Date.parse(row.published_at || row.updated_at || row.created_at || "");
    if (Number.isFinite(stamp) && now - stamp > windowMs) return false;
    const rowAccount = accountKey(null, row) || row.platform;
    if (account && rowAccount && account !== rowAccount && row.platform === post.platform) {
      // Same brand + platform is enough when account ids are missing.
    }
    return contentMediaHash(row) === hash;
  }) || null;
}

export function assertNoDuplicate({ posts, post, connection, now }) {
  const earlier = findDuplicatePost({ posts, post, connection, now });
  if (!earlier) return null;
  const error = mcpError(
    "duplicate_post",
    "This looks like a post you already sent. Open the earlier post instead of sending it again.",
    409,
  );
  error.earlier_post_id = earlier.id;
  error.earlier_url = earlier.published_url || null;
  throw error;
}

/** The owner said no to that one, so the same words sent again are a new draft for them to decide on. */
export function wasRejected(post) {
  return post?.approval?.status === "rejected";
}

export function resolveIdempotency({ store, key, postInput, contentHash }) {
  const idempotencyKey = String(key || "").trim();
  if (!idempotencyKey) return { hit: false };
  const existing = store.getIdempotency?.(idempotencyKey);
  if (!existing) return { hit: false, key: idempotencyKey };
  if (existing.content_hash === contentHash) {
    const post = store.getPost(existing.post_id);
    if (wasRejected(post)) return { hit: false, key: idempotencyKey };
    return { hit: true, post, key: idempotencyKey };
  }
  throw mcpError(
    "idempotency_conflict",
    "This request was already used with different content. Start a new draft instead of changing the old one.",
    409,
  );
}
