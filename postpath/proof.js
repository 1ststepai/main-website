/** Reads https://mcp.postpath.dev/public/proof and shows only what it returned. Nothing here has a stand-in value. */
const PROOF_URL = "https://mcp.postpath.dev/public/proof";
const PROOF_ORIGIN = "https://mcp.postpath.dev";
const PREVIEW_ROWS = 3;
const ACTIVITY_ROWS = 4;
const TIMEOUT_MS = 8_000;
const NETWORKS = { facebook: "Facebook", instagram: "Instagram", youtube: "YouTube", linkedin: "LinkedIn" };
const ICONS = {
  facebook: "/assets/postpath/social/facebook.svg",
  instagram: "/assets/postpath/social/instagram.svg",
  youtube: "/assets/postpath/social/youtube.svg",
  linkedin: "/assets/postpath/social/linkedin.svg",
};

export function checkedAgo(value, now = Date.now()) {
  const at = Date.parse(value || "");
  if (Number.isNaN(at)) return "";
  const minutes = Math.max(0, Math.floor((now - at) / 60_000));
  if (minutes < 1) return "Checked just now";
  return minutes < 60 ? `Checked ${minutes}m ago` : `Checked ${Math.floor(minutes / 60)}h ago`;
}

/** "" unless the last check passed and says when it ran. */
export function liveStatus(mcpStatus, now = Date.now()) {
  const checked = mcpStatus?.healthy === true ? checkedAgo(mcpStatus.lastCheckedAt, now) : "";
  return checked ? `— Verified live · ${checked}` : "";
}

export function wholeWord(value, max) {
  const line = String(value ?? "").replace(/\s+/g, " ").trim();
  const chars = [...line];
  if (chars.length <= max) return line;
  let end = max;
  if (!/\s/.test(chars[end] || "") && !/\s/.test(chars[end - 1] || "")) {
    while (end > 0 && !/\s/.test(chars[end - 1])) end -= 1;
  }
  return chars.slice(0, end).join("").trim();
}

export function shortTitle(post) {
  return wholeWord(post?.short_title || post?.title || "", 32);
}

