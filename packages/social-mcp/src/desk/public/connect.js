const table = document.querySelector("[data-connect-id]");
const rows = [...document.querySelectorAll("[data-account-row]")];
const storeKey = `postpath-connect:${table?.dataset.connectId}`;
const pickOf = (row) => row.querySelector('input[type="checkbox"]');
const brandOf = (row) => row.querySelector("select");
const boardOf = (row) => row.querySelector("select[data-board]");
const offers = (select, value) => [...(select?.options || [])].some((option) => option.value === value);

/** What the person changed, by account. The server renders its own matches on every load, so a reload would undo these. */
let edits = {};
try {
  if (table && "saved" in table.dataset) sessionStorage.removeItem(storeKey);
  edits = JSON.parse(sessionStorage.getItem(storeKey)) || {};
} catch {
  // Storage can be blocked. Edits then last until the page is reloaded.
}

rows.forEach((row) => {
  const edit = edits[row.dataset.accountRow];
  if (!edit) return;
  pickOf(row).checked = edit.picked;
  if (offers(brandOf(row), edit.brand)) brandOf(row).value = edit.brand;
  if (offers(boardOf(row), edit.board)) boardOf(row).value = edit.board;
});

table?.addEventListener("change", (event) => {
  const row = event.target.closest("[data-account-row]");
  if (!row) return;
  edits[row.dataset.accountRow] = { brand: brandOf(row).value, board: boardOf(row)?.value, picked: pickOf(row).checked };
  try {
    sessionStorage.setItem(storeKey, JSON.stringify(edits));
  } catch {
    // Same as above.
  }
});

document.getElementById("accept-matches")?.addEventListener("click", () => {
  rows.filter((row) => !edits[row.dataset.accountRow]).forEach((row) => {
    pickOf(row).checked = true;
  });
});

document.getElementById("account-filter")?.addEventListener("input", (event) => {
  const q = String(event.target.value || "").toLowerCase();
  rows.forEach((row) => {
    row.hidden = Boolean(q) && !String(row.dataset.accountRow || "").toLowerCase().includes(q);
  });
});
