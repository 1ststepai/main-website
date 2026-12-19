const menuBtn = document.querySelector(".menu-btn");
const menu = document.getElementById("site-menu");
const humanView = document.getElementById("human-view");
const agentView = document.getElementById("agent-view");
const setupPrompt = "Connect PostPath MCP at https://mcp.postpath.dev/mcp and list my connected social profiles.";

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

document.querySelectorAll("[data-copy]").forEach((button) => {
  button.addEventListener("click", async () => {
    await copyText(button.dataset.copy, button, button.textContent);
  });
});

document.getElementById("copy-mcp")?.addEventListener("click", async (event) => {
  const value = document.getElementById("mcp-url")?.textContent?.trim() || "";
  await copyText(value, event.currentTarget, "Copy URL");
});

document.getElementById("copy-setup")?.addEventListener("click", async (event) => {
  await copyText(setupPrompt, event.currentTarget, "Copy setup prompt for your agent");
});

document.querySelectorAll("[data-copy-target]").forEach((button) => {
  button.addEventListener("click", async () => {
    const value = document.getElementById(button.dataset.copyTarget)?.textContent?.trim() || "";
    await copyText(value, button, "Copy JSON");
  });
});

document.querySelectorAll(".client-tab[data-client]").forEach((tab) => {
  tab.addEventListener("click", () => {
    document.querySelectorAll(".client-tab[data-client]").forEach((item) => item.classList.toggle("active", item === tab));
    const label = document.getElementById("sim-client-label");
    if (label) label.textContent = tab.dataset.client;
  });
});

const receipt = document.getElementById("publish-receipt");
document.getElementById("approve-demo")?.addEventListener("click", () => {
  if (!receipt) return;
  receipt.hidden = false;
});
document.getElementById("reset-demo")?.addEventListener("click", () => {
  if (!receipt) return;
  receipt.hidden = true;
});

const trustCopy = {
  review: "Review is the default. You approve before publish.",
  hold: "Hold waits for the owner. Assistants cannot switch it on.",
  auto: "Auto-post is live and owner-only. A connected assistant can publish for that brand. Review stays the default.",
};

document.querySelectorAll("[data-walk]").forEach((tab) => {
  tab.addEventListener("click", () => {
    document.querySelectorAll("[data-walk]").forEach((item) => item.classList.toggle("active", item === tab));
    document.querySelectorAll("[data-walk-label]").forEach((label) => {
      label.textContent = tab.dataset.walk;
    });
  });
});

document.querySelectorAll("[data-trust]").forEach((tab) => {
  tab.addEventListener("click", () => {
    document.querySelectorAll("[data-trust]").forEach((item) => item.classList.toggle("active", item === tab));
    const copy = document.getElementById("trust-copy");
    if (copy) copy.textContent = trustCopy[tab.dataset.trust] || trustCopy.review;
  });
});

document.getElementById("kill-preview")?.addEventListener("click", () => {
  const note = document.getElementById("kill-note");
  if (note) note.textContent = "Preview only. A live kill switch is not a shipped PostPath control on this page.";
});

document.querySelectorAll("[data-persona]").forEach((tab) => {
  tab.addEventListener("click", () => {
    document.querySelectorAll("[data-persona]").forEach((item) => item.classList.toggle("active", item === tab));
    document.querySelectorAll("[data-persona-pane]").forEach((pane) => {
      pane.hidden = pane.dataset.personaPane !== tab.dataset.persona;
    });
  });
});
