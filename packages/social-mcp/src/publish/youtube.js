import { createReadStream, readFileSync, statSync } from "node:fs";
import { mcpError } from "../errors.js";
import { authFailureError, isYouTubeAuthFailure } from "../accountHealth.js";
import { providerError } from "./providerError.js";
import { resolveSafeMediaPath } from "../mediaPath.js";
import { YOUTUBE_TITLE_COPY } from "./validate.js";
import { youtubeCategoryId } from "../videoCover.js";

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const CHUNK = 2 * 1024 * 1024;

async function readJson(response) {
  const text = typeof response.text === "function" ? await response.text() : "";
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return { raw: String(text).slice(0, 180) };
  }
}

export async function ensureAccess({ secrets, oauth, fetchImpl, now = Date.now() }) {
  if (secrets.access_token && secrets.expires_at && Date.parse(secrets.expires_at) > now + 60_000) {
    return secrets;
  }
  if (!secrets.refresh_token) throw mcpError("youtube_not_connected", "Reconnect YouTube.", 409);
  const response = await fetchImpl(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: oauth.clientId,
      client_secret: oauth.clientSecret,
      refresh_token: secrets.refresh_token,
      grant_type: "refresh_token",
    }),
  });
  const payload = await readJson(response);
  if (!response.ok || !payload.access_token) {
    throw authFailureError("youtube", payload, payload?.error_description || "YouTube needs to be connected again.");
  }
  return {
    ...secrets,
    access_token: payload.access_token,
    expires_at: new Date(now + (Number(payload.expires_in) || 3600) * 1000).toISOString(),
  };
}

export async function publishYouTubeFromFile({
  post,
  mediaRoot,
  secrets,
  oauth,
  fetchImpl = fetch,
  onSecrets,
}) {
  const title = String(post.title || "").trim().slice(0, 100);
  if (!title) throw mcpError("title_required", YOUTUBE_TITLE_COPY, 400);
  const filePath = resolveSafeMediaPath(post.media_path, mediaRoot);
  const fresh = await ensureAccess({ secrets, oauth, fetchImpl });
  if (onSecrets && fresh !== secrets) await onSecrets(fresh);

  const stat = statSync(filePath);

  const metadata = {
    snippet: {
      title,
      description: String(post.description || post.caption || "").slice(0, 5000),
      tags: Array.isArray(post.tags) ? post.tags.slice(0, 30) : [],
      categoryId: youtubeCategoryId(post.youtube_category_id, { fallback: "22" }) || "22",
    },
    status: {
      privacyStatus: post.privacy_status || "private",
      selfDeclaredMadeForKids: Boolean(post.made_for_kids),
      containsSyntheticMedia: Boolean(post.made_with_ai),
    },
  };

  const init = await fetchImpl(
    "https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status",
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${fresh.access_token}`,
        "content-type": "application/json; charset=UTF-8",
        "x-upload-content-type": post.media_content_type || "video/mp4",
        "x-upload-content-length": String(stat.size),
      },
      body: JSON.stringify(metadata),
    },
  );
  const location = init.headers?.get?.("location") || "";
  if (!init.ok || !location) {
    const payload = await readJson(init);
    if (isYouTubeAuthFailure({ payload, status: init.status })) {
      throw authFailureError("youtube", payload, payload?.error?.message || "YouTube needs to be connected again.");
    }
    throw providerError("youtube_upload_failed", payload?.error?.message || "YouTube did not start the upload.", { response: init, payload });
  }

  let offset = 0;
  let finalPayload = null;
  while (offset < stat.size) {
    const end = Math.min(offset + CHUNK, stat.size) - 1;
    const size = end - offset + 1;
    const stream = createReadStream(filePath, { start: offset, end });
    const chunks = [];
    for await (const chunk of stream) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    const response = await fetchImpl(location, {
      method: "PUT",
      headers: {
        "content-length": String(size),
        "content-type": post.media_content_type || "video/mp4",
        "content-range": `bytes ${offset}-${end}/${stat.size}`,
      },
      body,
    });
    if (response.status === 308) {
      offset = end + 1;
      continue;
    }
    finalPayload = await readJson(response);
    if (!response.ok || !finalPayload.id) {
      if (isYouTubeAuthFailure({ payload: finalPayload, status: response.status })) {
        throw authFailureError("youtube", finalPayload, finalPayload?.error?.message || "YouTube needs to be connected again.");
      }
      // The last part finishes the video, so a server error there can still leave it on the channel.
      throw providerError("youtube_upload_failed", finalPayload?.error?.message || "YouTube upload failed.", {
        response,
        payload: finalPayload,
        creates: end === stat.size - 1 ? "unsure" : "nothing",
      });
    }
    break;
  }

  const warnings = [];
  if (post.thumbnail_path) {
    try {
      await setYouTubeThumbnail({
        videoId: finalPayload.id,
        filePath: resolveSafeMediaPath(post.thumbnail_path, mediaRoot),
        mime: post.thumbnail_content_type || "image/jpeg",
        accessToken: fresh.access_token,
        fetchImpl,
      });
    } catch (error) {
      warnings.push(error.public_message || error.message || "The video published, but YouTube did not accept the custom thumbnail.");
    }
  }
  if (post.youtube_playlist_id) {
    try {
      await addYouTubePlaylistItem({
        videoId: finalPayload.id,
        playlistId: post.youtube_playlist_id,
        accessToken: fresh.access_token,
        fetchImpl,
      });
    } catch (error) {
      warnings.push(error.public_message || error.message || "The video published, but it could not be added to the playlist.");
    }
  }

  return {
    platform_post_id: finalPayload.id,
    published_url: `https://www.youtube.com/watch?v=${finalPayload.id}`,
    privacy_status: finalPayload.status?.privacyStatus || post.privacy_status || "private",
    ...(warnings.length ? { warnings, note: warnings.join(" ") } : {}),
  };
}

export async function setYouTubeThumbnail({ videoId, filePath, mime, accessToken, fetchImpl = fetch }) {
  const bytes = readFileSync(filePath);
  const response = await fetchImpl(
    `https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=${encodeURIComponent(videoId)}&uploadType=media`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${accessToken}`,
        "content-type": mime || "image/jpeg",
      },
      body: bytes,
    },
  );
  const payload = await readJson(response);
  if (!response.ok) {
    const reason = String(payload?.error?.message || "");
    const unverified = /verified|custom thumbnail|forbidden/i.test(reason) || response.status === 403;
    const error = mcpError(
      "youtube_thumbnail_failed",
      unverified
        ? "The video is on YouTube. Custom thumbnails need a phone-verified channel, so YouTube kept its own thumbnail."
        : reason || "The video is on YouTube, but the custom thumbnail was not applied.",
      502,
    );
    error.public_message = error.message;
    throw error;
  }
  return payload;
}

export async function addYouTubePlaylistItem({ videoId, playlistId, accessToken, fetchImpl = fetch }) {
  const response = await fetchImpl("https://www.googleapis.com/youtube/v3/playlistItems?part=snippet", {
    method: "POST",
    headers: {
      authorization: `Bearer ${accessToken}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      snippet: {
        playlistId,
        resourceId: { kind: "youtube#video", videoId },
      },
    }),
  });
  const payload = await readJson(response);
  if (!response.ok) {
    const error = mcpError(
      "youtube_playlist_failed",
      payload?.error?.message || "The video is on YouTube, but it could not be added to the playlist. Reconnect YouTube if playlist access is missing.",
      502,
    );
    error.public_message = error.message;
    throw error;
  }
  return payload;
}
