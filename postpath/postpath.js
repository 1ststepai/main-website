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
const sandboxState = {
  client: "Claude",
  prompt: "launch",
  caption: "Launch week is here. New tempo shoe, same early miles.",
  approvedCaption: "",
  rev: "a94f",
  slot: "Thu 7:30 PM ET",
  queued: false,
  queueCount: 0,
  peek: "",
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

function renderSandbox() {
  if (!sandbox) return;
  const heading = sandboxEl("[data-client-heading]");
  const pane = sandboxEl("[data-client-pane]");
  const badge = sandboxEl("[data-approval-badge]");
  const hash = sandboxEl("[data-rev-hash]");
  const count = document.querySelector("[data-queue-count]");
  if (heading) heading.textContent = `${sandboxState.client} · Velo Running`;
  if (pane) pane.dataset.clientPane = sandboxState.client.toLowerCase();
  sandbox.querySelectorAll("[data-preview-caption]").forEach((node) => {
    node.textContent = sandboxState.caption;
  });
  if (hash) hash.textContent = `rev ${sandboxState.rev}`;
  if (count) count.textContent = String(sandboxState.queueCount);
  if (!badge) return;
  if (sandboxState.queued) {
    badge.className = "pill scheduled";
    badge.textContent = `Queued for ${sandboxState.slot}`;
  } else if (sandboxState.approvedCaption && sandboxState.approvedCaption !== sandboxState.caption) {
    badge.className = "pill draft";
    badge.textContent = "Re-approval required";
  } else {
    badge.className = "pill draft";
    badge.textContent = "Pending Approval";
  }
}

function showTrace(lines) {
  const trace = sandboxEl("[data-mcp-trace]");
  if (!trace) return;
  trace.replaceChildren();
  lines.forEach((line, index) => {
    const item = document.createElement("li");
    item.textContent = line;
    if (!reduceMotion) item.style.animationDelay = `${index * 80}ms`;
    trace.appendChild(item);
  });
}

function applyPrompt(prompt) {
  sandboxState.prompt = prompt;
  sandboxState.queued = false;
  sandboxState.approvedCaption = "";
  const bubble = sandboxEl("[data-chat-bubble]");
  const youtube = sandboxEl('[data-preview="youtube"]');
  const instagram = sandboxEl('[data-preview="instagram"]');
  const facebook = sandboxEl('[data-preview="facebook"]');
  const primary = sandboxEl('[data-preview-image="primary"]');
  const secondary = sandboxEl('[data-preview-image="secondary"]');
  if (prompt === "repurpose") {
    sandboxState.caption = "Morning miles, same launch shoe.";
    if (bubble) bubble.textContent = "Repurpose the launch blog for Facebook and YouTube.";
    if (primary) primary.src = "/assets/postpath/velo-hero-s.jpg";
    if (secondary) secondary.src = "/assets/postpath/velo-hero-s.jpg";
    if (instagram) instagram.hidden = true;
    if (facebook) facebook.hidden = false;
    if (youtube) youtube.hidden = false;
    setPressed([...sandbox.querySelectorAll("[data-platform]")], "data-platform", "facebook");
    sandboxEl('[data-platform="youtube"]')?.setAttribute("aria-pressed", "true");
    sandboxEl('[data-platform="instagram"]')?.setAttribute("aria-pressed", "false");
  } else if (prompt === "reschedule") {
    sandboxState.slot = "Mon 8:00 AM ET";
    if (bubble) bubble.textContent = "Move the Velo Running draft to the Tuesday morning slot. Keep the same caption.";
    setPressed([...sandbox.querySelectorAll("[data-slot]")], "data-slot", sandboxState.slot);
  } else {
    sandboxState.caption = "Launch week is here. New tempo shoe, same early miles.";
    if (bubble) bubble.textContent = "Draft the spring launch for Instagram and Facebook. Keep Apex Coffee untouched.";
    if (primary) primary.src = "/assets/postpath/velo-shoe-s.jpg";
    if (secondary) secondary.src = "/assets/postpath/velo-shoe-s.jpg";
    if (instagram) instagram.hidden = false;
    if (facebook) facebook.hidden = false;
    if (youtube) youtube.hidden = true;
    sandboxEl('[data-platform="instagram"]')?.setAttribute("aria-pressed", "true");
    sandboxEl('[data-platform="facebook"]')?.setAttribute("aria-pressed", "true");
    sandboxEl('[data-platform="youtube"]')?.setAttribute("aria-pressed", "false");
  }
  const editor = sandboxEl("[data-caption-edit]");
  if (editor) editor.value = sandboxState.caption;
  showTrace([
    "postpath.create_draft · brand: velo-running · scope: draft_only · isolated: true",
    "postpath.media_preflight ✓ 4:5",
    "postpath.stage_for_approval ✓",
  ]);
  renderSandbox();
}

function openScopeLock(brand) {
  const lock = sandboxEl("[data-scope-lock]");
  if (lock) lock.hidden = false;
  sandbox.querySelectorAll("[data-locked-brand]").forEach((button) => {
    button.setAttribute("aria-pressed", button.dataset.lockedBrand === brand ? "true" : "false");
  });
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

sandboxEl("[data-run-prompt]")?.addEventListener("click", () => applyPrompt(sandboxState.prompt));

sandbox?.querySelectorAll("[data-locked-brand]").forEach((button) => {
  button.addEventListener("click", () => openScopeLock(button.dataset.lockedBrand));
});

sandboxEl("[data-brand='velo']")?.addEventListener("click", () => {
  const lock = sandboxEl("[data-scope-lock]");
  const peek = sandboxEl("[data-peek-card]");
  if (lock) lock.hidden = true;
  if (peek) peek.hidden = true;
  sandboxState.peek = "";
  sandboxEl("[data-preview-toggle]")?.setAttribute("aria-pressed", "false");
});

sandboxEl("[data-preview-toggle]")?.addEventListener("click", () => {
  const toggle = sandboxEl("[data-preview-toggle]");
  const peek = sandboxEl("[data-peek-card]");
  const image = sandboxEl("[data-peek-image]");
  const copy = sandboxEl("[data-peek-copy]");
  const pressed = toggle?.getAttribute("aria-pressed") === "true";
  const brand = sandbox.querySelector("[data-locked-brand][aria-pressed='true']")?.dataset.lockedBrand || "apex";
  if (!toggle || !peek) return;
  if (pressed) {
    toggle.setAttribute("aria-pressed", "false");
    peek.hidden = true;
    return;
  }
  toggle.setAttribute("aria-pressed", "true");
  peek.hidden = false;
  if (brand === "north") {
    if (image) {
      image.src = "/assets/postpath/north-room-s.jpg";
      image.alt = "Northshore Studio interior preview";
    }
    if (copy) copy.textContent = "Read-only preview. Northshore Studio drafts stay in their own lane.";
  } else {
    if (image) {
      image.src = "/assets/postpath/apex-pour-s.jpg";
      image.alt = "Apex Coffee pour-over preview";
    }
    if (copy) copy.textContent = "Read-only preview. Apex Coffee drafts stay in their own lane.";
  }
});

sandboxEl("[data-caption-edit]")?.addEventListener("input", (event) => {
  const next = event.target.value;
  if (sandboxState.queued || sandboxState.approvedCaption) {
    sandboxState.rev = "c31b";
    sandboxState.queued = false;
  }
  sandboxState.caption = next;
  renderSandbox();
});

sandbox?.querySelectorAll("[data-slot]").forEach((button) => {
  button.addEventListener("click", () => {
    sandboxState.slot = button.dataset.slot;
    sandboxState.queued = false;
    setPressed([...sandbox.querySelectorAll("[data-slot]")], "data-slot", sandboxState.slot);
    renderSandbox();
  });
});

sandbox?.querySelectorAll("[data-platform]").forEach((button) => {
  button.addEventListener("click", () => {
    const on = button.getAttribute("aria-pressed") !== "true";
    button.setAttribute("aria-pressed", on ? "true" : "false");
    const preview = sandboxEl(`[data-preview="${button.dataset.platform}"]`);
    if (preview) preview.hidden = !on;
  });
});

sandboxEl("[data-approve-queue]")?.addEventListener("click", () => {
  sandboxState.queued = true;
  sandboxState.approvedCaption = sandboxState.caption;
  sandboxState.queueCount += 1;
  const stamp = sandboxEl("[data-audit-stamp]");
  const platforms = [...sandbox.querySelectorAll("[data-platform][aria-pressed='true']")]
    .map((button) => button.textContent)
    .join(" + ");
  if (stamp) stamp.textContent = `Owner approved rev ${sandboxState.rev} · Velo Running · ${platforms}`;
  renderSandbox();
});

sandboxEl("[data-reset-sandbox]")?.addEventListener("click", () => {
  sandboxState.client = "Claude";
  sandboxState.rev = "a94f";
  sandboxState.slot = "Thu 7:30 PM ET";
  sandboxState.queueCount = 0;
  sandboxState.approvedCaption = "";
  const stamp = sandboxEl("[data-audit-stamp]");
  if (stamp) stamp.textContent = "";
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
