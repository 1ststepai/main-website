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
    if (merged.length >= 6) break;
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
      visual: item.visual || null,
      gallery: item.gallery === true,
      alsoLive: item.alsoLive === true,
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
  const lastUpdated = [lastUpdatedDate(root), newestShip, "2026-12-26"].filter(Boolean).sort((a, b) => a.localeCompare(b)).at(-1);
  return {
    product: roadmap.product,
    canonical: roadmap.canonical,
    dataUrl: roadmap.dataUrl,
    lastUpdated,
    hero: roadmap.hero,
    foundation: roadmap.foundation,
    rooms,
    stages: roadmap.stages,
    items,
    recentlyShipped,
    cta: roadmap.cta,
  };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function formatShortDate(iso) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ""));
  if (!match) return iso || "";
  return `${MONTHS[Number(match[2]) - 1]} ${Number(match[3])}`;
}

function preview(visual) {
  const frames = {
    "command-center": `<div class="rm-ui"><div class="rm-row"><b>Northside Coffee</b><span>2</span></div><div class="rm-row"><b>Harbor Fitness</b><span>1</span></div></div>`,
    credits: `<div class="rm-ui rm-split"><div><b>Credits</b></div><div><b>Your key</b></div></div>`,
    covers: `<div class="rm-ui rm-covers"><i></i><i class="is-on"></i><i></i><em class="rm-score">88</em></div>`,
    accounts: `<div class="rm-ui"><div class="rm-row"><b>Northside Coffee</b><span>✓</span></div><div class="rm-row"><b>Harbor Fitness</b><span>✓</span></div></div>`,
    composer: `<div class="rm-ui"><div class="rm-drop">Drop media</div></div>`,
    "tiktok-drafts": `<div class="rm-ui rm-phone"><b>Draft</b></div>`,
    publishing: `<div class="rm-ui rm-chips"><span></span><span></span><span></span><span></span></div>`,
    approve: `<div class="rm-ui"><b class="rm-approve">Approve</b></div>`,
    calendar: `<div class="rm-ui rm-week"><i class="is-coffee"></i><i></i><i class="is-fitness"></i><i class="is-coffee"></i><i></i><i class="is-fitness"></i><i></i></div>`,
    "client-links": `<div class="rm-ui"><span class="rm-approve">Approve</span></div>`,
    memory: `<div class="rm-ui"><div class="rm-row"><b>Northside Coffee</b></div><div class="rm-row"><b>Harbor Fitness</b></div></div>`,
    score: `<div class="rm-ui rm-ring"><svg viewBox="0 0 36 36" aria-hidden="true"><circle cx="18" cy="18" r="14" /><circle class="rm-ring-value" cx="18" cy="18" r="14" /></svg><b>88</b></div>`,
    activity: `<div class="rm-ui"><div class="rm-row"><b></b><span>2h</span></div><div class="rm-row"><b></b><span>5h</span></div></div>`,
    mcp: `<div class="rm-ui rm-chips"><img src="/assets/postpath/mcp/claude.svg" width="18" height="18" alt="" /><img src="/assets/postpath/mcp/openai.svg" width="18" height="18" alt="" /><img src="/assets/postpath/mcp/grok.svg" width="18" height="18" alt="" /><img src="/assets/postpath/mcp/gemini.svg" width="18" height="18" alt="" /><img src="/assets/postpath/mcp/cursor.svg" width="18" height="18" alt="" /></div>`,
    foundation: `<div class="rm-ui rm-split"><div><b>Google</b></div><div><b>Stripe</b></div></div>`,
    evergreen: `<div class="rm-ui"><div class="rm-csv">CSV</div></div>`,
    studio: `<div class="rm-ui rm-studio"><span></span><span></span></div>`,
    linkedin: `<div class="rm-ui rm-split"><div><b>Personal</b></div><div><b>Pages</b></div></div>`,
    "tiktok-direct": `<div class="rm-ui rm-phone"><i class="rm-amber"></i></div>`,
    pinterest: `<div class="rm-ui rm-phone"><i class="rm-amber"></i></div>`,
    reviews: `<div class="rm-ui rm-shield"></div>`,
    later: `<div class="rm-ui rm-later"></div>`,
  };
  return `<div class="rm-preview" aria-hidden="true">${frames[visual] || frames.later}</div>`;
}

function statusBadge(item) {
  if (item.review) return `<span class="roadmap-pill roadmap-pill-review"><i class="roadmap-review-dot" aria-hidden="true"></i>In Review</span>`;
  if (item.preview) return `<span class="roadmap-pill roadmap-pill-next">Shipping Next</span><span class="roadmap-pill roadmap-pill-preview">Preview</span>`;
  if (item.stage === "next") return `<span class="roadmap-pill roadmap-pill-next">Shipping Next</span>`;
  if (item.stage === "live") return `<span class="roadmap-pill roadmap-pill-live">Live Now</span>`;
  return "";
}

