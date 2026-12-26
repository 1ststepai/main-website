import { icon } from "../icons.js";
import { PLATFORM_LABELS } from "../platforms.js";
import { esc } from "../pages.js";
import {
  WEB_MEDIA_ACCEPT,
  composerCharLimits,
  composerChoices,
  composerPlatforms,
  hashtagGuidance,
  platformMediaHint,
  publicComposerAsset,
} from "./webMediaUpload.js";
import { composerSuggestionPayload } from "./webMediaUpload.js";
import { YOUTUBE_CATEGORIES } from "../videoCover.js";
import { scoreDraft } from "../qualityScorer.js";
import { readFileSync } from "node:fs";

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
  return `<a class="${className}" href="${esc(href)}">${icon("plus")}New Post</a>`;
}

export function composerBody({
  engine,
  env,
  profiles = [],
  selectedBrandId = "",
  post = null,
  error = "",
  draft = {},
  aiCredits = null,
  duplicate = null,
} = {}) {
  if (draft.scheduled_at && !draft.when) draft = { ...draft, when: "later", local_time: String(draft.scheduled_at).slice(0, 16) };
  const choices = composerChoices(env);
  const platforms = composerPlatforms(env);
  const brandId = draft.profile_id || post?.profile_id || selectedBrandId || profiles[0]?.id || "";
  const requested = draft.platform || post?.platform || draft.requested_platform || "";
  const requestedChoice = choices.find((choice) => choice.id === requested);
  const platform = post?.platform && requestedChoice
    ? requested
    : (requestedChoice?.live ? requested : "") || platforms[0] || "facebook";
  const selectedChoice = choices.find((choice) => choice.id === platform);
  const pendingNote = selectedChoice && !selectedChoice.live ? selectedChoice.reason : "";
  const pendingChoices = choices.filter((choice) => !choice.live);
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
  const later = Boolean(draft.when === "later" || draft.scheduled_at || post?.scheduled_at);
  const whenValue = draft.local_time || (post?.scheduled_at ? post.scheduled_at.slice(0, 16) : "");
  const madeWithAi = draft.made_with_ai === "1" || draft.made_with_ai === "on" || Boolean(post?.made_with_ai);
  const madeForKids = draft.made_for_kids === "1" || draft.made_for_kids === "on" || Boolean(post?.made_for_kids);
  const category = draft.youtube_category_id || post?.youtube_category_id || "";
  const playlist = draft.youtube_playlist_id || post?.youtube_playlist_id || "";
  const thumbId = draft.thumbnail_asset_id || post?.thumbnail_asset_id || "";
  const overlay = draft.thumbnail_overlay_text || post?.thumbnail_overlay_text || "";
  const coverMs = draft.cover_timestamp_ms ?? post?.cover_timestamp_ms ?? "";
  const thumbAsset = thumbId ? engine.store.getAsset(thumbId) : null;
  const mediaAsset = assets[0];
  const evergreenItem = post ? engine.store.evergreen.findByPost(post.id) : null;
  const evergreenOn = Boolean(draft.evergreen === "1" || draft.evergreen === "on" || post?.evergreen || evergreenItem);
  const evergreenHooks = draft.evergreen_hooks ?? (evergreenItem?.evergreen_hooks || []).join("\n");
  const evergreenCooldown = draft.evergreen_cooldown_days || evergreenItem?.evergreen_cooldown_days || 30;
  const vault = engine.listEvergreen({ profile_id: brandId }).items || [];
  const liveScore =
    post?.quality_score ||
    scoreDraft(
      {
        platform,
        title,
        description: caption,
        caption,
        tags: String(tags)
          .split(/[,\s]+/)
          .filter(Boolean),
        media: mediaIds,
        media_content_type: mediaAsset?.mime,
        thumbnail_asset_id: thumbId,
        thumbnail_overlay_text: overlay,
        cover_timestamp_ms: coverMs === "" ? null : Number(coverMs),
        youtube_category_id: category,
        youtube_playlist_id: playlist,
        scheduled_at: post?.scheduled_at || null,
      },
      {
        brand: engine.store.getProfile(brandId) || {},
        memory: engine.store.getProfile(brandId) ? engine.store.brandMemory.view(engine.store.getProfile(brandId)) : {},
        thumbnailBytes: thumbAsset?.media_path ? readFileSync(thumbAsset.media_path) : null,
        mediaBytes: mediaAsset?.media_path ? readFileSync(mediaAsset.media_path) : null,
      },
    );

  if (!profiles.length) {
    return `<header class="page-head reveal"><div><h1>New Post</h1><p>Create a brand first. Then you can write a post here.</p></div></header>
<section class="panel"><p>Posts belong to a brand. Create one to start composing.</p><a class="btn yes" href="/?tab=start">Create a brand</a></section>`;
  }

  const spaced = post?.schedule_adjusted;
  const duplicateNotice = duplicate || post?.duplicate_warning;
  const floor = post?.quality_floor;
  return `<header class="page-head reveal"><div><p class="compose-back"><a class="btn quiet" href="/owner">${icon("back")}Back to Approvals</a></p><h1>${editing ? "Edit post" : "New Post"}</h1><p>Write the caption, add hashtags or mentions, and attach images or video. Nothing goes live until you approve it.</p></div></header>
<nav class="compose-tabs" aria-label="Composer modes">
<a href="/workspace/compose${brandId ? `?brand=${encodeURIComponent(brandId)}` : ""}"${draft.tab === "csv" ? "" : ' aria-current="page"'}>Write a post</a>
<a href="/workspace/compose?tab=csv${brandId ? `&brand=${encodeURIComponent(brandId)}` : ""}"${draft.tab === "csv" ? ' aria-current="page"' : ""}>Bulk CSV Import</a>
</nav>
${draft.tab === "csv" ? csvImportPanel() : ""}
${draft.tab === "csv" ? "" : `${error ? `<p class="error" role="alert">${esc(error)}</p>` : ""}
${spaced ? `<p class="ok" role="status">This time was moved from ${esc(spaced.original_scheduled_at)} to ${esc(spaced.adjusted_scheduled_at)} so it stays at least ${esc(String(spaced.min_gap_hours))} hours from another post on this brand and platform.</p>` : ""}
${duplicateNotice ? `<div class="note" role="status"><p>${esc(duplicateNotice.message || duplicateNotice.reason)}</p>${(duplicateNotice.fix_hints || []).map((hint) => `<p>${esc(hint)}</p>`).join("")}<p>Change the caption or media, or queue it anyway if you meant to repeat it.</p></div>` : ""}
${floor ? `<p class="note" role="status">This draft is still under 85 after automatic polish. ${(floor.remaining || []).map((line) => esc(line)).join(" ")}</p>` : ""}
<div class="note" data-compliance hidden role="status"></div>
<p class="error" data-upload-warnings hidden role="status"></p>
<form class="composer panel" method="post" action="/workspace/compose" data-composer enctype="application/x-www-form-urlencoded">
${editing ? `<input type="hidden" name="post_id" value="${esc(post.id)}" />` : ""}
<div class="composer-grid">
<label>Brand
<select name="profile_id" data-composer-brand required>${profiles.map((profile) => option(profile.id, profile.name || profile.id, profile.id === brandId)).join("")}</select>
</label>
<label>Platform
<select name="platform" data-composer-platform required>${choices.map((choice) => `<option value="${esc(choice.id)}"${choice.id === platform ? " selected" : ""}${choice.live ? "" : " disabled"}>${esc(choice.live ? choice.label : choice.pill || `${choice.label} · Awaiting approval`)}</option>`).join("")}</select>
</label>
${post && selectedChoice && !selectedChoice.live ? `<input type="hidden" name="platform" value="${esc(platform)}" />` : ""}
</div>
${pendingNote ? `<p class="note platform-pending" role="status">${esc(pendingNote)}</p>` : ""}
${pendingChoices.length ? `<p class="platform-pending-row">${pendingChoices.map((choice) => `<span class="pill warn">${esc(choice.pill)}</span>`).join("")}</p>` : ""}
<p class="hint" data-media-hint${hint ? "" : " hidden"}>${esc(hint || "")}</p>
<div class="score-board" data-score-board>
<div class="score-row"><span class="score-pill" data-score-pill data-bracket="${esc(liveScore.bracket)}">${esc(String(liveScore.total))} / 100</span>
<span class="note" data-score-subs>Title ${esc(String(liveScore.title_score ?? liveScore.subscores?.title ?? "—"))}${liveScore.thumbnail_score != null ? ` · Thumbnail ${esc(String(liveScore.thumbnail_score))}` : ""}</span></div>
<details class="score-hints"><summary>What would raise this score</summary><ul data-score-hints>${(liveScore.improvements || []).map((line) => `<li>${esc(line)}</li>`).join("") || "<li>This draft is in good shape.</li>"}</ul></details>
<p class="note" data-best-slot>Next peak window: <time data-next-slot>${esc(liveScore.subscores?.timing?.recommended_next_slot || "")}</time> <button type="button" class="btn quiet" data-use-best-time>Use best time</button></p>
</div>
<div data-youtube-fields${platform === "youtube" ? "" : " hidden"}>
<div class="field-head"><label for="composer-title">Title</label><span class="counter" data-count-for="title"><b data-count>${String(title).length}</b> / 100 · 60 visible</span></div>
<input id="composer-title" name="title" type="text" maxlength="100" value="${esc(title)}" data-limit="100" />
<p class="note" data-title-visible>${esc(String(title).slice(0, 60))}${String(title).length > 60 ? "…" : ""}</p>
<label>Category
<select name="youtube_category_id" data-youtube-category>
<option value="">Choose a category</option>
${YOUTUBE_CATEGORIES.map((row) => option(row.id, `${row.label}`, row.id === category)).join("")}
</select>
</label>
<label>Playlist
<select name="youtube_playlist_id" data-youtube-playlist>
<option value="">No playlist</option>
${playlist ? `<option value="${esc(playlist)}" selected>${esc(playlist)}</option>` : ""}
</select>
</label>
<p class="note" data-shorts-note hidden>YouTube custom thumbnails apply to long-form videos. Shorts use frame-picking in the YouTube mobile app.</p>
<label class="confirm-row"><input type="checkbox" name="made_for_kids" value="1"${madeForKids ? " checked" : ""} /><span>Made for kids</span></label>
<p class="note">Leave this off unless the video is made for kids. The default is Not made for kids.</p>
</div>
<label class="confirm-row"><input type="checkbox" name="made_with_ai" value="1"${madeWithAi ? " checked" : ""} /><span>Made with AI</span></label>
<p class="note">Optional. Instagram, TikTok, and YouTube receive this disclosure when their APIs support it.</p>
<div class="ai-compose-bar">
<button type="button" class="btn no" data-ai-copy>${aiCredits?.byok_configured ? "AI Draft Copy (Free with your own AI key)" : "AI Draft Copy (1 credit / Free with your own AI key)"}</button>
<button type="button" class="btn no" data-ai-image>${aiCredits?.byok_configured ? "AI Generate Image (Free with your own AI key)" : "AI Generate Image (5 credits / Free with your own AI key)"}</button>
<span class="note" data-ai-status></span>
</div>
<label class="ai-topic">Topic or goal
<input type="text" data-ai-topic maxlength="400" placeholder="What should this post be about?" />
</label>
<div class="field-head"><label for="composer-caption" data-caption-label>${esc(limits.label)}</label><span class="counter" data-count-for="caption"><b data-count>${String(caption).length.toLocaleString("en-US")}</b> / ${limits.text.toLocaleString("en-US")}<span class="sr-only"> characters for ${esc(PLATFORM_LABELS[platform] || platform)}</span></span></div>
<textarea id="composer-caption" name="caption" rows="7" data-composer-caption data-limit="${limits.text}">${esc(caption)}</textarea>
<p class="note" data-above-fold hidden>Above the fold (first 150 characters): <span data-fold-preview>${esc(String(caption).slice(0, 150))}</span></p>
<section class="dropzone" data-dropzone tabindex="0">
<input class="sr-only" id="composer-files" type="file" accept="${WEB_MEDIA_ACCEPT}" multiple data-file-input />
<p><strong>Drag &amp; drop images or videos here, or click to browse</strong></p>
<p class="note">JPG, PNG, WebP, GIF, MP4, MOV, or WebM. Up to 100 MB each. Up to 10 items.</p>
<p class="error" data-upload-error hidden role="alert"></p>
<div class="upload-progress" data-upload-progress hidden><span data-upload-label>Uploading…</span><progress max="100" value="0" data-upload-bar></progress></div>
</section>
<ol class="media-list" data-media-list>${assets.map((asset, index) => mediaCard(asset, index)).join("")}</ol>
<section class="cover-studio" data-cover-studio hidden>
<h2>Video Cover / Thumbnail</h2>
<div class="cover-tabs" role="tablist">
<button type="button" class="btn quiet" data-cover-tab="upload" aria-pressed="true">Upload custom thumbnail</button>
<button type="button" class="btn quiet" data-cover-tab="frame" aria-pressed="false">Grab frame &amp; add text</button>
</div>
<div data-cover-upload>
<label class="dropzone" data-thumb-drop tabindex="0">
<input class="sr-only" type="file" accept="image/jpeg,image/png,image/webp" data-thumb-input />
<p><strong>Drop a JPG, PNG, or WebP under 2 MB, or click to browse</strong></p>
<p class="note">1280×720 is the YouTube 16:9 recommendation. AI-generated covers work here.</p>
</label>
</div>
<div data-cover-frame hidden>
<video data-cover-video muted playsinline controls></video>
<label>Frame <input type="range" min="0" max="1000" value="0" data-cover-scrub /></label>
<label>Headline <input type="text" maxlength="40" name="thumbnail_overlay_text" value="${esc(overlay)}" data-overlay-text placeholder="0–5 punchy words" /></label>
<label class="confirm-row"><input type="checkbox" data-safe-zone checked /><span>Show 16:9 / 9:16 safe-zone guide</span></label>
<canvas data-cover-canvas width="1280" height="720"></canvas>
<button type="button" class="btn yes" data-save-frame>Save this cover</button>
</div>
<p class="note" data-tiktok-cover-note hidden>TikTok uses a frame timestamp rather than an uploaded cover image.</p>
<div class="cover-preview-row" data-cover-preview>${thumbAsset ? `<img src="/media/assets/${esc(thumbAsset.id)}" alt="Current cover" />` : ""}</div>
<input type="hidden" name="thumbnail_asset_id" value="${esc(thumbId)}" data-thumb-id />
<input type="hidden" name="cover_timestamp_ms" value="${esc(String(coverMs))}" data-cover-ms />
<input type="hidden" name="video_duration_ms" value="${esc(String(draft.video_duration_ms || post?.video_duration_ms || ""))}" data-video-duration />
</section>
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
<div class="chip-row" data-youtube-tag-suggest hidden></div>
</div>
<fieldset class="choices"><legend>When should this post go out?</legend>
<label class="choice"><input type="radio" name="when" value="now"${later ? "" : " checked"} /><span><strong>Publish immediately on Approve</strong></span></label>
<label class="choice"><input type="radio" name="when" value="later"${later ? " checked" : ""} /><span><strong>Pick a date and time</strong></span></label>
</fieldset>
<label>Date and time
<input name="local_time" type="datetime-local" value="${esc(whenValue)}"${post?.scheduled_at ? ` data-utc="${esc(post.scheduled_at)}"` : ""} />
</label>
<p class="note" data-zone></p>
<input type="hidden" name="utc_at" value="" />
<label class="confirm-row"><input type="checkbox" name="evergreen" value="1"${evergreenOn ? " checked" : ""} data-evergreen-toggle /><span>Save as Evergreen</span></label>
<p class="note">Evergreen posts can refill a cadence gap later with no AI calls. Recycled copies wait for Review unless Auto-post is on and the score is 90 or higher.</p>
<label>Hook variations
<textarea name="evergreen_hooks" rows="3" maxlength="840" placeholder="Optional. One alternate opening per line, up to 3." data-evergreen-hooks>${esc(evergreenHooks)}</textarea>
</label>
<label>Cooldown days
<input type="number" name="evergreen_cooldown_days" min="1" max="365" value="${esc(String(evergreenCooldown))}" />
</label>
<p class="composer-format"><button class="btn no" type="button" data-auto-format>Auto-format for platform</button></p>
<div class="composer-actions compose-save">
<a class="btn quiet" href="/owner">Cancel</a>
<button class="btn yes" type="submit" data-busy-label="Saving"${selectedChoice && !selectedChoice.live && !editing ? " disabled" : ""}><span data-label>${editing ? "Save changes" : "Save draft"}</span></button>
${duplicateNotice ? `<button class="btn no" type="submit" name="allow_duplicate" value="1">Queue anyway</button>` : ""}
<a class="btn no" href="/owner">Review</a>
</div>
</form>
${evergreenVaultPanel(vault)}`}
`;
}

