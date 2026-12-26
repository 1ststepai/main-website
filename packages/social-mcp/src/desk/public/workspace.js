document.documentElement.classList.add("js");

const THEME_KEY = "postpath:theme";
const THEME_COOKIE = "postpath_theme";
const THEME_VALUES = new Set(["light", "dark", "system"]);

function normalizeTheme(value) {
  const theme = String(value || "").trim().toLowerCase();
  return THEME_VALUES.has(theme) ? theme : "dark";
}

function readThemeCookie() {
  const match = document.cookie.match(/(?:^|;\s*)postpath_theme=([^;]*)/);
  return match ? normalizeTheme(decodeURIComponent(match[1])) : "";
}

function writeThemeCookie(theme) {
  const secure = location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${THEME_COOKIE}=${encodeURIComponent(theme)}; Path=/; SameSite=Lax; Max-Age=31536000${secure}`;
}

function storedTheme() {
  try {
    return normalizeTheme(localStorage.getItem(THEME_KEY) || readThemeCookie() || document.documentElement.dataset.theme || "dark");
  } catch {
    return normalizeTheme(readThemeCookie() || document.documentElement.dataset.theme || "dark");
  }
}

function themeColorFor(theme) {
  if (theme === "light") return "#f8fafc";
  if (theme === "system" && window.matchMedia("(prefers-color-scheme: light)").matches) return "#f8fafc";
  return "#060913";
}

function applyTheme(theme) {
  const value = normalizeTheme(theme);
  document.documentElement.dataset.theme = value;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = themeColorFor(value);
  document.querySelectorAll("[data-theme-set]").forEach((button) => {
    button.setAttribute("aria-pressed", button.dataset.themeSet === value ? "true" : "false");
  });
  try {
    localStorage.setItem(THEME_KEY, value);
  } catch {
    // Storage may be blocked; the cookie still keeps the next paint correct.
  }
  writeThemeCookie(value);
}

applyTheme(storedTheme());

window.matchMedia("(prefers-color-scheme: light)").addEventListener("change", () => {
  if (storedTheme() === "system") applyTheme("system");
});

document.addEventListener("click", (event) => {
  const button = event.target.closest("[data-theme-set]");
  if (!button) return;
  event.preventDefault();
  applyTheme(button.dataset.themeSet);
});

const live = document.createElement("p");
live.className = "sr-only";
live.setAttribute("role", "status");
document.body.append(live);

const editors = [];
let leaving = false;

function copyTextFallback(text) {
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.setAttribute("aria-hidden", "true");
  area.style.position = "fixed";
  area.style.top = "0";
  area.style.left = "-9999px";
  document.body.append(area);
  area.focus();
  area.select();
  area.setSelectionRange(0, text.length);
  let copied = false;
  try {
    copied = document.execCommand("copy");
  } catch {
    copied = false;
  }
  area.remove();
  return copied;
}

function revealSelectablePrompt(target) {
  if (!target) return;
  target.classList.add("is-selectable");
  target.setAttribute("tabindex", "0");
  const range = document.createRange();
  range.selectNodeContents(target);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
  target.focus?.();
}

async function copyText(text, target) {
  const value = String(text || "");
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(value);
      return true;
    } catch {
      // Clipboard permission can be denied; the fallback still copies or selects the prompt.
    }
  }
  if (copyTextFallback(value)) return true;
  revealSelectablePrompt(target);
  return false;
}

function confirmMessage(el) {
  return el?.dataset?.confirm || el?.closest?.("[data-confirm]")?.dataset?.confirm || "";
}

function allowAction(el) {
  const message = confirmMessage(el);
  if (!message) return true;
  return window.confirm(message);
}

document.querySelectorAll("[data-copy-post]").forEach((button) => {
  button.addEventListener("click", async () => {
    const target = document.getElementById(button.dataset.copyPost || "");
    const original = button.textContent;
    let copied = true;
    try {
      copied = await copyText(target?.textContent || "", target);
    } catch {
      copied = false;
      revealSelectablePrompt(target);
    }
    button.textContent = copied ? "Copied!" : "Select and copy";
    setTimeout(() => {
      button.textContent = original;
    }, 1800);
  });
});

document.querySelectorAll(".copy-btn").forEach((button) => {
  const label = button.querySelector("[data-copy-label]") || button;
  const original = label.textContent;
  let reset = 0;
  button.addEventListener("click", async () => {
    const target = document.getElementById(button.dataset.copyTarget || "");
    let copied = true;
    try {
      copied = await copyText(target?.textContent || "", target);
    } catch {
      copied = false;
      revealSelectablePrompt(target);
    }
    button.classList.toggle("copied", copied);
    label.textContent = copied ? "Copied!" : "Select and copy";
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
    const losesEdits = editors.some((editor) => editor.form !== form && editor.dirty());
    if (losesEdits && !window.confirm("You have unsaved edits on another draft. Continue without saving them?")) {
      event.preventDefault();
      return;
    }
    if (!allowAction(event.submitter || form)) {
      event.preventDefault();
      return;
    }
    leaving = true;
    // The button stays enabled: a disabled submitter would drop its name and value from the request.
    form.dataset.sent = "1";
    setBusy(event.submitter, true);
    if (form.id === "approve-all") showApproveOverlay(form);
  });
});

function approveAllCount(form) {
  return Number(form.querySelector("[name='item_count']")?.value || form.querySelector("[data-approve-count]")?.textContent) || 0;
}

function showApproveOverlay(form) {
  if (document.getElementById("approve-all-overlay")) return;
  const count = approveAllCount(form);
  const overlay = document.createElement("div");
  overlay.id = "approve-all-overlay";
  overlay.className = "approve-overlay";
  overlay.setAttribute("role", "alertdialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.setAttribute("aria-live", "assertive");
  overlay.setAttribute("aria-busy", "true");
  const card = document.createElement("div");
  card.className = "approve-overlay-card";
  const mark = document.createElement("div");
  mark.className = "approve-overlay-mark";
  const logo = document.createElement("img");
  logo.src = "/assets/postpath-mark.svg";
  logo.width = 72;
  logo.height = 72;
  logo.alt = "";
  mark.append(logo);
  const status = document.createElement("p");
  status.textContent = count === 1 ? "Approving 1 post & slotting into your cadence…" : `Approving ${count} posts & slotting into your cadence…`;
  card.append(mark, status);
  overlay.append(card);
  document.body.append(overlay);
  document.body.classList.add("approve-busy");
}

function hideApproveOverlay() {
  document.getElementById("approve-all-overlay")?.remove();
  document.body.classList.remove("approve-busy");
}

// Going back can restore this page from cache with its buttons still in the loading state.
window.addEventListener("pageshow", (event) => {
  hideApproveOverlay();
  if (!event.persisted) return;
  leaving = false;
  document.querySelectorAll("form[data-sent]").forEach((form) => {
    delete form.dataset.sent;
  });
  document.querySelectorAll(".is-loading").forEach((button) => setBusy(button, false));
});

const menus = [...document.querySelectorAll("details.menu")];

function syncMenuState(menu) {
  const summary = menu.querySelector("summary");
  if (summary) summary.setAttribute("aria-expanded", menu.open ? "true" : "false");
}

function syncMenuScrim() {
  const open = menus.some((menu) => menu.open && menu.closest(".phone-brand"));
  document.documentElement.classList.toggle("menu-open", open);
}

menus.forEach((menu) => {
  syncMenuState(menu);
  menu.addEventListener("toggle", () => {
    syncMenuState(menu);
    syncMenuScrim();
  });
});

const phoneMoreButton = document.querySelector("[data-phone-more]");
const phoneMoreSheet = document.getElementById("phone-more");
let phoneMoreScroll = 0;

function setPhoneMoreExpanded(open) {
  phoneMoreButton?.setAttribute("aria-expanded", open ? "true" : "false");
}

function lockPageScroll() {
  phoneMoreScroll = window.scrollY;
  document.documentElement.classList.add("sheet-open");
  document.body.style.top = `-${phoneMoreScroll}px`;
  document.body.style.position = "fixed";
  document.body.style.width = "100%";
}

function unlockPageScroll() {
  document.documentElement.classList.remove("sheet-open");
  document.body.style.position = "";
  document.body.style.top = "";
  document.body.style.width = "";
  window.scrollTo(0, phoneMoreScroll);
}

function openPhoneMore() {
  if (!phoneMoreSheet?.showModal || phoneMoreSheet.open) return;
  lockPageScroll();
  phoneMoreSheet.showModal();
  setPhoneMoreExpanded(true);
  phoneMoreSheet.querySelector("[data-phone-more-close]")?.focus();
}

function closePhoneMore() {
  if (!phoneMoreSheet?.open) return;
  phoneMoreSheet.close();
}

phoneMoreButton?.addEventListener("click", () => {
  if (phoneMoreSheet?.open) closePhoneMore();
  else openPhoneMore();
});

phoneMoreSheet?.querySelector("[data-phone-more-close]")?.addEventListener("click", () => closePhoneMore());

phoneMoreSheet?.addEventListener("click", (event) => {
  if (event.target === phoneMoreSheet) closePhoneMore();
});

phoneMoreSheet?.addEventListener("close", () => {
  setPhoneMoreExpanded(false);
  unlockPageScroll();
  phoneMoreButton?.focus();
});

document.addEventListener("click", (event) => {
  const path = typeof event.composedPath === "function" ? event.composedPath() : [];
  menus.forEach((menu) => {
    if (!menu.open) return;
    if (menu.contains(event.target) || path.includes(menu)) return;
    menu.open = false;
  });
  syncMenuScrim();
});

document.querySelectorAll(".phone-brand .pop a[href]").forEach((link) => {
  link.addEventListener("click", (event) => {
    event.stopPropagation();
  });
});

document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  if (phoneMoreSheet?.open) {
    closePhoneMore();
    return;
  }
  menus.filter((menu) => menu.open).forEach((menu) => {
    menu.open = false;
    menu.querySelector("summary")?.focus();
  });
  syncMenuScrim();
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

function localWhen(at) {
  const year = at.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" };
  const day = at.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", ...year });
  const time = at.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZoneName: "short" });
  return `${day} · ${time}`;
}

function compactLocalTime(at) {
  const hour24 = at.getHours();
  const minute = at.getMinutes();
  const suffix = hour24 >= 12 ? "p" : "a";
  const hour = ((hour24 + 11) % 12) + 1;
  return minute ? `${hour}:${String(minute).padStart(2, "0")}${suffix}` : `${hour}${suffix}`;
}

document.querySelectorAll("time[data-local-time]").forEach((el) => {
  const at = new Date(el.dateTime);
  if (Number.isNaN(at.getTime())) return;
  if (el.hasAttribute("data-next-post")) {
    const year = at.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" };
    el.textContent = `${at.toLocaleDateString("en-US", { month: "short", day: "numeric", ...year })}, ${at.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}`;
    return;
  }
  el.textContent = localWhen(at);
});
document.querySelectorAll("time[data-compact-time]").forEach((el) => {
  const at = new Date(el.dateTime || el.dataset.utc);
  if (!Number.isNaN(at.getTime())) el.textContent = compactLocalTime(at);
});

/** A date input holds wall-clock time with no zone, so it is filled from the viewer's own clock. */
function pickerValue(at) {
  const two = (number) => String(number).padStart(2, "0");
  return `${String(at.getFullYear()).padStart(4, "0")}-${two(at.getMonth() + 1)}-${two(at.getDate())}T${two(at.getHours())}:${two(at.getMinutes())}`;
}

function setUpEditor(form) {
  const { text, title, when, local_time: picker, utc_at: utc } = form.elements;
  const panels = [...form.querySelectorAll("details.edit")];
  const label = form.querySelector("[data-when-label]");
  const row = label?.closest("[data-when]");
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  let unsaved = form.hasAttribute("data-unsaved");
  if (!picker || !utc || !label || !row || !when) return { form, dirty: () => unsaved };

  if (picker.dataset.utc) {
    picker.defaultValue = pickerValue(new Date(picker.dataset.utc));
    picker.value = picker.defaultValue;
  }
  const zoneNote = form.querySelector("[data-edit-zone]");
  if (zone && zoneNote) zoneNote.textContent = `Your time zone: ${zone.replaceAll("_", " ")}`;

  // An hour repeats when clocks go back, so an untouched time keeps its exact instant.
  const pickedTime = () => new Date(picker.dataset.utc && picker.value === picker.defaultValue ? picker.dataset.utc : picker.value);
  const isLater = () => when.value === "later";
  const timeChanged = () => [...when].some((radio) => radio.checked !== radio.defaultChecked) || (isLater() && picker.value !== picker.defaultValue);
  const wordsChanged = (field) => Boolean(field) && field.value !== field.defaultValue;
  const dirty = () => unsaved || wordsChanged(text) || wordsChanged(title) || timeChanged();

  function wordsProblem(field, name) {
    if (!wordsChanged(field)) return "";
    if (!field.value.trim() && field.defaultValue.trim()) return `The ${name} is empty. Write something, or discard your edits.`;
    const limit = Number(field.dataset.limit);
    return field.value.trim().length > limit ? `Shorten the ${name} to ${limit.toLocaleString("en-US")} characters or fewer.` : "";
  }

  function timeProblem() {
    if (!isLater() || !timeChanged()) return "";
    if (Number.isNaN(pickedTime().getTime())) return "Pick a date and time, or choose to publish on Approve.";
    return pickedTime().getTime() <= Date.now() ? "That time has already passed. Pick a later one." : "";
  }

  function checkWords(field, name) {
    if (!field) return;
    const count = document.getElementById(field.getAttribute("aria-describedby"));
    count.querySelector("[data-count]").textContent = field.value.length.toLocaleString("en-US");
    const over = field.value.trim().length > Number(field.dataset.limit);
    if (over && !("over" in count.dataset)) live.textContent = `The ${name} is over the limit.`;
    count.toggleAttribute("data-over", over);
    field.setCustomValidity(wordsProblem(field, name));
    const shown = form.querySelector(`[data-live="${field.name}"]`);
    if (!shown) return;
    shown.textContent = field.value;
    shown.hidden = !field.value.trim();
  }

  function sync() {
    checkWords(text, text.dataset.words);
    checkWords(title, "title");
    const at = pickedTime();
    const known = !Number.isNaN(at.getTime());
    utc.value = known ? at.toISOString() : "";
    picker.setCustomValidity(timeProblem());
    row.dataset.when = isLater() ? "later" : "now";
    label.textContent = !isLater() ? label.dataset.nowLabel : known ? `Scheduled: ${localWhen(at)}` : "Pick a date and time";
    form.classList.toggle("editing", dirty());
  }

  form.addEventListener("input", (event) => {
    event.target.removeAttribute("aria-invalid");
    sync();
  });
  // The browser cannot point at a field inside a closed panel.
  form.addEventListener("invalid", (event) => {
    const panel = event.target.closest("details.edit");
    if (panel) panel.open = true;
  }, true);

  panels.forEach((panel) => {
    panel.querySelector("summary")?.addEventListener("click", (event) => {
      event.preventDefault();
      panel.open = !panel.open;
      if (!panel.open || !panel.contains(text)) return;
      text.focus();
      text.setSelectionRange(text.value.length, text.value.length);
    });
  });

  form.querySelector("[data-discard]")?.addEventListener("click", (event) => {
    if (unsaved) {
      leaving = true;
      return;
    }
    event.preventDefault();
    const last = panels.find((panel) => panel.open) || panels[0];
    form.reset();
    panels.forEach((panel) => {
      panel.open = false;
    });
    sync();
    last?.querySelector("summary")?.focus();
    live.textContent = "Edits discarded.";
  });

  sync();
  return { form, dirty };
}

document.querySelectorAll("form[data-editable]").forEach((form) => editors.push(setUpEditor(form)));

window.addEventListener("beforeunload", (event) => {
  if (!leaving && editors.some((editor) => editor.dirty())) event.preventDefault();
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
  // Enter in a form presses its first button. A reason alone should not save or approve anything.
  chip.addEventListener("keydown", (event) => {
    if (event.key === "Enter") event.preventDefault();
  });
});

/** The server groups the agenda by UTC day. An evening post can fall on another day for the viewer. */
document.querySelectorAll("[data-agenda]").forEach((list) => {
  list.querySelectorAll(".day").forEach((head) => head.remove());
  let shown = "";
  const calendar = list.hasAttribute("data-cal-agenda");
  const counts = new Map();
  if (calendar) {
    list.querySelectorAll("li.slot").forEach((slot) => {
      const stamp = slot.querySelector("[data-utc]")?.dataset.utc;
      const at = new Date(stamp);
      if (Number.isNaN(at.getTime())) return;
      const key = `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}`;
      counts.set(key, (counts.get(key) || 0) + 1);
    });
  }
  list.querySelectorAll("time[data-utc]").forEach((el) => {
    const at = new Date(el.dataset.utc);
    const day = at.toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" });
    const key = `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}`;
    if (el.hasAttribute("data-compact-time")) el.textContent = compactLocalTime(at);
    else el.textContent = at.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
    if (day === shown) return;
    shown = day;
    const head = document.createElement("li");
    head.className = "day";
    if (calendar) {
      head.id = `day-${key}`;
      head.dataset.dayHead = key;
      const label = document.createElement("span");
      const count = document.createElement("b");
      label.textContent = day;
      count.textContent = String(counts.get(key) || "");
      head.append(label, count);
    } else {
      head.textContent = day;
    }
    el.closest("li").before(head);
  });
});
document.querySelectorAll("[data-zone]").forEach((el) => {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (zone) el.textContent = `Times are in your time zone (${zone.replaceAll("_", " ")})`;
});
(() => {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (!zone) return;
  document.querySelectorAll("[data-timezone-select]").forEach((select) => {
    const current = select.dataset.timezoneCurrent || select.value || zone;
    if (![...select.options].some((option) => option.value === zone)) {
      const option = document.createElement("option");
      option.value = zone;
      option.textContent = zone.replaceAll("_", " ");
      select.prepend(option);
    }
    select.value = current || zone;
    if (!select.value) select.value = zone;
  });
  document.querySelectorAll("[data-timezone-note]").forEach((el) => {
    el.textContent = `Scheduled times use ${zone.replaceAll("_", " ")}.`;
  });
  document.querySelectorAll("[data-timezone-active]").forEach((el) => {
    el.textContent = (el.textContent && el.textContent !== "this device" ? el.textContent : zone).replaceAll("_", " ");
  });
})();

/** Calendar filters keep every choice in the address. Changing a select reloads with the new query. */
document.querySelectorAll("select[data-auto-submit]").forEach((select) => {
  select.addEventListener("change", () => select.form?.requestSubmit());
});

const CAL_VIEW_KEY = "postpath:cal-view";
const calendarApp = document.querySelector("[data-cal-app]");
if (calendarApp) {
  const url = new URL(location.href);
  const asked = url.searchParams.get("view");
  const phone = window.matchMedia("(max-width: 767px)").matches;
  try {
    if (asked === "agenda" || asked === "week" || asked === "month") localStorage.setItem(CAL_VIEW_KEY, asked);
    else if (phone) {
      const stored = localStorage.getItem(CAL_VIEW_KEY);
      const next = stored === "week" || stored === "month" || stored === "agenda" ? stored : "agenda";
      if (next !== "month") {
        url.searchParams.set("view", next);
        location.replace(url);
      }
    }
  } catch {
    if (phone && !asked) {
      url.searchParams.set("view", "agenda");
      location.replace(url);
    }
  }
  calendarApp.querySelectorAll('.seg[aria-label="Calendar view"] a').forEach((link) => {
    link.addEventListener("click", () => {
      try {
        const view = new URL(link.href, location.href).searchParams.get("view") || "month";
        localStorage.setItem(CAL_VIEW_KEY, view);
      } catch {
        // Remembering the view is optional when storage is blocked.
      }
    });
  });
}

/**
 * The server places posts on UTC days. Move each chip into the viewer's local calendar day when the grid has that cell.
 */
function refreshDayCell(day) {
  const body = day.querySelector(".cal-day-body");
  if (!body) return;
  const chips = [...body.querySelectorAll(".cal-chip")];
  const limit = Number(body.dataset.chipLimit || 3);
  const extra = Math.max(0, chips.length - limit);
  let count = day.querySelector("[data-day-count]");
  if (chips.length) {
    if (!count) {
      count = document.createElement("span");
      count.className = "cal-count";
      count.dataset.dayCount = "";
      day.querySelector(".cal-day-head")?.append(count);
    }
    count.textContent = String(chips.length);
  } else if (count) count.remove();
  day.dataset.density = chips.length <= 0 ? "0" : chips.length === 1 ? "1" : chips.length <= 3 ? "2" : "3";
  day.classList.toggle("has-posts", chips.length > 0);
  let more = body.querySelector(".cal-more");
  if (extra) {
    if (!more) {
      more = document.createElement("a");
      more.className = "cal-more";
      more.dataset.calDay = day.dataset.day;
      more.href = `#day-${day.dataset.day}`;
      body.append(more);
    }
    more.textContent = `+${extra} more`;
  } else if (more) more.remove();
}

