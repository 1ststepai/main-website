/** Feedback, draft source, and rewrite prompts for posts an owner sends back to AI. */

export const FEEDBACK_NOTE_MAX = 280;

export function cleanFeedbackNote(value) {
  return String(value || "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, FEEDBACK_NOTE_MAX);
}

export function cleanDraftedBy(value) {
  if (!value) return null;
  if (typeof value === "string") {
    const source = value.trim().slice(0, 40);
    return source ? { source } : null;
  }
  const source = String(value.source || "")
    .trim()
    .slice(0, 40);
  const client = String(value.client || value.name || "")
    .trim()
    .slice(0, 120);
  if (!source && !client) return null;
  return { source: source || "unknown", ...(client ? { client } : {}) };
}

export function needsRevision(post) {
  return post?.approval?.status === "rejected";
}

export function draftedByLabel(post) {
  const row = post?.drafted_by;
  if (!row) return "Unknown";
  if (row.client) return row.client;
  if (row.source === "web") return "PostPath composer";
  if (row.source === "csv") return "CSV import";
  if (row.source === "evergreen") return "Evergreen";
  if (row.source === "mcp") return "AI app";
  return row.source || "Unknown";
}

export function rewritePrompt(post, profile = {}) {
  const brand = profile.name || post?.profile_id || "this brand";
  const caption = post?.caption || post?.description || post?.title || "";
  const reason = post?.approval?.reason || "";
  const note = post?.approval?.feedback_note || post?.approval?.note || "";
  return [
    "Please revise this PostPath draft and send it back for review. Do not publish it.",
    `Brand: ${brand}`,
    `Platform: ${post?.platform || ""}`,
    `Post ID: ${post?.id || ""}`,
    `Drafted by: ${draftedByLabel(post)}`,
    "",
    "Current caption:",
    caption,
    "",
    "What to change:",
    [reason, note].filter(Boolean).join(". ") || "The owner sent this back for revision.",
  ].join("\n");
}

export function revisionFields(post, profile = {}) {
  const rejected = needsRevision(post);
  const note = post?.approval?.feedback_note || post?.approval?.note || "";
  return {
    drafted_by: post?.drafted_by || null,
    needs_revision: rejected,
    feedback_note: note,
    ...(rejected ? { rewrite_prompt: rewritePrompt(post, profile) } : {}),
  };
}

export function withRevisionFields(post, profile = {}) {
  if (!post) return post;
  const fields = revisionFields(post, profile);
  const approval = post.approval
    ? {
        ...post.approval,
        reason: post.approval.reason || null,
        note: post.approval.note || post.approval.feedback_note || "",
        feedback_note: post.approval.feedback_note || post.approval.note || "",
      }
    : post.approval;
  return { ...post, ...fields, approval };
}
