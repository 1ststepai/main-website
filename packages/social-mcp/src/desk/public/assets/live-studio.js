const canvas = document.getElementById("program");
const ctx = canvas.getContext("2d");
const camVideo = document.getElementById("cam-video");
const screenVideo = document.getElementById("screen-video");
const brandSelect = document.getElementById("brand-select");
const presetSelect = document.getElementById("preset-select");

const state = {
  brandId: brandSelect.value,
  layout: "pip",
  pipCorner: "br",
  overlays: { logo: true, lower: true, ticker: false, chat: false, comment: null },
  lowerTitle: "",
  lowerSub: "",
  ticker: "",
  slate: "Starting Soon",
  accent: getComputedStyle(document.body).getPropertyValue("--accent").trim() || "#34d399",
  brandName: "",
  logo: null,
  camStream: null,
  screenStream: null,
  micStream: null,
  micLevel: 0,
  micMeter: null,
  mixed: null,
  recorder: null,
  chunks: [],
  socket: null,
  broadcast: null,
  live: false,
  startedAt: 0,
  tickerOffset: 0,
  presets: [],
  destinations: [],
};

function $(id) { return document.getElementById(id); }

async function api(path, options = {}) {
  const response = await fetch(path, {
    credentials: "same-origin",
    headers: { accept: "application/json", ...(options.body && !(options.body instanceof Blob) && !(options.body instanceof FormData) ? { "content-type": "application/json" } : {}), ...options.headers },
    ...options,
    body: options.body && !(options.body instanceof Blob) && !(options.body instanceof FormData) && typeof options.body !== "string" ? JSON.stringify(options.body) : options.body,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.ok === false) throw new Error(data.message || "Request failed");
  return data;
}

function layoutButtons() {
  document.querySelectorAll("[data-layout]").forEach((btn) => btn.classList.toggle("on", btn.dataset.layout === state.layout));
}

function drawCover(video, x, y, w, h) {
  if (!video || video.readyState < 2) {
    ctx.fillStyle = "#0b1220";
    ctx.fillRect(x, y, w, h);
    return;
  }
  const vw = video.videoWidth || 16;
  const vh = video.videoHeight || 9;
  const scale = Math.max(w / vw, h / vh);
  const dw = vw * scale;
  const dh = vh * scale;
  ctx.drawImage(video, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
}

function pipBox() {
  const w = 420;
  const h = 236;
  const m = 36;
  const map = {
    br: [1920 - w - m, 1080 - h - m],
    bl: [m, 1080 - h - m],
    tr: [1920 - w - m, m],
    tl: [m, m],
  };
  const [x, y] = map[state.pipCorner] || map.br;
  return { x, y, w, h };
}

function drawLogo() {
  if (!state.overlays.logo) return;
  const size = 72;
  const x = 36;
  const y = 36;
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x, y, size, size, 16);
  ctx.clip();
  if (state.logo) ctx.drawImage(state.logo, x, y, size, size);
  else {
    ctx.fillStyle = state.accent;
    ctx.fillRect(x, y, size, size);
    ctx.fillStyle = "#04110a";
    ctx.font = "700 36px Inter, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText((state.brandName || "P").slice(0, 1).toUpperCase(), x + size / 2, y + 48);
  }
  ctx.restore();
}

function drawLowerThird() {
  if (!state.overlays.lower || !state.lowerTitle) return;
  ctx.fillStyle = "rgba(6, 9, 19, 0.82)";
  ctx.fillRect(48, 860, 760, 118);
  ctx.fillStyle = state.accent;
  ctx.fillRect(48, 860, 10, 118);
  ctx.fillStyle = "#fff";
  ctx.font = "700 36px Inter, sans-serif";
  ctx.textAlign = "left";
  ctx.fillText(state.lowerTitle, 78, 910);
  ctx.fillStyle = "#cbd5e1";
  ctx.font = "500 24px Inter, sans-serif";
  ctx.fillText(state.lowerSub || "", 78, 948);
}

function drawTicker() {
  if (!state.overlays.ticker || !state.ticker) return;
  ctx.fillStyle = "rgba(6, 9, 19, 0.88)";
  ctx.fillRect(0, 1024, 1920, 56);
  ctx.fillStyle = state.accent;
  ctx.fillRect(0, 1024, 1920, 4);
  ctx.fillStyle = "#f8fafc";
  ctx.font = "600 24px Inter, sans-serif";
  const text = `${state.ticker}     ${state.ticker}`;
  state.tickerOffset = (state.tickerOffset + 2) % Math.max(1, ctx.measureText(state.ticker + "     ").width);
  ctx.fillText(text, 24 - state.tickerOffset, 1060);
}

function drawComment() {
  if (!state.overlays.chat) return;
  const comment = state.overlays.comment;
  if (!comment) return;
  ctx.fillStyle = "rgba(6, 9, 19, 0.9)";
  ctx.fillRect(1080, 820, 780, 150);
  ctx.fillStyle = state.accent;
  ctx.fillRect(1080, 820, 8, 150);
  ctx.fillStyle = "#fff";
  ctx.font = "700 26px Inter, sans-serif";
  ctx.fillText(comment.author || "Viewer", 1110, 868);
  ctx.fillStyle = "#e2e8f0";
  ctx.font = "500 24px Inter, sans-serif";
  wrapText(comment.text || "", 1110, 908, 720, 30);
}

function wrapText(text, x, y, max, line) {
  const words = String(text).split(" ");
  let row = "";
  let top = y;
  for (const word of words) {
    const next = row ? `${row} ${word}` : word;
    if (ctx.measureText(next).width > max) {
      ctx.fillText(row, x, top);
      row = word;
      top += line;
    } else row = next;
  }
  if (row) ctx.fillText(row, x, top);
}

function drawSlate() {
  ctx.fillStyle = "#060913";
  ctx.fillRect(0, 0, 1920, 1080);
  ctx.fillStyle = state.accent;
  ctx.fillRect(0, 0, 1920, 12);
  ctx.fillStyle = "#fff";
  ctx.font = "700 64px Inter, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText(state.slate || "Starting Soon", 960, 540);
  ctx.font = "500 28px Inter, sans-serif";
  ctx.fillStyle = "#94a3b8";
  ctx.fillText(state.brandName || "PostPath Live Studio", 960, 600);
  ctx.textAlign = "left";
}

function paint() {
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, 1920, 1080);
  if (state.layout === "slate") drawSlate();
  else if (state.layout === "webcam") drawCover(camVideo, 0, 0, 1920, 1080);
  else if (state.layout === "screen") drawCover(screenVideo, 0, 0, 1920, 1080);
  else if (state.layout === "side") {
    drawCover(screenVideo, 0, 0, 1280, 1080);
    drawCover(camVideo, 1280, 0, 640, 1080);
  } else {
    drawCover(screenVideo, 0, 0, 1920, 1080);
    const box = pipBox();
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(box.x, box.y, box.w, box.h, 18);
    ctx.clip();
    drawCover(camVideo, box.x, box.y, box.w, box.h);
    ctx.restore();
    ctx.strokeStyle = state.accent;
    ctx.lineWidth = 4;
    ctx.strokeRect(box.x, box.y, box.w, box.h);
  }
  if (state.layout !== "slate") {
    drawLogo();
    drawLowerThird();
    drawTicker();
    drawComment();
  }
  requestAnimationFrame(paint);
}

