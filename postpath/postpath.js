import { loadProof, withClientRef } from "./proof.js";
import { loadLiveStats } from "./live-stats.js";

const menuBtn = document.querySelector(".menu-btn");
const menu = document.getElementById("site-menu");
const humanView = document.getElementById("human-view");
const agentView = document.getElementById("agent-view");
const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const postpathHost = /(^|\.)postpath\.dev$|(^|\.)postpath\.1ststep\.ai$/.test(window.location.hostname);

function analytics() {
  return window.postpathAnalytics || { track() {}, getAttribution() { return {}; } };
}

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

document.addEventListener("click", (event) => {
  if (!menu?.classList.contains("open")) return;
  if (menu.contains(event.target) || menuBtn?.contains(event.target)) return;
  closeMenu();
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") closeMenu();
});

window.addEventListener("resize", () => {
  if (window.matchMedia("(min-width: 861px)").matches) closeMenu();
});

document.querySelectorAll("[data-docs-link]").forEach((link) => {
  link.setAttribute("href", postpathHost ? "/docs" : "/postpath/docs/");
});
document.querySelectorAll("[data-dev-link]").forEach((link) => {
  link.setAttribute("href", postpathHost ? "/developers" : "/postpath/developers/");
});
document.querySelectorAll("[data-about-link]").forEach((link) => {
  link.setAttribute("href", postpathHost ? "/about" : "/postpath/about/");
});
document.querySelectorAll("[data-pricing-link]").forEach((link) => {
  link.setAttribute("href", postpathHost ? "/pricing" : "/postpath/pricing/");
});
document.querySelectorAll("[data-guide-link]").forEach((link) => {
  link.setAttribute("href", postpathHost ? "/guide" : "/postpath/guide/");
});
document.querySelectorAll("[data-help-link]").forEach((link) => {
  link.setAttribute("href", postpathHost ? "/help" : "/postpath/help/");
});
document.querySelectorAll("[data-proof-link]").forEach((link) => {
  link.setAttribute("href", postpathHost ? "/proof" : "/postpath/proof/");
});
document.querySelectorAll("[data-roadmap-link]").forEach((link) => {
  link.setAttribute("href", postpathHost ? "/roadmap" : "/postpath/roadmap/");
});
document.querySelectorAll("[data-home-link]").forEach((link) => {
  const hash = link.dataset.homeHash || "";
  link.setAttribute("href", `${postpathHost ? "/" : "/postpath/"}${hash}`);
});
document.querySelectorAll('a[href="/privacy"], a[href="/postpath/privacy/"]').forEach((link) => {
  link.setAttribute("href", postpathHost ? "/privacy" : "/postpath/privacy/");
});
document.querySelectorAll('a[href="/terms"], a[href="/postpath/terms/"]').forEach((link) => {
  link.setAttribute("href", postpathHost ? "/terms" : "/postpath/terms/");
});
document.querySelectorAll('a[href="/data-deletion"], a[href="/postpath/data-deletion/"]').forEach((link) => {
  link.setAttribute("href", postpathHost ? "/data-deletion" : "/postpath/data-deletion/");
});

function setMode(mode) {
  const agent = mode === "agent";
  if (humanView) humanView.hidden = agent;
  if (agentView) agentView.hidden = !agent;
  document.querySelectorAll(".mode-btn").forEach((button) => {
    const on = button.dataset.mode === mode;
    button.classList.toggle("active", on);
    button.setAttribute("aria-pressed", on ? "true" : "false");
  });
  window.scrollTo(0, 0);
}

document.querySelectorAll(".mode-btn").forEach((button) => {
  button.addEventListener("click", () => setMode(button.dataset.mode));
});

async function copyText(value, button, idle) {
  try {
    await navigator.clipboard.writeText(value);
    button.textContent = "Copied";
  } catch {
    button.textContent = "Copy failed";
  }
  window.setTimeout(() => {
    button.textContent = idle;
  }, 1600);
}

document.getElementById("copy-mcp")?.addEventListener("click", async (event) => {
  const value = document.getElementById("mcp-url")?.textContent?.trim() || "";
  await copyText(value, event.currentTarget, "Copy URL");
});

document.querySelectorAll("[data-copy-target]").forEach((button) => {
  const idle = button.textContent;
  button.addEventListener("click", async () => {
    const value = document.getElementById(button.dataset.copyTarget)?.textContent?.trim() || "";
    await copyText(value, button, idle);
  });
});

const demoVideo = document.querySelector(".demo-video");
const demoOverlay = document.querySelector("[data-play-demo]");
const demoMute = document.querySelector("[data-demo-mute]");
const demoPlay = document.querySelector("[data-demo-play]");
const demoPlayer = document.querySelector("[data-demo-player]");

