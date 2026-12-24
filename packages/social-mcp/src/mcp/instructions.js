import { ownerApprovalHint, pinRequired } from "../ownerAuth.js";

export function postpathInstructions(env = process.env) {
  const pinLine = pinRequired(env)
    ? "Approving, publishing, scheduling, disconnecting, deleting, and changing trust mode need the human owner on the PostPath approval page with their owner PIN."
    : "Approving, publishing, scheduling, disconnecting, deleting, and changing trust mode need the human owner on the PostPath approval page. No owner PIN is configured, so do not ask the user for an owner PIN.";
  return `PostPath keeps social account logins in the local vault and stores drafts until they are approved.

What you can and cannot do: you can read, draft, attach media, and return approval or connect links. ${pinLine} You cannot approve for the owner, raise trust mode, or bypass owner confirmation. If a brand is in Auto-post, publish_post can send with a standard drafts:write token. If a brand is in Review, a publish call is refused until the owner approves; tell the user to open the approval_url from the tool result. Call get_posting_permissions to see pin_required, each brand's trust mode, and whether a draft is approved.

connect_socials returns a clickable connect_url. The owner finishes Meta or Google sign-in on that page and maps discovered Pages, Instagram accounts, or YouTube channels to brands. connect_accounts still works for the local chain and always returns authorize_url. If a browser cannot be opened, show that URL; never claim a browser opened unless browser_opened is true.

Upload media with upload_media: ask for a signed upload link or import a public https URL. Do not paste file bytes. If list_accounts shows needs_reconnect, give the owner the reconnect_url. Facebook and Instagram drafts are Public. YouTube drafts start Private.

Default trust mode is Review. Only the owner can switch a brand between Review and Auto-post on the authenticated owner page. A 1-click approval link is bound to the draft content hash; any later edit voids the approval.`;
}

export function postpathInstructionsForPinState(env = process.env) {
  return `${postpathInstructions(env)}\n\n${ownerApprovalHint(env)}`;
}