export function previewSrc(post) {
  const raw = String(post?.preview_url || "");
  if (/^https:\/\//i.test(raw)) return raw;
  if (raw.startsWith("/public/proof/preview/")) return `${PROOF_ORIGIN}${raw}`;
  return "";
}

export function ledgerCounts(rows) {
  const platforms = [...new Set(rows.map((post) => post.platform).filter(Boolean))];
  return { posts: rows.length, platforms: platforms.length, names: platforms };
}

export function scoreTone(score) {
  if (!Number.isFinite(score)) return "";
  if (score >= 90) return "high";
  if (score >= 70) return "mid";
  return "low";
}

export function ledgerAverage(rows, avgQualityScore) {
  if (Number.isFinite(avgQualityScore)) return Math.round(avgQualityScore);
  const scores = rows.map((post) => post.quality_score).filter((score) => Number.isFinite(score));
  if (!scores.length) return null;
  return Math.round(scores.reduce((sum, score) => sum + score, 0) / scores.length);
}

export function relativeTime(value, now = Date.now()) {
  const at = Date.parse(value || "");
  if (Number.isNaN(at)) return "";
  const minutes = Math.max(0, Math.floor((now - at) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const published = new Date(at);
  const today = new Date(now);
  if (published.toDateString() === today.toDateString()) return "Today";
  return `${Math.floor(hours / 24)}d ago`;
}

export function activityStatus(post) {
  const network = NETWORKS[post?.platform] || "Post";
  return `${network} · Published via PostPath`;
}

export function activityPlatform(post) {
  return NETWORKS[post?.platform] || "Post";
}

export function statusBarText(rows, mcpStatus, now = Date.now(), avgQualityScore) {
  const { posts, platforms } = ledgerCounts(rows);
  const recent = `${posts} recent post${posts === 1 ? "" : "s"}`;
  const nets = `${platforms} platform${platforms === 1 ? "" : "s"}`;
  const avg = ledgerAverage(rows, avgQualityScore);
  const score = avg == null ? "" : `Avg score ${avg}/100`;
  const ago = mcpStatus?.healthy === true ? checkedAgo(mcpStatus.lastCheckedAt, now).replace(/^Checked /, "") : "";
  const check = ago ? `Server check passed, ${ago}` : mcpStatus ? "Server check did not pass" : "";
  return [recent, nets, score, check].filter(Boolean).join(" · ");
}

/** Rows to show, or none at all while there are fewer than the threshold. */
export function ledgerRows(dogfoodPosts, limit = Infinity) {
  if (dogfoodPosts?.eligible !== true || !Array.isArray(dogfoodPosts.posts)) return [];
  const rows = dogfoodPosts.posts.filter(
    (post) => /^https:\/\//.test(post.published_url || "") && [post.drafted_at, post.approved_at, post.published_at].every((at) => !Number.isNaN(Date.parse(at || ""))),
  );
  return rows.length >= dogfoodPosts.threshold ? rows.slice(0, limit) : [];
}

/** Keeps the client approval card's tag on links into the app, where a new workspace is counted. */
export function withClientRef(href, attribution) {
  if (attribution?.utm_source !== "client_approve" || attribution?.utm_medium !== "product_loop") return href;
  const url = new URL(href);
  url.searchParams.set("utm_source", "client_approve");
  url.searchParams.set("utm_medium", "product_loop");
  return url.toString();
}

function element(tag, props = {}, children = []) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function networkName(platform) {
  return NETWORKS[platform] || "the network";
}

function platformIcon(platform, size = 18) {
  const src = ICONS[platform];
  return src ? element("img", { src, width: size, height: size, alt: "" }) : element("span", { className: "proof-card-fallback-icon", textContent: "•" });
}

function mediaTile(post, compact = false) {
  const wrap = element("span", { className: compact ? "proof-card-thumb" : "proof-card-media" });
  const src = previewSrc(post);
  if (!src) {
    wrap.classList.add("is-empty");
    wrap.append(platformIcon(post.platform, compact ? 22 : 36));
    return wrap;
  }
  const image = element("img", { src, alt: "", decoding: "async" });
  image.addEventListener("error", () => {
    wrap.classList.add("is-empty");
    wrap.replaceChildren(platformIcon(post.platform, compact ? 22 : 36));
  });
  wrap.append(image);
  return wrap;
}

function publishedPill() {
  return element("span", { className: "proof-published", textContent: "Published" });
}

function proofCard(post, { compact = false, onOpen }) {
  const network = networkName(post.platform);
  const title = shortTitle(post) || `${network} post`;
  const card = element("button", {
    type: "button",
    className: compact ? "proof-card is-compact" : "proof-card",
    ariaHasPopup: "dialog",
  });
  card.append(
    mediaTile(post, compact),
    element("span", { className: "proof-card-body" }, [
      element("span", { className: "proof-card-meta" }, [
        platformIcon(post.platform, 16),
        element("span", { className: "proof-card-network", textContent: network }),
        publishedPill(),
      ]),
      element("span", { className: "proof-card-title", textContent: title }),
    ]),
  );
  card.addEventListener("click", () => onOpen(post, card));
  return element("li", {}, [card]);
}

let dialogState = { dialog: null, trigger: null };

function ensureDialog() {
  let dialog = document.querySelector("[data-proof-dialog]");
  if (dialog) return dialog;
  dialog = element("dialog", { className: "proof-dialog", ariaLabelledBy: "proof-dialog-title" });
  dialog.dataset.proofDialog = "";
  dialog.innerHTML = `
    <div class="proof-dialog-sheet">
      <button type="button" class="proof-dialog-close" data-proof-close aria-label="Close">×</button>
      <div class="proof-dialog-media" data-proof-dialog-media></div>
      <div class="proof-dialog-body">
        <p class="proof-dialog-badge" data-proof-dialog-platform></p>
        <h2 id="proof-dialog-title" class="proof-dialog-title" data-proof-dialog-title></h2>
        <p class="proof-dialog-excerpt" data-proof-dialog-excerpt></p>
        <ol class="proof-dialog-trail" data-proof-dialog-trail></ol>
        <p class="proof-dialog-meta">
          <span class="proof-recorded">Recorded by PostPath</span>
          <span class="proof-score" data-proof-dialog-score hidden></span>
        </p>
        <a class="btn" data-proof-dialog-link target="_blank" rel="noopener">View on the network</a>
      </div>
    </div>`;
  document.body.append(dialog);
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) closeDialog();
  });
  dialog.querySelector("[data-proof-close]").addEventListener("click", closeDialog);
  dialog.addEventListener("close", () => {
    dialogState.trigger?.focus();
    dialogState.trigger = null;
  });
  return dialog;
}