document.querySelectorAll("[data-cal-grid]").forEach((grid) => {
  const bodies = new Map([...grid.querySelectorAll(".cal-day")].map((day) => [day.dataset.day, day.querySelector(".cal-day-body")]));
  const two = (n) => String(n).padStart(2, "0");
  const localDay = (at) => `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
  grid.querySelectorAll(".cal-chip[data-utc]").forEach((post) => {
    const at = new Date(post.dataset.utc);
    if (Number.isNaN(at.getTime())) return;
    const key = localDay(at);
    const body = bodies.get(key);
    if (!body || post.parentElement === body) return;
    const more = body.querySelector(".cal-more");
    if (more) more.before(post);
    else body.append(post);
  });
  grid.querySelectorAll(".cal-day").forEach(refreshDayCell);
});

function fillDrawer(source, title) {
  const dialog = document.getElementById("cal-drawer");
  const body = dialog?.querySelector("[data-cal-drawer-body]");
  const heading = document.getElementById("cal-drawer-title");
  if (!dialog?.showModal || !body || !source) return false;
  const clone = source.cloneNode(true);
  clone.hidden = false;
  clone.removeAttribute("hidden");
  clone.removeAttribute("id");
  body.replaceChildren(clone);
  if (heading) heading.textContent = title;
  clone.querySelectorAll("time[data-local-time]").forEach((el) => {
    const at = new Date(el.dateTime);
    if (!Number.isNaN(at.getTime())) el.textContent = localWhen(at);
  });
  clone.querySelectorAll("time[data-compact-time]").forEach((el) => {
    const at = new Date(el.dateTime || el.dataset.utc);
    if (!Number.isNaN(at.getTime())) el.textContent = compactLocalTime(at);
  });
  openDialog(dialog);
  return true;
}

document.querySelector("[data-cal-app]")?.addEventListener("click", (event) => {
  const dayTrigger = event.target.closest("[data-cal-day]");
  const chip = event.target.closest("[data-cal-open]");
  if (dayTrigger && !chip) {
    const panel = document.getElementById(`cal-day-panel-${dayTrigger.dataset.calDay}`);
    if (panel && fillDrawer(panel, panel.querySelector(".cal-detail-kicker")?.textContent || "Day")) {
      event.preventDefault();
    }
    return;
  }
  if (!chip || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const detail = document.getElementById(`cal-detail-${chip.dataset.calOpen}`);
  if (!detail) return;
  event.preventDefault();
  fillDrawer(detail, "Post");
});

/** Approve links last 30 minutes. A page left open asks for new ones, so its buttons keep working. */
const approveForms = [...document.querySelectorAll('form[action^="/approve/"]')];
const RENEW_AFTER_MS = 10 * 60_000;
let renewedAt = Date.now();

async function renewApproval(form) {
  const action = new URL(form.getAttribute("action"), location.href);
  const token = decodeURIComponent(action.pathname.slice("/approve/".length));
  const response = await fetch(`/owner/approve-link?token=${encodeURIComponent(token)}`, { headers: { accept: "application/json" } });
  if (!response.ok) return;
  const data = await response.json();
  if (data.stale) {
    const id = data.post_id || form.closest("article")?.id?.replace(/^post-/, "");
    if (id) location.assign(`/owner?updated=${encodeURIComponent(id)}#post-${encodeURIComponent(id)}`);
    return;
  }
  if (!form.dataset.sent) form.setAttribute("action", data.path + action.search);
}

