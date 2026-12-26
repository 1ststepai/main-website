const queryInput = document.getElementById("help-query");
const statusEl = document.querySelector("[data-help-status]");
const emptyEl = document.querySelector("[data-help-empty]");
const listEl = document.querySelector("[data-help-list]");
const pills = [...document.querySelectorAll("[data-help-category]")];
const chips = [...document.querySelectorAll("[data-help-chip]")];
const articles = [...document.querySelectorAll("[data-help-article]")];
const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

let activeCategory = "all";

function currentQuery() {
  return (queryInput?.value || "").trim().toLowerCase();
}

function articleMatches(article, query, category) {
  const categoryOk = category === "all" || article.dataset.category === category;
  if (!categoryOk) return false;
  if (!query) return true;
  return (article.dataset.search || "").includes(query);
}

function applyFilters() {
  const query = currentQuery();
  let visible = 0;
  articles.forEach((article) => {
    const show = articleMatches(article, query, activeCategory);
    article.hidden = !show;
    if (show) visible += 1;
  });
  if (statusEl) {
    statusEl.textContent = visible === 1 ? "Showing 1 article." : `Showing ${visible} articles.`;
  }
  if (emptyEl) emptyEl.hidden = visible !== 0;
  if (listEl) listEl.hidden = visible === 0;
}

function setCategory(category) {
  activeCategory = category || "all";
  pills.forEach((pill) => {
    const on = pill.dataset.helpCategory === activeCategory;
    pill.classList.toggle("is-active", on);
    pill.setAttribute("aria-pressed", on ? "true" : "false");
  });
  applyFilters();
}

function openArticle(id, { scroll = true } = {}) {
  if (!id) return;
  const article = document.getElementById(id);
  if (!(article instanceof HTMLDetailsElement) || !article.matches("[data-help-article]")) return;
  if (queryInput) queryInput.value = "";
  setCategory("all");
  article.hidden = false;
  article.open = true;
  if (scroll) article.scrollIntoView({ block: "start", behavior: reduceMotion ? "auto" : "smooth" });
}

function openFromHash() {
  const id = decodeURIComponent((window.location.hash || "").slice(1));
  openArticle(id);
}

pills.forEach((pill) => {
  pill.addEventListener("click", () => setCategory(pill.dataset.helpCategory));
});

chips.forEach((chip) => {
  chip.addEventListener("click", () => {
    if (queryInput) queryInput.value = chip.dataset.helpChip || "";
    setCategory("all");
    queryInput?.focus();
  });
});

queryInput?.addEventListener("input", applyFilters);

document.querySelector("[data-help-search]")?.addEventListener("submit", (event) => {
  event.preventDefault();
  applyFilters();
});

document.querySelectorAll(".help-card-anchor").forEach((link) => {
  link.addEventListener("click", (event) => {
    event.stopPropagation();
  });
});

window.addEventListener("hashchange", openFromHash);
applyFilters();
openFromHash();
