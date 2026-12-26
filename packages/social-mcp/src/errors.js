export function mcpError(code, message, statusCode = 400) {
  const error = new Error(message);
  error.code = code;
  error.statusCode = statusCode;
  return error;
}

/** Keeps request or provider text from starting a forged line in the server log. */
export function logSafe(value) {
  return String(value ?? "").replace(/[\r\n]+/g, " ");
}

export function nextActionFor(error) {
  if (error?.next_action) return error.next_action;
  const code = String(error?.code || "");
  if (code === "setup_incomplete") return "Wait until PostPath finishes connection setup, then try again.";
  if (code === "needs_reconnect" || code === "meta_auth_failed" || code === "youtube_auth_failed" || code === "linkedin_auth_failed" || code === "pinterest_auth_failed") {
    return "Open the reconnect_url from list_accounts and ask the owner to sign in again.";
  }
  if (code === "YOUTUBE_WEB_ONLY") return "Open mcp.postpath.dev, sign in, and finish YouTube work in the PostPath workspace.";
  if (code === "platform_not_live") return "This platform isn't live yet. Keep the post in Drafts, or copy the text and publish it yourself later.";
  if (code === "approval_required") return "Send the owner the approval_url and wait. Do not approve it yourself.";
  if (code === "unknown_profile") return "Call upsert_profile to create the brand, or list_accounts to see existing brand ids.";
  if (code === "invalid_profile") return "Retry upsert_profile with an id of 2–64 characters using letters, numbers, _ or -.";
  if (code === "duplicate_post") return "Open the earlier post instead of creating the same draft again.";
  if (code === "idempotency_conflict") return "Create a new draft with the changed content.";
  if (code === "sample_only") return "Leave the Practice post alone and create a real draft.";
  if (code === "publishing_off") return "Ask the owner to approve the draft and turn on publishing.";
  if (code === "delivery_uncertain") return "Use Check on the platform before any retry.";
  if (code === "invalid_media" || code === "payload_too_large") return "Call upload_media with a file size or a public https link. Do not paste the file as base64.";
  if (code === "invalid_link") return "Fix the link, or send an empty one to remove it. On a network that takes no link, put it in the caption.";
  if (code === "invalid_board") return "Use a board id from this brand's boards in list_accounts, or leave board_id out to use its default board.";
  if (code === "board_required") return "Ask the owner to pick a board under Socials, or set board_id with update_draft.";
  if (code === "not_found") return "Call list_posts to find the correct post id.";
  if (code === "plan_past_due") return "Ask the owner to update their payment in PostPath Billing. The approved post is kept.";
  if (code === "not_connected") return "Call connect_socials and share the connect_url with the owner.";
  if (code === "ai_unavailable" || code === "ai_credits_exhausted") return "Add your own AI key in Settings, draft with a connected AI app, or upgrade for hosted credits.";
  if (code === "ai_provider_failed") return "Check the saved AI key or hosted AI provider, then try again.";
  if (code === "invalid_ai_key" || code === "invalid_ai_url" || code === "invalid_ai_provider") return "Save a valid provider key or local Ollama URL in Settings.";
  return "Read the message, fix that one issue, and retry the same tool once.";
}

/**
 * The only way tool output leaves for an AI. Where files sit on the server is not theirs to know, so
 * media_path is dropped and any path under `roots` in the remaining text is cut to its file name.
 */
function assistantJson(payload, roots = []) {
  const escaped = roots.filter(Boolean).map((root) => root.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const underRoot = escaped.length ? new RegExp(`(?:${escaped.join("|")})((?:[\\\\/][^\\s"'<>()|]*)?)`, "g") : null;
  const text = JSON.stringify(payload, (key, value) => {
    if (key === "media_path") return undefined;
    if (!underRoot || typeof value !== "string") return value;
    return value.replace(underRoot, (_path, rest) => rest.split(/[\\/]/).pop() || "the PostPath folder");
  });
  return [{ type: "text", text }];
}

export function formatToolError(error, { roots } = {}) {
  const code = error?.code || "error";
  const message = error?.public_message || error?.message || "Unexpected error.";
  const payload = {
    ok: false,
    code,
    message,
    next_action: nextActionFor(error),
  };
  if (error?.reconnect_url) payload.reconnect_url = error.reconnect_url;
  if (error?.approval_url) payload.approval_url = error.approval_url;
  if (error?.earlier_post_id) payload.earlier_post_id = error.earlier_post_id;
  if (error?.conflicting_post_id) payload.conflicting_post_id = error.conflicting_post_id;
  if (error?.conflicting_status) payload.conflicting_status = error.conflicting_status;
  if (error?.match) payload.match = error.match;
  if (error?.match_reason) payload.match_reason = error.match_reason;
  if (error?.fix_hints?.length) payload.fix_hints = error.fix_hints;
  return { content: assistantJson(payload, roots), isError: true };
}

export function formatToolResult(payload, { roots } = {}) {
  return { content: assistantJson({ ok: true, ...payload }, roots) };
}