function syncDemoControls() {
  if (!demoVideo) return;
  if (demoMute) {
    demoMute.setAttribute("aria-pressed", demoVideo.muted ? "true" : "false");
    demoMute.setAttribute("aria-label", demoVideo.muted ? "Unmute demo soundtrack" : "Mute demo soundtrack");
    demoMute.innerHTML = demoVideo.muted
      ? '<span aria-hidden="true">🔇</span> Unmute'
      : '<span aria-hidden="true">🔊</span> Mute';
  }
  if (demoPlay) {
    const playing = !demoVideo.paused;
    demoPlay.setAttribute("aria-pressed", playing ? "true" : "false");
    demoPlay.setAttribute("aria-label", playing ? "Pause demo" : "Play demo");
    demoPlay.textContent = playing ? "Pause" : "Play";
  }
  if (demoOverlay) demoOverlay.hidden = !demoVideo.paused || !reduceMotion;
}

function playDemo({ restart = false, unmute = false } = {}) {
  if (!demoVideo) return;
  if (restart) demoVideo.currentTime = 0;
  if (unmute) demoVideo.muted = false;
  const attempt = demoVideo.play();
  if (attempt) void attempt.catch(() => {});
  syncDemoControls();
}

if (demoVideo) {
  if (reduceMotion) {
    demoVideo.autoplay = false;
    demoVideo.removeAttribute("autoplay");
    demoVideo.pause();
    if (demoOverlay) demoOverlay.hidden = false;
  } else {
    playDemo();
  }
  demoVideo.addEventListener("play", syncDemoControls);
  demoVideo.addEventListener("pause", syncDemoControls);
  demoVideo.addEventListener("volumechange", syncDemoControls);
  syncDemoControls();
}

demoOverlay?.addEventListener("click", () => playDemo());

demoMute?.addEventListener("click", () => {
  if (!demoVideo) return;
  demoVideo.muted = !demoVideo.muted;
  syncDemoControls();
});

demoPlay?.addEventListener("click", () => {
  if (!demoVideo) return;
  if (demoVideo.paused) playDemo();
  else demoVideo.pause();
});

document.querySelector("[data-demo-replay]")?.addEventListener("click", () => {
  playDemo({ restart: true });
});

function enterDemoFullscreen() {
  const target = demoPlayer || demoVideo;
  if (target?.requestFullscreen) {
    void target.requestFullscreen().catch(() => {});
    return;
  }
  demoVideo?.webkitEnterFullscreen?.();
}

document.querySelector("[data-demo-fullscreen]")?.addEventListener("click", enterDemoFullscreen);

document.querySelector("[data-watch-demo]")?.addEventListener("click", (event) => {
  event.preventDefault();
  document.getElementById("demo-video-stage")?.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "center" });
  playDemo({ restart: true, unmute: true });
});

const demoBeats = [...document.querySelectorAll("[data-demo-beat]")].map((button) => ({
  button,
  start: Number(button.dataset.start) || 0,
}));

function syncDemoBeats() {
  if (!demoVideo || !demoBeats.length) return;
  const time = demoVideo.currentTime || 0;
  let active = demoBeats[0];
  for (const beat of demoBeats) {
    if (time >= beat.start) active = beat;
  }
  demoBeats.forEach((beat) => {
    const on = beat === active;
    beat.button.classList.toggle("active", on);
    beat.button.setAttribute("aria-selected", on ? "true" : "false");
  });
}

demoBeats.forEach((beat) => {
  beat.button.addEventListener("click", () => {
    if (!demoVideo) return;
    demoVideo.currentTime = beat.start;
    playDemo();
    syncDemoBeats();
  });
});

demoVideo?.addEventListener("timeupdate", syncDemoBeats);
demoVideo?.addEventListener("seeked", syncDemoBeats);
syncDemoBeats();

const sandbox = document.querySelector("[data-sandbox]");
const sandboxDrafts = {
  "Northside Coffee": {
    prompt: "Write a short post about our Saturday morning coffee special.",
    title: "Saturday morning roast",
    copy: "Fresh drip is on. Stop in before 10 and the second cup is on us.",
  },
  "Harbor Fitness": {
    prompt: "Write a short post about our Saturday morning strength class.",
    title: "Saturday strength class",
    copy: "The 9am strength class still has a few spots. Bring a friend and try the first visit free.",
  },
};

function sandboxBrand() {
  return sandbox?.querySelector("[data-sandbox-brand].active")?.dataset.sandboxBrand || "Northside Coffee";
}