async function loadBrand() {
  state.brandId = brandSelect.value;
  const data = await api(`/api/live/studio?brand_id=${encodeURIComponent(state.brandId)}`);
  const studio = data.studio;
  state.brandName = studio.brand.name;
  state.accent = studio.brand.accent_color;
  document.body.style.setProperty("--accent", state.accent);
  state.destinations = studio.destinations || [];
  state.presets = studio.presets || [];
  $("ffmpeg-note").textContent = studio.ffmpeg?.available ? "Streaming engine ready" : "The streaming engine is not installed. Browser preview still works.";
  renderPresets();
  renderDestinations();
  const preset = state.presets[0];
  if (preset) applyPreset(preset);
  else {
    state.lowerTitle = studio.brand.name;
    state.lowerSub = "Live";
    $("lower-title").value = state.lowerTitle;
    $("lower-sub").value = state.lowerSub;
  }
  const img = new Image();
  img.onload = () => { state.logo = img; };
  img.src = studio.brand.logo_url;
}

function renderPresets() {
  const custom = document.createElement("option");
  custom.value = "";
  custom.textContent = "Custom layout";
  presetSelect.replaceChildren(custom);
  for (const row of state.presets) {
    const option = document.createElement("option");
    option.value = String(row.id || "");
    option.textContent = String(row.name || "");
    presetSelect.append(option);
  }
  if (state.presets[0]) presetSelect.value = state.presets[0].id;
}