function closeDialog() {
  dialogState.dialog?.close();
}

function openDialog(post, trigger) {
  const dialog = ensureDialog();
  const network = networkName(post.platform);
  dialogState = { dialog, trigger };
  const media = dialog.querySelector("[data-proof-dialog-media]");
  media.replaceChildren(mediaTile(post));
  dialog.querySelector("[data-proof-dialog-platform]").replaceChildren(platformIcon(post.platform, 16), document.createTextNode(` ${network}`));
  dialog.querySelector("[data-proof-dialog-title]").textContent = shortTitle(post) || `${network} post`;
  dialog.querySelector("[data-proof-dialog-excerpt]").textContent = wholeWord(post.title || "", 120) || post.title || "";
  dialog.querySelector("[data-proof-dialog-trail]").replaceChildren(
    element("li", { textContent: "Drafted" }),
    element("li", { className: "proof-trail-arrow", textContent: "→", ariaHidden: "true" }),
    element("li", { textContent: "Approved" }),
    element("li", { className: "proof-trail-arrow", textContent: "→", ariaHidden: "true" }),
    element("li", { textContent: "Published" }),
  );
  const scorePill = dialog.querySelector("[data-proof-dialog-score]");
  const score = Number(post.quality_score);
  if (Number.isFinite(score)) {
    scorePill.hidden = false;
    scorePill.dataset.tone = scoreTone(score);
    scorePill.textContent = `${Math.round(score)} / 100`;
  } else {
    scorePill.hidden = true;
    scorePill.textContent = "";
  }
  const link = dialog.querySelector("[data-proof-dialog-link]");
  link.href = post.published_url;
  link.textContent = `View on ${network}`;
  dialog.showModal();
  dialog.querySelector("[data-proof-close]").focus();
}

function showStatus(mcpStatus, rows = [], avgQualityScore) {
  const text = liveStatus(mcpStatus);
  document.querySelectorAll("[data-mcp-strip]").forEach((strip) => {
    if (!text || strip.hasAttribute("data-proof-status")) return;
    strip.dataset.state = "live";
    strip.querySelector("[data-mcp-state]").textContent = text;
  });
  const bar = document.querySelector("[data-proof-status-text]");
  if (bar) {
    const summary = statusBarText(rows, mcpStatus, Date.now(), avgQualityScore);
    const avg = ledgerAverage(rows, avgQualityScore);
    bar.replaceChildren();
    if (summary) {
      const [posts, platforms, ...rest] = summary.split(" · ");
      bar.append(document.createTextNode([posts, platforms].filter(Boolean).join(" · ")));
      if (avg != null) {
        bar.append(document.createTextNode(" · "));
        const pill = element("span", { className: "proof-score", textContent: `Avg score ${avg}/100` });
        pill.dataset.tone = scoreTone(avg);
        bar.append(pill);
      }
      const check = rest.filter((part) => !part.startsWith("Avg score ")).join(" · ");
      if (check) bar.append(document.createTextNode(` · ${check}`));
    } else {
      bar.textContent = mcpStatus ? "The last check did not pass, so nothing is marked as verified." : "The live check can’t be reached right now.";
    }
    document.querySelector("[data-proof-status]")?.setAttribute("data-state", mcpStatus?.healthy === true ? "live" : "idle");
  }
  const note = document.querySelector("[data-mcp-note]");
  if (!note) return;
  if (text) note.textContent = `The last check passed. ${mcpStatus.toolsCount} tools answered.`;
  else note.textContent = mcpStatus ? "The last check did not pass, so nothing is marked as verified. It runs again shortly." : "The live check can’t be reached right now, so nothing is marked as verified.";
}

function renderFilters(section, rows, active, onPick) {
  const bar = section.querySelector("[data-proof-filters]");
  if (!bar) return;
  const counts = { all: rows.length };
  for (const post of rows) counts[post.platform] = (counts[post.platform] || 0) + 1;
  const chips = [["all", "All", counts.all], ["facebook", "Facebook", counts.facebook || 0], ["instagram", "Instagram", counts.instagram || 0]];
  if (counts.youtube) chips.push(["youtube", "YouTube", counts.youtube]);
  bar.replaceChildren(
    ...chips.map(([id, label, count]) => {
      const chip = element("button", {
        type: "button",
        className: `proof-chip${active === id ? " is-on" : ""}`,
        textContent: `${label} ${count}`,
      });
      chip.setAttribute("aria-pressed", active === id ? "true" : "false");
      chip.addEventListener("click", () => onPick(id));
      return chip;
    }),
  );
  bar.hidden = !rows.length;
}

