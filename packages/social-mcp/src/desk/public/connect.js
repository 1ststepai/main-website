document.getElementById("accept-matches")?.addEventListener("click", () => {
  document.querySelectorAll("tbody tr").forEach((row) => {
    const box = row.querySelector('input[type="checkbox"]');
    if (box) box.checked = true;
    const select = row.querySelector("select");
    if (select && select.options.length > 1 && (!select.value || select.value === "unassigned")) {
      const suggested = select.options[0]?.value;
      if (suggested && suggested !== "unassigned") select.value = suggested;
    }
  });
});

document.getElementById("account-filter")?.addEventListener("input", (event) => {
  const q = String(event.target.value || "").toLowerCase();
  document.querySelectorAll("[data-account-row]").forEach((row) => {
    row.hidden = Boolean(q) && !String(row.getAttribute("data-account-row") || "").toLowerCase().includes(q);
  });
});
