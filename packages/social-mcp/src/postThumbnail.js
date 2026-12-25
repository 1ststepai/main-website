/** Thumbnails for posts whose image lives on another site, so the Queue shows the picture and not only a link. */
import { join } from "node:path";
import { contentType } from "./postView.js";
import { digest, dropRemoteImages, loadRemoteImage } from "./remoteImage.js";

const MAX_THUMBNAIL_BYTES = 8 * 1024 * 1024;
const KEEP_PER_WORKSPACE = 60;
/** The network fetches the link when the post goes out, so the picture being approved has to be a recent one. */
const MAX_AGE_MS = 5 * 60_000;

const folder = (mediaDir) => join(mediaDir, "post-thumbnails");

function remoteUrl(post) {
  const url = String(post?.media_url || "");
  return /^https:\/\//i.test(url) && !["video", "short"].includes(contentType(post).id) ? url : "";
}

/** Same-origin address of the thumbnail, or "" for videos and posts with nothing attached. */
export function postThumbnailPath(post) {
  const url = remoteUrl(post);
  return url ? `/media/preview/${encodeURIComponent(post.id)}?v=${digest(url)}` : "";
}

export function loadPostThumbnail({ mediaDir, post, fetchImpl }) {
  const url = remoteUrl(post);
  return url ? loadRemoteImage({ dir: folder(mediaDir), ownerId: post.id, url, fetchImpl, maxBytes: MAX_THUMBNAIL_BYTES, keep: KEEP_PER_WORKSPACE, maxAgeMs: MAX_AGE_MS }) : null;
}

export function dropPostThumbnail(mediaDir, postId) {
  dropRemoteImages(folder(mediaDir), postId);
}