function renewApprovals() {
  if (document.hidden || Date.now() - renewedAt < RENEW_AFTER_MS) return;
  renewedAt = Date.now();
  approveForms.forEach((form) => renewApproval(form).catch(() => {}));
}

if (approveForms.length) {
  setInterval(renewApprovals, 30_000);
  document.addEventListener("visibilitychange", renewApprovals);
}

document.querySelectorAll("img[data-remote-image]").forEach((image) => {
  const useLink = () => {
    image.closest(".frame").classList.add("plain");
    image.remove();
  };
  if (image.complete && !image.naturalWidth) useLink();
  else image.addEventListener("error", useLink);
});

/** Small pictures with an icon behind them. A link that no longer has a picture leaves the icon. */
document.querySelectorAll("img[data-optional]").forEach((image) => {
  if (image.complete && !image.naturalWidth) image.remove();
  else image.addEventListener("error", () => image.remove());
});

/** A broken channel picture falls back to the brand logo, then to the initial. */
function recoverAvatar(image) {
  const next = image.dataset.avatarFallback || "";
  if (next && image.getAttribute("src") !== next) {
    image.dataset.avatarFallback = "";
    image.src = next;
    return;
  }
  const face = image.parentElement;
  if (!face) return;
  face.classList.remove("logo");
  face.textContent = image.dataset.avatarInitial || "?";
}
document.querySelectorAll("img[data-avatar]").forEach((image) => {
  if (image.complete && !image.naturalWidth) recoverAvatar(image);
  else image.addEventListener("error", () => recoverAvatar(image));
});

