/** Presentation facts about a post, shared by the queue, brand cards, and the review page. */

import { DRAFT_FIELD_LIMITS, PLATFORM_TEXT_LIMITS, captionLimit } from "./publish/validate.js";

export const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const VIDEO_EXT = /\.(mp4|mov|m4v|webm)(?:$|[?#])/i;
const IMAGE_EXT = /\.(jpe?g|png|webp|gif)(?:$|[?#])/i;

function mediaKind(post) {
  const mime = String(post.media_content_type || "").toLowerCase();
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("image/")) return "photo";
  const source = String(post.media_url || post.media_path || "");
  if (VIDEO_EXT.test(source)) return "video";
  if (IMAGE_EXT.test(source)) return "photo";
  return "media";
}

/** Networks that show a title of their own above a description. */
export function hasTitle(platform) {
  return platform === "youtube" || platform === "pinterest";
}

export function contentType(post) {
  const declared = String(post.type || "").toLowerCase();
  const count = Array.isArray(post.media) ? post.media.length : 0;
  if (post.platform === "youtube") {
    const words = [post.title, post.description, post.caption, ...(post.tags || []).map((tag) => `#${tag}`)].join(" ");
    return declared === "short" || /#shorts?\b/i.test(words) ? { id: "short", label: "YouTube Short" } : { id: "video", label: "YouTube video" };
  }
  if (count > 1 || declared === "carousel") return { id: "carousel", label: "Carousel" };
  if (post.link_url && post.platform !== "pinterest") return { id: "link", label: "Link post" };
  if (!count && !post.media_url && !post.media_path) return { id: "text", label: "Text post" };
  const kind = mediaKind(post);
  if (kind === "video") return { id: "video", label: "Video / Reel" };
  if (kind === "photo") return { id: "photo", label: "Photo" };
  return { id: "media", label: "Photo or video" };
}

/** The words the network receives, which is what the owner approves. */
export function postedText(post) {
  const text = hasTitle(post.platform) ? post.description || post.caption : post.caption || post.description || post.title;
  return String(text || "");
}

/** The link card a post carries, with the same title its network is sent. */
export function postLink(post) {
  if (!post.link_url) return null;
  const site = new URL(post.link_url).hostname.replace(/^www\./, "");
  if (post.platform === "pinterest") return { url: post.link_url, title: `Opens ${site}` };
  return { url: post.link_url, title: String(post.title || "").trim() || site };
}

/** What a Pin carries besides its image, words, and link. */
export function pinDetails(post) {
  return post.platform === "pinterest" && !post.sample_only ? { board: post.board_name || "", alt_text: post.alt_text || "" } : null;
}

/** The most text a post can hold: what its network accepts, or what the draft field that carries it can store. */
export function textLimit(platform) {
  const field = hasTitle(platform) ? DRAFT_FIELD_LIMITS.description : captionLimit(platform);
  return Math.min(PLATFORM_TEXT_LIMITS[platform] ?? field, field);
}

export function isLater(value, now = Date.now()) {
  return Boolean(value) && Date.parse(value) > now;
}

/** Approved posts that will still go out, soonest first. Posts waiting for approval are not lined up yet. */
export function upcomingPosts({ posts = [], pendingItems = [], profileId, excludeId = "", now = Date.now() }) {
  const pending = new Set(pendingItems.map((item) => item.id));
  return posts
    .filter((post) => post.profile_id === profileId && post.status === "scheduled" && !post.sample_only)
    .filter((post) => post.id !== excludeId && !pending.has(post.id) && isLater(post.scheduled_at, now))
    .sort((a, b) => Date.parse(a.scheduled_at) - Date.parse(b.scheduled_at));
}