function applyPreset(preset) {
  if (!preset) return;
  state.layout = preset.layout || "pip";
  state.pipCorner = preset.pip_corner || "br";
  state.lowerTitle = preset.lower_third_title || "";
  state.lowerSub = preset.lower_third_subtitle || "";
  state.ticker = preset.ticker_text || "";
  state.slate = preset.slate_text || "Starting Soon";
  if (preset.accent_color) {
    state.accent = preset.accent_color;
    document.body.style.setProperty("--accent", state.accent);
  }
  $("pip-corner").value = state.pipCorner;
  $("lower-title").value = state.lowerTitle;
  $("lower-sub").value = state.lowerSub;
  $("ticker-text").value = state.ticker;
  $("slate-text").value = state.slate;
  $("ov-ticker").checked = Boolean(state.ticker);
  state.overlays.ticker = Boolean(state.ticker);
  layoutButtons();
}

function renderDestinations() {
  const list = $("dest-list");
  if (!state.destinations.length) {
    const empty = document.createElement("li");
    empty.textContent = "No destinations yet. Add a stream link and key to go live in more than one place.";
    list.replaceChildren(empty);
    return;
  }
  list.replaceChildren(...state.destinations.map((row) => {
    const item = document.createElement("li");
    const label = document.createElement("label");
    label.className = "check";
    const box = document.createElement("input");
    box.type = "checkbox";
    box.dataset.dest = String(row.id || "");
    box.checked = Boolean(row.enabled);
    label.append(box, document.createTextNode(` ${row.label || ""} · ${row.platform || ""}`));
    const meta = document.createElement("div");
    meta.textContent = `${row.rtmp_url || ""} · ${row.stream_key_masked || ""}`;
    const remove = document.createElement("button");
    remove.type = "button";
    remove.dataset.del = String(row.id || "");
    remove.textContent = "Remove";
    item.append(label, meta, remove);
    return item;
  }));
}

const LIVE_MIME_CANDIDATES = [
  'video/mp4;codecs="avc1.42E01E,mp4a.40.2"',
  "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
  "video/mp4;codecs=avc1,mp4a.40.2",
];
const LIVE_CODEC_MESSAGE = "Use Chrome or Edge for zero-lag live streaming.";

function pickLiveMime() {
  if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") return "";
  return LIVE_MIME_CANDIDATES.find((mime) => MediaRecorder.isTypeSupported(mime)) || "";
}

function setReady(id, text, ok) {
  const el = $(id);
  if (!el) return;
  el.textContent = text;
  el.style.color = ok ? "#6ee7b7" : "#fecdd3";
}

function updatePreflight() {
  const micTrack = state.micStream?.getAudioTracks?.()[0];
  if (!micTrack) setReady("mic-ready", "Not checked", false);
  else if (!micTrack.enabled) setReady("mic-ready", "Muted", false);
  else setReady("mic-ready", state.micLevel > 4 ? "Hearing you" : "Silent", state.micLevel > 4);
  setReady("cam-ready", state.camStream ? "Ready" : "Off", Boolean(state.camStream));
  setReady("screen-ready", state.screenStream ? "Ready" : "Off", Boolean(state.screenStream));
  if ($("mic-meter")) $("mic-meter").value = Math.max(0, Math.min(100, Math.round(state.micLevel || 0)));
}

function startMicMeter() {
  if (!state.micStream || state.micMeter) return;
  const audio = new AudioContext();
  const source = audio.createMediaStreamSource(state.micStream);
  const analyser = audio.createAnalyser();
  analyser.fftSize = 512;
  source.connect(analyser);
  const data = new Uint8Array(analyser.frequencyBinCount);
  state.micMeter = { audio, analyser, data };
  const tick = () => {
    if (!state.micMeter) return;
    analyser.getByteTimeDomainData(data);
    let sum = 0;
    for (const sample of data) {
      const centered = (sample - 128) / 128;
      sum += centered * centered;
    }
    state.micLevel = Math.min(100, Math.sqrt(sum / data.length) * 180);
    updatePreflight();
    requestAnimationFrame(tick);
  };
  tick();
}

async function ensureMic() {
  if (state.micStream) return;
  state.micStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
  startMicMeter();
  updatePreflight();
}

async function runPreflight() {
  await ensureMic();
  if (!state.camStream && state.layout !== "screen") {
    try {
      await toggleCam();
    } catch {
      setReady("cam-ready", "Blocked", false);
    }
  }
  updatePreflight();
}

