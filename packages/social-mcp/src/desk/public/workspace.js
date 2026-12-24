function copyText(text) {
  return navigator.clipboard.writeText(text);
}

function confirmMessage(el) {
  return el?.dataset?.confirm || el?.closest?.("[data-confirm]")?.dataset?.confirm || "";
}

function allowAction(el) {
  const message = confirmMessage(el);
  if (!message) return true;
  return window.confirm(message);
}

document.querySelectorAll(".copy-btn").forEach((button) => {
  button.addEventListener("click", async () => {
    const target = document.getElementById(button.dataset.copyTarget || "");
    const text = target?.textContent || "";
    try {
      await copyText(text);
      const original = button.textContent;
      button.textContent = "Copied!";
      setTimeout(() => {
        button.textContent = original;
      }, 1600);
    } catch {
      button.textContent = "Copy failed";
    }
  });
});

document.querySelectorAll("[data-client-tab]").forEach((button) => {
  button.addEventListener("click", () => {
    const id = button.dataset.clientTab;
    document.querySelectorAll("[data-client-tab]").forEach((tab) => {
      tab.setAttribute("aria-selected", tab === button ? "true" : "false");
    });
    document.querySelectorAll("[data-client-panel]").forEach((panel) => {
      panel.hidden = panel.dataset.clientPanel !== id;
    });
  });
});

document.querySelectorAll("a[data-confirm]").forEach((link) => {
  link.addEventListener("click", (event) => {
    if (!allowAction(link)) event.preventDefault();
  });
});

document.querySelectorAll("form").forEach((form) => {
  form.addEventListener("submit", (event) => {
    const trigger = event.submitter || form;
    if (!allowAction(trigger) || !allowAction(form)) event.preventDefault();
  });
});
