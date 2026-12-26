import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
export const SOURCE_PATH = "postpath/roadmap.json";
export const DATA_PATH = "public/postpath/roadmap-data.json";
export const PAGE_PATH = "postpath/roadmap/index.html";

const STAGE_IDS = new Set(["live", "next", "phase2", "phase3"]);
const ROOM_HINTS = [
  { room: 2, phase: "Phase 2", test: /\blead(s| inbox)?\b/i },
  { room: 3, phase: "Phase 2", test: /\bsms\b|\btexting\b|\btwilio\b/i },
  { room: 4, phase: "Phase 2", test: /\bemail marketing\b|\bcampaign/i },
  { room: 5, phase: "Phase 2", test: /\bads?\b|\bad campaign/i },
  { room: 1, phase: "Room 1", test: /\b(tiktok|linkedin|pinterest|youtube|instagram|facebook|calendar|approv|brand memory|mcp|postpath)\b/i },
];

export function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export function readLivePlatforms(root = repoRoot) {
  const source = readFileSync(join(root, "packages/social-mcp/src/platforms.js"), "utf8");
  const match = source.match(/export const LIVE_PLATFORMS = (\[[^\]]*\])/);
  return match ? JSON.parse(match[1].replaceAll("'", '"')) : [];
}

function fileText(root, path) {
  const full = join(root, path);
  return existsSync(full) ? readFileSync(full, "utf8") : "";
}

export function detectPasses(detect, root = repoRoot) {
  if (!detect) return false;
  if (detect.all) return detect.all.every((rule) => detectPasses(rule, root));
  if (detect.any) return detect.any.some((rule) => detectPasses(rule, root));
  if (detect.file) return existsSync(join(root, detect.file));
  if (detect.fileContains) {
    const text = fileText(root, detect.fileContains.path);
    return Boolean(text) && text.includes(detect.fileContains.text);
  }
  if (detect.livePlatforms) {
    const live = new Set(readLivePlatforms(root));
    return detect.livePlatforms.every((platform) => live.has(platform));
  }
  return false;
}

export function resolveItemStatus(item, root = repoRoot) {
  if (item.overrideStatus) {
    if (!STAGE_IDS.has(item.overrideStatus)) {
      throw new Error(`Unknown overrideStatus "${item.overrideStatus}" on ${item.id}`);
    }
    return { status: item.overrideStatus, source: "override" };
  }
  const detected = detectPasses(item.detect, root);
  if (detected && item.publicLive === true) return { status: "live", source: "detect" };
  if (item.stage === "live" && item.publicLive === true && !item.detect) return { status: "live", source: "declared" };
  if (item.stage === "live" && detected && item.publicLive !== false) return { status: "live", source: "detect" };
  if (item.stage === "live" && !detected) return { status: "next", source: "detect-miss" };
  return { status: item.stage, source: detected ? "detect-held" : "declared" };
}

function git(root, args) {
  try {
    return execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "";
  }
}

export function lastUpdatedDate(root = repoRoot) {
  return git(root, ["log", "-1", "--format=%cs"]) || new Date().toISOString().slice(0, 10);
}