async function toggleCam() {
  if (state.camStream) {
    state.camStream.getTracks().forEach((track) => track.stop());
    state.camStream = null;
    camVideo.srcObject = null;
    $("btn-cam").textContent = "Camera on";
    updatePreflight();
    return;
  }
  state.camStream = await navigator.mediaDevices.getUserMedia({ video: { width: 1280, height: 720 }, audio: false });
  camVideo.srcObject = state.camStream;
  await camVideo.play();
  $("btn-cam").textContent = "Camera off";
  updatePreflight();
}

async function toggleScreen() {
  if (state.screenStream) {
    state.screenStream.getTracks().forEach((track) => track.stop());
    state.screenStream = null;
    screenVideo.srcObject = null;
    $("btn-screen").textContent = "Share screen";
    updatePreflight();
    return;
  }
  state.screenStream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 30 }, audio: true });
  screenVideo.srcObject = state.screenStream;
  await screenVideo.play();
  $("btn-screen").textContent = "Stop share";
  updatePreflight();
}

function mixAudio() {
  const mix = new AudioContext();
  const dest = mix.createMediaStreamDestination();
  if (state.micStream) mix.createMediaStreamSource(state.micStream).connect(dest);
  const screenAudio = state.screenStream?.getAudioTracks?.() || [];
  if (screenAudio.length) mix.createMediaStreamSource(new MediaStream(screenAudio)).connect(dest);
  return dest.stream;
}

async function goLive() {
  if (!$("rights-confirm")?.checked) {
    $("health-error").textContent = "Confirm you have the rights to broadcast and record this stream before Go Live.";
    return;
  }
  const mime = pickLiveMime();
  if (!mime) {
    $("health-error").textContent = LIVE_CODEC_MESSAGE;
    return;
  }
  await runPreflight();
  const micTrack = state.micStream?.getAudioTracks?.()[0];
  if (!micTrack || !micTrack.enabled) {
    $("health-error").textContent = "Turn the microphone on before Go Live.";
    return;
  }
  if (!state.camStream && !state.screenStream && state.layout !== "slate") {
    $("health-error").textContent = "Turn on the camera or share a screen before Go Live.";
    return;
  }
  const selected = [...document.querySelectorAll("[data-dest]:checked")].map((el) => el.dataset.dest);
  if (selected.length > 4) {
    $("health-error").textContent = "Choose at most 4 destinations for this 1-vCPU server.";
    return;
  }
  const youtubeSelected = state.destinations.some((row) => selected.includes(row.id) && row.platform === "youtube");
  if (youtubeSelected && !confirm("Review this broadcast, then confirm you want to start YouTube Live from this signed-in browser.")) return;
  await ensureMic();
  const created = await api("/api/live/broadcasts", { method: "POST", body: { brand_id: state.brandId, title: `${state.brandName} Live` } });
  const started = await api(`/api/live/broadcasts/${created.broadcast.id}/start`, {
    method: "POST",
    body: { destination_ids: selected, human_initiated: true, input_format: "mp4", rights_confirmed: true },
  });
  state.broadcast = started.broadcast;
  state.live = true;
  state.startedAt = Date.now();
  $("btn-go-live").hidden = true;
  $("btn-end").hidden = false;
  $("live-status").dataset.state = "live";
  $("live-label").textContent = started.broadcast.status === "error" ? "Not sending" : "Live";
  if (started.broadcast.status === "error") $("live-status").dataset.state = "error";
  if (started.broadcast.ingest_url) {
    $("obs-url").hidden = false;
    $("obs-url").textContent = started.broadcast.ingest_url;
  }
  const canvasStream = canvas.captureStream(30);
  const audio = mixAudio();
  audio.getAudioTracks().forEach((track) => canvasStream.addTrack(track));
  state.chunks = [];
  state.recorder = new MediaRecorder(canvasStream, { mimeType: mime, videoBitsPerSecond: 3500000 });
  const proto = location.protocol === "https:" ? "wss" : "ws";
  state.socket = new WebSocket(`${proto}://${location.host}/api/live/broadcasts/${encodeURIComponent(state.broadcast.id)}/ingest`);
  state.socket.binaryType = "arraybuffer";
  state.recorder.ondataavailable = async (event) => {
    if (!event.data || !event.data.size) return;
    state.chunks.push(event.data);
    if (state.socket?.readyState === 1) state.socket.send(await event.data.arrayBuffer());
  };
  state.recorder.start(500);
  void pollHealth();
  void pollChat();
}

