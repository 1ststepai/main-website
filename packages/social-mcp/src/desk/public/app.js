import { mountScheduleCalendar } from "./scheduleCalendar.js";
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

function renderStatus(data) {
  const dashboardLink = document.getElementById("business-dashboard");
  dashboardLink.hidden = !data.brand_dashboard_url;
  if (data.brand_dashboard_url) dashboardLink.href = data.brand_dashboard_url;
  if (data.profiles?.[0] && !profileId.dataset.touched) {
    profileId.value = data.profiles[0].id;
    profileName.value = data.profiles[0].name;
  }
  document.getElementById("status-title").textContent = `Status / ${profileName.value || profileId.value || "Choose a brand"}${data.prepare_only ? " / Prepare only: publishing and scheduling disabled" : ""}`;
  // A network connection belongs to one brand; never show another brand's account as connected.
  const byPlatform = new Map((data.connections || []).filter((row) => row.profile_id === profileId.value).map((row) => [row.platform, row]));
  networkList.replaceChildren();
  for(const network of NETWORKS){
    const row=byPlatform.get(network.key),item=document.createElement('li'),box=document.createElement('div'),name=document.createElement('strong'),detail=document.createElement('div'),pill=document.createElement('span');
    name.textContent=network.label;detail.className='meta';detail.textContent=row?(row.account_label||'Mapped account'):network.limited?'API approval required':'Not connected';
    pill.className='pill '+(row?'on':'off');pill.textContent=row?'Mapped / unverified':network.limited?'Limited':'Needed';box.append(name,detail);item.append(box,pill);networkList.append(item);
  }
  const mapped=byPlatform.get('facebook');metaFeedCandidate=mapped?.page_id?{profile_id:profileId.value,expected_page_id:mapped.page_id}:null;
  document.getElementById('meta-feed-target').textContent=metaFeedCandidate?(profileName.value||profileId.value)+' / Facebook Page '+mapped.page_id+' / '+(mapped.account_label||'Unverified name'):'Choose a confirmed brand and mapped Facebook Page first.';
  document.getElementById('meta-feed-confirm').checked=false;document.getElementById('meta-feed-readback').disabled=true;

  redirectUri.textContent = data.oauth_redirect_uri || "http://127.0.0.1:47831/oauth/callback";
  const cursor = data.cursor?.installed ? "PostPath enabled in Cursor" : "PostPath not enabled in Cursor yet";
  pathMeta.textContent = `${cursor} · vault ${data.home || ""} · media ${data.media_dir || ""}`;


  const oauth = data.oauth || {};
  for (const [key, value] of Object.entries(oauth)) {
    const input = oauthForm.elements.namedItem(key);
    if (!input || typeof value !== "string") continue;
    if (String(value).includes("••••")) continue;
    if (key.endsWith("_ID") || key.endsWith("_KEY") || key.endsWith("_SECRET")) {
      input.value = value;
    }
  }

  if (data.next_step === "save_apps") {
    connectHint.textContent = "Save at least one provider’s credentials below, then connect.";
  } else if (data.cursor && !data.cursor.installed) {
    connectHint.textContent = "Connect accounts, then click Enable in Cursor so any AI can use them.";
  } else {
    connectHint.textContent = "Connect opens each configured OAuth provider in order. Bluesky uses the form below.";
  }

  renderScheduled(data.scheduled_posts);
}

const calendar = mountScheduleCalendar(document.getElementById("schedule-calendar"), {
  load: () => api("/api/schedule"),
});

