/**
 * Safe Meta delivery check. A post stuck in delivery_uncertain is matched
 * against recent media on the connected account. Nothing is published again.
 */
import { META_GRAPH } from "./publish/meta.js";

const WINDOW_MS = 2 * 60 * 60 * 1000;

function normalize(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function captionsMatch(left, right) {
  const a = normalize(left);
  const b = normalize(right);
  if (!a || !b) return false;
  return a === b || a.includes(b) || b.includes(a);
}

function inWindow(stamp, around) {
  const at = Date.parse(stamp || "");
  const mid = Date.parse(around || "");
  if (!Number.isFinite(at) || !Number.isFinite(mid)) return true;
  return Math.abs(at - mid) <= WINDOW_MS;
}

async function readJson(response) {
  const text = typeof response.text === "function" ? await response.text() : "";
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
}

async function listInstagramMedia({ igId, token, fetchImpl }) {
  const response = await fetchImpl(
    `${META_GRAPH}/${encodeURIComponent(igId)}/media?fields=id,caption,timestamp,permalink&limit=25&access_token=${encodeURIComponent(token)}`,
  );
  const payload = await readJson(response);
  return Array.isArray(payload.data) ? payload.data : [];
}

async function listFacebookPosts({ pageId, token, fetchImpl }) {
  const response = await fetchImpl(
    `${META_GRAPH}/${encodeURIComponent(pageId)}/posts?fields=id,message,created_time,permalink_url&limit=25&access_token=${encodeURIComponent(token)}`,
  );
  const payload = await readJson(response);
  return Array.isArray(payload.data) ? payload.data : [];
}

export async function findLiveMetaPost({ post, connection, secrets, fetchImpl = fetch }) {
  const token = secrets?.page_access_token;
  if (!token || !post) return null;
  const around = post.updated_at || post.scheduled_at || post.created_at;
  const caption = post.caption || post.description || "";
  if (post.platform === "instagram" && connection?.instagram_id) {
    const rows = await listInstagramMedia({ igId: connection.instagram_id, token, fetchImpl });
    const hit = rows.find((row) => captionsMatch(caption, row.caption) && inWindow(row.timestamp, around));
    if (!hit) return null;
    return {
      platform_post_id: String(hit.id),
      published_url: String(hit.permalink || "").startsWith("https://") ? hit.permalink : null,
    };
  }
  if (post.platform === "facebook" && connection?.page_id) {
    const rows = await listFacebookPosts({ pageId: connection.page_id, token, fetchImpl });
    const hit = rows.find((row) => captionsMatch(caption, row.message) && inWindow(row.created_time, around));
    if (!hit) return null;
    const permalink = String(hit.permalink_url || "");
    return {
      platform_post_id: String(hit.id),
      published_url: permalink.startsWith("https://") ? permalink : `https://www.facebook.com/${hit.id}`,
    };
  }
  return null;
}