async function endLive() {
  if (state.recorder && state.recorder.state !== "inactive") {
    await new Promise((resolve) => {
      state.recorder.onstop = resolve;
      state.recorder.stop();
    });
  }
  state.socket?.close();
  const blob = new Blob(state.chunks, { type: state.recorder?.mimeType || "video/mp4" });
  if ($("local-record").checked && blob.size) {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `${state.broadcast?.id || "postpath-live"}.mp4`;
    link.click();
  }
  const body = blob.size ? blob : undefined;
  const ended = await fetch(`/api/live/broadcasts/${encodeURIComponent(state.broadcast.id)}/end`, {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": blob.type || "video/mp4" },
    body,
  }).then((res) => res.json());
  state.live = false;
  $("btn-go-live").hidden = false;
  $("btn-end").hidden = true;
  $("live-status").dataset.state = "idle";
  $("live-label").textContent = "Ended";
  if (ended.clip_draft_ids?.length) $("health-error").textContent = `${ended.clip_draft_ids.length} review drafts are waiting in Approvals.`;
}

async function pollHealth() {
  if (!state.live || !state.broadcast) return;
  try {
    const data = await api(`/api/live/broadcasts/${state.broadcast.id}/health`);
    const quality = $("live-quality");
    if (quality) quality.textContent = data.status === "error" ? "Not sending" : "Stream Quality";
    $("live-rate").textContent = String(data.estimated_kbps || 0);
    $("health-error").textContent = data.last_error || "";
    if (data.status === "error") {
      $("live-status").dataset.state = "error";
      $("live-label").textContent = "Not sending";
    }
    $("health-dests").replaceChildren(...(data.destinations || []).map((row) => {
      const item = document.createElement("li");
      const pill = document.createElement("span");
      pill.className = `pill ${["connected", "reconnecting", "error"].includes(row.status) ? row.status : ""}`.trim();
      pill.textContent = String(row.status || "");
      item.append(document.createTextNode(`${row.label || ""} `), pill);
      return item;
    }));
  } catch {
    // Keep the studio usable if a health poll fails.
  }
  setTimeout(() => { void pollHealth(); }, 1500);
}

async function pollChat() {
  if (!state.broadcast) return;
  try {
    const data = await api(`/api/live/broadcasts/${state.broadcast.id}/chat`);
    $("chat-feed").replaceChildren(...(data.comments || []).map((row) => {
      const item = document.createElement("li");
      item.dataset.id = String(row.id || "");
      const author = document.createElement("strong");
      author.textContent = String(row.author || "");
      const body = document.createElement("div");
      body.textContent = String(row.text || "");
      const show = document.createElement("button");
      show.type = "button";
      show.dataset.show = String(row.id || "");
      show.textContent = "Show on Stream";
      show.addEventListener("click", () => {
        const same = state.overlays.comment?.id === row.id;
        state.overlays.comment = same ? null : row;
        item.classList.toggle("on", !same);
      });
      item.append(author, document.createTextNode(` · ${row.platform || ""}`), body, show);
      return item;
    }));
  } catch {
    // Chat is optional when no live tokens are present.
  }
  if (state.live) setTimeout(() => { void pollChat(); }, 2500);
}

function tick() {
  if (!state.live) return;
  const sec = Math.floor((Date.now() - state.startedAt) / 1000);
  const hh = String(Math.floor(sec / 3600)).padStart(2, "0");
  const mm = String(Math.floor((sec % 3600) / 60)).padStart(2, "0");
  const ss = String(sec % 60).padStart(2, "0");
  $("live-timer").textContent = `${hh}:${mm}:${ss}`;
}
setInterval(tick, 500);

