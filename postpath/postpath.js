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
document.querySelectorAll("[data-home-link]").forEach((link) => {
  const hash = link.dataset.homeHash || "";
  link.setAttribute("href", `${postpathHost ? "/" : "/postpath/"}${hash}`);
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
  button.addEventListener("click", async () => {
    const value = document.getElementById(button.dataset.copyTarget)?.textContent?.trim() || "";
    await copyText(value, button, "Copy JSON");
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

function mountWaitlists() {
  const template = document.getElementById("waitlist-template");
  if (!template) return;
  document.querySelectorAll("[data-waitlist-mount]").forEach((mount) => {
    const form = template.content.firstElementChild.cloneNode(true);
    const placement = mount.dataset.waitlistMount;
    form.dataset.placement = placement;
    if (placement === "hero") form.id = "waitlist";
    else form.classList.add("footer-waitlist");
    const email = form.querySelector('input[name="email"]');
    const label = form.querySelector("label");
    email.id = `${placement}-email`;
    if (label) label.htmlFor = email.id;
    form.querySelectorAll("[data-cta]").forEach((button) => {
      button.dataset.placement = placement;
    });
    mount.appendChild(form);
  });
}

mountWaitlists();

function selectIntent(form, group, value) {
  const pills = form.querySelector(`[data-intent-group="${group}"]`);
  const input = form.querySelector(`input[name="${group}"]`);
  if (!pills || !input) return;
  input.value = value;
  pills.querySelectorAll("button").forEach((button) => {
    button.classList.toggle("active", button.dataset.value === value);
    button.setAttribute("aria-pressed", button.dataset.value === value ? "true" : "false");
  });
}

document.querySelectorAll("[data-waitlist-form]").forEach((form) => {
  form.querySelectorAll("[data-intent-group]").forEach((group) => {
    group.querySelectorAll("button").forEach((button) => {
      button.setAttribute("aria-pressed", "false");
      button.addEventListener("click", () => {
        selectIntent(form, group.dataset.intentGroup, button.dataset.value);
      });
    });
  });
});

function focusWaitlist(useCase) {
  const form = document.getElementById("waitlist");
  if (!form) return;
  if (useCase) {
    document.querySelectorAll("[data-waitlist-form]").forEach((item) => {
      selectIntent(item, "use_case", useCase);
    });
  }
  form.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "center" });
  form.querySelector('input[name="email"]')?.focus();
}

document.querySelectorAll("[data-use-case]").forEach((link) => {
  link.addEventListener("click", (event) => {
    event.preventDefault();
    focusWaitlist(link.dataset.useCase);
  });
});

document.querySelectorAll('a[href="#waitlist"]').forEach((link) => {
  if (link.dataset.useCase) return;
  link.addEventListener("click", (event) => {
    event.preventDefault();
    focusWaitlist();
  });
});

async function submitWaitlist(form) {
  const status = form.querySelector("[data-waitlist-status]");
  const email = String(form.email?.value || "").trim();
  const primaryAiClient = String(form.primary_ai_client?.value || "").trim();
  const useCase = String(form.use_case?.value || "").trim();
  const placement = form.dataset.placement || "page";

  analytics().track("waitlist_started", { placement });

  if (!email || !primaryAiClient || !useCase) {
    if (status) status.textContent = "Choose an AI client, a use case, and enter your email.";
    analytics().track("waitlist_error", { placement, code: "invalid_request" });
    return;
  }

  const submit = form.querySelector('button[type="submit"]');
  if (submit) submit.disabled = true;
  if (status) status.textContent = "Saving your spot…";

  try {
    const attribution = analytics().getAttribution();
    const response = await fetch("/api/postpath-waitlist", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        brand: "postpath",
        email,
        primary_ai_client: primaryAiClient,
        use_case: useCase,
        referrer: attribution.referrer || document.referrer || "",
        source: placement,
        company_website: String(form.company_website?.value || ""),
        utm_source: attribution.utm_source || "",
        utm_medium: attribution.utm_medium || "",
        utm_campaign: attribution.utm_campaign || "",
        utm_content: attribution.utm_content || "",
      }),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || !payload.ok) {
      throw Object.assign(new Error(payload.message || "Could not save"), { code: payload.code });
    }
    if (status) status.textContent = payload.message || "You are on the list.";
    analytics().track("waitlist_submitted", {
      placement,
      duplicate: Boolean(payload.duplicate),
      primary_ai_client: primaryAiClient,
      use_case: useCase,
    });
    form.reset();
    form.querySelectorAll("[data-intent-group] button").forEach((button) => {
      button.classList.remove("active");
      button.setAttribute("aria-pressed", "false");
    });
  } catch (error) {
    if (status) status.textContent = error.message || "Early access could not be saved. Please try again.";
    analytics().track("waitlist_error", { placement, code: error.code || "network_error" });
  } finally {
    if (submit) submit.disabled = false;
  }
}

document.querySelectorAll("[data-waitlist-form]").forEach((form) => {
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    void submitWaitlist(form);
  });
});
