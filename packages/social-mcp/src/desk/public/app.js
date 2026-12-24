const NETWORKS = [
  { key: "youtube", label: "YouTube" },
  { key: "instagram", label: "Instagram" },
  { key: "facebook", label: "Facebook" },
  { key: "tiktok", label: "TikTok" },
  { key: "linkedin", label: "LinkedIn" },
  { key: "x", label: "X" },
  { key: "threads", label: "Threads" },
  { key: "pinterest", label: "Pinterest" },
  { key: "bluesky", label: "Bluesky" },
  { key: "google_business", label: "Google Business" },
  { key: "reddit", label: "Reddit" },
  { key: "snapchat", label: "Snapchat", limited: true },
  { key: "whatsapp", label: "WhatsApp Channels", limited: true },
];

const toastEl = document.getElementById("toast");
const networkList = document.getElementById("network-list");
const scheduledList = document.getElementById("scheduled-list");
const pathMeta = document.getElementById("path-meta");
const redirectUri = document.getElementById("redirect-uri");
const connectHint = document.getElementById("connect-hint");
const profileName = document.getElementById("profile-name");
const profileId = document.getElementById("profile-id");
const oauthForm = document.getElementById("oauth-form");
const blueskyForm = document.getElementById("bluesky-form");

function formatWhen(iso) {
  if (!iso) return "No time set";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return String(iso);
  try {
    return new Date(ms).toLocaleString();
  } catch {
    return String(iso);
  }
}

function renderScheduled(posts) {
  scheduledList.replaceChildren();
  const rows = Array.isArray(posts) ? posts : [];
  if (!rows.length) {
    const empty = document.createElement("li");
    empty.className = "empty";
    empty.textContent = "No scheduled posts.";
    scheduledList.append(empty);
    return;
  }
  for (const post of rows) {
    const title = post.title || post.caption || post.description || post.id;
    const platform = post.platform || "unknown";
    const item = document.createElement("li");
    item.dataset.postId = String(post.id || "");

    const copy = document.createElement("div");
    const strong = document.createElement("strong");
    strong.textContent = String(title || "");
    const when = document.createElement("div");
    when.className = "when";
    when.textContent = `${platform} · ${formatWhen(post.scheduled_at)}`;
    copy.append(strong, when);

    const button = document.createElement("button");
    button.type = "button";
    button.className = "btn danger cancel-scheduled";
    button.dataset.postId = String(post.id || "");
    button.textContent = "Cancel";

    item.append(copy, button);
    scheduledList.append(item);
  }
}

function showToast(message, isError = false) {
  toastEl.hidden = false;
  toastEl.textContent = message;
  toastEl.classList.toggle("error", isError);
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    headers: { "content-type": "application/json", ...(options.headers || {}) },
    ...options,
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload.ok === false) {
    throw new Error(payload.message || "Request failed");
  }
  return payload;
}

