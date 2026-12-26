/** Pages for someone who has a client link and no PostPath account. They hold no workspace links, names, or ids. */
import { CLIENT_NOTE_MAX } from "./clientLinks.js";
import { icon } from "./icons.js";
import { networkName } from "./notifications.js";
import { brandLockup, esc, htmlShell, postPreview, rejectReasons, themeToggle, whenTag } from "./pages.js";
import { isLater } from "./postView.js";

const HOME = "https://postpath.dev/";
const CARD_LINK = "https://postpath.dev/?utm_source=client_approve&utm_medium=product_loop";
const PRIVACY = `<p class="note client-foot">PostPath shares this one post with you and saves your answer for the team that sent it. <a href="https://postpath.dev/privacy/" target="_blank" rel="noopener noreferrer">Privacy</a></p>`;

const NOTES = {
  missing: ["This link does not work", "Check that you opened the whole link. If it still does not work, ask the person who sent it for a new one.", "problem"],
  revoked: ["This link was turned off", "The person who sent it canceled it. Ask them for a new one if you still need to review the post.", "problem"],
  expired: ["This link has expired", "Ask the person who sent it for a new one.", "problem"],
  changed: ["This post is no longer waiting for you", "It was edited or already handled after this link was sent. If the team still needs your answer, they will send a new link.", "problem"],
  approved: ["Approved", "Thank you. The team can see that you approved this post, and there is nothing else for you to do.", "success"],
  changes: ["Your request was sent", "The team can see what you asked for. This version will not be published. They will send a new link when the next one is ready.", "success"],
  answered: ["This post already has an answer", "An answer was sent from this link earlier, so nothing changed. Contact the team if you changed your mind.", "problem"],
  busy: ["Too many tries", "Wait a minute, then open the link again.", "problem"],
  blocked: ["That did not go through", "Open the link again and answer from that page. Nothing was changed.", "problem"],
  error: ["Something went wrong", "Your answer was not saved. Wait a minute, then open the link again.", "problem"],
};

/** Stays hidden until workspace.js confirms this browser has not seen it in the last 30 days. */
function approvedCard(shownPath) {
  return `<aside class="client-card" data-client-card="${esc(shownPath)}" aria-label="About PostPath" hidden><p>Approved in 1 tap via PostPath. Nothing posts without your OK.</p><a href="${esc(CARD_LINK)}" target="_blank" rel="noopener">Run your own brand this way →</a></aside>`;
}

export function clientNotePage(kind, { whiteLabel = false, cardPath = "" } = {}) {
  const [heading, body, tone] = NOTES[kind] || NOTES.error;
  return htmlShell(
    whiteLabel ? heading : `${heading} · PostPath`,
    `<div class="theme-bar">${themeToggle({ current: "dark", id: "client-note-theme" })}</div><div class="${tone === "success" ? "mark-ok" : "mark-stop"}">${icon(tone === "success" ? "check" : "alert")}</div><h1>${esc(heading)}</h1>
<p>${esc(body)}</p>${cardPath ? approvedCard(cardPath) : ""}`,
    { home: HOME, branded: !whiteLabel },
  );
}

export function clientApprovalPage({ path, formKey, clientName, brandName, item, expiresAt, mediaHidden = false, whiteLabel = false }) {
  const later = isLater(item.scheduled_at);
  const network = networkName(item.platform);
  const hidden = `<input type="hidden" name="form" value="${esc(formKey)}" />`;
  return htmlShell(
    `Review a post for ${brandName}${whiteLabel ? "" : " · PostPath"}`,
    `${whiteLabel ? "" : `<header class="shell"><div class="shell-in narrow"><div class="top bare">${brandLockup(HOME)}<span class="spacer"></span>${themeToggle({ current: "dark", id: "client-theme" })}</div></div></header>
`}<main class="wrap narrow"><div class="stack">
${whiteLabel ? `<div class="theme-bar">${themeToggle({ current: "dark", id: "client-theme" })}</div>` : ""}
<header class="page-head reveal"><div><h1>${clientName ? `${esc(clientName)}, please` : "Please"} review this post</h1><p>This is a draft for <strong>${esc(brandName)}</strong> on ${esc(network)}. It will not go out unless it is approved.</p></div></header>
<div class="review">
<article class="queue-card item reveal" style="--i:1">${postPreview(item, { name: brandName, logo_path: `${path}/logo` })}${mediaHidden ? `<div class="frame plain">${icon("image")}<span>This post has an image or video that cannot be shown here. Ask the team to send it to you before you approve.</span></div>` : ""}</article>
<section class="panel decide reveal" style="--i:2" aria-label="Your answer">
<p class="when">${icon(later ? "calendar" : "send")}<span>${later ? `Scheduled: ${whenTag(item.scheduled_at)}` : "Goes out right after you approve it"}</span></p>
<form method="post" action="${esc(path)}">${hidden}<label class="confirm-row"><input type="checkbox" name="authorized" value="1" required /><span>I am authorized to approve and publish this content for ${esc(brandName)}</span></label><button class="glow big block" type="submit" name="decision" value="approve" data-busy-label="Approving">${icon("check")}<span data-label>Approve this post</span></button></form>
<form class="client-changes" method="post" action="${esc(path)}">${hidden}<h2>Need something different?</h2>
${rejectReasons("What should change?", { note: false })}
<label>Note for the team <span class="note">Optional</span><input name="note" type="text" maxlength="${CLIENT_NOTE_MAX}" autocomplete="off" placeholder="Please use the photo from Friday" /></label>
<button class="no big block" type="submit" name="decision" value="changes" data-busy-label="Sending"><span data-label>Request changes</span></button></form>
<p class="note">You can answer once. This link works until ${whenTag(expiresAt)}.</p>
</section></div>
${PRIVACY}
</div></main>`,
    { wide: true },
  );
}