const aiProvider = document.querySelector(".ai-key-form select[name='provider']");
const aiUrl = document.querySelector("[data-ai-url]");
function syncAiUrl() {
  if (!aiProvider || !aiUrl) return;
  aiUrl.hidden = aiProvider.value !== "ollama";
}
if (aiProvider) {
  aiProvider.addEventListener("change", syncAiUrl);
  syncAiUrl();
}

const nav = document.querySelector(".nav");
if (nav) nav.removeAttribute("data-more-left");

const DAY_MS = 24 * 60 * 60_000;
const CARD_KEY = "postpath:client-card:v1";

/** At most once per browser every 30 days. Without storage that cannot be promised, so the card stays hidden. */
function showClientCard(card) {
  try {
    const seen = Number(localStorage.getItem(CARD_KEY));
    if (seen && Date.now() - seen < 30 * DAY_MS) return;
    localStorage.setItem(CARD_KEY, String(Date.now()));
  } catch {
    return;
  }
  card.hidden = false;
  fetch(card.dataset.clientCard, { method: "POST", keepalive: true }).catch(() => {});
}

document.querySelectorAll("[data-client-card]").forEach(showClientCard);

function checkedAgo(value) {
  const minutes = Math.max(0, Math.floor((Date.now() - Date.parse(value)) / 60_000));
  return minutes < 1 ? "Checked just now" : minutes < 60 ? `Checked ${minutes}m ago` : `Checked ${Math.floor(minutes / 60)}h ago`;
}

