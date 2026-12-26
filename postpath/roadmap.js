const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const finePointer = window.matchMedia("(pointer: fine)").matches;
if (!reduceMotion) document.documentElement.classList.add("roadmap-motion");

function setRoom(roomNumber) {
  const rooms = document.querySelectorAll(".roadmap-room");
  const details = document.querySelectorAll("[data-room-detail]");
  const lines = document.querySelectorAll("[data-flow]");
  rooms.forEach((room) => {
    const on = room.dataset.room === String(roomNumber);
    room.classList.toggle("is-active", on);
    room.setAttribute("aria-pressed", on ? "true" : "false");
  });
  details.forEach((detail) => {
    const on = detail.dataset.roomDetail === String(roomNumber);
    detail.hidden = !on;
    detail.classList.toggle("is-active", on);
  });
  lines.forEach((line) => {
    line.classList.toggle("is-hot", line.dataset.flow === String(roomNumber) && roomNumber !== "1" && roomNumber !== 1);
  });
}

function bindRooms() {
  document.querySelectorAll(".roadmap-room").forEach((room) => {
    const activate = () => setRoom(room.dataset.room);
    room.addEventListener("click", activate);
    room.addEventListener("mouseenter", activate);
    room.addEventListener("focus", activate);
  });
}

function bindFilters() {
  const buttons = document.querySelectorAll(".roadmap-filter");
  const stages = document.querySelectorAll(".roadmap-stage");
  buttons.forEach((button) => {
    button.addEventListener("click", () => {
      const filter = button.dataset.filter;
      buttons.forEach((other) => {
        const on = other === button;
        other.classList.toggle("is-active", on);
        other.setAttribute("aria-pressed", on ? "true" : "false");
      });
      stages.forEach((stage) => {
        const show = filter === "all" || stage.dataset.stage === filter;
        stage.classList.toggle("is-filtered-out", !show);
      });
      if (filter !== "all") {
        document.querySelector(".roadmap-board")?.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
      }
    });
  });
}

function bindAccordion() {
  document.querySelectorAll(".roadmap-item-toggle").forEach((toggle) => {
    toggle.addEventListener("click", () => {
      const item = toggle.closest(".roadmap-item");
      const detail = item?.querySelector(".roadmap-item-detail");
      const open = toggle.getAttribute("aria-expanded") === "true";
      document.querySelectorAll(".roadmap-item-toggle[aria-expanded='true']").forEach((other) => {
        if (other === toggle) return;
        other.setAttribute("aria-expanded", "false");
        const otherDetail = other.closest(".roadmap-item")?.querySelector(".roadmap-item-detail");
        if (otherDetail) otherDetail.hidden = true;
        other.closest(".roadmap-item")?.classList.remove("is-open");
      });
      toggle.setAttribute("aria-expanded", open ? "false" : "true");
      if (detail) detail.hidden = open;
      item?.classList.toggle("is-open", !open);
    });
  });
}

function bindReveals() {
  const nodes = document.querySelectorAll("[data-reveal]");
  if (reduceMotion || !("IntersectionObserver" in window)) {
    nodes.forEach((node) => node.classList.add("is-in"));
    return;
  }
  const observer = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        entry.target.classList.add("is-in");
        observer.unobserve(entry.target);
      });
    },
    { threshold: 0.05, rootMargin: "0px 0px -4% 0px" },
  );
  nodes.forEach((node) => {
    const rect = node.getBoundingClientRect();
    if (rect.top < window.innerHeight * 0.92 && rect.bottom > 0) node.classList.add("is-in");
    observer.observe(node);
  });
}

function bindSpine() {
  const board = document.querySelector(".roadmap-board-track");
  const fill = document.querySelector(".roadmap-spine-fill");
  const stages = [...document.querySelectorAll(".roadmap-stage")];
  if (!board || !fill) return;
  const update = () => {
    const rect = board.getBoundingClientRect();
    const view = window.innerHeight || 1;
    const start = view * 0.28;
    const traveled = Math.min(Math.max(start - rect.top, 0), rect.height);
    const progress = rect.height ? traveled / rect.height : 0;
    fill.style.height = `${Math.round(progress * 100)}%`;
    stages.forEach((stage) => {
      const stageRect = stage.getBoundingClientRect();
      stage.classList.toggle("is-passed", stageRect.bottom < start);
      stage.classList.toggle("is-current", stageRect.top < start && stageRect.bottom >= start);
    });
  };
  update();
  window.addEventListener("scroll", update, { passive: true });
  window.addEventListener("resize", update);
}

function bindSpotlight() {
  if (reduceMotion || !finePointer) return;
  document.querySelectorAll(".roadmap-room, .roadmap-item, .roadmap-shipped-card").forEach((card) => {
    const glow = document.createElement("span");
    glow.className = "roadmap-spotlight";
    glow.setAttribute("aria-hidden", "true");
    card.appendChild(glow);
    card.addEventListener("pointermove", (event) => {
      const rect = card.getBoundingClientRect();
      const x = ((event.clientX - rect.left) / rect.width) * 100;
      const y = ((event.clientY - rect.top) / rect.height) * 100;
      card.style.setProperty("--mx", `${x}%`);
      card.style.setProperty("--my", `${y}%`);
      if (card.classList.contains("roadmap-room")) {
        const tiltX = ((event.clientY - rect.top) / rect.height - 0.5) * -6;
        const tiltY = ((event.clientX - rect.left) / rect.width - 0.5) * 7;
        card.style.transform = `perspective(800px) rotateX(${tiltX}deg) rotateY(${tiltY}deg) translateY(-4px)`;
      }
    });
    card.addEventListener("pointerleave", () => {
      card.style.transform = "";
    });
  });
}

bindRooms();
bindFilters();
bindAccordion();
bindReveals();
bindSpine();
bindSpotlight();
setRoom(1);
