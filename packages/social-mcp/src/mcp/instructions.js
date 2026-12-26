import { ownerApprovalHint, pinRequired } from "../ownerAuth.js";
import { linkedinConfigured, pinterestConfigured, tiktokConfigured } from "../livePlatforms.js";

/** People know their brand by name. Ids are for tools, so the assistant looks them up and never asks. */
export const BRAND_GUIDANCE = `Finding the brand is your job, not the user's:
- Before you draft or answer a question about a brand, read the workspace's brands, voice notes, and connected channels from status, or from command_center_brief when it is available. Do this on your own.
- Never ask the user for a profile_id, brand ID, or slug, and never make them search for their brand. Read profile_id from the tool result and pass it yourself.
- If the workspace has only 1 brand, use it automatically. Do not ask which brand.
- If the workspace has multiple brands, match the brand by its plain-English name from the list PostPath returns. Ask the user to pick only when they did not mention a brand and it is genuinely ambiguous, and offer the plain brand names, never ids.`;

const LINKEDIN_GUIDANCE = `

LinkedIn works for personal profiles only, not Company Pages. Call connect_socials with network "linkedin" and the brand's profile_id; that sign-in belongs to that one brand. LinkedIn posts are Public and can be text only, text with one JPG, PNG, or GIF image, or text with a link_url preview. Video and multiple images are not supported.`;

const PINTEREST_GUIDANCE = `

Pinterest publishes image Pins. Call connect_socials with network "pinterest" and the brand's profile_id; that sign-in belongs to that one brand. A Pin needs one image: an uploaded JPG or PNG, or a public https media_url. Give it a title (100 characters), a description (800), and optionally a link and alt_text. It goes to the brand's default board unless you pass board_id; list_accounts with a profile_id lists that brand's boards. Pins are Public. Video and multiple images are not supported.`;

const TIKTOK_GUIDANCE = `

TikTok publishes videos. Call connect_socials with network "tiktok" and the brand's profile_id; that sign-in belongs to that one brand. A draft needs a video media_path (mp4 or similar). The owner chooses Direct Post or Send to TikTok Drafts on Approve, picks privacy with no silent public default, and sets comment, Duet, Stitch, and commercial disclosure there. Do not invent privacy or interaction settings in the draft.`;

export function postpathInstructions(env = process.env) {
  const pinLine = pinRequired(env)
    ? "Approving, publishing, scheduling, disconnecting, deleting, and turning on Auto-post need the human owner on the PostPath approval page, signed in to PostPath (older workspaces may also ask for an owner PIN there). Never ask the user to type a PIN or password into this chat."
    : "Approving, publishing, scheduling, disconnecting, deleting, and turning on Auto-post need the human owner on the PostPath approval page. No owner PIN is configured, so do not ask the user for an owner PIN.";
  return `PostPath keeps social account logins in the local vault and stores drafts until they are approved.

Default MCP tools (29): status, command_center_brief, upsert_profile, list_accounts, connect_socials, upload_media, create_draft, update_draft, score_draft, request_approval, schedule_post, publish_post, list_posts, get_posting_permissions, refresh_metrics, get_cadence_status, get_weekly_goals, get_brand_cadence, update_brand_cadence, respace_queue, get_ai_credits, generate_post_copy, generate_post_image, save_evergreen, list_evergreen, recycle_evergreen, list_live_destinations, get_live_broadcast_status, create_live_broadcast_clips. Advanced and legacy tools appear only when the server is started with POSTPATH_MCP_TOOLS=full.

${BRAND_GUIDANCE}

If the workspace has no brand yet, call upsert_profile to create or rename a brand workspace before drafting. upsert_profile returns compact JSON. If a tool fails, follow next_action in the error JSON.

Call status for a live recap: recent_activity lists drafts waiting for approval and posts published in the last 24 hours, and alerts lists failed posts or accounts that need to be reconnected. Call get_weekly_goals to see which brands and platforms are still short this week, and draft only what is missing. If cadence_conflicts is present, a brand queue has been bunched for an hour: call respace_queue with that profile_id. When status shows command_center.entitled is true, call command_center_brief for one ranked list of what needs attention across every brand, each brand's content mix, and upcoming posts. If it returns upgrade_required, share its billing_url once and carry on with status and list_posts.

Read \`brand_brief\` from \`list_accounts\` or \`get_posting_permissions\` before calling \`create_draft\`; follow \`owner_rules\` first, then \`observed\` patterns. \`performance\` holds averages for Facebook and Instagram and the best posts on those networks. Compare results within one network only, and do not add networks together. refresh_metrics reads current numbers when the user asks how posts are doing. YouTube is only available in the PostPath website at mcp.postpath.dev. Outside apps cannot draft, approve, publish, or read YouTube through PostPath.

To suggest when a post should go out, pass scheduled_at to create_draft with a UTC offset, in the user's time zone. The owner approves the time together with the post. Nothing is scheduled before that approval.

What you can and cannot do: you can read, draft, attach media, and return approval or connect links. ${pinLine} You cannot approve for the owner, turn on Auto-post, or bypass owner confirmation. If a brand is in Auto-post, publish_post can send with a standard drafts:write token. If a brand is in Review, a publish call is refused until the owner approves; tell the user to open the approval_url from the tool result. Call get_posting_permissions to see pin_required, each brand's trust mode, and whether a draft is approved.

connect_socials returns a clickable connect_url. The owner finishes Meta sign-in on that page and maps discovered Pages and Instagram accounts to brands. YouTube channels are connected only in the PostPath workspace. If a browser cannot be opened, show that URL; never claim a browser opened unless browser_opened is true.

Upload media with upload_media: ask for a signed upload link or import a public https URL. Do not paste file bytes. Uploaded media cannot be attached to a YouTube draft through this connection. If list_accounts shows needs_reconnect, give the owner the reconnect_url. Facebook and Instagram drafts are Public. YouTube always requires human approval in the PostPath workspace.${linkedinConfigured(env) ? LINKEDIN_GUIDANCE : ""}${pinterestConfigured(env) ? PINTEREST_GUIDANCE : ""}${tiktokConfigured(env) ? TIKTOK_GUIDANCE : ""}

Every brand starts on Review. Only the owner can switch a brand between Review and Auto-post on the authenticated owner page. Auto-post is never available for YouTube. You approve every YouTube upload, post, and reply yourself. A 1-click approval link is bound to the draft content hash; any later edit voids the approval.`;
}

export function postpathInstructionsForPinState(env = process.env) {
  return `${postpathInstructions(env)}\n\n${ownerApprovalHint(env)}`;
}