function csvImportPanel() {
  return `<section class="panel csv-import" data-csv-import>
<h2>Bulk CSV Import</h2>
<p>Load up to 30 days of posts with zero AI calls. Preview every row, then save them as Review drafts.</p>
<p class="note">Import doesn't check copyright. You confirm you have rights to every caption and media file in this file.</p>
<p><a class="btn quiet" href="/workspace/compose/sample-csv" download="postpath-sample.csv">Download sample CSV</a></p>
<label class="dropzone" data-csv-drop tabindex="0">
<input class="sr-only" type="file" accept=".csv,text/csv" data-csv-file />
<p><strong>Drag and drop a CSV, or click to browse</strong></p>
</label>
<label>Or paste CSV
<textarea rows="8" data-csv-text placeholder="brand,platform,caption,title,description,tags,media_url,scheduled_at,evergreen"></textarea>
</label>
<div class="composer-actions">
<button type="button" class="btn no" data-csv-preview>Preview rows</button>
<button type="button" class="btn yes" data-csv-import disabled>Import All as Review Drafts</button>
</div>
<p class="note" data-csv-status role="status"></p>
<div class="csv-preview-wrap" data-csv-preview-wrap hidden>
<table class="csv-preview" data-csv-table>
<thead><tr><th>Row</th><th>Brand</th><th>Platform</th><th>Peak time</th><th>Score</th><th>Notes</th></tr></thead>
<tbody></tbody>
</table>
<ol class="csv-preview-cards" data-csv-cards></ol>
</div>
</section>`;
}

function evergreenVaultPanel(vault) {
  const rows = (vault || [])
    .map(
      (item) => `<li class="evergreen-row" data-evergreen-id="${esc(item.id)}">
<strong>${esc(item.platform)}</strong>
<span>${esc((item.caption || item.title || "").slice(0, 90))}</span>
<span class="note">${item.eligible ? "Ready to recycle" : "Cooling down"} · ${esc(String(item.recycle_count || 0))} recycles</span>
<button type="button" class="btn quiet" data-recycle-evergreen="${esc(item.id)}">Recycle</button>
</li>`,
    )
    .join("");
  return `<section class="panel evergreen-vault" data-evergreen-vault>
<div class="cadence-head"><h2>Evergreen Vault</h2>
<form method="post" action="/workspace/compose/fill-evergreen"><button class="btn quiet" type="submit">Fill gaps from Evergreen</button></form></div>
${rows ? `<ul>${rows}</ul>` : `<p class="note">Mark a post as Evergreen to keep a zero-AI backup for cadence gaps.</p>`}
</section>`;
}