let ownerTasks = [];
let ownerReadiness = [];
let ownerBrand = "";
function renderOwnerTasks() {
  const readiness = document.getElementById("owner-readiness");
  readiness.replaceChildren();
  const brands = ownerReadiness.filter(row => !ownerBrand || row.profile_id === ownerBrand);
  for (const row of brands) {
    const details = document.createElement("details");
    const summary = document.createElement("summary"); summary.textContent = `${row.brand}: live verification unconfirmed`; details.append(summary);
    for (const operation of row.operations || []) {
      const p = document.createElement("p");
      p.textContent = `${operation.platform} / ${operation.operation} / ${operation.account_label || operation.account_id || "Unmapped"}: ${operation.status}. ${operation.reason} ${operation.grants}`;
      details.append(p);
    }
    const link = document.createElement("a"); link.href = `/owner/distribution?brand=${encodeURIComponent(row.profile_id)}`; link.textContent = "Review account evidence and receipts"; details.append(link); readiness.append(details);
  }
  if (!brands.length) readiness.textContent = "No brand readiness evidence available. No live readiness is implied.";
  const target = document.getElementById("owner-actions");
  target.replaceChildren();
  const tasks = ownerTasks.filter((task) => !ownerBrand || task.profile_id === ownerBrand);
  if (!tasks.length) { const p = document.createElement("p"); p.textContent = "No approval, failed-post or connection actions for this view."; target.append(p); }
  for (const task of tasks) {
    const link = document.createElement("a"); link.className = "owner-task"; link.href = task.href;
    link.textContent = `${task.label} / ${task.brand} / ${task.platform} / ${String(task.title).slice(0, 110)}`;
    target.append(link);
  }
}
document.addEventListener("postpath:brand", (event) => { ownerBrand = event.detail; const ask=document.getElementById("ask-ai-link");if(ask){ask.href="/owner/prepare"+(ownerBrand?"?brand="+encodeURIComponent(ownerBrand):"");} renderOwnerTasks(); });
async function refresh() {
  await calendar.refresh();
  try { const home = await api("/api/owner-home"); ownerTasks = home?.tasks || []; ownerReadiness = home?.readiness || []; renderOwnerTasks(); }
  catch { ownerTasks = []; ownerReadiness = []; renderOwnerTasks(); document.getElementById("owner-actions").textContent = "Sign in as owner to see required actions."; }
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
    await calendar.refresh();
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

document.getElementById("create-brand-btn").addEventListener("click", async () => {
  const button=document.getElementById("create-brand-btn");button.disabled=true;
  try {if(!profileId.value.trim()||!profileName.value.trim())throw new Error("Enter a brand name and stable id first.");await api("/api/profile",{method:"POST",body:JSON.stringify({id:profileId.value.trim(),name:profileName.value.trim()})});await refresh();showToast("Brand created in Review mode. No account connected. Import notes to start.");}
  catch(error){showToast(error.message,true);}finally{button.disabled=false;}
});

async function connectSelected(platforms,button) {
  button.disabled = true;
  try {
    const data = await api("/api/connect", {
      method: "POST",
      body: JSON.stringify({
        id: profileId.value.trim(),
        name: profileName.value.trim() || profileId.value.trim(),
        ...(platforms?{platforms}:{}),
      }),
    });
    renderStatus(data);
    if (data.connect?.authorize_url) {
      connectHint.innerHTML = "";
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
}
document.getElementById("connect-form").addEventListener("submit",async event=>{event.preventDefault();await connectSelected(undefined,document.getElementById('connect-btn'));});
document.getElementById('connect-facebook-page-btn').addEventListener('click',async()=>{await connectSelected(['facebook'],document.getElementById('connect-facebook-page-btn'));});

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

refresh().catch((error) => showToast(error.message, true));
setInterval(() => {
  refresh().catch(() => {});
}, 5000);

function revealOwnerSetup(){if(location.hash==="#connection-setup")document.getElementById("connection-setup").open=true;}
window.addEventListener("hashchange",revealOwnerSetup);revealOwnerSetup();

let metaFeedCandidate=null;
document.getElementById('meta-feed-confirm').addEventListener('change',event=>{document.getElementById('meta-feed-readback').disabled=!event.target.checked||!metaFeedCandidate;});
document.getElementById('meta-feed-readback').addEventListener('click',async()=>{if(!metaFeedCandidate||!document.getElementById('meta-feed-confirm').checked)return;const selected={...metaFeedCandidate};const button=document.getElementById('meta-feed-readback');button.disabled=true;try{const consent=await api('/api/meta-feed-consent');const result=await api('/api/meta-feed-readback',{method:'POST',body:JSON.stringify({...selected,confirmed:true,csrf:consent.csrf})});document.getElementById('meta-feed-result').textContent='Provider access checked for Page '+result.page_id+' at '+result.grant.verified_at+'; recheck by '+result.grant.expires_at+'. Publishing remains unverified and disabled in prepare-only mode.';}catch(error){document.getElementById('meta-feed-result').textContent=error.message;}finally{document.getElementById('meta-feed-confirm').checked=false;}});
