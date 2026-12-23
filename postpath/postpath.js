const menuBtn = document.querySelector(".menu-btn");
const menu = document.getElementById("site-menu");
const humanView = document.getElementById("human-view");
const agentView = document.getElementById("agent-view");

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

const postpathHost = /(^|\.)postpath\.dev$|(^|\.)postpath\.1ststep\.ai$/.test(window.location.hostname);
document.querySelectorAll("[data-docs-link]").forEach((link) => {
  link.setAttribute("href", postpathHost ? "/docs" : "/postpath/docs/");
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

function setQueueFilter(status) {
  document.querySelectorAll("[data-queue-filter]").forEach((button) => {
    const on = button.dataset.queueFilter === status;
    button.classList.toggle("active", on);
    button.setAttribute("aria-pressed", on ? "true" : "false");
  });
  document.querySelectorAll("[data-queue-status]").forEach((row) => {
    row.hidden = status !== "all" && row.dataset.queueStatus !== status;
  });
}

document.querySelectorAll("[data-queue-filter]").forEach((button) => {
  button.addEventListener("click", () => setQueueFilter(button.dataset.queueFilter));
});

const story = document.querySelector("[data-story]");
const typedEl = document.querySelector("[data-typed]");
const promptText = "Draft our launch post for Brand A—keep it completely isolated from Brand B and don't publish without my sign-off.";
const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
let storyTimer = 0;
let typeTimer = 0;
let storyPaused = false;

function setStoryPhase(phase) {
  if (!story) return;
  story.dataset.phase = phase;
  const pill = document.querySelector("[data-story-pill]");
  const laneStatus = document.querySelector("[data-lane-status]");
  const queueLine = document.querySelector("[data-queue-line]");
  const approve = document.querySelector("[data-approve]");
  const map = {
    prompt: ["draft", "Draft"],
    card: ["draft", "Draft"],
    route: ["draft", "Draft"],
    approve: ["approved", "Approved"],
    queued: ["scheduled", "Queued"],
  };
  const [cls, label] = map[phase] || map.prompt;
  if (pill) {
    pill.className = `pill ${cls}`;
    pill.textContent = label;
  }
  if (laneStatus) laneStatus.textContent = phase === "queued" ? "Queued" : phase === "approve" ? "Approved" : "Draft";
  if (queueLine) queueLine.hidden = phase !== "queued";
  if (approve) approve.hidden = phase === "queued";
}

function typePrompt(done) {
  if (!typedEl) return done?.();
  typedEl.textContent = "";
  if (reduceMotion) {
    typedEl.textContent = promptText;
    done?.();
    return;
  }
  let i = 0;
  window.clearInterval(typeTimer);
  typeTimer = window.setInterval(() => {
    typedEl.textContent = promptText.slice(0, i + 1);
    i += 1;
    if (i >= promptText.length) {
      window.clearInterval(typeTimer);
      done?.();
    }
  }, 18);
}

function runStory() {
  if (!story || storyPaused) return;
  setStoryPhase("prompt");
  typePrompt(() => {
    if (storyPaused) return;
    setStoryPhase("card");
    storyTimer = window.setTimeout(() => {
      if (storyPaused) return;
      setStoryPhase("route");
      storyTimer = window.setTimeout(() => {
        if (storyPaused) return;
        setStoryPhase("approve");
        storyTimer = window.setTimeout(() => {
          if (storyPaused) return;
          setStoryPhase("queued");
          storyTimer = window.setTimeout(runStory, 2200);
        }, 1400);
      }, 1400);
    }, 900);
  });
}

document.querySelectorAll("[data-client]").forEach((button) => {
  button.addEventListener("click", () => {
    document.querySelectorAll("[data-client]").forEach((item) => {
      const on = item === button;
      item.classList.toggle("active", on);
      item.setAttribute("aria-pressed", on ? "true" : "false");
    });
    const label = document.querySelector("[data-client-label]");
    if (label) label.textContent = button.dataset.client;
  });
});

document.querySelector("[data-approve]")?.addEventListener("click", () => {
  storyPaused = true;
  window.clearTimeout(storyTimer);
  window.clearInterval(typeTimer);
  setStoryPhase("approve");
  window.setTimeout(() => {
    setStoryPhase("queued");
    if (!reduceMotion) {
      storyTimer = window.setTimeout(() => {
        storyPaused = false;
        runStory();
      }, 2400);
    }
  }, reduceMotion ? 0 : 500);
});

if (story) {
  if (reduceMotion) {
    if (typedEl) typedEl.textContent = promptText;
    setStoryPhase("queued");
  } else {
    runStory();
  }
}

function setChapter(chapter) {
  const stage = document.querySelector("[data-stage]");
  if (stage) stage.dataset.chapter = chapter;
  document.querySelectorAll("[data-chapter-btn]").forEach((button) => {
    const on = button.dataset.chapterBtn === chapter;
    button.classList.toggle("active", on);
    button.setAttribute("aria-pressed", on ? "true" : "false");
  });
  document.querySelectorAll("[data-chapter-pane]").forEach((pane) => {
    pane.hidden = pane.dataset.chapterPane !== chapter;
  });
}

document.querySelectorAll("[data-chapter-btn]").forEach((button) => {
  button.addEventListener("click", () => setChapter(button.dataset.chapterBtn));
});

document.querySelector("[data-approve]")?.addEventListener("click", () => {
  const pill = document.querySelector("[data-approve-pill]");
  const queue = document.querySelector("[data-queue-line]");
  const button = document.querySelector("[data-approve]");
  if (pill) {
    pill.className = "pill approved";
    pill.textContent = "Approved";
  }
  window.setTimeout(() => {
    if (pill) {
      pill.className = "pill scheduled";
      pill.textContent = "Queued";
    }
    if (queue) queue.hidden = false;
    if (button) button.hidden = true;
    document.querySelectorAll("[data-stage-pill]").forEach((item) => {
      item.className = "pill scheduled";
      item.textContent = "Queued";
    });
  }, reduceMotion ? 0 : 450);
});

const sandbox = document.querySelector("[data-sandbox]");
const brandDrafts = {
  skillsprout: {
    name: "SkillSprout",
    handle: "@skillsproutworksheets",
    captionHandle: "skillsproutworksheets",
    avatar: "/assets/postpath/skillsprout-mark.png",
    image: "/assets/postpath/skillsprout-worksheet.png",
    youtube: "/assets/postpath/skillsprout-youtube.png",
    alt: "SkillSprout 2nd grade fractions worksheet",
    caption: "Friday fractions pack is ready to print.",
  },
  stp: {
    name: "Swing Trade Pros",
    handle: "@swingtradepros",
    captionHandle: "swingtradepros",
    avatar: "/assets/postpath/swingtradepros-logo.png",
    image: "/assets/postpath/swingtradepros-chart.png",
    youtube: "/assets/postpath/swingtradepros-youtube.png",
    alt: "Swing Trade Pros sample Bitcoin falling wedge chart",
    caption: "BTC falling wedge study. Education only.",
  },
  firststep: {
    name: "1stStep.ai",
    handle: "@1ststepai",
    captionHandle: "1ststepai",
    avatar: "/assets/firststep-logo-transparent-cleaned.png",
    image: "/assets/postpath/firststep-desk.png",
    youtube: "/assets/postpath/firststep-youtube.png",
    alt: "1stStep.ai editorial card",
    caption: "Three brands. One approval desk.",
  },
};
const sandboxState = {
  client: "Claude",
  prompt: "launch",
  platform: "instagram",
  caption: brandDrafts.skillsprout.caption,
  approvedCaption: "",
  slot: "Thu 7:30 PM",
  queued: false,
  needsReapprove: false,
  queueCount: 0,
  peek: "",
  lockBrand: "",
};

function sandboxEl(selector) {
  return sandbox?.querySelector(selector);
}

function setPressed(buttons, attr, value) {
  buttons.forEach((button) => {
    const on = button.getAttribute(attr) === value;
    button.setAttribute("aria-pressed", on ? "true" : "false");
    button.classList.toggle("active", on);
  });
}

function activeDraft() {
  return brandDrafts[sandboxState.peek || "skillsprout"];
}

function renderSandbox() {
  if (!sandbox) return;
  const draft = activeDraft();
  const peeking = Boolean(sandboxState.peek);
  const card = sandboxEl("[data-post-card]");
  const media = sandboxEl("[data-post-media]");
  const caption = sandboxEl("[data-caption-edit]");
  const approve = sandboxEl("[data-approve-queue]");
  const reset = sandboxEl("[data-reset-sandbox]");
  const gate = sandboxEl("[data-gate-status]");
  const mediaStatus = sandboxEl("[data-media-status]");
  const count = sandboxEl("[data-queue-count]");
  const navCount = sandboxEl("[data-nav-queue]");
  if (card) card.dataset.platformView = sandboxState.platform;
  if (sandboxEl("[data-crumb-brand]")) sandboxEl("[data-crumb-brand]").textContent = peeking ? draft.name : "SkillSprout";
  if (sandboxEl("[data-post-avatar]")) {
    const avatar = sandboxEl("[data-post-avatar]");
    avatar.src = draft.avatar;
    avatar.classList.toggle("lockup", draft.avatar.includes("firststep-logo"));
  }
  if (sandboxEl("[data-post-name]")) sandboxEl("[data-post-name]").textContent = draft.name;
  if (sandboxEl("[data-post-handle]")) sandboxEl("[data-post-handle]").textContent = draft.handle;
  if (sandboxEl("[data-caption-handle]")) sandboxEl("[data-caption-handle]").textContent = draft.captionHandle;
  if (sandboxEl("[data-post-platform]")) {
    sandboxEl("[data-post-platform]").textContent = sandboxState.platform === "youtube" ? "YouTube" : sandboxState.platform === "facebook" ? "Facebook" : "Instagram";
  }
  if (media) {
    media.src = sandboxState.platform === "youtube" ? draft.youtube : draft.image;
    media.style.objectFit = "cover";
    media.alt = draft.alt;
  }
  if (caption && document.activeElement !== caption && caption.textContent !== (peeking ? draft.caption : sandboxState.caption)) {
    caption.textContent = peeking ? draft.caption : sandboxState.caption;
  }
  if (caption) caption.contentEditable = peeking ? "false" : "true";
  if (mediaStatus) mediaStatus.textContent = sandboxState.platform === "youtube" ? "16:9 verified" : "4:5 verified";
  if (count) count.textContent = String(sandboxState.queueCount);
  if (navCount) navCount.textContent = String(sandboxState.queueCount);
  if (gate) {
    gate.className = sandboxState.queued ? "done" : "wait";
    gate.textContent = sandboxState.queued ? "Approved" : sandboxState.needsReapprove ? "Re-approve" : "Owner approval";
  }
  sandboxEl("[data-gate-dot]")?.classList.toggle("is-done", sandboxState.queued);
  if (approve) {
    approve.disabled = peeking;
    approve.classList.toggle("is-queued", sandboxState.queued);
    approve.classList.toggle("is-reapprove", sandboxState.needsReapprove && !sandboxState.queued);
    approve.textContent = sandboxState.queued
      ? `Queued · ${sandboxState.slot}`
      : sandboxState.needsReapprove
        ? "Re-approve"
        : "Approve & Queue";
  }
  if (reset) reset.hidden = !sandboxState.queued && !sandboxState.needsReapprove;
}

function applyPrompt(prompt) {
  sandboxState.prompt = prompt;
  sandboxState.queued = false;
  sandboxState.needsReapprove = false;
  sandboxState.peek = "";
  const input = sandboxEl("[data-prompt-input]");
  if (prompt === "repurpose") {
    sandboxState.platform = "youtube";
    sandboxState.caption = "Print Friday’s fractions pack with me.";
    if (input) input.value = "Repurpose for YouTube";
  } else if (prompt === "reschedule") {
    sandboxState.slot = "Fri 9:00 AM";
    if (input) input.value = "Move to Fri 9 AM";
    setPressed([...sandbox.querySelectorAll("[data-slot]")], "data-slot", sandboxState.slot);
  } else {
    sandboxState.platform = "instagram";
    sandboxState.caption = brandDrafts.skillsprout.caption;
    if (input) input.value = "Draft Friday's fractions pack for IG";
  }
  setPressed([...sandbox.querySelectorAll("[data-platform]")], "data-platform", sandboxState.platform);
  renderSandbox();
}

function openScopeLock(brand) {
  const lock = sandboxEl("[data-scope-lock]");
  const copy = sandboxEl("[data-scope-copy]");
  sandboxState.lockBrand = brand;
  sandboxState.peek = "";
  if (lock) lock.hidden = false;
  if (copy) {
    copy.textContent = brand === "firststep"
      ? "Locked to SkillSprout — AI cannot draft or post to 1stStep.ai in this session"
      : "Locked to SkillSprout — AI cannot draft or post to Swing Trade Pros in this session";
  }
  sandbox.querySelectorAll("[data-locked-brand]").forEach((button) => {
    button.setAttribute("aria-pressed", button.dataset.lockedBrand === brand ? "true" : "false");
  });
  sandboxEl("[data-preview-toggle]")?.setAttribute("aria-pressed", "false");
  renderSandbox();
}

sandbox?.querySelectorAll("[data-sandbox-client]").forEach((button) => {
  button.addEventListener("click", () => {
    sandboxState.client = button.dataset.sandboxClient;
    setPressed([...sandbox.querySelectorAll("[data-sandbox-client]")], "data-sandbox-client", sandboxState.client);
    renderSandbox();
  });
});

sandbox?.querySelectorAll("[data-prompt]").forEach((button) => {
  button.addEventListener("click", () => applyPrompt(button.dataset.prompt));
});

sandboxEl("[data-prompt-form]")?.addEventListener("submit", (event) => {
  event.preventDefault();
  applyPrompt("launch");
});

sandbox?.querySelectorAll("[data-locked-brand]").forEach((button) => {
  button.addEventListener("click", () => openScopeLock(button.dataset.lockedBrand));
});

sandboxEl("[data-brand='skillsprout']")?.addEventListener("click", () => {
  const lock = sandboxEl("[data-scope-lock]");
  if (lock) lock.hidden = true;
  sandboxState.peek = "";
  sandboxState.lockBrand = "";
  sandboxEl("[data-preview-toggle]")?.setAttribute("aria-pressed", "false");
  sandbox.querySelectorAll("[data-locked-brand]").forEach((button) => button.setAttribute("aria-pressed", "false"));
  renderSandbox();
});

sandboxEl("[data-preview-toggle]")?.addEventListener("click", () => {
  const toggle = sandboxEl("[data-preview-toggle]");
  if (!toggle) return;
  const pressed = toggle.getAttribute("aria-pressed") === "true";
  toggle.setAttribute("aria-pressed", pressed ? "false" : "true");
  sandboxState.peek = pressed ? "" : (sandboxState.lockBrand || "stp");
  renderSandbox();
});

sandboxEl("[data-caption-edit]")?.addEventListener("input", (event) => {
  if (sandboxState.peek) return;
  const next = event.target.textContent.trim();
  if (sandboxState.queued || sandboxState.approvedCaption) {
    sandboxState.queued = false;
    sandboxState.needsReapprove = true;
  }
  sandboxState.caption = next;
  renderSandbox();
});

sandbox?.querySelectorAll("[data-slot]").forEach((button) => {
  button.addEventListener("click", () => {
    sandboxState.slot = button.dataset.slot;
    if (sandboxState.queued) {
      sandboxState.queued = false;
      sandboxState.needsReapprove = true;
    }
    setPressed([...sandbox.querySelectorAll("[data-slot]")], "data-slot", sandboxState.slot);
    renderSandbox();
  });
});

sandbox?.querySelectorAll("[data-platform]").forEach((button) => {
  button.addEventListener("click", () => {
    sandboxState.platform = button.dataset.platform;
    setPressed([...sandbox.querySelectorAll("[data-platform]")], "data-platform", sandboxState.platform);
    renderSandbox();
  });
});

sandboxEl("[data-approve-queue]")?.addEventListener("click", () => {
  if (sandboxState.peek) return;
  sandboxState.queued = true;
  sandboxState.needsReapprove = false;
  sandboxState.approvedCaption = sandboxState.caption;
  sandboxState.queueCount = 1;
  renderSandbox();
});

sandboxEl("[data-reset-sandbox]")?.addEventListener("click", () => {
  sandboxState.client = "Claude";
  sandboxState.slot = "Thu 7:30 PM";
  sandboxState.queueCount = 0;
  sandboxState.approvedCaption = "";
  sandboxState.queued = false;
  sandboxState.needsReapprove = false;
  sandboxState.peek = "";
  sandboxState.lockBrand = "";
  const lock = sandboxEl("[data-scope-lock]");
  if (lock) lock.hidden = true;
  setPressed([...sandbox.querySelectorAll("[data-sandbox-client]")], "data-sandbox-client", "Claude");
  setPressed([...sandbox.querySelectorAll("[data-slot]")], "data-slot", sandboxState.slot);
  applyPrompt("launch");
});

renderSandbox();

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

document.querySelectorAll("[data-copy-target]").forEach((button) => {
  button.addEventListener("click", async () => {
    const value = document.getElementById(button.dataset.copyTarget)?.textContent?.trim() || "";
    await copyText(value, button, "Copy JSON");
  });
});

function setDemoStep(step) {
  document.querySelectorAll("[data-demo-step]").forEach((button) => {
    const on = button.dataset.demoStep === step;
    button.classList.toggle("active", on);
    button.setAttribute("aria-pressed", on ? "true" : "false");
  });
  document.querySelectorAll("[data-demo-pane]").forEach((pane) => {
    pane.hidden = pane.dataset.demoPane !== step;
  });
}

document.querySelectorAll("[data-demo-step]").forEach((button) => {
  button.addEventListener("click", () => setDemoStep(button.dataset.demoStep));
});

document.getElementById("approve-demo")?.addEventListener("click", () => {
  setDemoStep("live");
});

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
  form.scrollIntoView({ behavior: "smooth", block: "center" });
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

const isoDemo = document.querySelector("[data-iso-demo]");
isoDemo?.querySelector("[data-iso-test]")?.addEventListener("click", () => {
  const badge = isoDemo.querySelector("[data-iso-block]");
  isoDemo.classList.remove("is-blocked");
  if (badge) badge.hidden = false;
  void isoDemo.offsetWidth;
  isoDemo.classList.add("is-blocked");
});

const approveDemo = document.querySelector("[data-approve-demo]");
const approveCaption = approveDemo?.querySelector("[data-approve-caption]");
const approveStatus = approveDemo?.querySelector("[data-approve-status]");
const approveRev = approveDemo?.querySelector("[data-approve-rev]");
const approveEdit = approveDemo?.querySelector("[data-approve-edit]");
const approveReapprove = approveDemo?.querySelector("[data-approve-reapprove]");
const originalCaption = "5th-grade fractions pack — free PDF";
const editedCaption = '5th-grade fractions pack — <del>free</del> <ins>printable</ins> PDF';

function setApproveDemo(state) {
  if (!approveDemo || !approveCaption || !approveStatus || !approveRev || !approveEdit || !approveReapprove) return;
  const reset = state === "reset";
  const approvedV2 = state === "approved-v2";
  approveCaption.innerHTML = reset || approvedV2 ? editedCaption : originalCaption;
  approveStatus.textContent = reset ? "Approval reset · Re-approve v2" : approvedV2 ? "Approved v2" : "Approved v1";
  approveStatus.classList.toggle("is-ok", !reset);
  approveStatus.classList.toggle("is-reset", reset);
  approveRev.textContent = reset ? "v2 · Approval reset" : approvedV2 ? "v2 · Approved ✓" : "v1 · Approved ✓";
  approveEdit.hidden = reset;
  approveReapprove.hidden = !reset;
}

approveEdit?.addEventListener("click", () => setApproveDemo("reset"));
approveReapprove?.addEventListener("click", () => setApproveDemo("approved-v2"));
