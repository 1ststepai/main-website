(() => {
  const csvRoot = document.querySelector("[data-csv-import]");
  if (csvRoot) bindCsvImport(csvRoot);
  document.querySelectorAll("[data-recycle-evergreen]").forEach((button) => {
    button.addEventListener("click", async () => {
      button.disabled = true;
      try {
        const response = await fetch("/workspace/compose/fill-evergreen", {
          method: "POST",
          headers: { "content-type": "application/json", accept: "application/json" },
          body: JSON.stringify({ evergreen_id: button.dataset.recycleEvergreen }),
        });
        if (response.ok) location.href = "/owner?saved=1";
      } finally {
        button.disabled = false;
      }
    });
  });

  const form = document.querySelector("[data-composer]");
  if (!form) return;
  if (new URLSearchParams(location.search).get("focus") === "media") {
    form.querySelector("[data-dropzone]")?.focus();
    form.querySelector("[data-dropzone]")?.scrollIntoView({ block: "center" });
  }

  const caption = form.querySelector("[data-composer-caption]");
  const title = form.querySelector("#composer-title");
  const platform = form.querySelector("[data-composer-platform]");
  const brand = form.querySelector("[data-composer-brand]");
  const dropzone = form.querySelector("[data-dropzone]");
  const fileInput = form.querySelector("[data-file-input]");
  const mediaList = form.querySelector("[data-media-list]");
  if (!caption || !platform || !brand || !dropzone || !fileInput || !mediaList) return;
  const errorBox = form.querySelector("[data-upload-error]");
  const progressWrap = form.querySelector("[data-upload-progress]");
  const progressBar = form.querySelector("[data-upload-bar]");
  const progressLabel = form.querySelector("[data-upload-label]");
  const hint = form.querySelector("[data-media-hint]");
  const youtubeFields = form.querySelector("[data-youtube-fields]");
  const youtubeTags = form.querySelector("[data-youtube-tags]");
  const tagField = form.querySelector("[data-youtube-tag-field]");
  const hashtagInput = form.querySelector("[data-hashtag-input]");
  const mentionInput = form.querySelector("[data-mention-input]");
  const hashtagChips = form.querySelector("[data-hashtag-chips]");
  const mentionChips = form.querySelector("[data-mention-chips]");
  const hashtagCount = form.querySelector("[data-hashtag-count]");
  const board = form.querySelector("[data-suggest-board]");
  if (!board) return;
  const picker = form.querySelector('input[name="local_time"]');
  const utc = form.querySelector('input[name="utc_at"]');
  const coverStudio = form.querySelector("[data-cover-studio]");
  const coverVideo = form.querySelector("[data-cover-video]");
  const coverCanvas = form.querySelector("[data-cover-canvas]");
  const coverScrub = form.querySelector("[data-cover-scrub]");
  const overlayInput = form.querySelector("[data-overlay-text]");
  const thumbId = form.querySelector("[data-thumb-id]");
  const coverMs = form.querySelector("[data-cover-ms]");
  const durationField = form.querySelector("[data-video-duration]");
  const scorePill = form.querySelector("[data-score-pill]");
  let scoreTimer = 0;

  const ACCEPT = new Set(["image/jpeg", "image/png", "image/webp", "image/gif", "video/mp4", "video/quicktime", "video/webm"]);
  const MAX_BYTES = 100 * 1024 * 1024;
  const MAX_ITEMS = 10;
  const HINTS = {
    instagram: "Instagram requires at least 1 image or video.",
    youtube: "YouTube requires a video file.",
    tiktok: "TikTok requires a video file.",
    pinterest: "Pinterest requires an image.",
  };
  const LIMITS = {
    facebook: { text: 2200, title: 0, label: "Caption" },
    instagram: { text: 2200, title: 0, label: "Caption" },
    youtube: { text: 5000, title: 100, label: "Description" },
    tiktok: { text: 2200, title: 0, label: "Caption" },
    linkedin: { text: 3000, title: 0, label: "Caption" },
    pinterest: { text: 800, title: 100, label: "Description" },
  };
  const GUIDES = {
    instagram: "3–5 hashtags is the usual sweet spot on Instagram.",
    tiktok: "A few specific hashtags work better than a long list on TikTok.",
    youtube: "YouTube uses the tags list for discovery. Keep them specific.",
    linkedin: "LinkedIn usually needs only 1–3 hashtags.",
    facebook: "Facebook posts rarely need more than a couple of hashtags.",
  };

  const dismissed = new Set();
  let uploading = 0;
  let suggestTimer = 0;
  let dragId = "";

  const mediaIds = () => [...mediaList.querySelectorAll("[data-media-id]")].map((card) => card.dataset.mediaId);

  function showError(message) {
    if (!errorBox) return;
    errorBox.hidden = !message;
    errorBox.textContent = message || "";
  }

  function showUploadWarnings(warnings) {
    const box = form.querySelector("[data-upload-warnings]");
    if (!box) return;
    const lines = Array.isArray(warnings) ? warnings.filter(Boolean) : [];
    box.hidden = !lines.length;
    box.textContent = lines.join(" ");
  }

  function showCompliance(issues, hints) {
    const box = form.querySelector("[data-compliance]");
    if (!box) return;
    const lines = [...(issues || []), ...(hints || [])].filter(Boolean);
    box.hidden = !lines.length;
    box.innerHTML = lines.map((line) => `<p>${line.replace(/[&<>]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[ch]))}</p>`).join("");
  }

  function formatSize(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  function inferMime(file) {
    if (ACCEPT.has(file.type)) return file.type;
    const ext = String(file.name || "").split(".").pop().toLowerCase();
    return { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif", mp4: "video/mp4", mov: "video/quicktime", webm: "video/webm" }[ext] || file.type;
  }

  function currentTags() {
    return String(tagField?.value || "")
      .split(/[,\s]+/)
      .map((tag) => tag.replace(/^#/, "").trim())
      .filter(Boolean);
  }

  function setTags(tags) {
    if (tagField) tagField.value = [...new Set(tags)].join(", ");
  }

  function hashtagsInCaption() {
    return [...String(caption.value || "").matchAll(/#([\p{L}\p{N}_]{2,30})/gu)].map((match) => `#${match[1]}`);
  }

  function mentionsInCaption() {
    return [...String(caption.value || "").matchAll(/@([A-Za-z0-9._]{2,30})/g)].map((match) => `@${match[1]}`);
  }

  function renderChips() {
    const tags = platform.value === "youtube" ? currentTags().map((tag) => `#${tag}`) : [...new Set(hashtagsInCaption())];
    hashtagChips.innerHTML = tags
      .map((tag) => `<button type="button" class="chip-pill" data-remove-tag="${tag}">${tag}<span class="sr-only"> Remove</span></button>`)
      .join("");
    mentionChips.innerHTML = [...new Set(mentionsInCaption())]
      .map((handle) => `<button type="button" class="chip-pill" data-remove-mention="${handle}">${handle}<span class="sr-only"> Remove</span></button>`)
      .join("");
    if (hashtagCount) hashtagCount.textContent = `${tags.length} hashtag${tags.length === 1 ? "" : "s"}`;
  }

  function insertText(value) {
    const start = caption.selectionStart ?? caption.value.length;
    const end = caption.selectionEnd ?? start;
    const before = caption.value.slice(0, start);
    const after = caption.value.slice(end);
    const padBefore = before && !/\s$/.test(before) ? " " : "";
    const padAfter = after && !/^\s/.test(after) ? " " : "";
    caption.value = `${before}${padBefore}${value}${padAfter}${after}`;
    caption.focus();
    const caret = (before + padBefore + value).length;
    caption.setSelectionRange(caret, caret);
    caption.dispatchEvent(new Event("input", { bubbles: true }));
  }

  function addHashtag(raw) {
    const tag = `#${String(raw || "").replace(/^#/, "").replace(/[^\p{L}\p{N}_]/gu, "").slice(0, 30)}`;
    if (tag.length < 3) return;
    if (platform.value === "youtube") {
      const tags = currentTags();
      const bare = tag.slice(1);
      if (!tags.includes(bare)) tags.push(bare);
      setTags(tags);
    } else if (!hashtagsInCaption().map((item) => item.toLowerCase()).includes(tag.toLowerCase())) {
      insertText(tag);
    }
    renderChips();
    queueSuggest();
  }

  function addMention(raw) {
    const handle = `@${String(raw || "").replace(/^@/, "").replace(/[^A-Za-z0-9._]/g, "").slice(0, 30)}`;
    if (handle.length < 3) return;
    if (!mentionsInCaption().map((item) => item.toLowerCase()).includes(handle.toLowerCase())) insertText(handle);
    renderChips();
    queueSuggest();
  }

  function syncPlatform() {
    const limits = LIMITS[platform.value] || LIMITS.facebook;
    caption.dataset.limit = String(limits.text);
    form.querySelector("[data-caption-label]").textContent = limits.label;
    youtubeFields.hidden = platform.value !== "youtube";
    youtubeTags.hidden = platform.value !== "youtube";
    const fold = form.querySelector("[data-above-fold]");
    if (fold) fold.hidden = platform.value !== "youtube";
    syncCoverStudio();
    queueScore();
    const mediaHint = HINTS[platform.value] || "";
    hint.hidden = !mediaHint || mediaIds().length > 0;
    hint.textContent = mediaHint;
    const guide = form.querySelector("[data-hashtag-guide]");
    if (guide) guide.childNodes[0].textContent = `${GUIDES[platform.value] || "Use only the hashtags that match this post."} `;
    updateCounts();
    renderChips();
    queueSuggest();
  }

  function updateCounts() {
    const limits = LIMITS[platform.value] || LIMITS.facebook;
    const capCount = form.querySelector('[data-count-for="caption"]');
    capCount.querySelector("[data-count]").textContent = caption.value.length.toLocaleString("en-US");
    capCount.toggleAttribute("data-over", caption.value.length > limits.text);
    capCount.innerHTML = `<b data-count>${caption.value.length.toLocaleString("en-US")}</b> / ${limits.text.toLocaleString("en-US")}<span class="sr-only"> characters</span>`;
    if (title) {
      const titleCount = form.querySelector('[data-count-for="title"]');
      titleCount.querySelector("[data-count]").textContent = String(title.value.length);
      titleCount.toggleAttribute("data-over", title.value.length > 100);
      const visible = form.querySelector("[data-title-visible]");
      if (visible) visible.textContent = title.value.length > 60 ? `${title.value.slice(0, 60)}…` : title.value;
    }
    const foldPreview = form.querySelector("[data-fold-preview]");
    if (foldPreview) foldPreview.textContent = caption.value.slice(0, 150);
  }

  function renderGroup(kind, rows) {
    const group = board.querySelector(`[data-suggest-group="${kind}"] ol`);
    if (!group) return;
    if (!rows?.length) {
      group.innerHTML = `<li class="note">Suggestions appear as you write.</li>`;
      return;
    }
    group.innerHTML = rows
      .map(
        (row) => `<li class="suggest-item" data-kind="${kind}" data-value="${row.value}" data-score="${row.score}">
<span class="suggest-value">${row.value}</span>
<span class="suggest-badge">${row.badge}</span>
<span class="suggest-score">${row.score}</span>
<button type="button" class="btn quiet" data-accept>Add</button>
<button type="button" class="btn quiet" data-dismiss>Ignore</button>
</li>`,
      )
      .join("");
  }

  async function refreshSuggestions() {
    try {
      const response = await fetch("/workspace/compose/suggest", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({
          profile_id: brand.value,
          platform: platform.value,
          text: caption.value,
          title: title?.value || "",
          tags: currentTags(),
          dismissed: [...dismissed],
        }),
      });
      if (!response.ok) return;
      const data = await response.json();
      renderGroup("hashtag", data.hashtags);
      renderGroup("keyword", data.keywords);
      renderGroup("mention", data.mentions);
    } catch {
      // Keep the last suggestions if the refresh fails.
    }
  }

  function queueSuggest() {
    clearTimeout(suggestTimer);
    suggestTimer = setTimeout(refreshSuggestions, 300);
  }

  function firstVideoCard() {
    return [...mediaList.querySelectorAll("[data-media-id]")].find((card) => card.querySelector("video"));
  }

  function syncCoverStudio() {
    if (!coverStudio) return;
    const videoCard = firstVideoCard();
    coverStudio.hidden = !videoCard;
    const tiktokNote = form.querySelector("[data-tiktok-cover-note]");
    if (tiktokNote) tiktokNote.hidden = platform.value !== "tiktok";
    if (videoCard && coverVideo) {
      const src = videoCard.querySelector("video")?.getAttribute("src") || "";
      if (src && coverVideo.getAttribute("src") !== src) coverVideo.src = src;
    }
  }

  function drawCover() {
    if (!coverCanvas || !coverVideo) return;
    const ctx = coverCanvas.getContext("2d");
    const w = coverCanvas.width;
    const h = coverCanvas.height;
    ctx.fillStyle = "#0b1220";
    ctx.fillRect(0, 0, w, h);
    if (coverVideo.videoWidth) {
      const scale = Math.max(w / coverVideo.videoWidth, h / coverVideo.videoHeight);
      const dw = coverVideo.videoWidth * scale;
      const dh = coverVideo.videoHeight * scale;
      ctx.drawImage(coverVideo, (w - dw) / 2, (h - dh) / 2, dw, dh);
    }
    const text = String(overlayInput?.value || "").trim();
    if (text) {
      ctx.fillStyle = "rgba(6, 9, 19, 0.62)";
      ctx.fillRect(48, h - 210, w - 96, 120);
      ctx.fillStyle = "#22d3ee";
      ctx.fillRect(48, h - 210, 12, 120);
      ctx.fillStyle = "#f8fafc";
      ctx.font = "700 64px Inter, sans-serif";
      ctx.fillText(text.slice(0, 28), 80, h - 132);
    }
    if (form.querySelector("[data-safe-zone]")?.checked) {
      ctx.strokeStyle = "rgba(34, 211, 238, 0.85)";
      ctx.lineWidth = 3;
      ctx.strokeRect(64, 36, w - 128, h - 72);
      ctx.strokeStyle = "rgba(251, 191, 36, 0.9)";
      ctx.strokeRect(w - 220, h - 90, 180, 54);
    }
  }

  async function uploadBlob(blob, filename) {
    const file = new File([blob], filename, { type: blob.type || "image/jpeg" });
    return uploadFile(file, { asThumbnail: true });
  }

  async function refreshScore() {
    try {
      const response = await fetch("/workspace/compose/score", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({
          profile_id: brand.value,
          platform: platform.value,
          title: title?.value || "",
          caption: caption.value,
          description: caption.value,
          tags: currentTags(),
          media: mediaIds(),
          thumbnail_asset_id: thumbId?.value || "",
          thumbnail_overlay_text: overlayInput?.value || "",
          cover_timestamp_ms: coverMs?.value || "",
          youtube_category_id: form.querySelector("[data-youtube-category]")?.value || "",
          youtube_playlist_id: form.querySelector("[data-youtube-playlist]")?.value || "",
          scheduled_at: utc?.value || "",
          when: form.querySelector('input[name="when"]:checked')?.value || "now",
        }),
      });
      if (!response.ok) return;
      const data = await response.json();
      const score = data.quality_score || {};
      if (scorePill) {
        scorePill.textContent = `${score.total ?? 0} / 100`;
        scorePill.dataset.bracket = score.bracket || "";
      }
      const hints = form.querySelector("[data-score-hints]");
      if (hints) hints.innerHTML = (score.improvements || []).map((line) => `<li>${line}</li>`).join("") || "<li>This draft is in good shape.</li>";
      const subs = form.querySelector("[data-score-subs]");
      if (subs) {
        const titleScore = score.title_score ?? score.subscores?.title;
        subs.textContent = `Title ${titleScore ?? "—"}${score.thumbnail_score != null ? ` · Thumbnail ${score.thumbnail_score}` : ""}`;
      }
      const next = form.querySelector("[data-next-slot]");
      if (next) next.textContent = score.subscores?.timing?.recommended_next_slot || "";
      showCompliance(data.compliance_issues, data.fix_hints);
      const tagSuggest = form.querySelector("[data-youtube-tag-suggest]");
      if (tagSuggest && platform.value === "youtube") {
        tagSuggest.hidden = false;
      }
    } catch {
      // Keep the last score if refresh fails.
    }
  }

  function queueScore() {
    clearTimeout(scoreTimer);
    scoreTimer = setTimeout(refreshScore, 280);
  }

  function addMediaCard(asset, file) {
    const item = document.createElement("li");
    item.className = "media-card";
    item.dataset.mediaId = asset.id;
    item.draggable = true;
    const local = file ? URL.createObjectURL(file) : asset.url;
    const video = String(asset.mime || "").startsWith("video/");
    if (video) {
      const preview = document.createElement("video");
      preview.src = local;
      preview.muted = true;
      preview.playsInline = true;
      preview.preload = "metadata";
      item.append(preview);
      const badge = document.createElement("span");
      badge.className = "media-badge";
      badge.textContent = "Video";
      item.append(badge);
    } else {
      const preview = document.createElement("img");
      preview.src = local;
      preview.alt = "";
      item.append(preview);
    }
    const meta = document.createElement("div");
    meta.className = "media-meta";
    const name = document.createElement("strong");
    name.textContent = asset.filename || file?.name || "upload";
    const size = document.createElement("span");
    size.textContent = formatSize(asset.size || file?.size || 0);
    meta.append(name, size);
    const tools = document.createElement("div");
    tools.className = "media-tools";
    for (const [label, move] of [["Up", "-1"], ["Down", "1"]]) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "btn quiet";
      button.dataset.move = move;
      button.textContent = label;
      tools.append(button);
    }
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "btn quiet danger";
    remove.setAttribute("data-remove-media", "");
    remove.textContent = "Remove";
    tools.append(remove);
    const hidden = document.createElement("input");
    hidden.type = "hidden";
    hidden.name = "media";
    hidden.value = asset.id;
    item.append(meta, tools, hidden);
    mediaList.append(item);
  }

  function uploadFile(file, { asThumbnail = false } = {}) {
    return new Promise(async (resolve, reject) => {
      const mime = inferMime(file);
      if (asThumbnail) {
        if (!["image/jpeg", "image/png", "image/webp"].includes(mime)) {
          reject(new Error("Thumbnails must be a JPG, PNG, or WebP image."));
          return;
        }
        if (file.size > 2 * 1024 * 1024) {
          reject(new Error("Thumbnails must be under 2 MB."));
          return;
        }
      } else if (!ACCEPT.has(mime)) {
        reject(new Error("That file type is not supported. Use a JPG, PNG, WebP, GIF, MP4, MOV, or WebM file."));
        return;
      }
      if (!asThumbnail && file.size > MAX_BYTES) {
        reject(new Error("That file is larger than 100 MB. Choose a smaller image or video."));
        return;
      }
      if (!asThumbnail && mediaIds().length + uploading >= MAX_ITEMS) {
        reject(new Error("A post can have at most 10 images or videos."));
        return;
      }
      uploading += 1;
      progressWrap.hidden = false;
      try {
        const start = await fetch("/workspace/media/upload-url", {
          method: "POST",
          headers: { "content-type": "application/json", accept: "application/json" },
          body: JSON.stringify({ filename: file.name, mime, size: file.size, profile_id: brand.value }),
        });
        const started = await start.json();
        if (!start.ok) throw new Error(started.message || "The upload could not start.");
        const asset = await new Promise((done, fail) => {
          const xhr = new XMLHttpRequest();
          xhr.open("PUT", started.upload_url);
          xhr.setRequestHeader("content-type", mime);
          xhr.upload.onprogress = (event) => {
            if (!event.lengthComputable) return;
            const pct = Math.round((event.loaded / event.total) * 100);
            progressBar.value = pct;
            progressLabel.textContent = `Uploading ${file.name} · ${pct}%`;
          };
          xhr.onload = () => {
            try {
              const payload = JSON.parse(xhr.responseText || "{}");
              if (xhr.status >= 200 && xhr.status < 300 && payload.asset) done(payload.asset);
              else fail(new Error(payload.message || "The upload did not finish. Try again."));
            } catch {
              fail(new Error("The upload did not finish. Try again."));
            }
          };
          xhr.onerror = () => fail(new Error("The upload did not finish. Try again."));
          xhr.send(file);
        });
        if (asThumbnail) {
          if (thumbId) thumbId.value = asset.id;
          const preview = form.querySelector("[data-cover-preview]");
          if (preview) preview.innerHTML = `<img src="/media/assets/${encodeURIComponent(asset.id)}" alt="Current cover" />`;
        } else {
          addMediaCard({ ...asset, url: `/media/assets/${encodeURIComponent(asset.id)}` }, file);
          showUploadWarnings(asset.warnings);
        }
        syncPlatform();
        resolve(asset);
      } catch (error) {
        reject(error);
      } finally {
        uploading -= 1;
        if (!uploading) {
          progressWrap.hidden = true;
          progressBar.value = 0;
        }
      }
    });
  }

  async function handleFiles(fileList) {
    showError("");
    for (const file of fileList) {
      try {
        await uploadFile(file);
      } catch (error) {
        showError(error.message);
      }
    }
  }

  dropzone?.addEventListener("click", (event) => {
    if (event.target.closest("button")) return;
    fileInput.click();
  });
  dropzone?.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      fileInput.click();
    }
  });
  ["dragenter", "dragover"].forEach((name) => {
    dropzone?.addEventListener(name, (event) => {
      event.preventDefault();
      dropzone.classList.add("is-over");
    });
  });
  ["dragleave", "drop"].forEach((name) => {
    dropzone?.addEventListener(name, (event) => {
      event.preventDefault();
      dropzone.classList.remove("is-over");
    });
  });
  dropzone?.addEventListener("drop", (event) => handleFiles(event.dataTransfer.files));
  fileInput?.addEventListener("change", () => {
    handleFiles(fileInput.files);
    fileInput.value = "";
  });

  mediaList?.addEventListener("click", (event) => {
    const card = event.target.closest("[data-media-id]");
    if (!card) return;
    if (event.target.closest("[data-remove-media]")) {
      card.remove();
      syncPlatform();
      return;
    }
    const move = event.target.closest("[data-move]");
    if (!move) return;
    const step = Number(move.dataset.move);
    if (step < 0 && card.previousElementSibling) card.previousElementSibling.before(card);
    if (step > 0 && card.nextElementSibling) card.nextElementSibling.after(card);
  });
  mediaList?.addEventListener("dragstart", (event) => {
    dragId = event.target.closest("[data-media-id]")?.dataset.mediaId || "";
  });
  mediaList?.addEventListener("dragover", (event) => event.preventDefault());
  mediaList?.addEventListener("drop", (event) => {
    event.preventDefault();
    const target = event.target.closest("[data-media-id]");
    const source = mediaList.querySelector(`[data-media-id="${dragId}"]`);
    if (source && target && source !== target) target.before(source);
  });

  hashtagInput?.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== ",") return;
    event.preventDefault();
    addHashtag(hashtagInput.value);
    hashtagInput.value = "";
  });
  mentionInput?.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== ",") return;
    event.preventDefault();
    addMention(mentionInput.value);
    mentionInput.value = "";
  });
  form.querySelector("[data-insert-hashtags]")?.addEventListener("click", () => {
    const tags = platform.value === "youtube" ? currentTags().map((tag) => `#${tag}`) : [...hashtagChips.querySelectorAll("[data-remove-tag]")].map((chip) => chip.dataset.removeTag);
    for (const tag of tags) {
      if (!hashtagsInCaption().map((item) => item.toLowerCase()).includes(tag.toLowerCase())) insertText(tag);
    }
  });
  hashtagChips?.addEventListener("click", (event) => {
    const chip = event.target.closest("[data-remove-tag]");
    if (!chip) return;
    const tag = chip.dataset.removeTag;
    caption.value = caption.value.replace(new RegExp(`(?:^|\\s)${tag}\\b`, "ig"), " ").replace(/\s+/g, " ").trim();
    if (platform.value === "youtube") setTags(currentTags().filter((item) => `#${item}` !== tag && item !== tag.replace(/^#/, "")));
    renderChips();
    queueSuggest();
  });
  mentionChips?.addEventListener("click", (event) => {
    const chip = event.target.closest("[data-remove-mention]");
    if (!chip) return;
    caption.value = caption.value.replace(new RegExp(`(?:^|\\s)${chip.dataset.removeMention}\\b`, "ig"), " ").replace(/\s+/g, " ").trim();
    renderChips();
    queueSuggest();
  });

  board?.addEventListener("click", (event) => {
    const item = event.target.closest(".suggest-item");
    if (!item) return;
    const value = item.dataset.value;
    const kind = item.dataset.kind;
    if (event.target.closest("[data-dismiss]")) {
      dismissed.add(value);
      item.remove();
      return;
    }
    if (!event.target.closest("[data-accept]")) return;
    if (kind === "hashtag") addHashtag(value);
    else if (kind === "mention") addMention(value);
    else if (platform.value === "youtube") {
      const tags = currentTags();
      if (!tags.includes(value)) tags.push(value);
      setTags(tags);
    } else insertText(value);
    item.classList.add("is-applied");
    item.querySelector("[data-accept]").textContent = "Added";
    item.querySelector("[data-accept]").disabled = true;
    renderChips();
    queueSuggest();
  });

  form.querySelector("[data-refresh-suggest]")?.addEventListener("click", refreshSuggestions);
  caption?.addEventListener("input", () => {
    updateCounts();
    renderChips();
    queueSuggest();
  });
  title?.addEventListener("input", () => {
    updateCounts();
    queueSuggest();
  });
  platform?.addEventListener("change", syncPlatform);
  brand?.addEventListener("change", queueSuggest);

  form.addEventListener("submit", (event) => {
    if (uploading) {
      event.preventDefault();
      showError("Wait for the upload to finish, then save.");
      return;
    }
    const mediaHint = HINTS[platform.value];
    if (mediaHint && !mediaIds().length) {
      event.preventDefault();
      hint.hidden = false;
      hint.textContent = mediaHint;
      showError(mediaHint);
      return;
    }
    if (picker?.value && utc) {
      const at = new Date(picker.dataset.utc && picker.value === picker.defaultValue ? picker.dataset.utc : picker.value);
      utc.value = Number.isNaN(at.getTime()) ? "" : at.toISOString();
    }
  });

  if (picker?.dataset.utc) {
    const at = new Date(picker.dataset.utc);
    const two = (n) => String(n).padStart(2, "0");
    picker.value = `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}T${two(at.getHours())}:${two(at.getMinutes())}`;
    picker.defaultValue = picker.value;
  }

  form.querySelectorAll("[data-cover-tab]").forEach((button) => {
    button.addEventListener("click", () => {
      const tab = button.dataset.coverTab;
      form.querySelector("[data-cover-upload]").hidden = tab !== "upload";
      form.querySelector("[data-cover-frame]").hidden = tab !== "frame";
      form.querySelectorAll("[data-cover-tab]").forEach((row) => row.setAttribute("aria-pressed", String(row === button)));
      if (tab === "frame") drawCover();
    });
  });
  const thumbDrop = form.querySelector("[data-thumb-drop]");
  const thumbInput = form.querySelector("[data-thumb-input]");
  thumbDrop?.addEventListener("click", () => thumbInput.click());
  thumbInput?.addEventListener("change", async () => {
    const file = thumbInput.files?.[0];
    if (!file) return;
    try {
      await uploadFile(file, { asThumbnail: true });
    } catch (error) {
      showError(error.message);
    }
  });
  coverVideo?.addEventListener("loadedmetadata", () => {
    if (durationField) durationField.value = String(Math.round((coverVideo.duration || 0) * 1000));
    const shorts = form.querySelector("[data-shorts-note]");
    if (shorts) shorts.hidden = !(platform.value === "youtube" && coverVideo.duration > 0 && coverVideo.duration <= 60);
    if (coverScrub) coverScrub.max = String(Math.max(1, Math.round((coverVideo.duration || 1) * 1000)));
    drawCover();
    queueScore();
  });
  coverScrub?.addEventListener("input", () => {
    coverVideo.currentTime = Number(coverScrub.value) / 1000;
    if (coverMs) coverMs.value = String(coverScrub.value);
  });
  coverVideo?.addEventListener("seeked", drawCover);
  overlayInput?.addEventListener("input", () => {
    drawCover();
    queueScore();
  });
  form.querySelector("[data-save-frame]")?.addEventListener("click", async () => {
    drawCover();
    const blob = await new Promise((resolve) => coverCanvas.toBlob(resolve, "image/jpeg", 0.86));
    if (!blob) return;
    try {
      await uploadBlob(blob, "cover.jpg");
      queueScore();
    } catch (error) {
      showError(error.message);
    }
  });
  async function postAi(path, body) {
    const status = form.querySelector("[data-ai-status]");
    if (status) status.textContent = "Working…";
    const response = await fetch(path, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(body),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.message || data.error || "AI request failed.");
    if (status) status.textContent = data.billing === "byok" ? "Used your own key. 0 credits." : `Used ${data.credits_spent || 0} credit${data.credits_spent === 1 ? "" : "s"}.`;
    return data;
  }

  form.querySelector("[data-ai-copy]")?.addEventListener("click", async () => {
    try {
      const data = await postAi("/api/ai/generate-copy", {
        profile_id: brand.value,
        platform: platform.value,
        topic: form.querySelector("[data-ai-topic]")?.value || caption.value || "this brand",
      });
      if (data.caption) caption.value = data.hashtags?.length && !data.caption.includes("#") ? `${data.caption}\n\n${data.hashtags.join(" ")}` : data.caption;
      if (title && data.title) title.value = data.title;
      caption.dispatchEvent(new Event("input"));
      title?.dispatchEvent(new Event("input"));
      const made = form.querySelector('input[name="made_with_ai"]');
      if (made) made.checked = true;
    } catch (error) {
      showError(error.message);
    }
  });

  form.querySelector("[data-ai-image]")?.addEventListener("click", async () => {
    try {
      const data = await postAi("/api/ai/generate-image", {
        profile_id: brand.value,
        prompt: form.querySelector("[data-ai-topic]")?.value || caption.value || title?.value || "brand photo",
        aspect_ratio: platform.value === "youtube" ? "16:9" : platform.value === "tiktok" ? "9:16" : "1:1",
      });
      if (data.asset_id) {
        addMediaCard({
          id: data.asset_id,
          url: data.preview_url || `/media/assets/${encodeURIComponent(data.asset_id)}`,
          mime: "image/png",
          filename: "AI image",
          size: data.asset?.size || 0,
        });
      }
    } catch (error) {
      showError(error.message);
    }
  });

  const zoneNote = form.querySelector("[data-zone]");
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (zoneNote && zone) zoneNote.textContent = `Times are in your time zone (${zone.replaceAll("_", " ")}).`;

  form.querySelector("[data-auto-format]")?.addEventListener("click", async () => {
    const postId = form.querySelector('input[name="post_id"]')?.value || "";
    if (postId) {
      const response = await fetch("/workspace/compose/auto-format", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ post_id: postId }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        showError(data.message || "Could not auto-format this draft.");
        return;
      }
      location.reload();
      return;
    }
    caption.value = caption.value.replace(/\r\n?/g, "\n").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").replace(/[ \t]{2,}/g, " ").trim();
    if (platform.value === "facebook") caption.value = caption.value.replace(/\blink in bio\b/gi, "").replace(/[ \t]{2,}/g, " ").trim();
    const caps = { instagram: 5, facebook: 2, linkedin: 5, tiktok: 5, youtube: 8, pinterest: 3 };
    const max = caps[platform.value] || 8;
    let kept = 0;
    caption.value = caption.value.replace(/#([\p{L}\p{N}_]{2,40})/gu, (full) => {
      kept += 1;
      return kept <= max ? full : "";
    }).replace(/[ \t]{2,}/g, " ").trim();
    if (title) title.value = title.value.trim().slice(0, 100);
    if (coverMs && !coverMs.value && mediaList.querySelector("video")) coverMs.value = "0";
    caption.dispatchEvent(new Event("input"));
    queueScore();
  });

  form.querySelector("[data-use-best-time]")?.addEventListener("click", () => {
    const iso = form.querySelector("[data-next-slot]")?.textContent || "";
    if (!iso || !picker) return;
    const later = form.querySelector('input[name="when"][value="later"]');
    if (later) later.checked = true;
    const at = new Date(iso);
    const two = (n) => String(n).padStart(2, "0");
    picker.value = `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}T${two(at.getHours())}:${two(at.getMinutes())}`;
    if (utc) utc.value = at.toISOString();
    queueScore();
  });
  async function loadPlaylists() {
    const select = form.querySelector("[data-youtube-playlist]");
    if (!select || platform.value !== "youtube") return;
    try {
      const response = await fetch(`/workspace/compose/playlists?brand=${encodeURIComponent(brand.value)}`, { headers: { accept: "application/json" } });
      if (!response.ok) return;
      const data = await response.json();
      const current = select.value;
      select.innerHTML = `<option value="">No playlist</option>` + (data.playlists || []).map((row) => `<option value="${row.id}">${row.title}</option>`).join("");
      if (current) select.value = current;
    } catch {
      // Playlist picker stays optional.
    }
  }
  brand?.addEventListener("change", loadPlaylists);
  platform?.addEventListener("change", loadPlaylists);
  caption?.addEventListener("input", queueScore);
  title?.addEventListener("input", queueScore);
  form.querySelector("[data-youtube-category]")?.addEventListener("change", queueScore);

  syncPlatform();
  refreshSuggestions();
  loadPlaylists();
  refreshScore();
})();

