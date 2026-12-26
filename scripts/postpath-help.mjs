import { copyFileSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = dirname(fileURLToPath(import.meta.url));
export const HELP_KB_PATH = join(repoRoot, "../postpath/help-articles.json");

export function loadHelpKnowledgeBase(path = HELP_KB_PATH) {
  return JSON.parse(readFileSync(path, "utf8"));
}

export function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function searchBlob(article) {
  return [article.title, article.summary, article.answer, ...(article.keywords || [])]
    .join(" ")
    .toLowerCase();
}

function renderListHtml(tag, lines, marker) {
  const items = lines.map((line) => `<li>${escapeHtml(line.replace(marker, ""))}</li>`).join("");
  return `<${tag}>${items}</${tag}>`;
}

export function renderAnswerHtml(answer) {
  const blocks = String(answer || "")
    .trim()
    .split(/\n{2,}/);
  return blocks
    .map((block) => {
      const lines = block.split("\n").map((line) => line.trim()).filter(Boolean);
      if (lines.length && lines.every((line) => /^\d+\.\s+/.test(line))) {
        return renderListHtml("ol", lines, /^\d+\.\s+/);
      }
      if (lines.length && lines.every((line) => /^[-*]\s+/.test(line))) {
        return renderListHtml("ul", lines, /^[-*]\s+/);
      }
      return `<p>${escapeHtml(lines.join(" "))}</p>`;
    })
    .join("");
}

export function renderHelpArticles(kb) {
  const categories = new Map((kb.categories || []).map((category) => [category.id, category.label]));
  return (kb.articles || [])
    .map((article) => {
      const categoryLabel = categories.get(article.category) || article.category;
      return `<details class="help-card" id="${escapeHtml(article.id)}" data-help-article data-category="${escapeHtml(article.category)}" data-search="${escapeHtml(searchBlob(article))}">
        <summary>
          <span class="help-card-copy">
            <span class="help-card-kicker">${escapeHtml(categoryLabel)}</span>
            <span class="help-card-title">${escapeHtml(article.title)}</span>
            <span class="help-card-summary">${escapeHtml(article.summary)}</span>
          </span>
          <a class="help-card-anchor" href="#${escapeHtml(article.id)}" aria-label="Link to ${escapeHtml(article.title)}">#</a>
        </summary>
        <div class="help-card-body">${renderAnswerHtml(article.answer)}</div>
      </details>`;
    })
    .join("\n");
}

export function renderHelpCategoryPills(kb) {
  const pills = [`<button type="button" class="help-pill is-active" data-help-category="all" aria-pressed="true">All topics</button>`];
  for (const category of kb.categories || []) {
    pills.push(
      `<button type="button" class="help-pill" data-help-category="${escapeHtml(category.id)}" aria-pressed="false">${escapeHtml(category.label)}</button>`,
    );
  }
  return pills.join("");
}

export function renderHelpChips(kb) {
  return (kb.chips || [])
    .map((chip) => `<button type="button" class="help-chip" data-help-chip="${escapeHtml(chip.query)}">${escapeHtml(chip.label)}</button>`)
    .join("");
}

export function renderHelpJsonLd(kb) {
  const page = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebPage",
        name: "PostPath Help Center",
        url: "https://postpath.dev/help",
        description: kb.description,
        dateModified: kb.updated,
        publisher: { "@type": "Organization", name: "PostPath", url: "https://postpath.dev/" },
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "PostPath", item: "https://postpath.dev/" },
          { "@type": "ListItem", position: 2, name: "Help", item: "https://postpath.dev/help" },
        ],
      },
      {
        "@type": "FAQPage",
        mainEntity: (kb.articles || []).map((article) => ({
          "@type": "Question",
          name: article.title,
          url: `https://postpath.dev/help#${article.id}`,
          acceptedAnswer: { "@type": "Answer", text: article.answer.replace(/\s+/g, " ").trim() },
        })),
      },
    ],
  };
  return JSON.stringify(page);
}

export function writeHelpKnowledgeBase() {
  mkdirSync(join(repoRoot, "../public/postpath"), { recursive: true });
  copyFileSync(HELP_KB_PATH, join(repoRoot, "../public/postpath/help-articles.json"));
}

export function applyHelpHtml(html, kb = loadHelpKnowledgeBase()) {
  return html
    .replaceAll("<!--postpath:help-pills-->", renderHelpCategoryPills(kb))
    .replaceAll("<!--postpath:help-chips-->", renderHelpChips(kb))
    .replaceAll("<!--postpath:help-articles-->", renderHelpArticles(kb))
    .replaceAll("<!--postpath:help-jsonld-->", renderHelpJsonLd(kb));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  writeHelpKnowledgeBase();
}