function sandboxOtherBrand(brand) {
  return brand === "Northside Coffee" ? "Harbor Fitness" : "Northside Coffee";
}

function setSandboxStep(step) {
  if (!sandbox) return;
  const order = ["prompt", "draft", "approve", "publish"];
  const panel = step === "approve" ? "draft" : step;
  sandbox.querySelectorAll("[data-sandbox-panel]").forEach((item) => {
    item.hidden = item.dataset.sandboxPanel !== panel;
  });
  sandbox.querySelectorAll("[data-sandbox-jump]").forEach((button) => {
    const on = button.dataset.sandboxJump === step || (step === "approve" && button.dataset.sandboxJump === "draft");
    button.classList.toggle("active", button.dataset.sandboxJump === step);
    if (button.dataset.sandboxJump === step) button.setAttribute("aria-current", "step");
    else button.removeAttribute("aria-current");
    button.disabled = order.indexOf(button.dataset.sandboxJump) > order.indexOf(step) && step !== "publish";
  });
}

function fillSandboxDraft() {
  const brand = sandboxBrand();
  const draft = sandboxDrafts[brand];
  const prompt = sandbox.querySelector("[data-sandbox-prompt]")?.value.trim();
  const knownPrompts = Object.values(sandboxDrafts).map((item) => item.prompt);
  sandbox.querySelector("[data-sandbox-badge]").textContent = `${brand} · sample`;
  sandbox.querySelector("[data-sandbox-title]").textContent = draft.title;
  sandbox.querySelector("[data-sandbox-copy]").textContent = !prompt || knownPrompts.includes(prompt) ? draft.copy : prompt;
  const other = sandboxOtherBrand(brand);
  sandbox.querySelector("[data-sandbox-isolation]").textContent = `${brand} went out. ${other} stayed untouched.`;
}

sandbox?.querySelectorAll("[data-sandbox-brand]").forEach((button) => {
  button.addEventListener("click", () => {
    sandbox.querySelectorAll("[data-sandbox-brand]").forEach((item) => {
      item.classList.toggle("active", item === button);
    });
    const promptField = sandbox.querySelector("[data-sandbox-prompt]");
    const nextDraft = sandboxDrafts[button.dataset.sandboxBrand];
    const currentPrompt = promptField?.value.trim() || "";
    const knownPrompts = Object.values(sandboxDrafts).map((item) => item.prompt);
    if (promptField && nextDraft && (!currentPrompt || knownPrompts.includes(currentPrompt))) {
      promptField.value = nextDraft.prompt;
    }
  });
});

sandbox?.querySelector("[data-sandbox-draft]")?.addEventListener("click", () => {
  fillSandboxDraft();
  setSandboxStep("draft");
});

sandbox?.querySelector("[data-sandbox-approve]")?.addEventListener("click", () => {
  setSandboxStep("publish");
});

sandbox?.querySelector("[data-sandbox-reset]")?.addEventListener("click", () => {
  setSandboxStep("prompt");
});

sandbox?.querySelectorAll("[data-sandbox-jump]").forEach((button) => {
  button.addEventListener("click", () => {
    const step = button.dataset.sandboxJump;
    if (step === "prompt") setSandboxStep("prompt");
    if (step === "draft" || step === "approve") {
      fillSandboxDraft();
      setSandboxStep(step === "approve" ? "approve" : "draft");
    }
    if (step === "publish" && !sandbox.querySelector('[data-sandbox-panel="publish"]').hidden) {
      setSandboxStep("publish");
    }
  });
});

if (sandbox) setSandboxStep("prompt");

const story = document.getElementById("story");
if (story && !reduceMotion && "IntersectionObserver" in window) {
  const storyObserver = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (!entry.isIntersecting) return;
      story.classList.add("is-in");
      storyObserver.disconnect();
    });
  }, { threshold: 0.35 });
  storyObserver.observe(story);
}

document.querySelectorAll('a[href^="https://mcp.postpath.dev/workspace"]').forEach((link) => {
  link.setAttribute("href", withClientRef(link.href, analytics().getAttribution()));
});

function revealFaqTarget() {
  const id = decodeURIComponent((window.location.hash || "").slice(1));
  if (!id) return;
  const target = document.getElementById(id);
  if (!target) return;
  const more = target.closest("details.faq-more");
  if (more) more.open = true;
  if (target instanceof HTMLDetailsElement) target.open = true;
  target.scrollIntoView({ block: "start", behavior: reduceMotion ? "auto" : "smooth" });
}

window.addEventListener("hashchange", revealFaqTarget);
revealFaqTarget();

void loadProof();
void loadLiveStats();