function paintRows(section, rows, preview) {
  const compact = !preview && window.matchMedia("(max-width: 720px)").matches;
  const list = section.querySelector("[data-ledger-rows]");
  list.classList.toggle("is-compact", compact);
  list.replaceChildren(...rows.map((post) => proofCard(post, { compact, onOpen: openDialog })));
  list.hidden = !rows.length;
}

function scorePill(score) {
  if (!Number.isFinite(score)) return element("span");
  const pill = element("span", { className: "proof-score", textContent: `${Math.round(score)}/100` });
  pill.dataset.tone = scoreTone(score);
  return pill;
}

function activityCard(post) {
  const score = Number(post.quality_score);
  const when = relativeTime(post.published_at);
  return element("li", { className: "live-activity-card" }, [
    element("span", { className: "live-activity-platform" }, [
      platformIcon(post.platform, 16),
      element("span", { className: "live-activity-dot", ariaHidden: "true" }),
      element("span", { className: "live-activity-network", textContent: activityPlatform(post) }),
    ]),
    element("span", { className: "live-activity-status", textContent: "Published via PostPath" }),
    element("span", { className: "live-activity-meta" }, [
      scorePill(score),
      element("span", { className: "live-activity-time", textContent: when }),
    ]),
  ]);
}

function showLiveActivity(dogfoodPosts) {
  const section = document.querySelector("[data-live-activity]");
  if (!section) return;
  const rows = ledgerRows(dogfoodPosts, ACTIVITY_ROWS);
  const list = section.querySelector("[data-live-activity-rows]");
  const avgPill = section.querySelector("[data-live-avg]");
  if (!rows.length) {
    section.hidden = true;
    list.replaceChildren();
    if (avgPill) {
      avgPill.hidden = true;
      avgPill.textContent = "";
    }
    return;
  }
  list.replaceChildren(...rows.map(activityCard));
  const avg = ledgerAverage(rows, dogfoodPosts?.avg_quality_score);
  if (avgPill) {
    if (avg == null) {
      avgPill.hidden = true;
      avgPill.textContent = "";
    } else {
      avgPill.hidden = false;
      avgPill.dataset.tone = scoreTone(avg);
      avgPill.textContent = `Avg score ${avg}/100`;
    }
  }
  section.hidden = false;
}

function showLedger(dogfoodPosts, mcpStatus) {
  document.querySelectorAll("[data-ledger]").forEach((section) => {
    const preview = section.dataset.ledger === "preview";
    const rows = ledgerRows(dogfoodPosts, preview ? PREVIEW_ROWS : undefined);
    let filter = "all";
    const draw = () => {
      const visible = filter === "all" ? rows : rows.filter((post) => post.platform === filter);
      paintRows(section, visible, preview);
      if (!preview) renderFilters(section, rows, filter, (next) => {
        filter = next;
        draw();
      });
    };
    draw();
    if (preview) {
      section.hidden = !rows.length;
      return;
    }
    const locked = section.querySelector("[data-ledger-locked]");
    const offline = section.querySelector("[data-ledger-offline]");
    if (locked) locked.hidden = Boolean(rows.length) || !dogfoodPosts;
    if (offline) offline.hidden = Boolean(dogfoodPosts);
    showStatus(mcpStatus, rows, dogfoodPosts?.avg_quality_score);
  });
}

export async function loadProof() {
  if (!document.querySelector("[data-mcp-strip], [data-ledger], [data-live-activity]")) return;
  let proof = {};
  try {
    const response = await fetch(PROOF_URL, { credentials: "omit", signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (response.ok) proof = await response.json();
  } catch {
    // Offline is a normal state: the page then says so and claims nothing.
  }
  const rows = ledgerRows(proof.dogfoodPosts);
  showStatus(proof.mcpStatus, rows, proof.dogfoodPosts?.avg_quality_score);
  showLiveActivity(proof.dogfoodPosts);
  showLedger(proof.dogfoodPosts, proof.mcpStatus);
  if (liveStatus(proof.mcpStatus) || rows.length) {
    setInterval(() => {
      showStatus(proof.mcpStatus, rows, proof.dogfoodPosts?.avg_quality_score);
      showLiveActivity(proof.dogfoodPosts);
    }, 60_000);
  }
}
