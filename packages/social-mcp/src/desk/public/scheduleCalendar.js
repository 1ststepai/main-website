import { selectSchedule, weekDays } from "./scheduleModel.js";

const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const dateLabel = (date) => date.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
const timeLabel = (iso) => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

export function mountScheduleCalendar(root, { load, clock = () => Date.now() }) {
  let items = [], profiles = [], anchor = new Date(clock()), upcoming = true, activeDetail = null;
  const toolbar = element("div", undefined, "calendar-toolbar");
  const filters = {};
  for (const [key, label] of [["brand", "Brand"], ["platform", "Social platform"], ["account", "Target account"]]) {
    const field = element("label", label);
    const select = element("select");
    select.setAttribute("aria-label", label);
    select.dataset.filter = key;
    field.append(select); toolbar.append(field); filters[key] = select;
  }
  const nav = element("div", undefined, "calendar-nav");
  const range = element("p", "", "calendar-range");
  range.setAttribute("aria-live", "polite");
  const summary = element("p", "Loading schedule...", "hint");
  summary.setAttribute("role", "status");
  const grid = element("div", undefined, "schedule-week");
  const dialog = element("dialog", undefined, "schedule-details");
  dialog.setAttribute("aria-label", "Scheduled content details");
  const close = element("button", "Close", "btn tiny"); close.type = "button";
  close.addEventListener("click", () => dialog.close());
  const detail = element("div"); dialog.append(close, detail);
  function button(text, action) {
    const node = element("button", text, "btn tiny"); node.type = "button";
    node.addEventListener("click", action); nav.append(node);
  }
  button("Previous week", () => { anchor.setDate(anchor.getDate() - 7); upcoming = false; render(); });
  button("Upcoming", () => { anchor = new Date(clock()); upcoming = true; render(); });
  button("Next week", () => { anchor.setDate(anchor.getDate() + 7); upcoming = false; render(); });
  button("Refresh schedule", () => refresh());
  root.replaceChildren(toolbar, nav, range, summary, grid, dialog);

  function options(select, rows, all) {
    const previous = select.value;
    select.replaceChildren();
    for (const [value, label] of [["", all], ...rows]) {
      const option = element("option", label); option.value = value; select.append(option);
    }
    select.value = rows.some(([value]) => value === previous) ? previous : "";
  }
  function updateOptions() {
    const unique = (rows) => [...new Map(rows).entries()].sort((a, b) => a[1].localeCompare(b[1]));
    options(filters.brand, unique(profiles.length ? profiles.map((profile) => [profile.id, profile.name]) : items.map((item) => [item.profile_id, item.brand])), "All brands");
    options(filters.platform, unique(items.map((item) => [item.platform, item.platform])), "All platforms");
    const scoped = selectSchedule(items, { brand: filters.brand.value, platform: filters.platform.value, upcoming: false });
    options(filters.account, unique(scoped.map((item) => [item.account_key,
      `${item.brand} / ${item.platform} / ${item.account_label} (${item.account_id})`])), "All accounts");
  }
  function openDetails(item) {
    activeDetail = JSON.stringify(item);
    detail.replaceChildren(element("h2", item.title || "Untitled content"));
    for (const [label, value] of [
      ["Brand", item.brand], ["Platform", item.platform],
      ["Current target account", `${item.account_label} (${item.account_id})`],
      ["Scheduled", `${timeLabel(item.scheduled_at)} / ${zone}`],
      ["Status", `Scheduled / ${item.readiness}`], ["Privacy", item.privacy_status],
      ["Content", item.caption || "No caption"], ["Post ID", item.id],
    ]) detail.append(element("p", `${label}: ${value || "Not set"}`));
    detail.append(element("p", "Read-only schedule. Manage approvals in the owner inbox. Target follows this brand's current account connection.", "hint"));
    const approvals = element("a", "Open owner approvals"); approvals.href = "/owner";
    detail.append(approvals);
    dialog.showModal();
  }
  function render() {
    const days = weekDays(anchor);
    range.textContent = `${dateLabel(days[0])} - ${dateLabel(days[6])} / ${zone}`;
    const matching = selectSchedule(items, {
      brand: filters.brand.value, platform: filters.platform.value, account: filters.account.value,
      start: +days[0], end: +days[7], upcoming, now: clock(),
    });
    const future = selectSchedule(items, { brand: filters.brand.value, platform: filters.platform.value,
      account: filters.account.value, now: clock() });
    summary.textContent = matching.length
      ? `${matching.length} scheduled in this view. ${future.length} upcoming across all weeks. Times are local (${zone}).`
      : `No scheduled content in this view. ${future.length} upcoming across all weeks. Try another week or change the filters.`;
    grid.replaceChildren();
    for (let index = 0; index < 7; index++) {
      const column = element("section", undefined, "schedule-day");
      column.append(element("h3", dateLabel(days[index])));
      const entries = matching.filter((item) => Date.parse(item.scheduled_at) >= +days[index] && Date.parse(item.scheduled_at) < +days[index + 1]);
      if (!entries.length) column.append(element("p", "Nothing scheduled", "day-empty"));
      for (const item of entries) {
        const card = element("button", undefined, "schedule-card"); card.type = "button";
        card.dataset.postId = item.id;
        const time = element("time", new Date(item.scheduled_at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }));
        time.dateTime = item.scheduled_at;
        card.append(time, element("strong", item.title || item.caption.slice(0, 100) || "Untitled content"),
          element("span", item.brand, "schedule-brand"),
          element("span", `${item.platform} / ${item.account_label} (${item.account_id})`),
          element("span", `Scheduled / ${item.readiness}`, "schedule-state"));
        card.addEventListener("click", () => openDetails(item)); column.append(card);
      }
      grid.append(column);
    }
    // Keep an open reader stable, but never leave rescheduled/cancelled details visible.
    if (dialog.open && !items.some((item) => JSON.stringify(item) === activeDetail)) dialog.close();
  }
  for (const select of Object.values(filters)) select.addEventListener("change", () => { updateOptions(); render(); document.dispatchEvent(new CustomEvent("postpath:brand", { detail: filters.brand.value })); });
  async function refresh() {
    try {
      const data = await load();
      items = Array.isArray(data.items) ? data.items : [];
      profiles = Array.isArray(data.profiles) ? data.profiles : [];
      updateOptions(); render();
    } catch (error) {
      items = []; grid.replaceChildren();
      if (dialog.open) dialog.close();
      summary.replaceChildren(element("span", `${error.message} `));
      const signIn = element("a", "Open owner sign-in"); signIn.href = "/owner/session?next=%2F";
      summary.append(signIn);
    }
  }
  return { refresh };
}
