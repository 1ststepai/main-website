import { mcpError } from "../errors.js";
import { hasMedia } from "./validate.js";
import { authFailureError, isMetaAuthFailure } from "../accountHealth.js";
import { providerError } from "./providerError.js";

export const META_GRAPH = "https://graph.facebook.com/v22.0";

async function readJson(response) {
  const text = typeof response.text === "function" ? await response.text() : "";
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
}

/** Instagram's last step is "unsure": media_publish can answer with an error for a post that did go live. */
function throwMetaFailure(response, payload, fallbackCode, fallbackMessage, creates) {
  if (isMetaAuthFailure({ payload, status: response?.status })) {
    throw authFailureError("facebook", payload, payload?.error?.message || fallbackMessage);
  }
  throw providerError(fallbackCode, payload?.error?.message || fallbackMessage, { response, payload, creates });
}

function mediaPath(post) {
  const raw = String(post.media_url || post.media_path || "");
  try {
    return new URL(raw).pathname;
  } catch {
    return raw;
  }
}

function mediaKind(post) {
  const path = mediaPath(post);
  if (/\.(jpe?g|png|webp|gif)$/i.test(path)) return "image";
  if (/\.(mp4|mov|m4v|webm)$/i.test(path)) return "video";
  const mime = String(post.media_content_type || "").toLowerCase();
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("video/")) return "video";
  throw mcpError(
    "media_type_ambiguous",
    "Instagram publish needs a known image or video type. Attach a media asset or set media_content_type.",
    400,
  );
}

function isVideoMedia(post) {
  return mediaKind(post) === "video";
}

function isImageMedia(post) {
  return /\.(jpe?g|png|webp|gif)$/i.test(mediaPath(post)) || /^image\//i.test(String(post.media_content_type || ""));
}

/** Best effort: a missing link must never turn a successful publish into a failure. */
async function instagramPermalink(mediaId, token, fetchImpl) {
  try {
    const response = await fetchImpl(`${META_GRAPH}/${graphObjectId(mediaId)}?fields=permalink&access_token=${encodeURIComponent(token)}`);
    const link = String((await readJson(response)).permalink || "");
    return link.startsWith("https://www.instagram.com/") ? link : null;
  } catch {
    return null;
  }
}

function graphObjectId(value) {
  const id = String(value || "").trim();
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(id)) {
    throw mcpError("instagram_publish_failed", "Instagram container id is invalid.", 502);
  }
  return encodeURIComponent(id);
}

async function waitForInstagramContainer(containerId, token, fetchImpl, { timeoutMs = 60_000, intervalMs = 1500 } = {}) {
  const deadline = Date.now() + timeoutMs;
  const safeId = graphObjectId(containerId);
  const safeToken = encodeURIComponent(String(token || ""));
  while (Date.now() < deadline) {
    const statusRes = await fetchImpl(`${META_GRAPH}/${safeId}?fields=status_code&access_token=${safeToken}`);
    const payload = await readJson(statusRes);
    const code = String(payload.status_code || payload.status || "").toUpperCase();
    if (code === "FINISHED" || code === "PUBLISHED") return payload;
    if (code === "ERROR" || code === "EXPIRED") {
      throw mcpError("instagram_publish_failed", `Instagram container ${code.toLowerCase()}.`, 502);
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  const slow = mcpError("instagram_publish_failed", "Instagram container did not finish processing.", 502);
  slow.retryable = true;
  throw slow;
}

async function publishFacebookText({ post, connection, secrets, fetchImpl }) {
  const message = String(post.caption || post.description || post.title || "").trim().slice(0, 2200);
  if (!message) throw mcpError("text_required", "A Facebook post needs text, an image, or a video.", 400);
  if (!secrets.page_access_token) throw mcpError("meta_not_connected", "Reconnect Meta.", 409);
  if (!connection.page_id) throw mcpError("facebook_not_connected", "No Facebook Page on this Meta connection.", 409);
  const response = await fetchImpl(`${META_GRAPH}/${connection.page_id}/feed`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ message, access_token: secrets.page_access_token }),
  });
  const created = await readJson(response);
  if (!response.ok || !created.id) {
    throwMetaFailure(response, created, "facebook_publish_failed", "Facebook text post failed.", "post");
  }
  return { platform_post_id: String(created.id), published_url: `https://www.facebook.com/${created.id}` };
}

/**
 * Meta Reels APIs expect a reachable media URL (not a raw local path).
 * Local MCP accepts media_url on the post for Instagram/Facebook publish.
 */