async function showMcpStatus(strip) {
  try {
    const response = await fetch("/public/proof", { credentials: "omit" });
    if (!response.ok) return;
    const { mcpStatus } = await response.json();
    if (!mcpStatus.healthy) return;
    const show = () => {
      strip.dataset.state = "live";
      strip.querySelector("[data-mcp-state]").textContent = `— Verified live · ${checkedAgo(mcpStatus.lastCheckedAt)}`;
    };
    show();
    setInterval(show, 60_000);
  } catch {
    // The strip keeps its plain wording, which is true whether or not the check can be read.
  }
}

document.querySelectorAll("[data-mcp-strip]").forEach(showMcpStatus);

const viralToggle = document.querySelector("[data-viral-opt-in]");
const viralSaved = document.querySelector("[data-viral-saved]");
viralToggle?.addEventListener("change", async () => {
  const enabled = viralToggle.checked;
  viralToggle.disabled = true;
  try {
    const response = await fetch("/api/workspace/viral-stats", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ share_public_viral_stats: enabled }),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || payload.share_public_viral_stats !== enabled) throw new Error("save failed");
    if (viralSaved) {
      viralSaved.hidden = false;
      viralSaved.lastChild.textContent = enabled
        ? "Saved. Anonymized viral milestones from this workspace can count on PostPath's live chart."
        : "Saved. This workspace is no longer counted on the live viral chart.";
    }
  } catch {
    viralToggle.checked = !enabled;
    if (viralSaved) {
      viralSaved.hidden = false;
      viralSaved.lastChild.textContent = "Could not save that setting. Try again.";
    }
  } finally {
    viralToggle.disabled = false;
  }
});

