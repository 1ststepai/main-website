import { basename } from "node:path";
import { APPROVAL_REMOVED_STATUS } from "./copy.js";

const FIELDS = [
  ["caption", "caption"],
  ["title", "title"],
  ["description", "description"],
  ["media_url", "link"],
  ["link_url", "link preview"],
  ["board_name", "board"],
  ["alt_text", "alt text"],
  ["media_path", "media"],
  ["media", "media"],
  ["platform", "account"],
  ["profile_id", "account"],
  ["scheduled_at", "time"],
  ["privacy_status", "privacy"],
];

function valueOf(post, field) {
  if (field === "media") return Array.isArray(post?.media) ? post.media.join(",") : "";
  return post?.[field] == null ? "" : String(post[field]);
}

export function approvalFieldDiff(before, after) {
  const changes = [];
  const seen = new Set();
  for (const [field, label] of FIELDS) {
    const from = valueOf(before, field);
    const to = valueOf(after, field);
    if (from === to) continue;
    if (seen.has(label) && label === "media") continue;
    seen.add(label);
    const shown = field === "media_path" ? basename : String;
    changes.push({ field: label, from: shown(from), to: shown(to) });
  }
  return changes;
}

export function diffSummary(changes) {
  if (!changes?.length) return "No field changes recorded.";
  return changes.map((row) => `${row.field} changed`).join(", ");
}

export function approvalRemovedState({ before, after, at }) {
  const changes = approvalFieldDiff(before, after);
  return {
    status_label: APPROVAL_REMOVED_STATUS,
    approval_removed: true,
    approval_removed_at: at,
    approval_diff: changes,
    approval_diff_summary: diffSummary(changes),
  };
}
