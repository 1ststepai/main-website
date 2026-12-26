const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const more = document.querySelector(".roadmap-live-more");
const mobileLive = window.matchMedia("(max-width: 640px)");
const sections = [...document.querySelectorAll(".roadmap-section")];
const jumpLinks = [...document.querySelectorAll(".roadmap-jump a")];
const railButtons = [...document.querySelectorAll(".roadmap-rail-btn")];

function syncLiveDisclosure() {
  if (!more) return;
  more.open = !mobileLive.matches;
}

function placeApproveDemo() {
  const demo = document.querySelector("[data-approve-demo]");
  const featured = document.querySelector(".roadmap-featured");
  const live = document.querySelector("#live");
  if (!demo || !featured || !live) return;
  if (mobileLive.matches) live.append(demo);
  else featured.append(demo);
}

function scrollToNode(node) {
  node?.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
}

function setActiveJump(filter) {
  jumpLinks.forEach((link) => {
    const on = link.dataset.filter === filter;
    link.classList.toggle("is-active", on);
    if (on) link.setAttribute("aria-current", "true");
    else link.removeAttribute("aria-current");
  });
}

function setActiveRoom(room) {
  railButtons.forEach((button) => {
    const on = button.dataset.room === String(room);
    button.classList.toggle("is-active", on);
    if (on) button.setAttribute("aria-current", "true");
    else button.removeAttribute("aria-current");
  });
}

function applyFilter(filter) {
  const showAll = !filter || filter === "all";
  sections.forEach((section) => {
    section.classList.toggle("is-away", !showAll && section.dataset.section !== filter);
  });
  setActiveJump(showAll ? "" : filter);
}

function bindJumpFilters() {
  jumpLinks.forEach((link) => {
    link.addEventListener("click", (event) => {
      event.preventDefault();
      const filter = link.dataset.filter;
      const already = link.classList.contains("is-active");
      applyFilter(already ? "all" : filter);
      if (!already) scrollToNode(document.getElementById(filter));
    });
  });
}

function bindRail() {
  railButtons.forEach((button) => {
    button.addEventListener("click", () => {
      const room = button.dataset.room;
      const targetId = button.dataset.target;
      setActiveRoom(room);
      applyFilter(room === "1" ? "live" : "later");
      document.querySelectorAll(".roadmap-row.is-target").forEach((row) => row.classList.remove("is-target"));
      const target = document.getElementById(targetId);
      if (target?.classList.contains("roadmap-row")) target.classList.add("is-target");
      scrollToNode(target);
    });
  });
}

function bindApproveDemo() {
  const demo = document.querySelector("[data-approve-demo]");
  if (!demo) return;
  const approve = demo.querySelector("[data-approve]");
  const reset = demo.querySelector("[data-reset]");
  const status = demo.querySelector("[data-approve-status]");
  const meta = demo.querySelector(".roadmap-demo-meta");
  approve?.addEventListener("click", () => {
    demo.classList.add("is-approved");
    if (meta) meta.textContent = "Facebook · Instagram · Approved";
    if (status) status.hidden = false;
    if (approve) approve.hidden = true;
    if (reset) reset.hidden = false;
  });
  reset?.addEventListener("click", () => {
    demo.classList.remove("is-approved");
    if (meta) meta.textContent = "Facebook · Instagram · Waiting for review";
    if (status) status.hidden = true;
    if (approve) approve.hidden = false;
    if (reset) reset.hidden = true;
  });
}

syncLiveDisclosure();
placeApproveDemo();
mobileLive.addEventListener("change", () => {
  syncLiveDisclosure();
  placeApproveDemo();
});
bindJumpFilters();
bindRail();
bindApproveDemo();
