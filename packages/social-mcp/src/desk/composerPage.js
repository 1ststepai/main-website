import { icon } from "../icons.js";
import { PLATFORM_LABELS } from "../platforms.js";
import { esc } from "../pages.js";
import {
  WEB_MEDIA_ACCEPT,
  composerCharLimits,
  composerPlatforms,
  hashtagGuidance,
  platformMediaHint,
  publicComposerAsset,
} from "./webMediaUpload.js";
import { composerSuggestionPayload } from "./webMediaUpload.js";

function option(value, label, selected) {
  return `<option value="${esc(value)}"${selected ? " selected" : ""}>${esc(label)}</option>`;
}

function mediaCard(asset, index) {
  const item = publicComposerAsset(asset);
  const preview =
    item.kind === "video"
      ? `<video src="${esc(item.url)}" muted playsinline preload="metadata"></video><span class="media-badge">Video</span>`
      : `<img src="${esc(item.url)}" alt="" />`;
  return `<li class="media-card" data-media-id="${esc(item.id)}" draggable="true">
${preview}
<div class="media-meta"><strong>${esc(item.filename)}</strong><span>${formatSize(item.size)}</span></div>
<div class="media-tools">
<button type="button" class="btn quiet" data-move="-1"${index === 0 ? " disabled" : ""}>Up</button>
<button type="button" class="btn quiet" data-move="1">Down</button>
<button type="button" class="btn quiet danger" data-remove-media>Remove</button>
</div>
<input type="hidden" name="media" value="${esc(item.id)}" />
</li>`;
}

