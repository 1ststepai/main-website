import { classifyPostFailure } from "./failureRecovery.js";

function esc(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function hidden(postId, returnTo) {
  return `<input type="hidden" name="post_id" value="${esc(postId)}" />${returnTo ? `<input type="hidden" name="return" value="${esc(returnTo)}" />` : ""}`;
}

function actionControl(item, post, { manage, returnTo, copyId }) {
  if (!item) return "";
  if (item.id === "copy_text") {
    return `<button type="button" class="btn no" data-copy-post="${esc(copyId)}">${esc(item.label)}</button>`;
  }
  if (item.id === "reconnect" || item.id === "check_account" || item.id === "edit" || item.id === "add_media") {
    const primary = item.id === "edit" || item.id === "add_media" || item.id === "reconnect";
    return `<a class="btn ${primary ? "yes" : "no"}" href="${esc(item.href)}">${esc(item.label)}</a>`;
  }
  if (!manage) return "";
  if (item.id === "move_to_drafts") {
    return `<form method="post" action="/owner/posts/move-to-draft">${hidden(post.id, returnTo)}<button class="btn yes" type="submit">${esc(item.label)}</button></form>`;
  }
  if (item.id === "reschedule_hour") {
    return `<form method="post" action="/owner/posts/reschedule">${hidden(post.id, returnTo)}<input type="hidden" name="hours" value="1" /><button class="btn yes" type="submit">${esc(item.label)}</button></form>`;
  }
  if (item.id === "retry") {
    return `<form method="post" action="/owner/posts/retry">${hidden(post.id, returnTo)}<button class="btn no" type="submit" data-busy-label="Sending"><span data-label>${esc(item.label)}</span></button></form>`;
  }
  return "";
}

export function recoveryCard(post, { env = process.env, manage = true, returnTo = "", compact = false } = {}) {
  if (!post || post.status !== "failed") return "";
  const recovery = classifyPostFailure(post, { env });
  const copyId = `copy-${post.id}`;
  const copyText = String(post.caption || post.title || post.description || "").trim();
  return `<div class="recovery${compact ? " compact" : ""}" data-recovery="${esc(recovery.category)}">
<p class="recovery-title">${esc(recovery.title)}</p>
<p class="recovery-copy">${esc(recovery.explanation)} ${esc(recovery.solution)}</p>
<div class="recovery-actions">${actionControl(recovery.primaryAction, post, { manage, returnTo, copyId })}${actionControl(recovery.secondaryAction, post, { manage, returnTo, copyId })}</div>
${copyText ? `<span class="sr-only" id="${esc(copyId)}">${esc(copyText)}</span>` : ""}
${recovery.rawError ? `<details class="recovery-raw"><summary>Technical details</summary><pre>${esc(recovery.rawError)}</pre></details>` : ""}
</div>`;
}

export function recoverySummary(post, env = process.env) {
  return classifyPostFailure(post, { env });
}
