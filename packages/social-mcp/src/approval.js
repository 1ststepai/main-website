import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { mcpError } from "./errors.js";

const APPROVAL_TTL_MS = 30 * 60 * 1000;

export function draftContentHash(post) {
  const media = Array.isArray(post?.media) ? post.media.map(String) : [];
  const payload = {
    ...(post?.operation==="facebook_feed"?{operation:post.operation,expected_page_id:post.expected_page_id||"",link_url:post.link_url||""}:{}),
    source_id: post?.source_id || "",
    review_only: Boolean(post?.review_only),
    sample_only: Boolean(post?.sample_only),
    profile_id: post?.profile_id || "",
    platform: post?.platform || "",
    connection_revision: post?.connection_revision || "",
    title: post?.title || "",
    description: post?.description || "",
    caption: post?.caption || "",
    tags: Array.isArray(post?.tags) ? post.tags : [],
    privacy_status: post?.privacy_status || "",
    media_path: post?.media_path || "",
    media_url: post?.media_url || "",
    media,
    media_checksums: Array.isArray(post?.media_checksums) ? post.media_checksums : [],
    scheduled_at: post?.scheduled_at || "",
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

export function verifyApprovalToken(token, key) {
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
    throw mcpError("approval_expired", "This approval link expired. Ask the assistant for a new one.", 410);
  }
  return payload;
}

export function approvalIsValid(post) {
  if (!post?.approval?.content_hash || post.approval.status !== "approved") return false;
  return post.approval.content_hash === draftContentHash(post);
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