export async function publishMetaReel({
  post,
  platform,
  connection,
  secrets,
  fetchImpl = fetch,
}) {
  if (platform === "facebook" && !hasMedia(post)) return publishFacebookText({ post, connection, secrets, fetchImpl });
  const mediaUrl = String(post.media_url || "").trim();
  const carouselUrls = Array.isArray(post.media_urls) ? post.media_urls.filter((item) => /^https:\/\//i.test(item)) : [];
  if (!/^https:\/\//i.test(mediaUrl) && carouselUrls.length < 2) {
    throw mcpError(
      "media_url_required",
      "Instagram/Facebook publish needs a public https media_url on the post (Meta does not accept a bare local file path).",
      400,
    );
  }
  const caption = String(post.caption || post.description || post.title || "").slice(0, 2200);
  const token = secrets.page_access_token;
  if (!token) throw mcpError("meta_not_connected", "Reconnect Meta.", 409);

  if (platform === "instagram" && carouselUrls.length >= 2) {
    const igId = connection.instagram_id;
    if (!igId) throw mcpError("instagram_not_connected", "No Instagram business account on this Meta connection.", 409);
    const children = [];
    for (const imageUrl of carouselUrls.slice(0, 10)) {
      const item = await fetchImpl(`${META_GRAPH}/${igId}/media`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          image_url: imageUrl,
          is_carousel_item: "true",
          access_token: token,
        }),
      });
      const createdItem = await readJson(item);
      if (!item.ok || !createdItem.id) {
        throwMetaFailure(item, createdItem, "instagram_publish_failed", "Instagram carousel item failed.");
      }
      children.push(createdItem.id);
    }
    const carousel = await fetchImpl(`${META_GRAPH}/${igId}/media`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        media_type: "CAROUSEL",
        caption,
        children: children.join(","),
        access_token: token,
      }),
    });
    const created = await readJson(carousel);
    if (!carousel.ok || !created.id) {
      throwMetaFailure(carousel, created, "instagram_publish_failed", "Instagram carousel create failed.");
    }
    await waitForInstagramContainer(created.id, token, fetchImpl);
    const publish = await fetchImpl(`${META_GRAPH}/${igId}/media_publish`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ creation_id: created.id, access_token: token }),
    });
    const published = await readJson(publish);
    if (!publish.ok || !published.id) {
      throwMetaFailure(publish, published, "instagram_publish_failed", "Instagram carousel publish failed.", "unsure");
    }
    return { platform_post_id: String(published.id), published_url: await instagramPermalink(published.id, token, fetchImpl) };
  }

  if (platform === "instagram") {
    const igId = connection.instagram_id;
    if (!igId) throw mcpError("instagram_not_connected", "No Instagram business account on this Meta connection.", 409);
    const video = isVideoMedia(post);
    const create = await fetchImpl(`${META_GRAPH}/${igId}/media`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(
        video
          ? {
              media_type: "REELS",
              video_url: mediaUrl,
              caption,
              access_token: token,
              ...(post.made_with_ai ? { is_ai_generated: "true" } : {}),
              ...(/^https:\/\//i.test(String(post.thumbnail_url || ""))
                ? { cover_url: String(post.thumbnail_url) }
                : post.cover_timestamp_ms != null && post.cover_timestamp_ms !== ""
                  ? { thumb_offset: String(Math.round(Number(post.cover_timestamp_ms))) }
                  : {}),
            }
          : {
              image_url: mediaUrl,
              caption,
              access_token: token,
              ...(post.made_with_ai ? { is_ai_generated: "true" } : {}),
            },
      ),
    });
    const created = await readJson(create);
    if (!create.ok || !created.id) {
      throwMetaFailure(create, created, "instagram_publish_failed", "Instagram container create failed.");
    }
    if ((post.privacy_status || "public") !== "public") {
      return {
        platform_post_id: String(created.id),
        published_url: null,
        handoff: "instagram_container",
        note: "Container created. media_publish runs only when privacy_status is public.",
      };
    }
    await waitForInstagramContainer(created.id, token, fetchImpl);
    const publish = await fetchImpl(`${META_GRAPH}/${igId}/media_publish`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ creation_id: created.id, access_token: token }),
    });
    const published = await readJson(publish);
    if (!publish.ok || !published.id) {
      throwMetaFailure(publish, published, "instagram_publish_failed", "Instagram publish failed.", "unsure");
    }
    return {
      platform_post_id: String(published.id),
      published_url: await instagramPermalink(published.id, token, fetchImpl),
    };
  }

  const pageId = connection.page_id;
  if (!pageId) throw mcpError("facebook_not_connected", "No Facebook Page on this Meta connection.", 409);
  if (isImageMedia(post)) {
    const isPublic = (post.privacy_status || "public") === "public";
    const photo = await fetchImpl(`${META_GRAPH}/${pageId}/photos`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ url: mediaUrl, caption, published: String(isPublic), access_token: token }),
    });
    const uploaded = await readJson(photo);
    if (!photo.ok || !uploaded.id) {
      throwMetaFailure(photo, uploaded, "facebook_publish_failed", "Facebook photo publish failed.", "post");
    }
    const id = String(uploaded.post_id || uploaded.id);
    return {
      platform_post_id: id,
      published_url: `https://www.facebook.com/${id}`,
      handoff: isPublic ? null : "facebook_unpublished",
    };
  }
  const create = await fetchImpl(`${META_GRAPH}/${pageId}/video_reels`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      upload_phase: "start",
      access_token: token,
    }),
  });
  // Facebook Reels start/upload is multi-phase; for local MCP we use the simpler video edge when a URL is present.
  const video = await fetchImpl(`${META_GRAPH}/${pageId}/videos`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      file_url: mediaUrl,
      description: caption,
      published: String((post.privacy_status || "public") === "public"),
      access_token: token,
      ...(/^https:\/\//i.test(String(post.thumbnail_url || "")) ? { thumb: String(post.thumbnail_url) } : {}),
      ...(post.cover_timestamp_ms != null && post.cover_timestamp_ms !== "" ? { thumb_offset: String(Math.round(Number(post.cover_timestamp_ms))) } : {}),
    }),
  });
  const payload = await readJson(video);
  if (!video.ok || !payload.id) {
    const startPayload = await readJson(create);
    const reason = payload?.error ? payload : startPayload;
    throwMetaFailure(video.ok ? create : video, reason, "facebook_publish_failed", "Facebook video publish failed.", "post");
  }
  return {
    platform_post_id: String(payload.id),
    published_url: `https://www.facebook.com/watch/?v=${payload.id}`,
    handoff: (post.privacy_status || "public") === "public" ? null : "facebook_unpublished",
  };
}
