import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { MARK_SVG } from "./icons.js";
import { esc } from "./pages.js";
import { normalizeTheme, themeColorFor } from "./theme.js";

const readPublic = (name) => readFileSync(new URL(`./desk/public/${name}`, import.meta.url));
const STUDIO_VERSION = createHash("sha256")
  .update(readPublic("assets/live-studio.css"))
  .update(readPublic("assets/live-studio.js"))
  .digest("hex")
  .slice(0, 10);

export function liveStudioPage({ brand, brands = [], theme = "dark", ffmpeg = {}, state = {}, owner = true } = {}) {
  const appearance = normalizeTheme(theme);
  const accent = state.brand?.accent_color || "#34d399";
  const brandOptions = (brands.length ? brands : brand ? [brand] : [])
    .map((row) => `<option value="${esc(row.id)}"${row.id === brand?.id ? " selected" : ""}>${esc(row.name || row.id)}</option>`)
    .join("");
  return `<!doctype html>
<html lang="en" data-theme="${appearance}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="${themeColorFor(appearance)}">
<title>Live Studio · PostPath</title>
<link rel="icon" href="/assets/postpath-favicon.svg" type="image/svg+xml">
<link rel="preload" href="/assets/fonts/inter-latin-var.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/assets/live-studio.css?v=${STUDIO_VERSION}">
</head>
<body class="studio" style="--accent:${esc(accent)}">
<a class="skip" href="#stage">Skip to studio</a>
<header class="studio-top">
  <a class="studio-brand" href="/">${MARK_SVG}<span>PostPath <em>Live Studio</em></span></a>
  <label class="brand-pick">Brand
    <select id="brand-select">${brandOptions}</select>
  </label>
  <label class="preset-pick">Studio preset
    <select id="preset-select"><option value="">Custom layout</option></select>
  </label>
  <div class="studio-status" id="live-status" data-state="idle">
    <span class="dot" aria-hidden="true"></span>
    <strong id="live-label">Ready</strong>
    <span id="live-timer">00:00:00</span>
    <span id="live-quality">Stream Quality</span>
  </div>
  <div class="studio-actions">
    <div class="preflight" id="preflight" aria-live="polite">
      <div class="preflight-row"><span>Mic</span><meter id="mic-meter" min="0" max="100" value="0"></meter><strong id="mic-ready">Not checked</strong></div>
      <div class="preflight-row"><span>Camera</span><strong id="cam-ready">Off</strong></div>
      <div class="preflight-row"><span>Screen</span><strong id="screen-ready">Off</strong></div>
      <button type="button" class="btn ghost" id="btn-preflight">Check mic and camera</button>
    </div>
    <button type="button" class="btn ghost" id="btn-save-preset">Save preset</button>
    <label class="check rights-check"><input type="checkbox" id="rights-confirm"> I have the rights to broadcast and record all audio, video, and screen content, and permission from everyone on screen.</label>
    <button type="button" class="btn go" id="btn-go-live" disabled>Go Live</button>
    <button type="button" class="btn stop" id="btn-end" hidden>End stream</button>
  </div>
</header>
<main class="studio-main" id="stage">
  <section class="stage-col">
    <div class="canvas-wrap">
      <canvas id="program" width="1920" height="1080" aria-label="Program output"></canvas>
      <video id="cam-video" playsinline muted hidden></video>
      <video id="screen-video" playsinline muted hidden></video>
    </div>
    <div class="scene-row" role="toolbar" aria-label="Scenes">
      <button type="button" data-layout="screen">Full Screen Share</button>
      <button type="button" data-layout="pip" class="on">Screen + Corner Camera</button>
      <button type="button" data-layout="side">Side-by-Side</button>
      <button type="button" data-layout="webcam">Full Webcam</button>
      <button type="button" data-layout="slate">Intro / BRB Slate</button>
    </div>
    <div class="control-grid">
      <fieldset>
        <legend>Sources</legend>
        <button type="button" id="btn-cam">Camera on</button>
        <button type="button" id="btn-screen">Share screen</button>
        <button type="button" id="btn-mic">Mute mic</button>
        <label>Corner camera
          <select id="pip-corner">
            <option value="br">Bottom right</option>
            <option value="bl">Bottom left</option>
            <option value="tr">Top right</option>
            <option value="tl">Top left</option>
          </select>
        </label>
      </fieldset>
      <fieldset>
        <legend>Slate</legend>
        <label>Slate text <input id="slate-text" maxlength="160"></label>
      </fieldset>
    </div>
    <details class="studio-details">
      <summary>Details</summary>
      <p class="ffmpeg-note" id="ffmpeg-note">${ffmpeg.available ? "Streaming engine ready" : "The streaming engine is not installed. Browser preview still works."}</p>
      <p class="note">Stream quality <span id="live-rate">0</span></p>
      <p class="obs-note">Other streaming apps can copy the ingest path after Go Live. Browser Studio remains the primary path.</p>
      <p class="obs-url" id="obs-url" hidden></p>
    </details>
  </section>
  <aside class="studio-side">
    <div class="side-tabs" role="tablist" aria-label="Studio panels">
      <button type="button" class="side-tab on" role="tab" aria-selected="true" data-side="destinations">Destinations</button>
      <button type="button" class="side-tab" role="tab" aria-selected="false" data-side="overlays">Overlays</button>
      <button type="button" class="side-tab" role="tab" aria-selected="false" data-side="chat">Live Chat</button>
    </div>
    <section class="side-panel" data-panel="destinations">
      <h2>Destinations</h2>
      <ul id="dest-list" class="dest-list"></ul>
      <form id="dest-form" class="dest-form">
        <label>Platform
          <select name="platform">
            <option value="youtube">YouTube</option>
            <option value="facebook">Facebook</option>
            <option value="x">X</option>
            <option value="linkedin">LinkedIn</option>
            ${owner ? '<option value="custom_rtmp">Custom stream</option>' : ""}
          </select>
        </label>
        <label>Label <input name="label" maxlength="80" placeholder="YouTube Live"></label>
        <label>Stream Link <input name="rtmp_url" required placeholder="rtmps://live.example.com/app"></label>
        <label>Stream key <input name="stream_key" type="password" autocomplete="off" required></label>
        <button type="submit" class="btn">Save destination</button>
      </form>
      <h2>Stream health</h2>
      <ul id="health-dests" class="health-dests"></ul>
      <p class="note" id="health-error"></p>
      <label class="check"><input type="checkbox" id="local-record" checked> Save a local copy and send clips to Approvals</label>
      <p class="note">YouTube Live starts only when you click Go Live in this signed-in studio. Ended streams create Review drafts only. YouTube clips always wait in Approvals.</p>
    </section>
    <section class="side-panel" data-panel="overlays" hidden>
      <h2>Overlays</h2>
      <label class="check"><input type="checkbox" id="ov-logo" checked> Brand logo</label>
      <label class="check"><input type="checkbox" id="ov-lower" checked> Lower third</label>
      <label class="check"><input type="checkbox" id="ov-ticker"> Ticker</label>
      <label class="check"><input type="checkbox" id="ov-chat"> Show live chat on the stream</label>
      <p class="note" id="chat-overlay-warning" hidden>Show live chat on the stream. Viewer names, photos, and comments will be sent to every destination you enabled.</p>
      <label>Lower third name <input id="lower-title" maxlength="80"></label>
      <label>Lower third title <input id="lower-sub" maxlength="160"></label>
      <label>Ticker text <input id="ticker-text" maxlength="280"></label>
    </section>
    <section class="side-panel" data-panel="chat" hidden>
      <h2>Live Chat</h2>
      <form id="sim-chat" class="sim-chat">
        <input name="author" maxlength="80" placeholder="Author">
        <input name="text" maxlength="500" placeholder="Test comment" required>
        <button type="submit">Add</button>
      </form>
      <button type="button" class="btn ghost" id="btn-clear-chat">Clear chat</button>
      <ul id="chat-feed" class="chat-feed"></ul>
    </section>
  </aside>
</main>
<script src="/assets/live-studio.js?v=${STUDIO_VERSION}"></script>
</body>
</html>`;
}
