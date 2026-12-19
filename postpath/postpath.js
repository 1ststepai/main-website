const menuBtn = document.querySelector(".menu-btn");
const menu = document.getElementById("site-menu");
const tabs = [...document.querySelectorAll(".flow-tab")];
const panes = [...document.querySelectorAll(".flow-pane")];
const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function closeMenu() {
  menu?.classList.remove("open");
  menuBtn?.setAttribute("aria-expanded", "false");
}

menuBtn?.addEventListener("click", () => {
  const open = !menu?.classList.contains("open");
  menu?.classList.toggle("open", open);
  menuBtn.setAttribute("aria-expanded", open ? "true" : "false");
});

menu?.querySelectorAll("a").forEach((link) => {
  link.addEventListener("click", closeMenu);
});

function showFlow(name) {
  tabs.forEach((tab) => {
    const on = tab.dataset.flow === name;
    tab.classList.toggle("active", on);
    tab.setAttribute("aria-selected", on ? "true" : "false");
  });
  panes.forEach((pane) => {
    const on = pane.dataset.pane === name;
    pane.classList.toggle("active", on);
    pane.hidden = !on;
  });
}

tabs.forEach((tab) => {
  tab.addEventListener("click", () => showFlow(tab.dataset.flow));
});

if (!reduceMotion && tabs.length) {
  const order = ["draft", "approve", "publish"];
  let index = 0;
  window.setInterval(() => {
    if (document.hidden) return;
    index = (index + 1) % order.length;
    showFlow(order[index]);
  }, 5200);
}
