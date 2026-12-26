/**
 * TikTok Draft Inbox / inbox handoff is not a live published post.
 * The creator still has to open the TikTok app and finish posting.
 *
 * Existing SQLite rows may only have `status: "handed_off"` plus
 * `tiktok_publish_mode: "inbox"`, or a handed-off TikTok post with no live URL.
 */

export const TIKTOK_INBOX_LABEL = "Sent to TikTok Inbox";

const INBOX_HANDOFFS = new Set(["tiktok_inbox", "inbox_handoff", "draft_inbox"]);

export function isTikTokInboxHandoff(post) {
  if (!post || post.platform !== "tiktok") return false;
  const handoff = String(post.handoff || post.delivery_mode || "");
  if (INBOX_HANDOFFS.has(handoff)) return true;
  const mode = String(post.tiktok_publish_mode || post.publish_mode || "");
  if (mode === "inbox" && (post.status === "handed_off" || post.status === "published")) return true;
  return post.status === "handed_off" && !/^https:\/\//i.test(post.published_url || "");
}

/** Live posts that belong in Published / Posted totals. */
export function isLivePublished(post) {
  return Boolean(post) && post.status === "published" && !isTikTokInboxHandoff(post);
}