function slugify(name) {
  return String(name || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
}

profileName.addEventListener("input", () => {
  if (!profileId.dataset.touched) {
    profileId.value = slugify(profileName.value);
  }
});

profileId.addEventListener("input", () => {
  profileId.dataset.touched = "1";
});

function renderTrial(data) {
  const banner = document.getElementById("trial-banner");
  if (!banner) return;
  const trial = data.trial;
  if (!trial || (!trial.trial_ends_at && trial.plan !== "free")) {
    banner.hidden = true;
    banner.replaceChildren();
    return;
  }
  banner.hidden = false;
  const expired = Boolean(trial.expired || trial.trial_conversion_status === "expired");
  banner.className = `trial-banner ${expired ? "expired" : "active"}`;
  const copy = expired
    ? "Your Pro trial ended. This workspace is on Free (1 writable brand). Extra brands stay saved as read-only."
    : `Pro trial: ${trial.days_remaining} day${trial.days_remaining === 1 ? "" : "s"} remaining. Up to 3 brands, no card required.`;
  const message = document.createElement("p");
  message.textContent = copy;
  const upgrade = document.createElement("a");
  upgrade.className = "btn primary";
  upgrade.href = "/billing/checkout?tier=pro";
  upgrade.textContent = "Upgrade";
  banner.replaceChildren(message, upgrade);
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
}

function networkDetail(network, row) {
  if (!row) return network.limited ? "API approval required" : "Not connected";
  if (row.status && row.status !== "connected") return "Needs Reconnect";
  return row.account_label || "Connected";
}

function renderNetworks(data) {
  const byPlatform = new Map((data.connections || []).map((row) => [row.platform, row]));
  networkList.replaceChildren();
  for (const network of NETWORKS) {
    const row = byPlatform.get(network.key);
    const needsReconnect = Boolean(row && row.status && row.status !== "connected");
    const on = Boolean(row) && !needsReconnect;
    let pill = "Needed";
    if (needsReconnect) pill = "Needs Reconnect";
    else if (on) pill = "Live";
    else if (network.limited) pill = "Limited";
    const item = document.createElement("li");
    const copy = document.createElement("div");
    const strong = document.createElement("strong");
    strong.textContent = network.label;
    const meta = document.createElement("div");
    meta.className = "meta";
    meta.style.margin = "0.2rem 0 0";
    meta.textContent = networkDetail(network, row);
    copy.append(strong, meta);
    const badge = document.createElement("span");
    badge.className = `pill ${on ? "on" : "off"}`;
    badge.textContent = pill;
    item.append(copy, badge);
    networkList.append(item);
  }
}

function renderStatus(data) {
  renderTrial(data);
  renderNetworks(data);

  if (redirectUri) redirectUri.textContent = data.oauth_redirect_uri || "";
  const cursor = data.cursor?.installed ? "PostPath enabled in Cursor" : "PostPath not enabled in Cursor yet";
  pathMeta.textContent = `${cursor} · vault ${data.home || ""} · media ${data.media_dir || ""}`;

  if (data.profiles?.[0] && !profileId.dataset.touched) {
    profileId.value = data.profiles[0].id;
    profileName.value = data.profiles[0].name;
  }

  const oauth = data.oauth || {};
  for (const [key, value] of Object.entries(oauth)) {
    const input = oauthForm.elements.namedItem(key);
    if (!input || typeof value !== "string") continue;
    if (String(value).includes("••••")) continue;
    if (key.endsWith("_ID") || key.endsWith("_KEY") || key.endsWith("_SECRET")) {
      input.value = value;
    }
  }

  if (data.connections_setup?.public_configured && !data.connections_setup?.ready) {
    connectHint.textContent = "PostPath isn't finished setting up connections yet";
  } else if (data.cursor && !data.cursor.installed) {
    connectHint.textContent = "Connect Meta or Google, then connect your AI.";
  } else {
    connectHint.textContent = "Connect Meta or Google once. PostPath finds every Page, Instagram account, and YouTube channel you manage.";
  }

  renderScheduled(data.scheduled_posts);
  renderChecklist(data);
  renderOnboarding(data);
  renderHeld(data);
  renderAi(data);
  renderNotices(data);
}

function renderChecklist(data) {
  const panel = document.getElementById("first-run-checklist");
  const list = document.getElementById("checklist-steps");
  if (!panel || !list) return;
  const checklist = data.onboarding?.checklist;
  const show = Boolean(checklist?.show);
  panel.hidden = !show;
  list.replaceChildren();
  if (!show) return;
  for (const step of checklist.steps || []) {
    const item = document.createElement("li");
    item.className = step.done ? "checklist-step done" : "checklist-step";
    const copy = document.createElement("div");
    const title = document.createElement("strong");
    title.textContent = step.title || "";
    const detail = document.createElement("p");
    detail.textContent = step.detail || "";
    copy.append(title, detail);
    const action = document.createElement("a");
    action.className = "btn secondary";
    action.href = step.action_href || "/";
    action.textContent = step.done ? "Done" : step.action_label || "Continue";
    if (step.id === "connect_ai") {
      action.addEventListener("click", async (event) => {
        const mcp = data.mcp_url || checklist.mcp_url || "";
        if (!mcp) return;
        event.preventDefault();
        try {
          await navigator.clipboard.writeText(mcp);
          showToast("PostPath address copied");
        } catch {
          showToast("Copy the PostPath address from Connect your AI", true);
        }
        document.getElementById("ai-title")?.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    }
    item.append(copy, action);
    list.append(item);
  }
}

function renderNotices(data) {
  const setup = document.getElementById("setup-banner");
  const safe = document.getElementById("safe-banner");
  const notice = document.getElementById("notice-banner");
  if (setup) {
    const blocked = data.connections_setup?.public_configured && !data.connections_setup?.ready;
    setup.hidden = !blocked;
    setup.textContent = blocked ? "PostPath isn't finished setting up connections yet" : "";
  }
  if (safe) {
    const banner = data.onboarding?.banner;
    safe.hidden = !banner;
    safe.textContent = banner || "";
  }
  if (notice) {
    const first = (data.notices || []).find((row) => !row.read);
    notice.hidden = !first;
    notice.textContent = first?.message || "";
  }
}

function renderOnboarding(data) {
  const panel = document.getElementById("onboarding-panel");
  if (!panel) return;
  const onboarding = data.onboarding || {};
  panel.hidden = !onboarding.mapping_saved;
  const status = document.getElementById("first-draft-status");
  if (status) status.textContent = onboarding.first_draft_status || "Waiting for your AI…";
  const prompt = document.getElementById("guided-prompt");
  if (prompt) prompt.textContent = onboarding.guided_prompt || "";
  const cards = document.getElementById("practice-cards");
  if (cards) {
    cards.replaceChildren();
    for (const brand of onboarding.brands || []) {
      const card = document.createElement("div");
      card.className = "card";
      const title = document.createElement("strong");
      title.textContent = "Practice";
      const name = document.createElement("p");
      name.textContent = brand.name || "";
      const note = document.createElement("p");
      note.textContent = "This sample will not publish.";
      card.append(title, name, note);
      cards.append(card);
    }
  }
  const toggles = document.getElementById("publishing-toggles");
  if (toggles) {
    toggles.replaceChildren();
    for (const brand of onboarding.brands || []) {
      const row = document.createElement("p");
      row.append(document.createTextNode(`${brand.name || ""} `));
      const button = document.createElement("button");
      button.type = "button";
      button.className = "btn tiny turn-on-publishing";
      button.dataset.profile = brand.profile_id || "";
      button.textContent = brand.publishing_enabled ? "Publishing is on" : "Turn on publishing";
      row.append(button);
      toggles.append(row);
    }
  }
}

function renderHeld(data) {
  const panel = document.getElementById("held-panel");
  const list = document.getElementById("held-list");
  if (!panel || !list) return;
  const rows = data.held_posts || [];
  panel.hidden = !rows.length;
  list.replaceChildren();
  for (const post of rows) {
    const item = document.createElement("li");
    const copy = document.createElement("div");
    const strong = document.createElement("strong");
    strong.textContent = post.caption || post.title || post.id || "";
    const when = document.createElement("div");
    when.className = "when";
    when.textContent = post.hold_reason || post.error?.message || post.status || "";
    copy.append(strong, when);
    item.append(copy);
    list.append(item);
  }
}

function renderAi(data) {
  const tiles = document.getElementById("ai-tiles");
  const url = document.getElementById("mcp-url");
  const ready = document.getElementById("ai-ready");
  const mcp = data.mcp_url || data.onboarding?.connect_ai?.mcp_url || "";
  if (url) url.textContent = mcp;
  const clients = data.onboarding?.connect_ai?.clients || [
    { name: "Claude", steps: "Open Claude, add PostPath as a connector, and sign in when asked." },
    { name: "ChatGPT", steps: "Open ChatGPT connectors, add PostPath, and sign in when asked." },
    { name: "Cursor", steps: "In Cursor, enable PostPath, then restart Cursor." },
    { name: "Grok / Gemini", steps: "Copy the PostPath address and paste it into your AI app." },
  ];
  if (tiles) {
    tiles.replaceChildren();
    for (const client of clients) {
      const article = document.createElement("article");
      article.className = "card";
      const name = document.createElement("strong");
      name.textContent = client.name || "";
      const steps = document.createElement("p");
      steps.textContent = client.steps || "";
      article.append(name, steps);
      tiles.append(article);
    }
  }
  const checklist = data.onboarding?.connect_ai?.readiness || {};
  if (ready) {
    ready.replaceChildren();
    for (const label of [checklist.connected ? "Connected" : "Not connected yet", "Can create drafts", "Cannot approve or publish"]) {
      const item = document.createElement("li");
      item.textContent = label;
      ready.append(item);
    }
  }
}

async function refresh() {
  const data = await api("/api/status");
  renderStatus(data);
  return data;
}

document.getElementById("refresh-btn").addEventListener("click", () => {
  refresh().catch((error) => showToast(error.message, true));
});

scheduledList.addEventListener("click", async (event) => {
  const button = event.target.closest(".cancel-scheduled");
  if (!button) return;
  const postId = button.dataset.postId;
  if (!postId) return;
  button.disabled = true;
  try {
    const data = await api("/api/cancel-scheduled", {
      method: "POST",
      body: JSON.stringify({ post_id: postId }),
    });
    renderStatus(data);
    showToast("Schedule cancelled — post is a draft again");
  } catch (error) {
    showToast(error.message, true);
    button.disabled = false;
  }
});

document.getElementById("copy-redirect").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(redirectUri.textContent);
    showToast("Redirect URI copied");
  } catch {
    showToast("Copy failed — select the URI manually", true);
  }
});