function shippedDate(data, id) {
  return data.recentlyShipped.find((entry) => entry.id === id)?.date || data.lastUpdated;
}

export function renderRoadmapPage(data) {
  const gallery = data.items.filter((item) => item.gallery && item.stage === "live");
  const alsoLive = data.items.filter((item) => item.alsoLive && item.stage === "live");
  const shipping = data.items.filter((item) => item.stage === "next");
  const horizon = data.items.filter((item) => item.stage === "phase2" || item.stage === "phase3");
  const liveList = data.items.filter((item) => item.stage === "live");
  const description = "Explore PostPath’s social scheduling roadmap. See what you can use today, which networks are under review and what’s planned for managing multiple brands.";
  const title = "PostPath Roadmap | Social Scheduling and Brand Updates";

  const track = data.rooms
    .map((room) => {
      const live = room.number === 1;
      const label = live ? "Social" : room.name;
      return `<li class="roadmap-track-node${live ? " is-live" : ""}"${live ? ' aria-current="step"' : ""}>
        <button type="button" data-room-jump="${room.number}" data-room-target="${escapeHtml(room.id)}">
          <span class="roadmap-track-num">${live ? "✓" : String(room.number).padStart(2, "0")}</span>
          <span>${escapeHtml(label)}</span>
          <em>${live ? "Live" : "Later"}</em>
        </button>
      </li>`;
    })
    .join("\n");

  const galleryCards = gallery
    .map((item, index) => {
      const date = shippedDate(data, item.id);
      return `<article class="roadmap-shipped-card" id="${escapeHtml(item.id)}" data-filter-group="live" style="--delay:${Math.min(index, 3) * 55}ms">
        ${preview(item.visual)}
        <div class="roadmap-shipped-copy">
          ${statusBadge(item)}
          <h3>${escapeHtml(item.title)}</h3>
          <p>${escapeHtml(item.summary)}</p>
          <time datetime="${escapeHtml(date)}">${escapeHtml(formatShortDate(date))}</time>
        </div>
      </article>`;
    })
    .join("\n");

  const alsoTiles = alsoLive
    .map((item, index) => `<article class="roadmap-also-tile" id="${escapeHtml(item.id)}" data-filter-group="live" style="--delay:${Math.min(index, 3) * 55}ms">
      ${preview(item.visual)}
      <h3>${escapeHtml(item.title)}</h3>
      <p>${escapeHtml(item.summary)}</p>
    </article>`)
    .join("\n");

  const shippingRows = shipping
    .map((item) => `<article class="roadmap-next-row" id="${escapeHtml(item.id)}" data-filter-group="next">
      ${preview(item.visual)}
      <div>
        ${statusBadge(item)}
        <h3>${escapeHtml(item.title)}</h3>
        <p>${escapeHtml(item.summary)}</p>
      </div>
    </article>`)
    .join("\n");

  const horizonRows = horizon
    .map((item) => {
      const roomAnchor = ["lead-inbox", "sms", "email-marketing", "programmatic-ads"].includes(item.id);
      const cardId = roomAnchor ? `room-${item.room}` : item.id;
      return `<article class="roadmap-horizon-card" id="${escapeHtml(cardId)}" data-filter-group="roadmap">
      ${preview(item.visual)}
      ${statusBadge(item)}
      <h3>${escapeHtml(item.title)}</h3>
      <p>${escapeHtml(item.summary)}</p>
    </article>`;
    })
    .join("\n");

  const itemList = liveList
    .map((item, index) => `{"@type":"ListItem","position":${index + 1},"name":${JSON.stringify(item.title)},"url":"https://postpath.dev/roadmap#${item.id}"}`)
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
  <meta name="firststep-no-motion" content="1" />
  <script type="application/ld+json">
  {"@context":"https://schema.org","@graph":[{"@type":"WebPage","name":${JSON.stringify(title)},"url":"https://postpath.dev/roadmap","description":${JSON.stringify(description)},"dateModified":"${escapeHtml(data.lastUpdated)}","publisher":{"@type":"Organization","name":"PostPath","url":"https://postpath.dev/"}},{"@type":"BreadcrumbList","itemListElement":[{"@type":"ListItem","position":1,"name":"PostPath","item":"https://postpath.dev/"},{"@type":"ListItem","position":2,"name":"Roadmap","item":"https://postpath.dev/roadmap"}]},{"@type":"ItemList","name":"PostPath live milestones","itemListElement":[${itemList}]}]}
  </script>
</head>
<body class="roadmap-page" data-fsai-page-event="postpath_roadmap_view" data-fsai-audience="product">
  <a class="skip-link" href="#main">Skip to content</a>
  <div class="bg" aria-hidden="true"><div class="bg-grid"></div></div>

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
      <p class="roadmap-hero-meta">
        <span class="roadmap-live-pill"><i class="roadmap-live-dot" aria-hidden="true"></i> ${escapeHtml(data.hero.pill || "Room 1 live")}</span>
        <time datetime="${escapeHtml(data.lastUpdated)}">${escapeHtml(data.hero.updatedLabel || `Updated ${formatShortDate(data.lastUpdated)}, 2026`)}</time>
      </p>
      <h1>Room 1 is live. You tap Approve.</h1>
      <p class="hero-lede">${escapeHtml(data.hero.lede)}</p>
      <p class="roadmap-hero-cta">
        <a class="btn" href="${escapeHtml(data.cta.primaryHref)}" data-cta="Start free with Room 1" data-placement="roadmap-hero">${escapeHtml(data.cta.primary)}</a>
        <a class="btn secondary" href="${escapeHtml(data.cta.secondaryHref || "https://postpath.dev/#demo-video-stage")}" data-cta="Watch demo" data-placement="roadmap-hero">${escapeHtml(data.cta.secondary || "Watch demo")}</a>
      </p>
      <ol class="roadmap-track" aria-label="PostPath rooms">
        ${track}
      </ol>
      <p class="roadmap-foundation">${escapeHtml(data.foundation)}</p>
      <div class="roadmap-filters" hidden role="toolbar" aria-label="Filter roadmap">
        <button type="button" class="roadmap-filter is-active" data-filter="all" aria-pressed="true">All</button>
        <button type="button" class="roadmap-filter" data-filter="live" aria-pressed="false">Live Now</button>
        <button type="button" class="roadmap-filter" data-filter="next" aria-pressed="false">Shipping Next</button>
        <button type="button" class="roadmap-filter" data-filter="roadmap" aria-pressed="false">Roadmap</button>
      </div>
      <p class="roadmap-filter-count" aria-live="polite" hidden></p>
    </section>

    <section class="roadmap-shipped" data-filter-group="live" aria-labelledby="shipped-title">
        <h2 class="section-title" id="shipped-title">What just landed.</h2>
      <div class="roadmap-shipped-grid">
        ${galleryCards}
      </div>
    </section>

    <section class="roadmap-also" data-filter-group="live" aria-labelledby="also-title">
      <h2 class="section-title" id="also-title">Also live</h2>
      <div class="roadmap-also-grid">
        ${alsoTiles}
      </div>
    </section>

    <section class="roadmap-next" data-filter-group="next" aria-labelledby="next-title">
      <h2 class="section-title" id="next-title">Shipping Next</h2>
      <div class="roadmap-next-list">
        ${shippingRows}
      </div>
    </section>

    <section class="roadmap-horizon" data-filter-group="roadmap" aria-labelledby="horizon-title">
      <h2 class="section-title" id="horizon-title">On the horizon</h2>
      <div class="roadmap-horizon-grid">
        ${horizonRows}
      </div>
    </section>

    <section class="roadmap-cta" aria-labelledby="roadmap-cta-title">
      <h2 class="sr-only" id="roadmap-cta-title">Start free with Room 1</h2>
      <p class="roadmap-hero-cta">
        <a class="btn" href="${escapeHtml(data.cta.primaryHref)}" data-cta="Start free with Room 1" data-placement="roadmap">${escapeHtml(data.cta.primary)}</a>
      </p>
    </section>
  </main>

  <footer class="footer wrap">
    <div class="footer-brand">
      <a class="brand" href="https://postpath.dev/">
        <img src="/assets/postpath/postpath-mark.svg" width="30" height="30" alt="" />
        <span class="brand-text"><strong>Post<span>Path</span></strong></span>
      </a>
      <p>© 2026 PostPath</p>
      <p class="footer-disclosure">PostPath is a multi-brand social media scheduling and publishing platform that connects to user-authorized YouTube channels solely to list channels, upload user-approved videos, and read view, like, and comment counts for those videos. PostPath strictly prohibits non-consensual intimate imagery (NCII), including AI-generated NCII, and complies with the Google API Services User Data Policy.</p>
      <div class="footer-links">
        <a href="/postpath/" data-home-link>Home</a>
        <a href="/postpath/about/" data-about-link>About</a>
        <a href="/postpath/guide/" data-guide-link>Guide</a>
        <a href="/postpath/pricing/" data-pricing-link>Pricing</a>
        <a href="/postpath/roadmap/" data-roadmap-link>Roadmap</a>
        <a href="/postpath/developers/" data-dev-link>For developers</a>
        <a href="/postpath/privacy/">Privacy</a>
        <a href="/postpath/data-deletion/">Data deletion</a>
        <a href="/postpath/terms/">Terms</a>
      </div>
    </div>
  </footer>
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