function formatSize(bytes) {
  const size = Number(bytes) || 0;
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function suggestionGroup(kind, title, rows) {
  const items = (rows || [])
    .map(
      (row) => `<li class="suggest-item" data-kind="${esc(kind)}" data-value="${esc(row.value)}" data-score="${row.score}">
<span class="suggest-value">${esc(row.value)}</span>
<span class="suggest-badge">${esc(row.badge)}</span>
<span class="suggest-score">${row.score}</span>
<button type="button" class="btn quiet" data-accept>Add</button>
<button type="button" class="btn quiet" data-dismiss>Ignore</button>
</li>`,
    )
    .join("");
  return `<section class="suggest-group" data-suggest-group="${esc(kind)}"><h3>${esc(title)}</h3><ol>${items || `<li class="note">Suggestions appear as you write.</li>`}</ol></section>`;
}

export function newPostButton({ brandId = "", className = "btn yes" } = {}) {
  const href = brandId ? `/workspace/compose?brand=${encodeURIComponent(brandId)}` : "/workspace/compose";
  return `<a class="${className}" href="${esc(href)}">${icon("plus")}+ New Post</a>`;
}

export function composerBody({
  engine,
  env,
  profiles = [],
  selectedBrandId = "",
  post = null,
  error = "",
  draft = {},
} = {}) {
  const platforms = composerPlatforms(env);
  const brandId = draft.profile_id || post?.profile_id || selectedBrandId || profiles[0]?.id || "";
  const platform = draft.platform || post?.platform || platforms[0] || "facebook";
  const limits = composerCharLimits(platform);
  const caption = draft.caption ?? (post ? (platform === "youtube" || platform === "pinterest" ? post.description || post.caption : post.caption) : "") ?? "";
  const title = draft.title ?? post?.title ?? "";
  const tags = draft.tags ?? (post?.tags || []).join(", ");
  const mediaIds = draft.media || post?.media || [];
  const assets = mediaIds.map((id) => engine.store.getAsset(id)).filter((asset) => asset?.media_path);
  const hint = platformMediaHint(platform);
  const editing = Boolean(post);
  const suggestions = composerSuggestionPayload(engine, {
    profile_id: brandId,
    platform,
    text: caption,
    title,
    tags,
  });
  const later = Boolean(draft.when === "later" || post?.scheduled_at);
  const whenValue = draft.local_time || (post?.scheduled_at ? post.scheduled_at.slice(0, 16) : "");
  const madeWithAi = draft.made_with_ai === "1" || draft.made_with_ai === "on" || Boolean(post?.made_with_ai);
  const madeForKids = draft.made_for_kids === "1" || draft.made_for_kids === "on" || Boolean(post?.made_for_kids);

  if (!profiles.length) {
    return `<header class="page-head reveal"><div><h1>New Post</h1><p>Create a brand first. Then you can write a post here.</p></div></header>
<section class="panel"><p>Posts belong to a brand. Create one to start composing.</p><a class="btn yes" href="/?tab=start">Create a brand</a></section>`;
  }

  return `<header class="page-head reveal"><div><h1>${editing ? "Edit post" : "New Post"}</h1><p>Write the caption, add hashtags or mentions, and attach images or video. Nothing goes live until you approve it.</p></div></header>
${error ? `<p class="error" role="alert">${esc(error)}</p>` : ""}
<form class="composer panel" method="post" action="/workspace/compose" data-composer enctype="application/x-www-form-urlencoded">
${editing ? `<input type="hidden" name="post_id" value="${esc(post.id)}" />` : ""}
<div class="composer-grid">
<label>Brand
<select name="profile_id" data-composer-brand required>${profiles.map((profile) => option(profile.id, profile.name || profile.id, profile.id === brandId)).join("")}</select>
</label>
<label>Platform
<select name="platform" data-composer-platform required>${platforms.map((id) => option(id, PLATFORM_LABELS[id] || id, id === platform)).join("")}</select>
</label>
</div>
<p class="hint" data-media-hint${hint ? "" : " hidden"}>${esc(hint || "")}</p>
<div data-youtube-fields${platform === "youtube" ? "" : " hidden"}>
<div class="field-head"><label for="composer-title">Title</label><span class="counter" data-count-for="title"><b data-count>${String(title).length}</b> / 100</span></div>
<input id="composer-title" name="title" type="text" maxlength="100" value="${esc(title)}" data-limit="100" />
<label class="confirm-row"><input type="checkbox" name="made_for_kids" value="1"${madeForKids ? " checked" : ""} /><span>Made for kids</span></label>
<p class="note">Leave this off unless the video is made for kids. The default is Not made for kids.</p>
</div>
<label class="confirm-row"><input type="checkbox" name="made_with_ai" value="1"${madeWithAi ? " checked" : ""} /><span>Made with AI</span></label>
<p class="note">Optional. Instagram, TikTok, and YouTube receive this disclosure when their APIs support it.</p>
<div class="field-head"><label for="composer-caption" data-caption-label>${esc(limits.label)}</label><span class="counter" data-count-for="caption"><b data-count>${String(caption).length.toLocaleString("en-US")}</b> / ${limits.text.toLocaleString("en-US")}<span class="sr-only"> characters for ${esc(PLATFORM_LABELS[platform] || platform)}</span></span></div>
<textarea id="composer-caption" name="caption" rows="7" data-composer-caption data-limit="${limits.text}">${esc(caption)}</textarea>
<section class="dropzone" data-dropzone tabindex="0">
<input class="sr-only" id="composer-files" type="file" accept="${WEB_MEDIA_ACCEPT}" multiple data-file-input />
<p><strong>Drag &amp; drop images or videos here, or click to browse</strong></p>
<p class="note">JPG, PNG, WebP, GIF, MP4, MOV, or WebM. Up to 100 MB each. Up to 10 items.</p>
<p class="error" data-upload-error hidden role="alert"></p>
<div class="upload-progress" data-upload-progress hidden><span data-upload-label>Uploading…</span><progress max="100" value="0" data-upload-bar></progress></div>
</section>
<ol class="media-list" data-media-list>${assets.map((asset, index) => mediaCard(asset, index)).join("")}</ol>
<div class="suggest-board" data-suggest-board>
<div class="suggest-head"><strong>Suggested for this draft</strong><button type="button" class="btn quiet" data-refresh-suggest>Refresh suggestions</button></div>
${suggestionGroup("hashtag", "Ranked #Hashtags", suggestions.hashtags)}
${suggestionGroup("keyword", "Ranked Keywords", suggestions.keywords)}
${suggestionGroup("mention", "Ranked @Mentions", suggestions.mentions)}
</div>
<div class="tag-helpers">
<label>Hashtags
<input type="text" data-hashtag-input placeholder="Type a tag and press Enter" autocomplete="off" />
</label>
<p class="note" data-hashtag-guide>${esc(hashtagGuidance(platform))} <span data-hashtag-count>0 hashtags</span></p>
<div class="chip-row" data-hashtag-chips></div>
<button type="button" class="btn no" data-insert-hashtags>Insert into caption</button>
<label>Mentions
<input type="text" data-mention-input placeholder="@handle" autocomplete="off" />
</label>
<div class="chip-row" data-mention-chips></div>
<label data-youtube-tags${platform === "youtube" ? "" : " hidden"}>YouTube tags
<input type="text" name="tags" value="${esc(Array.isArray(tags) ? tags.join(", ") : tags)}" data-youtube-tag-field />
</label>
</div>
<fieldset class="choices"><legend>When should this post go out?</legend>
<label class="choice"><input type="radio" name="when" value="now"${later ? "" : " checked"} /><span><strong>Publish immediately on Approve</strong></span></label>
<label class="choice"><input type="radio" name="when" value="later"${later ? " checked" : ""} /><span><strong>Pick a date and time</strong></span></label>
</fieldset>
<label>Date and time
<input name="local_time" type="datetime-local" value="${esc(whenValue)}"${post?.scheduled_at ? ` data-utc="${esc(post.scheduled_at)}"` : ""} />
</label>
<input type="hidden" name="utc_at" value="" />
<div class="composer-actions">
<a class="btn quiet" href="/owner">Cancel</a>
<button class="btn yes" type="submit" data-busy-label="Saving"><span data-label>${editing ? "Save changes" : "Save draft"}</span></button>
</div>
</form>`;
}