document.querySelectorAll("[data-layout]").forEach((btn) => btn.addEventListener("click", () => {
  state.layout = btn.dataset.layout;
  layoutButtons();
}));
$("pip-corner").addEventListener("change", (event) => { state.pipCorner = event.target.value; });
$("ov-logo").addEventListener("change", (event) => { state.overlays.logo = event.target.checked; });
$("ov-lower").addEventListener("change", (event) => { state.overlays.lower = event.target.checked; });
$("ov-ticker").addEventListener("change", (event) => { state.overlays.ticker = event.target.checked; });
$("ov-chat").addEventListener("change", (event) => {
  state.overlays.chat = event.target.checked;
  $("chat-overlay-warning").hidden = !event.target.checked;
  if (!event.target.checked) state.overlays.comment = null;
});
$("rights-confirm").addEventListener("change", () => {
  $("btn-go-live").disabled = !$("rights-confirm").checked;
});
$("btn-clear-chat").addEventListener("click", async () => {
  if (!state.broadcast) {
    $("chat-feed").replaceChildren();
    return;
  }
  await api(`/api/live/broadcasts/${state.broadcast.id}/chat/clear`, { method: "POST", body: {} });
  state.overlays.comment = null;
  $("chat-feed").replaceChildren();
});
$("lower-title").addEventListener("input", (event) => { state.lowerTitle = event.target.value; });
$("lower-sub").addEventListener("input", (event) => { state.lowerSub = event.target.value; });
$("ticker-text").addEventListener("input", (event) => { state.ticker = event.target.value; });
$("slate-text").addEventListener("input", (event) => { state.slate = event.target.value; });
$("btn-cam").addEventListener("click", () => toggleCam().catch((error) => { $("health-error").textContent = error.message; }));
$("btn-screen").addEventListener("click", () => toggleScreen().catch((error) => { $("health-error").textContent = error.message; }));
$("btn-mic").addEventListener("click", async () => {
  await ensureMic();
  const track = state.micStream.getAudioTracks()[0];
  track.enabled = !track.enabled;
  $("btn-mic").textContent = track.enabled ? "Mute mic" : "Unmute mic";
  updatePreflight();
});
$("btn-preflight").addEventListener("click", () => runPreflight().catch((error) => { $("health-error").textContent = error.message; }));
$("btn-go-live").addEventListener("click", () => goLive().catch((error) => { $("health-error").textContent = error.message; }));
$("btn-end").addEventListener("click", () => endLive().catch((error) => { $("health-error").textContent = error.message; }));
brandSelect.addEventListener("change", () => { void loadBrand().catch((error) => { $("health-error").textContent = error.message; }); });
presetSelect.addEventListener("change", () => applyPreset(state.presets.find((row) => row.id === presetSelect.value)));
$("btn-save-preset").addEventListener("click", async () => {
  const name = prompt("Preset name", `${state.brandName} show`) || "";
  if (!name.trim()) return;
  await api("/api/live/presets", {
    method: "POST",
    body: {
      brand_id: state.brandId,
      name,
      layout: state.layout,
      pip_corner: state.pipCorner,
      lower_third_title: state.lowerTitle,
      lower_third_subtitle: state.lowerSub,
      ticker_text: state.ticker,
      slate_text: state.slate,
      accent_color: state.accent,
      destination_ids: [...document.querySelectorAll("[data-dest]:checked")].map((el) => el.dataset.dest),
    },
  });
  await loadBrand();
});
$("dest-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = new FormData(event.target);
  await api("/api/live/destinations", {
    method: "POST",
    body: {
      brand_id: state.brandId,
      platform: form.get("platform"),
      label: form.get("label"),
      rtmp_url: form.get("rtmp_url"),
      stream_key: form.get("stream_key"),
    },
  });
  event.target.reset();
  await loadBrand();
});
$("dest-list").addEventListener("click", async (event) => {
  const id = event.target?.dataset?.del;
  if (!id) return;
  await api(`/api/live/destinations?id=${encodeURIComponent(id)}`, { method: "DELETE" });
  await loadBrand();
});
$("sim-chat").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!state.broadcast) {
    const created = await api("/api/live/broadcasts", { method: "POST", body: { brand_id: state.brandId, title: `${state.brandName} Live` } });
    state.broadcast = created.broadcast;
  }
  const form = new FormData(event.target);
  await api(`/api/live/broadcasts/${state.broadcast.id}/chat`, { method: "POST", body: { author: form.get("author"), text: form.get("text") } });
  event.target.reset();
  void pollChat();
});

document.querySelector(".side-tabs")?.addEventListener("click", (event) => {
  const tab = event.target.closest("[data-side]");
  if (!tab) return;
  for (const button of document.querySelectorAll("[data-side]")) {
    const on = button === tab;
    button.classList.toggle("on", on);
    button.setAttribute("aria-selected", on ? "true" : "false");
  }
  for (const panel of document.querySelectorAll("[data-panel]")) {
    panel.hidden = panel.dataset.panel !== tab.dataset.side;
  }
});

paint();
if (!pickLiveMime()) $("health-error").textContent = LIVE_CODEC_MESSAGE;
updatePreflight();
void loadBrand().catch((error) => { $("health-error").textContent = error.message; });
