/** Reads the public PostPath live-stats endpoint. Never invents counts if the request fails. */
const TIMEOUT_MS = 8_000;
const REFRESH_MS = 60_000;
const WIDTH = 640;
const HEIGHT = 220;
const PAD = { top: 18, right: 16, bottom: 32, left: 36 };

function liveStatsUrl() {
  const host = window.location.hostname;
  if (host === "localhost" || host === "127.0.0.1") {
    return `${window.location.protocol}//${host}:47830/api/public/live-stats`;
  }
  return "https://mcp.postpath.dev/api/public/live-stats";
}

function formatCount(value) {
  return Number.isFinite(value) ? value.toLocaleString("en-US") : "—";
}

function formatDay(date) {
  const stamp = Date.parse(`${date}T00:00:00.000Z`);
  if (Number.isNaN(stamp)) return date;
  return new Date(stamp).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

function setText(root, selector, value) {
  const node = root.querySelector(selector);
  if (node) node.textContent = value;
}

function chartPoints(series) {
  const innerW = WIDTH - PAD.left - PAD.right;
  const innerH = HEIGHT - PAD.top - PAD.bottom;
  const max = Math.max(1, ...series.map((row) => row.count));
  return series.map((row, index) => {
    const x = PAD.left + (series.length === 1 ? innerW / 2 : (index / (series.length - 1)) * innerW);
    const y = PAD.top + innerH - (row.count / max) * innerH;
    return { ...row, x, y, max };
  });
}

function linePath(points) {
  return points.map((point, index) => `${index ? "L" : "M"}${point.x.toFixed(1)} ${point.y.toFixed(1)}`).join(" ");
}

function areaPath(points) {
  if (!points.length) return "";
  const base = HEIGHT - PAD.bottom;
  return `${linePath(points)} L${points[points.length - 1].x.toFixed(1)} ${base} L${points[0].x.toFixed(1)} ${base} Z`;
}

function drawChart(section, series) {
  const svg = section.querySelector("[data-live-svg]");
  const skeleton = section.querySelector("[data-live-skeleton]");
  if (!svg) return;
  const points = chartPoints(series);
  const ticks = [0, Math.round(points[0]?.max / 2) || 0, points[0]?.max || 1];
  const labels = [0, Math.floor((series.length - 1) / 2), series.length - 1]
    .filter((index, pos, all) => all.indexOf(index) === pos)
    .map((index) => points[index]);
  svg.innerHTML = `
    <defs>
      <linearGradient id="live-stats-fill" x1="0" x2="0" y1="0" y2="1">
        <stop offset="0%" stop-color="#3B82F6" stop-opacity="0.38"/>
        <stop offset="100%" stop-color="#3B82F6" stop-opacity="0.02"/>
      </linearGradient>
    </defs>
    ${ticks
      .map((tick) => {
        const y = PAD.top + (HEIGHT - PAD.top - PAD.bottom) * (1 - tick / (points[0]?.max || 1));
        return `<line class="live-stats-grid" x1="${PAD.left}" x2="${WIDTH - PAD.right}" y1="${y}" y2="${y}"></line>
          <text class="live-stats-axis" x="${PAD.left - 8}" y="${y + 4}" text-anchor="end">${tick}</text>`;
      })
      .join("")}
    <path class="live-stats-area" d="${areaPath(points)}"></path>
    <path class="live-stats-line" d="${linePath(points)}"></path>
    ${points.map((point) => `<circle class="live-stats-dot" cx="${point.x}" cy="${point.y}" r="3.2" data-date="${point.date}" data-count="${point.count}"></circle>`).join("")}
    ${labels.map((point) => `<text class="live-stats-axis" x="${point.x}" y="${HEIGHT - 10}" text-anchor="middle">${formatDay(point.date)}</text>`).join("")}
  `;
  svg.removeAttribute("hidden");
  if (skeleton) skeleton.setAttribute("hidden", "");
  bindHover(section, points);
}

function bindHover(section, points) {
  const chart = section.querySelector("[data-live-chart]");
  const tooltip = section.querySelector("[data-live-tooltip]");
  const svg = section.querySelector("[data-live-svg]");
  if (!chart || !tooltip || !svg) return;
  const show = (event) => {
    const box = svg.getBoundingClientRect();
    const x = ((event.clientX - box.left) / box.width) * WIDTH;
    const nearest = points.reduce((best, point) => (Math.abs(point.x - x) < Math.abs(best.x - x) ? point : best), points[0]);
    if (!nearest) return;
    tooltip.removeAttribute("hidden");
    tooltip.textContent = `${formatDay(nearest.date)} · ${nearest.count} ${nearest.count === 1 ? "post" : "posts"}`;
    const left = (nearest.x / WIDTH) * chart.clientWidth;
    tooltip.style.left = `${Math.min(chart.clientWidth - 12, Math.max(12, left))}px`;
    tooltip.style.top = `${(nearest.y / HEIGHT) * chart.clientHeight}px`;
  };
  chart.onpointermove = show;
  chart.onpointerleave = () => {
    tooltip.setAttribute("hidden", "");
  };
}

export function viralNote(payload = {}) {
  const viral = Number(payload.viralPostsCount) || 0;
  const opted = Number(payload.optedInWorkspacesCount) || 0;
  if (viral === 0 && opted === 0) return "Opt in from Settings to count your viral wins";
  if (opted > 0) return `From ${opted} opted-in workspace${opted === 1 ? "" : "s"}, excluding YouTube`;
  return "From opted-in workspaces, excluding YouTube";
}

function render(section, payload) {
  const viral = Number(payload.viralPostsCount) || 0;
  setText(section, "[data-live-posts]", formatCount(payload.totalPostsAutomated));
  setText(section, "[data-live-viral]", formatCount(viral));
  setText(section, "[data-live-trend]", formatCount(payload.postsLast30Days));
  setText(section, "[data-live-viral-note]", viralNote(payload));
  const series = Array.isArray(payload.dailySeries) ? payload.dailySeries : [];
  if (series.length) drawChart(section, series);
  const updated = Date.parse(payload.updatedAt || "");
  setText(section, "[data-live-fresh-label]", Number.isNaN(updated) ? "Live" : `Updated ${new Date(updated).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}`);
  section.dataset.state = "ready";
  const offline = section.querySelector("[data-live-offline]");
  if (offline) offline.setAttribute("hidden", "");
}

function renderOffline(section) {
  section.dataset.state = "offline";
  setText(section, "[data-live-posts]", "—");
  setText(section, "[data-live-viral]", "—");
  setText(section, "[data-live-trend]", "—");
  setText(section, "[data-live-fresh-label]", "Live numbers unavailable");
  const skeleton = section.querySelector("[data-live-skeleton]");
  const svg = section.querySelector("[data-live-svg]");
  const offline = section.querySelector("[data-live-offline]");
  if (skeleton) skeleton.setAttribute("hidden", "");
  if (svg) svg.setAttribute("hidden", "");
  if (offline) offline.hidden = false;
}

async function fetchStats() {
  const response = await fetch(liveStatsUrl(), { credentials: "omit", signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) throw new Error("live stats unavailable");
  return response.json();
}

export async function loadLiveStats() {
  const section = document.querySelector("[data-live-stats]");
  if (!section) return;
  const refresh = async ({ pulse = false } = {}) => {
    if (pulse) section.classList.add("is-refreshing");
    try {
      render(section, await fetchStats());
    } catch {
      if (section.dataset.state !== "ready") renderOffline(section);
      else setText(section, "[data-live-fresh-label]", "Could not refresh");
    } finally {
      section.classList.remove("is-refreshing");
    }
  };
  section.querySelector("[data-live-refresh]")?.addEventListener("click", () => refresh({ pulse: true }));
  await refresh();
  setInterval(() => refresh({ pulse: true }), REFRESH_MS);
}