document.getElementById("connect-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = document.getElementById("connect-btn");
  button.disabled = true;
  try {
    const data = await api("/api/connect", {
      method: "POST",
      body: JSON.stringify({
        id: profileId.value.trim(),
        name: profileName.value.trim() || profileId.value.trim(),
      }),
    });
    renderStatus(data);
    if (data.connect?.authorize_url) {
      connectHint.replaceChildren();
      const link = document.createElement("a");
      link.href = data.connect.authorize_url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = data.connect.browser_opened ? "Browser opened — or click here to continue sign-in" : "Open this sign-in link";
      connectHint.append(link);
      showToast(data.connect.browser_opened ? "Finish sign-in in the browser" : "Open the sign-in link to continue");
    } else {
      showToast(data.connect?.message || "Accounts connected");
    }
  } catch (error) {
    showToast(error.message, true);
  } finally {
    button.disabled = false;
  }
});

document.getElementById("cursor-btn").addEventListener("click", async () => {
  const button = document.getElementById("cursor-btn");
  button.disabled = true;
  try {
    const data = await api("/api/install-cursor", { method: "POST", body: "{}" });
    renderStatus(data);
    showToast(`Cursor MCP installed at ${data.installed?.configPath || "mcp.json"}. Restart Cursor.`);
  } catch (error) {
    showToast(error.message, true);
  } finally {
    button.disabled = false;
  }
});

oauthForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = new FormData(oauthForm);
  const body = Object.fromEntries(form.entries());
  try {
    const data = await api("/api/oauth-config", {
      method: "POST",
      body: JSON.stringify(body),
    });
    renderStatus(data);
    showToast("Credentials saved to the local vault");
  } catch (error) {
    showToast(error.message, true);
  }
});

blueskyForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = new FormData(blueskyForm);
  try {
    const data = await api("/api/connect-bluesky", {
      method: "POST",
      body: JSON.stringify({
        id: profileId.value.trim(),
        name: profileName.value.trim() || profileId.value.trim(),
        handle: String(form.get("handle") || ""),
        app_password: String(form.get("app_password") || ""),
      }),
    });
    renderStatus(data);
    showToast(data.connect?.message || "Bluesky connected");
  } catch (error) {
    showToast(error.message, true);
  }
});

document.getElementById("advanced-toggle")?.addEventListener("click", () => {
  const panel = document.getElementById("advanced-apps");
  if (panel) panel.hidden = !panel.hidden;
});

document.getElementById("reconnect-meta")?.addEventListener("click", () => {
  window.location.href = "/reconnect/meta";
});
document.getElementById("reconnect-google")?.addEventListener("click", () => {
  window.location.href = "/reconnect/youtube";
});
document.getElementById("copy-prompt")?.addEventListener("click", async () => {
  const text = document.getElementById("guided-prompt")?.textContent || "";
  try {
    await navigator.clipboard.writeText(text);
    showToast("Prompt copied");
  } catch {
    showToast("Copy the prompt manually", true);
  }
});
document.getElementById("copy-mcp")?.addEventListener("click", async () => {
  const text = document.getElementById("mcp-url")?.textContent || "";
  try {
    await navigator.clipboard.writeText(text);
    showToast("PostPath address copied");
  } catch {
    showToast("Copy the address manually", true);
  }
});
document.getElementById("reschedule-failed")?.addEventListener("click", async () => {
  try {
    const data = await api("/api/reschedule-failed", { method: "POST", body: JSON.stringify({ provider: "meta" }) });
    renderStatus(data);
    showToast("Held posts were put back on the calendar. They will not publish until you approve them.");
  } catch (error) {
    showToast(error.message, true);
  }
});
document.getElementById("publishing-toggles")?.addEventListener("click", async (event) => {
  const button = event.target.closest(".turn-on-publishing");
  if (!button) return;
  try {
    const data = await api("/api/turn-on-publishing", {
      method: "POST",
      body: JSON.stringify({ profile_id: button.dataset.profile }),
    });
    renderStatus(data);
    showToast("Publishing is on for this brand");
  } catch (error) {
    showToast(error.message, true);
  }
});

refresh().catch((error) => showToast(error.message, true));
setInterval(() => {
  refresh().catch(() => {});
}, 5000);
