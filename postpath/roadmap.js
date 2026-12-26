const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function visibleCount() {
  return [...document.querySelectorAll("[data-filter-group]")].filter((node) => !node.hidden && node.matches("article, section")).length;
}

function applyFilter(filter) {
  const buttons = document.querySelectorAll(".roadmap-filter");
  buttons.forEach((button) => {
    const on = button.dataset.filter === filter;
    button.classList.toggle("is-active", on);
    button.setAttribute("aria-pressed", on ? "true" : "false");
  });
  document.querySelectorAll("[data-filter-group]").forEach((node) => {
    const group = node.dataset.filterGroup;
    const show = filter === "all" || group === filter;
    node.hidden = !show;
  });
  const count = document.querySelector(".roadmap-filter-count");
  if (count) {
    const articles = [...document.querySelectorAll("article[data-filter-group]")].filter((node) => !node.hidden).length;
    count.hidden = false;
    count.textContent = `${articles} shown`;
  }
}

function bindFilters() {
  const bar = document.querySelector(".roadmap-filters");
  if (!bar) return;
  bar.hidden = false;
  bar.querySelectorAll(".roadmap-filter").forEach((button) => {
    button.addEventListener("click", () => applyFilter(button.dataset.filter));
  });
}

function bindTrack() {
  document.querySelectorAll("[data-room-jump]").forEach((button) => {
    button.addEventListener("click", () => {
      const room = button.dataset.roomJump;
      if (room === "1") {
        applyFilter("live");
        document.getElementById("shipped-title")?.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
        return;
      }
      applyFilter("roadmap");
      document.getElementById(`room-${room}`)?.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
    });
  });
}

function bindMotion() {
  if (reduceMotion || !("IntersectionObserver" in window)) return;
  const observer = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (!entry.isIntersecting) return;
      entry.target.classList.add("rm-enter");
      entry.target.querySelector(".rm-ring")?.classList.add("is-in");
      observer.unobserve(entry.target);
    });
  }, { threshold: 0.12 });
  document.querySelectorAll(".roadmap-shipped-card, .roadmap-also-tile, .roadmap-next-row, .roadmap-horizon-card").forEach((node) => observer.observe(node));
}

bindFilters();
bindTrack();
bindMotion();
applyFilter("all");