function prFromText(text) {
  const match = String(text || "").match(/#(\d{1,5})\b/);
  return match ? Number(match[1]) : null;
}

function inferRoom(text) {
  for (const hint of ROOM_HINTS) {
    if (hint.test.test(text)) return { room: hint.room, phase: hint.phase };
  }
  return { room: 1, phase: "Room 1" };
}

function plainSummary(block) {
  const decision = block.match(/\*\*Decision:\*\*\s*([^\n]+)/)?.[1] || block.match(/\*\*Why:\*\*\s*([^\n]+)/)?.[1] || "";
  const text = decision.replace(/`([^`]+)`/g, "$1").replace(/\s+/g, " ").trim();
  if (text.length <= 220) return text;
  return `${text.slice(0, 217).replace(/\s+\S*$/, "")}…`;
}

function isInternalShipped(entry) {
  return /packages\/|scripts\/|cursor\/|vercel\.json|roadmap\.json|No merge and no public deploy|build script|repo markers/i.test(`${entry.title} ${entry.summary}`);
}

export function parseDecisionLog(markdown) {
  const entries = [];
  const parts = String(markdown || "").split(/^## /m).slice(1);
  for (const part of parts) {
    const header = part.split("\n", 1)[0];
    const match = header.match(/^(\d{4}-\d{2}-\d{2}):\s+(.+)$/);
    if (!match) continue;
    const title = match[2].trim();
    if (!/postpath/i.test(title) && !/postpath/i.test(part.slice(0, 400))) continue;
    const inferred = inferRoom(`${title} ${part.slice(0, 500)}`);
    entries.push({
      title,
      summary: plainSummary(part) || title,
      date: match[1],
      pr: prFromText(part),
      room: inferred.room,
      phase: inferred.phase,
    });
  }
  return entries;
}

export function recentGitShipped(root = repoRoot, limit = 8) {
  const log = git(root, ["log", "-n", "30", "--pretty=format:%cs%x09%s"]);
  if (!log) return [];
  return log
    .split("\n")
    .map((line) => {
      const [date, subject] = line.split("\t");
      return { date, subject: subject || "" };
    })
    .filter((row) => /postpath/i.test(row.subject))
    .slice(0, limit)
    .map((row) => {
      const inferred = inferRoom(row.subject);
      return {
        title: row.subject.replace(/\s*\(#\d+\)\s*$/, "").trim(),
        summary: row.subject.replace(/\s*\(#\d+\)\s*$/, "").trim(),
        date: row.date,
        pr: prFromText(row.subject),
        room: inferred.room,
        phase: inferred.phase,
      };
    });
}

function annotationFor(entry, annotations) {
  return (annotations || []).find((row) => {
    if (row.matchPr && entry.pr && Number(row.matchPr) === Number(entry.pr)) return true;
    if (row.matchTitle && entry.title === row.matchTitle) return true;
    if (row.matchDate && row.matchTitle && entry.date === row.matchDate && entry.title === row.matchTitle) return true;
    return false;
  });
}

function cleanUrl(value) {
  const url = String(value || "").trim();
  return /^https:\/\//.test(url) || url.startsWith("/") ? url : "";
}

export function buildRecentlyShipped({ decisionLog, gitEntries, annotations }) {
  const merged = [];
  const seen = new Set();
  const publicEntries = (annotations || []).filter((row) => row.title && row.summary && row.date);
  const annotatedAuto = [...(decisionLog || []), ...(gitEntries || [])].filter((entry) => Boolean(annotationFor(entry, annotations)));
  for (const entry of [...publicEntries, ...annotatedAuto]) {
    const note = annotationFor(entry, annotations) || entry;
    const title = note.title || entry.title;
    const summary = note.summary || entry.summary;
    const date = note.date || entry.date;
    const key = note.id || entry.id || `${date}|${String(title || "").toLowerCase()}`;
    if (!title || seen.has(key)) continue;
    if (isInternalShipped({ title, summary }) && !note.summary) continue;
    seen.add(key);
    const shipped = {
      id: note.id || entry.id || null,
      title,
      summary,
      date,
      pr: note.pr ?? entry.pr ?? null,
      room: note.room ?? entry.room,
      phase: note.phase || entry.phase,
    };
    const demoUrl = cleanUrl(note.demoUrl || entry.demoUrl);
    const updateUrl = cleanUrl(note.updateUrl || entry.updateUrl);
    if (demoUrl) shipped.demoUrl = demoUrl;
    if (updateUrl) shipped.updateUrl = updateUrl;
    merged.push(shipped);
    if (merged.length >= 8) break;
  }
  return merged;
}

export function buildRoadmapData({ root = repoRoot, source } = {}) {
  const roadmap = source || JSON.parse(readFileSync(join(root, SOURCE_PATH), "utf8"));
  const items = roadmap.items.map((item) => {
    const resolved = resolveItemStatus(item, root);
    return {
      id: item.id,
      title: item.title,
      summary: item.overrideNote || item.summary,
      meaning: item.meaning || item.overrideNote || item.summary,
      stage: resolved.status,
      declaredStage: item.stage,
      room: item.room || null,
      statusSource: resolved.source,
      overrideStatus: item.overrideStatus || null,
      review: item.review === true,
      preview: item.preview === true,
      hidden: item.hidden === true,
      publicLive: item.publicLive === true,
      pr: item.pr || null,
    };
  });
  const rooms = roadmap.rooms.map((room) => {
    const detail = room.detail || room.summary;
    if (room.overrideStatus) return { ...room, detail, phase: room.overrideStatus, statusSource: "override" };
    if (room.number === 1) {
      const liveItems = items.filter((item) => item.room === 1 && item.declaredStage === "live");
      const allLive = liveItems.length > 0 && liveItems.every((item) => item.stage === "live");
      return { ...room, detail, phase: allLive ? "live" : room.phase, statusSource: allLive ? "detect" : "declared" };
    }
    const roomItems = items.filter((item) => item.room === room.number);
    const shipped = roomItems.length > 0 && roomItems.every((item) => item.stage === "live");
    return { ...room, detail, phase: shipped ? "live" : room.phase, statusSource: shipped ? "detect" : "declared" };
  });
  const decisionLog = parseDecisionLog(fileText(root, "docs/architecture/decision-log.md"));
  const recentlyShipped = buildRecentlyShipped({
    decisionLog,
    gitEntries: recentGitShipped(root),
    annotations: roadmap.recentlyShipped,
  });
  const newestShip = recentlyShipped[0]?.date;
  const lastUpdated = [lastUpdatedDate(root), newestShip, "2026-12-26"].filter(Boolean).sort().at(-1);
  return {
    product: roadmap.product,
    canonical: roadmap.canonical,
    dataUrl: roadmap.dataUrl,
    lastUpdated,
    hero: roadmap.hero,
    laterIntro: roadmap.laterIntro,
    reviewNote: roadmap.reviewNote,
    rooms,
    stages: roadmap.stages,
    items,
    recentlyShipped,
    cta: roadmap.cta,
  };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function formatShortDate(iso) {
  const match = String(iso || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return iso || "";
  return `${MONTHS[Number(match[2]) - 1]} ${Number(match[3])}`;
}


function formatLongDate(iso) {
  const match = String(iso || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return iso || "";
  return `${MONTHS[Number(match[2]) - 1]} ${Number(match[3])}, ${match[1]}`;
}

const ROOM_PILLS = {
  2: "Room 2 Leads",
  3: "Room 3 SMS",
  4: "Room 4 Email",
  5: "Room 5 Ads",
};

function visibleItems(items) {
  return items.filter((item) => item.hidden !== true);
}

function statusKind(item) {
  if (item.stage === "live") return "live";
  if (item.review) return "review";
  if (item.preview || item.stage === "next") return "preview";
  return "later";
}

function statusBadge(item) {
  const kind = statusKind(item);
  const labels = { live: "Live", preview: "Preview", review: "In review", later: "Later" };
  return `<span class="roadmap-badge roadmap-badge-${kind}">${labels[kind]}</span>`;
}

function roomPill(item) {
  const label = ROOM_PILLS[item.room];
  return label ? `<span class="roadmap-room-pill">${escapeHtml(label)}</span>` : "";
}

function featureRow(item, { badge = true, room = false } = {}) {
  const meta = `${room ? roomPill(item) : ""}${badge ? statusBadge(item) : ""}`;
  return `<article class="roadmap-row" id="${escapeHtml(item.id)}">
        <div class="roadmap-row-copy">
          <h3>${escapeHtml(item.title)}</h3>
          <p>${escapeHtml(item.summary)}</p>
        </div>
        ${meta ? `<div class="roadmap-row-meta">${meta}</div>` : ""}
      </article>`;
}

function roomRail(rooms) {
  const targets = { 1: "live", 2: "lead-inbox", 3: "sms", 4: "email-marketing", 5: "programmatic-ads" };
  return (rooms || [])
    .map((room) => {
      const live = room.number === 1;
      return `<li>
        <button type="button" class="roadmap-rail-btn${live ? " is-live is-active" : ""}" data-room="${room.number}" data-target="${targets[room.number] || "later"}"${live ? ' aria-current="true"' : ""}>
          <span class="roadmap-rail-index">${live ? '<i class="roadmap-rail-pulse" aria-hidden="true"></i>' : String(room.number)}</span>
          <span class="roadmap-rail-name">${escapeHtml(room.name)}</span>
          <em>${live ? "Live" : "Later"}</em>
        </button>
      </li>`;
    })
    .join("\n");
}

function listItems(items) {
  return items
    .map((item, index) => `{"@type":"ListItem","position":${index + 1},"name":${JSON.stringify(item.title)},"url":"https://postpath.dev/roadmap#${item.id}"}`)
    .join(",");
}

function groupedUpdates(entries) {
  const groups = [];
  for (const entry of entries) {
    const last = groups.at(-1);
    if (!last || last.date !== entry.date) groups.push({ date: entry.date, entries: [entry] });
    else last.entries.push(entry);
  }
  return groups
    .map((group) => {
      const rows = group.entries
        .map((entry) => `<details class="roadmap-update">
            <summary>
              <time datetime="${escapeHtml(entry.date)}">${escapeHtml(formatShortDate(entry.date))}</time>
              <span>${escapeHtml(entry.title)}</span>
            </summary>
            <p>${escapeHtml(entry.summary)}</p>
          </details>`)
        .join("\n");
      return `<div class="roadmap-update-group">
          <h3 class="roadmap-update-date">${escapeHtml(formatLongDate(group.date))}</h3>
          ${rows}
        </div>`;
    })
    .join("\n");
}

export function renderRoadmapPage(data) {
  const items = visibleItems(data.items);
  const liveList = items.filter((item) => item.stage === "live");
  const previewItems = items.filter((item) => item.stage === "next" && item.preview);
  const reviewItems = items.filter((item) => item.stage === "next" && item.review);
  const laterItems = items.filter((item) => item.stage === "phase2" || item.stage === "phase3");
  const livePreview = liveList.slice(0, 6);
  const liveRest = liveList.slice(6);
  const description = "See what you can use in PostPath today, which networks are in preview or review, and what is planned later for multi-brand publishing work now.";
  const title = "PostPath Roadmap | Social Scheduling and Brand Updates";
  const headline = data.hero?.title || "Product roadmap";
  const lede = data.hero?.lede || "See what's available, what we're building, and what's planned.";
  const updated = data.hero?.updatedLabel || `Updated ${formatLongDate(data.lastUpdated)}`;
  const liveToday = data.hero?.liveToday || "Live today: Facebook · Instagram · YouTube · TikTok Drafts to Inbox";
  const footer = readFileSync(join(repoRoot, "src/partials/postpath-site-footer.html"), "utf8").trim();
  const liveRows = livePreview.map((item) => featureRow(item, { badge: false })).join("\n");
  const liveMore = liveRest.map((item) => featureRow(item, { badge: false })).join("\n");
  const previewRows = previewItems.map((item) => featureRow(item)).join("\n");
  const reviewRows = reviewItems.map((item) => featureRow(item)).join("\n");
  const laterRows = laterItems.map((item) => featureRow(item, { room: true })).join("\n");
  const sectionList = [
    { name: "Live now", id: "live" },
    { name: "Next", id: "next" },
    { name: "Recently shipped", id: "updates" },
    { name: "Later", id: "later" },
  ]
    .map((section, index) => `{"@type":"ListItem","position":${index + 1},"name":${JSON.stringify(section.name)},"url":"https://postpath.dev/roadmap#${section.id}"}`)
    .join(",");

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="theme-color" content="#07080D" />
  <meta name="robots" content="index, follow" />
  <meta name="description" content="${escapeHtml(description)}" />
  <link rel="canonical" href="https://postpath.dev/roadmap" />
  <meta property="og:type" content="website" />
  <meta property="og:site_name" content="PostPath" />
  <meta property="og:title" content="${escapeHtml(title)}" />
  <meta property="og:description" content="${escapeHtml(description)}" />
  <meta property="og:url" content="https://postpath.dev/roadmap" />
  <meta property="og:image" content="https://postpath.dev/assets/postpath/postpath-og-1200x630.png" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${escapeHtml(title)}" />
  <meta name="twitter:description" content="${escapeHtml(description)}" />
  <meta name="twitter:image" content="https://postpath.dev/assets/postpath/postpath-og-1200x630.png" />
  <title>${escapeHtml(title)}</title>
  <link rel="icon" href="/assets/postpath/postpath-favicon.svg" type="image/svg+xml" />
  <link rel="icon" href="/assets/postpath/postpath-favicon-32.png" type="image/png" sizes="32x32" />
  <link rel="apple-touch-icon" href="/assets/postpath/postpath-touch-180.png" />
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap" rel="stylesheet" />
  <link rel="stylesheet" href="/postpath/postpath.css" />
  <link rel="stylesheet" href="/postpath/roadmap.css" />
  <link rel="alternate" type="application/json" href="/postpath/roadmap-data.json" title="PostPath roadmap data" />
  <script type="application/ld+json">
  {"@context":"https://schema.org","@graph":[{"@type":"WebPage","name":${JSON.stringify(title)},"url":"https://postpath.dev/roadmap","description":${JSON.stringify(description)},"dateModified":"${escapeHtml(data.lastUpdated)}","publisher":{"@type":"Organization","name":"PostPath","url":"https://postpath.dev/"}},{"@type":"BreadcrumbList","itemListElement":[{"@type":"ListItem","position":1,"name":"PostPath","item":"https://postpath.dev/"},{"@type":"ListItem","position":2,"name":"Roadmap","item":"https://postpath.dev/roadmap"}]},{"@type":"ItemList","name":"PostPath roadmap sections","itemListElement":[${sectionList}]},{"@type":"ItemList","name":"PostPath live features","itemListElement":[${listItems(liveList)}]}]}
  </script>
</head>
<body class="roadmap-page" data-fsai-page-event="postpath_roadmap_view" data-fsai-audience="product">
  <a class="skip-link" href="#main">Skip to content</a>

  <header class="nav" id="top">
    <div class="nav-in">
      <a class="brand" href="https://postpath.dev/" aria-label="PostPath home">
        <img src="/assets/postpath/postpath-mark.svg" width="512" height="512" alt="" />
        <span class="brand-text"><strong>Post<span>Path</span></strong></span>
      </a>
      <div class="menu" id="site-menu">
        <nav class="links" aria-label="Primary">
          <a href="/postpath/" data-home-link>Home</a>
          <a href="/postpath/about/" data-about-link>About</a>
          <a href="/postpath/guide/" data-guide-link>Guide</a>
          <a href="/postpath/pricing/" data-pricing-link>Pricing</a>
          <a href="/postpath/roadmap/" data-roadmap-link aria-current="page">Roadmap</a>
          <a class="dev-link" href="/postpath/developers/" data-dev-link>For developers</a>
        </nav>
      </div>
      <div class="nav-actions">
        <a class="btn tiny" href="https://mcp.postpath.dev/workspace" data-cta="Log in" data-placement="roadmap-nav">Log in</a>
      </div>
      <button class="menu-btn" type="button" aria-expanded="false" aria-controls="site-menu">
        <span class="sr-only">Menu</span>
        <i></i><i></i><i></i>
      </button>
    </div>
  </header>

  <main id="main" class="wrap roadmap-main">
    <section class="roadmap-hero">
      <h1>${escapeHtml(headline)}</h1>
      <p class="roadmap-lede">${escapeHtml(lede)}</p>
      <p class="roadmap-meta">
        <time datetime="${escapeHtml(data.lastUpdated)}">${escapeHtml(updated)}</time>
        <span aria-hidden="true">·</span>
        <span>${escapeHtml(liveToday)}</span>
      </p>
    </section>

    <nav class="roadmap-jump" aria-label="Roadmap sections">
      <a href="#live" data-filter="live">Live</a>
      <a href="#next" data-filter="next">Next</a>
      <a href="#updates" data-filter="updates">Updates</a>
      <a href="#later" data-filter="later">Later</a>
    </nav>

    <ol class="roadmap-rail" aria-label="PostPath rooms">
      ${roomRail(data.rooms)}
    </ol>

    <section class="roadmap-section" id="live" data-section="live" aria-labelledby="live-title">
      <h2 class="roadmap-heading" id="live-title">Live now</h2>
      <div class="roadmap-featured">
        <div class="roadmap-featured-copy">
          <p class="roadmap-featured-kicker"><span class="roadmap-badge roadmap-badge-live">Live</span> Available today</p>
          <h3>Publish to Facebook, Instagram, YouTube, and TikTok Drafts.</h3>
          <p>Draft with AI, review the post, and approve before anything goes out. TikTok Direct Post is still waiting on audit.</p>
        </div>
        <div class="roadmap-demo" data-approve-demo>
          <p class="roadmap-demo-kicker">Try 1-tap Approve</p>
          <p class="roadmap-demo-draft">Weekend hours are 8–2. Fresh bread at open.</p>
          <p class="roadmap-demo-meta">Facebook · Instagram · Waiting for review</p>
          <div class="roadmap-demo-actions">
            <button type="button" class="btn" data-approve>Approve</button>
            <button type="button" class="btn secondary" data-reset hidden>Reset demo</button>
          </div>
          <p class="roadmap-demo-status" data-approve-status hidden>Approved. Ready to schedule.</p>
        </div>
      </div>
      <div class="roadmap-list roadmap-live-list">
        ${liveRows}
      </div>
      ${liveMore ? `<details class="roadmap-live-more">
        <summary>See all live features</summary>
        <div class="roadmap-list">
          ${liveMore}
        </div>
      </details>` : ""}
    </section>

    <section class="roadmap-section" id="next" data-section="next" aria-labelledby="next-title">
      <h2 class="roadmap-heading" id="next-title">Next</h2>
      <div class="roadmap-next-grid">
        <div class="roadmap-group">
          <h3 class="roadmap-group-title">Preview</h3>
          <div class="roadmap-list">
            ${previewRows}
          </div>
        </div>
        <div class="roadmap-group">
          <h3 class="roadmap-group-title">Platform approvals — In review</h3>
          <div class="roadmap-list">
            ${reviewRows}
          </div>
          <p class="roadmap-note">${escapeHtml(data.reviewNote || "New workspaces stay limited until platform reviews approve.")}</p>
        </div>
      </div>
    </section>

    <section class="roadmap-section" id="updates" data-section="updates" aria-labelledby="updates-title">
      <h2 class="roadmap-heading" id="updates-title">Recently shipped</h2>
      <div class="roadmap-updates">
        ${groupedUpdates(data.recentlyShipped)}
      </div>
    </section>

    <section class="roadmap-section" id="later" data-section="later" aria-labelledby="later-title">
      <h2 class="roadmap-heading" id="later-title">Later</h2>
      <p class="roadmap-later-intro">${escapeHtml(data.laterIntro || "Social publishing is the first PostPath workspace. Leads, SMS, email, and advertising are planned for later.")}</p>
      <div class="roadmap-list">
        ${laterRows}
      </div>
    </section>

    <section class="roadmap-cta" aria-labelledby="roadmap-cta-title">
      <h2 id="roadmap-cta-title">${escapeHtml(data.cta.heading || "Ready to schedule your first post?")}</h2>
      <p class="roadmap-cta-actions">
        <a class="btn" href="${escapeHtml(data.cta.primaryHref)}" data-cta="Start free" data-placement="roadmap">${escapeHtml(data.cta.primary || "Start free")}</a>
        <a class="btn secondary" href="${escapeHtml(data.cta.secondaryHref || "https://postpath.dev/#demo-video-stage")}" data-cta="Watch demo" data-placement="roadmap">${escapeHtml(data.cta.secondary || "Watch demo")}</a>
      </p>
    </section>
  </main>

  ${footer}
  <script type="module" src="/src/analytics.js"></script>
  <script type="module" src="/postpath/postpath.js"></script>
  <script type="module" src="/postpath/roadmap.js"></script>
</body>
</html>
`;
}

export function writeRoadmapArtifacts(root = repoRoot) {
  const data = buildRoadmapData({ root });
  mkdirSync(join(root, "postpath/roadmap"), { recursive: true });
  mkdirSync(join(root, "public/postpath"), { recursive: true });
  writeFileSync(join(root, DATA_PATH), `${JSON.stringify(data, null, 2)}\n`);
  writeFileSync(join(root, PAGE_PATH), renderRoadmapPage(data));
  return data;
}