function bindCsvImport(root) {
  const fileInput = root.querySelector("[data-csv-file]");
  const drop = root.querySelector("[data-csv-drop]");
  const text = root.querySelector("[data-csv-text]");
  const previewBtn = root.querySelector("[data-csv-preview]");
  const importBtn = root.querySelector("[data-csv-import]");
  const status = root.querySelector("[data-csv-status]");
  const wrap = root.querySelector("[data-csv-preview-wrap]");
  const tbody = root.querySelector("[data-csv-table] tbody");
  let lastCsv = "";

  async function readFile(file) {
    if (!file) return;
    lastCsv = await file.text();
    text.value = lastCsv;
  }

  drop?.addEventListener("click", () => fileInput?.click());
  drop?.addEventListener("dragover", (event) => {
    event.preventDefault();
    drop.classList.add("is-over");
  });
  drop?.addEventListener("dragleave", () => drop.classList.remove("is-over"));
  drop?.addEventListener("drop", async (event) => {
    event.preventDefault();
    drop.classList.remove("is-over");
    await readFile(event.dataTransfer?.files?.[0]);
  });
  fileInput?.addEventListener("change", () => readFile(fileInput.files?.[0]));

  previewBtn?.addEventListener("click", async () => {
    lastCsv = text.value || lastCsv;
    status.textContent = "Scoring rows…";
    const response = await fetch("/api/compose/import-csv?preview=1", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ csv: lastCsv, preview: true }),
    });
    const payload = await response.json();
    if (!response.ok) {
      status.textContent = payload.message || payload.error || "Could not preview that CSV.";
      return;
    }
    const cards = root.querySelector("[data-csv-cards]");
    tbody.innerHTML = (payload.rows || [])
      .map((row) => {
        const notes = [...(row.errors || []), ...(row.warnings || [])].join(" ");
        return `<tr class="${row.valid ? "" : "is-invalid"}"><td>${escapeHtml(row.row)}</td><td>${escapeHtml(row.brand)}</td><td>${escapeHtml(row.platform)}</td><td>${escapeHtml(row.scheduled_at || "—")}</td><td><span class="score-pill" data-bracket="${escapeHtml(row.bracket || "")}">${escapeHtml(row.quality_score)} / 100</span></td><td>${escapeHtml(notes || (row.evergreen ? "Evergreen" : "Ready"))}</td></tr>`;
      })
      .join("");
    if (cards) {
      cards.innerHTML = (payload.rows || [])
        .map((row) => {
          const notes = [...(row.errors || []), ...(row.warnings || [])].join(" ");
          return `<li class="${row.valid ? "" : "is-invalid"}"><strong>Row ${escapeHtml(row.row)} · ${escapeHtml(row.brand)} · ${escapeHtml(row.platform)}</strong><span>${escapeHtml(row.scheduled_at || "No time")}</span><span class="score-pill" data-bracket="${escapeHtml(row.bracket || "")}">${escapeHtml(row.quality_score)} / 100</span><span>${escapeHtml(notes || (row.evergreen ? "Evergreen" : "Ready"))}</span></li>`;
        })
        .join("");
    }
    wrap.hidden = false;
    importBtn.disabled = !payload.valid_count;
    status.textContent = `${payload.valid_count} ready, ${payload.invalid_count} need a fix.`;
  });

  importBtn?.addEventListener("click", async () => {
    lastCsv = text.value || lastCsv;
    importBtn.disabled = true;
    const response = await fetch("/api/compose/import-csv", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ csv: lastCsv }),
    });
    const payload = await response.json();
    if (!response.ok) {
      status.textContent = payload.message || "Import failed.";
      importBtn.disabled = false;
      return;
    }
    status.textContent = `Saved ${payload.imported_count} Review drafts. Nothing was published.`;
    location.href = "/owner?saved=1";
  });
}

function escapeHtml(value) {
  return String(value || "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