/** TikTok Approve: Direct Post vs Inbox, and commercial disclosure fields. Server validates the choices. */
document.querySelectorAll("[data-tiktok-publish]").forEach((root) => {
  const direct = root.querySelector("[data-tiktok-direct]");
  const commercial = root.querySelector("[data-tiktok-commercial]");
  const fields = root.querySelector("[data-tiktok-commercial-fields]");
  const syncMode = () => {
    const inbox = root.querySelector('input[name="publish_mode"]:checked')?.value === "inbox";
    if (direct) direct.hidden = inbox;
    root.querySelectorAll("[data-tiktok-direct] input, [data-tiktok-direct] select").forEach((el) => {
      if (el === commercial) return;
      el.disabled = inbox;
    });
  };
  const syncCommercial = () => {
    if (fields) fields.hidden = !commercial?.checked;
  };
  root.querySelectorAll("[data-tiktok-mode]").forEach((el) => el.addEventListener("change", syncMode));
  commercial?.addEventListener("change", syncCommercial);
  syncMode();
  syncCommercial();
});

function phoneQueue() {
  return window.matchMedia("(max-width: 767px)").matches;
}

function setupCaptionToggles() {
  document.querySelectorAll("[data-caption]").forEach((caption) => {
    const wrap = caption.parentElement;
    const toggle = wrap?.querySelector("[data-caption-toggle]");
    if (!toggle) return;
    const sync = () => {
      if (!phoneQueue() || caption.hidden) {
        toggle.hidden = true;
        wrap.classList.remove("is-expanded");
        return;
      }
      const expanded = wrap.classList.contains("is-expanded");
      toggle.hidden = !expanded && caption.scrollHeight <= caption.clientHeight + 2;
      toggle.textContent = expanded ? "Show less" : "Show more";
    };
    if (!toggle.dataset.bound) {
      toggle.dataset.bound = "1";
      toggle.addEventListener("click", () => {
        wrap.classList.toggle("is-expanded");
        sync();
      });
    }
    sync();
  });
}

