document.documentElement.classList.add("js");

const live = document.createElement("p");
live.className = "sr-only";
live.setAttribute("role", "status");
document.body.append(live);

function copyText(text) {
  return navigator.clipboard.writeText(text);
}

function confirmMessage(el) {
  return el?.dataset?.confirm || el?.closest?.("[data-confirm]")?.dataset?.confirm || "";
}

function allowAction(el) {
  const message = confirmMessage(el);
  if (!message) return true;
  return window.confirm(message);
}

document.querySelectorAll(".copy-btn").forEach((button) => {
  const label = button.querySelector("[data-copy-label]") || button;
  const original = label.textContent;
  let reset = 0;
  button.addEventListener("click", async () => {
    const target = document.getElementById(button.dataset.copyTarget || "");
    let copied = true;
    try {
      await copyText(target?.textContent || "");
    } catch {
      copied = false;
    }
    button.classList.toggle("copied", copied);
    label.textContent = copied ? "Copied!" : "Copy failed";
    live.textContent = label.textContent;
    clearTimeout(reset);
    reset = setTimeout(() => {
      button.classList.remove("copied");
      label.textContent = original;
      live.textContent = "";
    }, 1800);
  });
});

const appTabs = [...document.querySelectorAll("[data-client-tab]")];

function selectApp(button) {
  appTabs.forEach((tab) => {
    tab.setAttribute("aria-selected", tab === button ? "true" : "false");
    tab.tabIndex = tab === button ? 0 : -1;
  });
  document.querySelectorAll("[data-client-panel]").forEach((panel) => {
    panel.hidden = panel.dataset.clientPanel !== button.dataset.clientTab;
  });
}

appTabs.forEach((button, index) => {
  button.tabIndex = button.getAttribute("aria-selected") === "true" ? 0 : -1;
  button.addEventListener("click", () => selectApp(button));
  button.addEventListener("keydown", (event) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const next = appTabs[(index + step + appTabs.length) % appTabs.length];
    selectApp(next);
    next.focus();
  });
});

document.querySelectorAll("a[data-confirm]").forEach((link) => {
  link.addEventListener("click", (event) => {
    if (!allowAction(link)) event.preventDefault();
  });
});

function setBusy(button, busy) {
  if (!button) return;
  const label = button.querySelector("[data-label]");
  button.classList.toggle("is-loading", busy);
  if (busy) button.setAttribute("aria-busy", "true");
  else button.removeAttribute("aria-busy");
  if (!label || !button.dataset.busyLabel) return;
  if (busy) {
    button.dataset.idleLabel = label.textContent;
    label.textContent = `${button.dataset.busyLabel}…`;
  } else if (button.dataset.idleLabel) {
    label.textContent = button.dataset.idleLabel;
  }
}

document.querySelectorAll("form").forEach((form) => {
  form.addEventListener("submit", (event) => {
    if (form.dataset.sent) {
      event.preventDefault();
      return;
    }
    if (!allowAction(event.submitter || form)) {
      event.preventDefault();
      return;
    }
    // The button stays enabled: a disabled submitter would drop its name and value from the request.
    form.dataset.sent = "1";
    setBusy(event.submitter, true);
  });
});

// Going back can restore this page from cache with its buttons still in the loading state.
window.addEventListener("pageshow", (event) => {
  if (!event.persisted) return;
  document.querySelectorAll("form[data-sent]").forEach((form) => {
    delete form.dataset.sent;
  });
  document.querySelectorAll(".is-loading").forEach((button) => setBusy(button, false));
});

const menus = [...document.querySelectorAll("details.menu")];

document.addEventListener("click", (event) => {
  menus.forEach((menu) => {
    if (menu.open && !menu.contains(event.target)) menu.open = false;
  });
});

document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  menus.filter((menu) => menu.open).forEach((menu) => {
    menu.open = false;
    menu.querySelector("summary")?.focus();
  });
});

function openDialog(dialog) {
  if (!dialog?.showModal || dialog.open) return;
  menus.forEach((menu) => {
    menu.open = false;
  });
  dialog.showModal();
  dialog.querySelector("input, textarea")?.focus();
}

document.querySelectorAll("[data-open-dialog]").forEach((link) => {
  link.addEventListener("click", (event) => {
    const dialog = document.getElementById(link.dataset.openDialog);
    if (!dialog?.showModal) return;
    event.preventDefault();
    openDialog(dialog);
  });
});

document.querySelectorAll("dialog").forEach((dialog) => {
  dialog.querySelector("[data-close-dialog]")?.addEventListener("click", (event) => {
    event.preventDefault();
    dialog.close();
  });
  dialog.addEventListener("click", (event) => {
    if (event.target !== dialog) return;
    const box = dialog.getBoundingClientRect();
    const inside = event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom;
    if (!inside) dialog.close();
  });
  if (dialog.hasAttribute("data-open") || location.hash === `#${dialog.id}`) openDialog(dialog);
});

document.querySelectorAll("time[data-local-time]").forEach((el) => {
  const at = new Date(el.dateTime);
  if (Number.isNaN(at.getTime())) return;
  const year = at.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" };
  const day = at.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", ...year });
  const time = at.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZoneName: "short" });
  el.textContent = `${day} · ${time}`;
});

document.querySelectorAll("[data-utc-slot]").forEach((el) => {
  const [weekday, hour] = el.dataset.utcSlot.split("-").map(Number);
  const at = new Date();
  at.setUTCDate(at.getUTCDate() + ((weekday - at.getUTCDay() + 7) % 7));
  at.setUTCHours(hour, 0, 0, 0);
  el.textContent = `${at.toLocaleDateString("en-US", { weekday: "short" })} ${at.toLocaleTimeString("en-US", { hour: "numeric" })}`;
});

const chips = [...document.querySelectorAll(".chip input")];
let picked = null;
chips.forEach((chip) => {
  chip.addEventListener("click", () => {
    if (picked === chip) chip.checked = false;
    picked = chip.checked ? chip : null;
  });
  // Enter in a form presses its first button, which on the review page is Approve.
  chip.addEventListener("keydown", (event) => {
    if (event.key === "Enter") event.preventDefault();
  });
});

/** The server groups the agenda by UTC day. An evening post can fall on another day for the viewer. */
document.querySelectorAll("[data-agenda]").forEach((list) => {
  list.querySelectorAll(".day").forEach((head) => head.remove());
  let shown = "";
  list.querySelectorAll("time[data-utc]").forEach((el) => {
    const at = new Date(el.dataset.utc);
    const day = at.toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" });
    el.textContent = at.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
    if (day === shown) return;
    shown = day;
    const head = document.createElement("li");
    head.className = "day";
    head.textContent = day;
    el.closest("li").before(head);
  });
});
document.querySelectorAll("[data-zone]").forEach((el) => {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (zone) el.textContent = `Times are in your time zone (${zone.replaceAll("_", " ")})`;
});

const nav = document.querySelector(".nav");
const currentTab = nav?.querySelector('[aria-current="page"]');
if (currentTab) nav.scrollLeft = currentTab.offsetLeft - (nav.clientWidth - currentTab.offsetWidth) / 2;
