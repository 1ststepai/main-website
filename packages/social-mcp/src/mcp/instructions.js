import { ownerApprovalHint, pinRequired } from "../ownerAuth.js";

export function postpathInstructions(env = process.env) {
  const pinLine = pinRequired(env)
    ? "Approving, publishing, scheduling, disconnecting, deleting, and changing trust mode need the human owner on the PostPath approval page, signed in to PostPath (older workspaces may also ask for an owner PIN there). Never ask the user to type a PIN or password into this chat."
    : "Approving, publishing, scheduling, disconnecting, deleting, and changing trust mode need the human owner on the PostPath approval page. No owner PIN is configured, so do not ask the user for an owner PIN.";
  return `PostPath keeps social account logins in the local vault and stores drafts until they are approved.

Default MCP tools (12): status, upsert_profile, list_accounts, connect_socials, upload_media, create_draft, update_draft, request_approval, schedule_post, publish_post, list_posts, get_posting_permissions. Advanced and legacy tools appear only when the server is started with POSTPATH_MCP_TOOLS=full.

If the workspace has no brand yet, call upsert_profile to create or rename a brand workspace before drafting. upsert_profile returns compact JSON. If a tool fails, follow next_action in the error JSON.

Call status for a live recap: recent_activity lists drafts waiting for approval and posts published in the last 24 hours, and alerts lists failed posts or accounts that need to be reconnected.

What you can and cannot do: you can read, draft, attach media, and return approval or connect links. ${pinLine} You cannot approve for the owner, raise trust mode, or bypass owner confirmation. If a brand is in Auto-post, publish_post can send with a standard drafts:write token. If a brand is in Review, a publish call is refused until the owner approves; tell the user to open the approval_url from the tool result. Call get_posting_permissions to see pin_required, each brand's trust mode, and whether a draft is approved.

connect_socials returns a clickable connect_url. The owner finishes Meta or Google sign-in on that page and maps discovered Pages, Instagram accounts, or YouTube channels to brands. If a browser cannot be opened, show that URL; never claim a browser opened unless browser_opened is true.

Upload media with upload_media: ask for a signed upload link or import a public https URL. Do not paste file bytes. If list_accounts shows needs_reconnect, give the owner the reconnect_url. Facebook and Instagram drafts are Public. YouTube drafts start Private.

Default trust mode is Review. Only the owner can switch a brand between Review and Auto-post on the authenticated owner page. A 1-click approval link is bound to the draft content hash; any later edit voids the approval.`;
}

export function postpathInstructionsForPinState(env = process.env) {
  return `${postpathInstructions(env)}\n\n${ownerApprovalHint(env)}`;
}