function pendingCountValue() {
  const badge = document.querySelector(".phone-nav .count, .nav .count");
  return badge ? Number.parseInt(badge.textContent, 10) || 0 : 0;
}

function writePendingCount(next) {
  const count = Math.max(0, next);
  document.querySelectorAll(".phone-nav .count, .nav .count").forEach((badge) => {
    if (!count) {
      badge.remove();
      return;
    }
    const label = badge.querySelector(".sr-only");
    badge.textContent = String(count);
    if (label) badge.append(label);
    else badge.insertAdjacentHTML("beforeend", '<span class="sr-only"> waiting</span>');
  });
  const approveCount = document.querySelector("[data-approve-count]");
  if (approveCount) approveCount.textContent = String(count);
}

document.querySelectorAll("form").forEach((form) => {
  form.addEventListener("submit", (event) => {
    if (!phoneQueue() || form.dataset.sent !== "1") return;
    const submitter = event.submitter;
    const approveOne = submitter?.getAttribute("name") === "decision" && submitter?.value === "approve";
    const sendBack = form.getAttribute("action") === "/owner/posts/send-back";
    const approveAll = form.id === "approve-all";
    if (approveOne || sendBack) writePendingCount(pendingCountValue() - 1);
    if (approveAll) writePendingCount(pendingCountValue() - (Number(form.querySelector("[data-approve-count]")?.textContent) || 0));
  });
});

setupCaptionToggles();
const phoneViewport = window.matchMedia("(max-width: 767px)");
if (phoneViewport?.addEventListener) phoneViewport.addEventListener("change", setupCaptionToggles);
else phoneViewport?.addListener?.(setupCaptionToggles);
