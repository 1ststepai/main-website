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
    const key = `${date}|${String(title || "").toLowerCase()}`;
    if (!title || seen.has(key)) continue;
    if (isInternalShipped({ title, summary }) && !note.summary) continue;
    seen.add(key);
    const shipped = {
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
      meaning: item.meaning || ITEM_MEANINGS[item.id] || item.overrideNote || item.summary,
      stage: resolved.status,
      declaredStage: item.stage,
      room: item.room || null,
      statusSource: resolved.source,
      overrideStatus: item.overrideStatus || null,
      review: resolved.status === "next" && item.publicLive === false,
      pr: item.pr || null,
    };
  });
  const rooms = roadmap.rooms.map((room) => {
    const detail = room.detail || ROOM_DETAILS[room.number] || room.summary;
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
  const lastUpdated = [lastUpdatedDate(root), newestShip].filter(Boolean).sort().at(-1);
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

const ITEM_MEANINGS = {
  "official-publishing": "You can send approved posts to Facebook Pages, Instagram, YouTube, and TikTok Drafts from one desk.",
  "mcp-clients": "Keep writing in Claude, Cursor, ChatGPT, or Grok. PostPath is the approval step after the draft.",
  "brand-memory": "Each brand keeps its own voice and rules, so one client can never post as another.",
  "command-center": "See the week across brands, then approve each post yourself. AI cannot approve its own draft.",
  "client-approvals": "Send a client one post to review. They tap Approve without creating a PostPath account.",
  "production-foundation": "Sign in with Google, pay on live Stripe, and keep daily encrypted backups of the workspace.",
  "accounts-hub": "See every connected social account for every brand in one list, then connect or reconnect from there.",
  "web-media-upload": "Drop images and videos into the browser workspace, or write a text-only post, without handing the file to an AI first.",
  "chatgpt-ads": "Later, after platform reviews and paying users are in place, ChatGPT ads will sit next to Meta and LinkedIn ads on the same Brand Memory.",
  linkedin: "Personal LinkedIn profiles are ready. Company Pages stay off until LinkedIn finishes verification.",
  "tiktok-direct-post": "TikTok Drafts to Inbox is already live. Public Direct Post waits on TikTok's audit.",
  pinterest: "Pinterest stays off the live list until Trial Access is approved.",
  "meta-google-review": "Broader public rollout for Meta and YouTube waits on those platform reviews.",
  "lead-inbox": "Later, incoming leads will sit in one inbox, with replies waiting for your tap.",
  sms: "Later, business texts will follow the same brand rules and approval step.",
  "email-marketing": "Later, campaigns and follow-ups will use the same Brand Memory as social posts.",
  "programmatic-ads": "Later, ad drafts will carry budget limits, and a person will approve the spend.",
  "x-twitter": "X is planned later, for paid plans or as an add-on. It is not available yet.",
  "chrome-side-panel": "Later, a browser sidebar will clip a page into a draft and let you approve without leaving the tab.",
  "tutorial-library": "Later, a tutorial library will walk through PostPath and MCP setup.",
};

const ROOM_DETAILS = {
  1: "Room 1 is open today. Draft a post, keep each brand in its own lane, and tap Approve before anything goes out.",
  2: "Room 2 is not open yet. Incoming leads will land in one inbox, and replies will wait for your tap.",
  3: "Room 3 is not open yet. Business texts will stay tied to the same brand rules as social posts.",
  4: "Room 4 is not open yet. Campaigns and follow-ups will use the same Brand Memory.",
  5: "Room 5 is not open yet. Ad drafts will keep budget limits, and a person will approve the spend.",
};

const ROOM_ICONS = {
  1: `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M8 2v4M16 2v4M3 10h18"/><path d="M8 14h3M8 17h8"/></svg>`,
  2: `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6h16v10H8l-4 3V6z"/><path d="M8 10h8M8 13h5"/></svg>`,
  3: `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="7" y="2" width="10" height="20" rx="2"/><path d="M11 18h2"/></svg>`,
  4: `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 7 9-7"/></svg>`,
  5: `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 19V9M10 19V5M16 19v-7M22 19H2"/><path d="m14 8 3-3 3 3"/></svg>`,
};

function pill(stage, stages, extraClass = "") {
  const label = stages.find((row) => row.id === stage)?.label || stage;
  const liveDot = stage === "live" ? `<i class="roadmap-live-dot" aria-hidden="true"></i>` : "";
  return `<span class="roadmap-pill roadmap-pill-${escapeHtml(stage)}${extraClass}">${liveDot}${escapeHtml(label)}</span>`;
}

function itemBadge(item, stages) {
  if (item.review) {
    return `<span class="roadmap-pill roadmap-pill-review"><i class="roadmap-review-dot" aria-hidden="true"></i>In Review</span>`;
  }
  if (item.stage === "next") {
    return `<span class="roadmap-pill roadmap-pill-next">Shipping Next</span>`;
  }
  return pill(item.stage, stages);
}

function shippedLinks(entry) {
  const links = [];
  if (entry.demoUrl) links.push(`<a class="roadmap-chip" href="${escapeHtml(entry.demoUrl)}">Watch demo</a>`);
  if (entry.updateUrl) links.push(`<a class="roadmap-chip" href="${escapeHtml(entry.updateUrl)}">Product update</a>`);
  return links.length ? `<p class="roadmap-shipped-links">${links.join("")}</p>` : "";
}

function roomStatus(room) {
  return room.phase === "live"
    ? `<p class="roadmap-room-live"><span aria-hidden="true">✓</span> Live Now</p>`
    : `<span class="roadmap-pill roadmap-pill-${escapeHtml(room.phase)}">Phase 2</span>`;
}

function stageFilterLabel(stage) {
  if (stage.id === "next") return "Shipping Next";
  if (stage.id === "phase2") return "Phase 2";
  if (stage.id === "phase3") return "Phase 3";
  return stage.label;
}

export function renderRoadmapPage(data) {
  const rooms = data.rooms
    .map((room) => {
      const live = room.phase === "live";
      return `<button type="button" class="roadmap-room${live ? " is-live" : ""}" data-room="${room.number}" data-room-phase="${escapeHtml(room.phase)}" aria-pressed="${live ? "true" : "false"}" aria-controls="room-preview">
        <span class="roadmap-room-icon">${ROOM_ICONS[room.number] || ROOM_ICONS[1]}</span>
        <p class="roadmap-room-kicker">Room ${room.number}</p>
        <h3>${escapeHtml(room.name)}</h3>
        <p>${escapeHtml(room.summary)}</p>
        ${roomStatus(room)}
      </button>`;
    })
    .join("\n");

  const roomPreview = data.rooms
    .map((room, index) => {
      const live = room.phase === "live";
      return `<article class="roadmap-room-detail${index === 0 ? " is-active" : ""}" data-room-detail="${room.number}"${index === 0 ? "" : " hidden"}>
        <p class="roadmap-room-kicker">Room ${room.number}${live ? " · Live Now" : " · Phase 2"}</p>
        <h3>${escapeHtml(room.name)}</h3>
        <p>${escapeHtml(room.detail || room.summary)}</p>
      </article>`;
    })
    .join("\n");

  const shipped = data.recentlyShipped
    .map((entry) => {
      const pr = entry.pr
        ? `<a class="roadmap-pr" href="https://github.com/1ststepai/main-website/pull/${escapeHtml(entry.pr)}">PR #${escapeHtml(entry.pr)}</a>`
        : "";
      return `<article class="roadmap-shipped-card">
        <p class="roadmap-shipped-meta"><time datetime="${escapeHtml(entry.date)}">${escapeHtml(entry.date)}</time>${pr}<span>${escapeHtml(entry.phase)}</span></p>
        <h3>${escapeHtml(entry.title)}</h3>
        <p>${escapeHtml(entry.summary)}</p>
        ${shippedLinks(entry)}
      </article>`;
    })
    .join("\n");

  const filters = [
    `<button type="button" class="roadmap-filter is-active" data-filter="all" aria-pressed="true">All</button>`,
    ...data.stages.map(
      (stage) =>
        `<button type="button" class="roadmap-filter" data-filter="${escapeHtml(stage.id)}" aria-pressed="false">${escapeHtml(stageFilterLabel(stage))}</button>`,
    ),
  ].join("\n          ");

  const stages = data.stages
    .map((stage, index) => {
      const cards = data.items
        .filter((item) => item.stage === stage.id)
        .map((item) => {
          const pr = item.pr
            ? `<p class="roadmap-item-pr"><a href="https://github.com/1ststepai/main-website/pull/${escapeHtml(item.pr)}">PR #${escapeHtml(item.pr)}</a></p>`
            : "";
          const statusLabel = item.review ? "In Review" : data.stages.find((row) => row.id === item.stage)?.label || item.stage;
          return `<article class="roadmap-item" data-item="${escapeHtml(item.id)}" data-stage="${escapeHtml(item.stage)}"${item.review ? ` data-review="true"` : ""}>
            <button type="button" class="roadmap-item-toggle" aria-expanded="false">
              ${itemBadge(item, data.stages)}
              <h3>${escapeHtml(item.title)}</h3>
              <p>${escapeHtml(item.summary)}</p>
            </button>
            <div class="roadmap-item-detail" hidden>
              <p class="roadmap-item-meaning-label">What this means for you</p>
              <p>${escapeHtml(item.meaning || item.summary)}</p>
              <p class="roadmap-item-status">Status: ${escapeHtml(statusLabel)}</p>
              ${pr}
            </div>
          </article>`;
        })
        .join("\n");
      return `<section class="roadmap-stage roadmap-stage-${escapeHtml(stage.id)}" data-stage="${escapeHtml(stage.id)}" style="--reveal-delay:${index * 70}ms" aria-labelledby="stage-${escapeHtml(stage.id)}">
        <header>
          <span class="roadmap-spine-node" aria-hidden="true"></span>
          ${pill(stage.id, data.stages)}
          <h2 id="stage-${escapeHtml(stage.id)}">${escapeHtml(stage.label)}</h2>
        </header>
        <div class="roadmap-item-grid">${cards}</div>
      </section>`;
    })
    .join("\n");

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="theme-color" content="#07080D" />
  <meta name="robots" content="index, follow" />
  <meta name="description" content="See live Room 1 PostPath features, Meta and YouTube review status, and what comes next for this multi-brand AI social media scheduler today." />
  <link rel="canonical" href="https://postpath.dev/roadmap" />
  <meta property="og:type" content="website" />
  <meta property="og:site_name" content="PostPath" />
  <meta property="og:title" content="PostPath roadmap" />
  <meta property="og:description" content="Room 1 is live today. See what ships next, and what comes later." />
  <meta property="og:url" content="https://postpath.dev/roadmap" />
  <meta property="og:image" content="https://postpath.dev/assets/postpath/postpath-og-1200x630.png" />
  <title>PostPath roadmap</title>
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
  {"@context":"https://schema.org","@type":"WebPage","name":"PostPath roadmap","url":"https://postpath.dev/roadmap","description":"See what PostPath has live today, what is in review, and what comes next.","dateModified":"${escapeHtml(data.lastUpdated)}","publisher":{"@type":"Organization","name":"PostPath","url":"https://postpath.dev/"}}
  </script>
</head>
<body class="roadmap-page" data-fsai-page-event="postpath_roadmap_view" data-fsai-audience="product">
  <a class="skip-link" href="#main">Skip to content</a>
  <div class="bg" aria-hidden="true"><div class="bg-grid"></div><div class="roadmap-ambient" aria-hidden="true"></div></div>

  <header class="nav" id="top">
    <div class="nav-in">
      <a class="brand" href="https://postpath.dev/" aria-label="PostPath home">
        <img src="/assets/postpath/postpath-mark.svg" width="512" height="512" alt="" />
        <span class="brand-text"><strong>Post<span>Path</span></strong><em>by 1stStep.ai</em></span>
      </a>
      <div class="menu" id="site-menu">
        <nav class="links" aria-label="Primary">
          <a href="/postpath/" data-home-link>Home</a>
          <a href="/postpath/about/" data-about-link>About</a>
          <a href="/postpath/guide/" data-guide-link>Guide</a>
          <a href="/postpath/pricing/" data-pricing-link>Pricing</a>
          <a href="/postpath/proof/" data-proof-link>Proof</a>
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
    <section class="roadmap-hero" data-reveal>
      <div class="roadmap-hero-copy">
        <p class="roadmap-live-pill"><i class="roadmap-live-dot" aria-hidden="true"></i> Room 1 Live · Updated automatically from main</p>
        <p class="eyebrow pill-eye">${escapeHtml(data.hero.eyebrow)}</p>
        <h1>${escapeHtml(data.hero.title)}</h1>
        <p class="hero-who">Built for founders and small agencies managing multiple brands from one place, with a strict lane for each brand.</p>
        <p class="hero-lede">${escapeHtml(data.hero.lede)}</p>
        <p class="roadmap-room1-now">Room 1 is live today: draft, approve, and schedule in each brand’s own lane. Start free with 1 brand at $0.</p>
        <p class="roadmap-hero-cta"><a class="btn" href="${escapeHtml(data.cta.primaryHref)}" data-cta="Start free with Room 1" data-placement="roadmap-hero">${escapeHtml(data.cta.primary)}</a></p>
        <p class="roadmap-updated">Last updated <time datetime="${escapeHtml(data.lastUpdated)}">${escapeHtml(data.lastUpdated)}</time>. This page rebuilds from the product repo when PostPath ships.</p>
        <p class="roadmap-proof" data-roadmap-proof hidden></p>
        <p class="proof-strip">Dogfooded on our own account · <a href="/postpath/proof/" data-proof-link>See the live /proof ledger</a> · <a href="mailto:evan@1ststep.ai?subject=PostPath%20question">Contact Evan</a></p>
        <div class="roadmap-filters" role="toolbar" aria-label="Filter roadmap stages">
            ${filters}
        </div>
      </div>
      <aside class="roadmap-hero-preview" aria-label="Room 1 product preview">
        <div class="roadmap-ui">
          <div class="roadmap-ui-bar"><strong>Room 1 · sample desk</strong><span>Compact calendar</span></div>
          <div class="roadmap-cal" aria-hidden="true">
            <div><b>Mon</b><span class="is-coffee">Northside Coffee · sample</span></div>
            <div><b>Tue</b><span class="is-fitness">Harbor Fitness · sample</span></div>
            <div><b>Wed</b><span class="is-coffee">Northside Coffee · sample</span></div>
            <div><b>Thu</b></div>
            <div><b>Fri</b><span class="is-fitness">Harbor Fitness · sample</span></div>
          </div>
          <div class="roadmap-hero-approve">
            <p>Northside Coffee · sample</p>
            <strong>Saturday morning coffee special is ready.</strong>
            <span>Approve</span>
          </div>
        </div>
      </aside>
    </section>

    <section class="roadmap-rooms" aria-labelledby="rooms-title" data-reveal>
      <div class="section-head">
        <p class="eyebrow">The 5 rooms of the Brand OS</p>
        <h2 class="section-title" id="rooms-title">One Brand Memory. Five rooms.</h2>
        <p class="section-sub">Room 1 is open today. The other rooms sit on the same foundation and stay closed until they ship.</p>
      </div>
      <div class="roadmap-architecture">
        <div class="roadmap-room-grid">
          ${rooms}
        </div>
        <svg class="roadmap-flow" viewBox="0 0 1000 92" preserveAspectRatio="none" aria-hidden="true">
          <path class="roadmap-flow-line is-live" data-flow="1" d="M100 0 C100 46 500 46 500 92" />
          <path class="roadmap-flow-line" data-flow="2" d="M300 0 C300 46 500 46 500 92" />
          <path class="roadmap-flow-line" data-flow="3" d="M500 0 L500 92" />
          <path class="roadmap-flow-line" data-flow="4" d="M700 0 C700 46 500 46 500 92" />
          <path class="roadmap-flow-line" data-flow="5" d="M900 0 C900 46 500 46 500 92" />
          <circle class="roadmap-flow-pulse" r="4.5" cx="100" cy="0">
            <animateMotion dur="2.8s" repeatCount="indefinite" path="M100 0 C100 46 500 46 500 92" />
          </circle>
        </svg>
        <p class="roadmap-foundation">${escapeHtml(data.foundation)}</p>
      </div>
      <div class="roadmap-room-preview" id="room-preview" aria-live="polite">
        ${roomPreview}
      </div>
    </section>

    <section class="roadmap-preview" aria-labelledby="preview-title" data-reveal>
      <div class="section-head">
        <p class="eyebrow">Live in Room 1</p>
        <h2 class="section-title" id="preview-title">See the desk that is already open.</h2>
        <p class="section-sub">Sample brands only. This is the live approval flow, not a coming-soon mock.</p>
      </div>
      <div class="roadmap-preview-grid">
        <article class="roadmap-ui" aria-label="Sample Brand Command Center calendar">
          <div class="roadmap-ui-bar"><strong>Brand Command Center</strong><span>Sample week</span></div>
          <div class="roadmap-cal" role="img" aria-label="Sample calendar with posts for Northside Coffee and Harbor Fitness">
            <div><b>Mon</b><span class="is-coffee">Northside Coffee · 8:00 AM</span></div>
            <div><b>Tue</b><span></span></div>
            <div><b>Wed</b><span class="is-fitness">Harbor Fitness · 9:00 AM</span></div>
            <div><b>Thu</b><span class="is-coffee">Northside Coffee · 11:00 AM</span></div>
            <div><b>Fri</b><span></span></div>
          </div>
        </article>
        <article class="feature-shot" aria-label="Sample 1-tap Approve card">
          <div class="shot-top"><span class="brand-badge">Northside Coffee · sample</span><span>Waiting for your tap</span></div>
          <p class="shot-label">Caption</p>
          <p class="shot-field">Fresh drip is on. Stop in before 10 and the second cup is on us.</p>
          <p class="shot-label">Goes out</p>
          <p class="shot-field shot-time"><span>Sat, 8:00 AM</span><em>Your time zone</em></p>
          <div class="shot-actions"><b>Approve</b><span>Ask for a change</span></div>
        </article>
      </div>
    </section>

    <section class="roadmap-shipped" aria-labelledby="shipped-title" data-reveal>
      <div class="section-head">
        <p class="eyebrow">Recently shipped</p>
        <h2 class="section-title" id="shipped-title">What just landed.</h2>
      </div>
      <div class="roadmap-shipped-grid">
        ${shipped}
      </div>
    </section>

    <section class="roadmap-board" aria-labelledby="board-title" data-reveal>
      <div class="section-head">
        <p class="eyebrow">Status board</p>
        <h2 class="section-title" id="board-title">Live now, then what comes next.</h2>
      </div>
      <div class="roadmap-board-track">
        <div class="roadmap-spine" aria-hidden="true"><span class="roadmap-spine-fill"></span></div>
        ${stages}
      </div>
    </section>

    <section class="roadmap-cta" aria-labelledby="roadmap-cta-title" data-reveal>
      <p class="roadmap-bridge">PostPath keeps every brand in its own lane. You tap Approve before anything goes out.</p>
      <h2 class="section-title" id="roadmap-cta-title">${escapeHtml(data.cta.primary)}</h2>
      <p><a class="btn" href="${escapeHtml(data.cta.primaryHref)}" data-cta="Start free with Room 1" data-placement="roadmap">${escapeHtml(data.cta.primary)}</a></p>
      <p class="roadmap-founding">Evan can set PostPath up with you. ${escapeHtml(data.cta.founding)} <a href="/postpath/#pricing" data-home-link data-home-hash="#pricing">See pricing</a> · <a href="mailto:evan@1ststep.ai?subject=PostPath%20question">Contact Evan</a>.</p>
    </section>
  </main>

  <footer class="footer wrap">
    <div class="footer-brand">
      <a class="brand" href="https://postpath.dev/">
        <img src="/assets/postpath/postpath-mark.svg" width="30" height="30" alt="" />
        <span class="brand-text"><strong>Post<span>Path</span></strong><em>by 1stStep.ai</em></span>
      </a>
      <p>© 2026 PostPath</p>
      <p class="footer-disclosure">PostPath is a multi-brand social media scheduling and publishing platform that connects to user-authorized YouTube channels solely to list channels, upload user-approved videos, and read view, like, and comment counts for those videos. PostPath strictly prohibits non-consensual intimate imagery (NCII), including AI-generated NCII, and complies with the Google API Services User Data Policy.</p>
      <div class="footer-links">
        <a href="/postpath/" data-home-link>Home</a>
        <a href="/postpath/about/" data-about-link>About</a>
        <a href="/postpath/guide/" data-guide-link>Guide</a>
        <a href="/postpath/pricing/" data-pricing-link>Pricing</a>
        <a href="/postpath/proof/" data-proof-link>Proof</a>
        <a href="/postpath/roadmap/" data-roadmap-link>Roadmap</a>
        <a href="/postpath/developers/" data-dev-link>For developers</a>
        <a href="/postpath/privacy/">Privacy</a>
        <a href="/postpath/data-deletion/">Data deletion</a>
        <a href="/postpath/terms/">Terms</a>
      </div>
      <div class="footer-social">
        <a href="https://www.instagram.com/post.path/" target="_blank" rel="noopener noreferrer" aria-label="PostPath on Instagram"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><rect x="2" y="2" width="20" height="20" rx="5" /><circle cx="12" cy="12" r="4" /><path d="M17.5 6.5h.01" /></svg></a>
        <a href="https://www.facebook.com/people/PostPath/61597651775266/" target="_blank" rel="noopener noreferrer" aria-label="PostPath on Facebook"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M18 2h-3a5 5 0 0 0-5 5v3H7v4h3v8h4v-8h3l1-4h-4V7a1 1 0 0 1 1-1h3z" /></svg></a>
        <a href="https://www.linkedin.com/company/postpath-dev/" target="_blank" rel="noopener noreferrer" aria-label="PostPath on LinkedIn"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M16 8a6 6 0 0 1 6 6v7h-4v-7a2 2 0 0 0-4 0v7h-4v-7a6 6 0 0 1 6-6z" /><rect x="2" y="9" width="4" height="12" /><circle cx="4" cy="4" r="2" /></svg></a>
      </div>
    </div>
  </footer>
  <script type="module" src="/src/analytics.js"></script>
  <script type="module" src="/postpath/postpath.js"></script>
  <script type="module" src="/postpath/roadmap-live.js"></script>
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
