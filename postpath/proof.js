/** Reads https://mcp.postpath.dev/public/proof and shows only what it returned. Nothing here has a stand-in value. */
const PROOF_URL = "https://mcp.postpath.dev/public/proof";
const PREVIEW_ROWS = 3;
const TIMEOUT_MS = 8_000;
const NETWORKS = { facebook: "Facebook", instagram: "Instagram", youtube: "YouTube", linkedin: "LinkedIn" };

export function checkedAgo(value, now = Date.now()) {
  const at = Date.parse(value || "");
  if (Number.isNaN(at)) return "";
  const minutes = Math.max(0, Math.floor((now - at) / 60_000));
  if (minutes < 1) return "Checked just now";
  return minutes < 60 ? `Checked ${minutes}m ago` : `Checked ${Math.floor(minutes / 60)}h ago`;
}

/** "" unless the last check passed and says when it ran. */
export function liveStatus(mcpStatus, now = Date.now()) {
  const checked = mcpStatus?.healthy === true ? checkedAgo(mcpStatus.lastCheckedAt, now) : "";
  return checked ? `— Verified live · ${checked}` : "";
}

/** Rows to show, or none at all while there are fewer than the threshold. */
export function ledgerRows(dogfoodPosts, limit = Infinity) {
  if (dogfoodPosts?.eligible !== true || !Array.isArray(dogfoodPosts.posts)) return [];
  const rows = dogfoodPosts.posts.filter(
    (post) => /^https:\/\//.test(post.published_url || "") && [post.drafted_at, post.approved_at, post.published_at].every((at) => !Number.isNaN(Date.parse(at || ""))),
  );
  return rows.length >= dogfoodPosts.threshold ? rows.slice(0, limit) : [];
}

/** Truncate on a word boundary so cards never cut a word in half. */
export function cardTitle(value, max = 60) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  if (text.length <= max) return text;
  const slice = text.slice(0, max + 1);
  const cut = slice.lastIndexOf(" ");
  return `${(cut > 24 ? slice.slice(0, cut) : text.slice(0, max)).trim()}…`;
}

export function publishedMeta(post) {
  const at = Date.parse(post?.published_at || "");
  if (Number.isNaN(at)) return "1-tap approved";
  const day = new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  return `Published ${day} · 1-tap approved`;
}

/** Keeps the client approval card's tag on links into the app, where a new workspace is counted. */
export function withClientRef(href, attribution) {
  if (attribution?.utm_source !== "client_approve" || attribution?.utm_medium !== "product_loop") return href;
  const url = new URL(href);
  url.searchParams.set("utm_source", "client_approve");
  url.searchParams.set("utm_medium", "product_loop");
  return url.toString();
}

function element(tag, props = {}, children = []) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function pill(name, value) {
  const when = new Date(value).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  return element("li", { className: "ledger-pill" }, [element("span", { textContent: name }), element("time", { dateTime: value, textContent: when })]);
}

function ensureModal() {
  let modal = document.querySelector("[data-ledger-modal]");
  if (modal) return modal;
  modal = element("div", { className: "ledger-modal", hidden: true });
  modal.dataset.ledgerModal = "";
  modal.innerHTML = `<div class="ledger-modal-backdrop" data-ledger-close></div>
<div class="ledger-modal-card" role="dialog" aria-modal="true" aria-labelledby="ledger-modal-title" tabindex="-1">
<button type="button" class="ledger-modal-close" data-ledger-close aria-label="Close">Close</button>
<p class="ledger-modal-kicker" data-ledger-modal-network></p>
<h3 id="ledger-modal-title" data-ledger-modal-title></h3>
<p class="ledger-modal-excerpt" data-ledger-modal-excerpt></p>
<ol class="ledger-modal-trail" data-ledger-modal-trail></ol>
<a class="btn" data-ledger-modal-link target="_blank" rel="noopener">See it on the network ↗</a>
</div>`;
  document.body.append(modal);
  modal.addEventListener("click", (event) => {
    if (event.target.closest("[data-ledger-close]")) closeModal();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !modal.hidden) closeModal();
  });
  return modal;
}

function closeModal() {
  const modal = document.querySelector("[data-ledger-modal]");
  if (!modal) return;
  modal.hidden = true;
  document.body.classList.remove("ledger-modal-open");
}

function openModal(post) {
  const modal = ensureModal();
  const network = NETWORKS[post.platform] || "the network";
  modal.querySelector("[data-ledger-modal-network]").textContent = `${network} · Verified`;
  modal.querySelector("[data-ledger-modal-title]").textContent = post.title || `${network} post`;
  modal.querySelector("[data-ledger-modal-excerpt]").textContent = post.title || `${network} post`;
  modal.querySelector("[data-ledger-modal-trail]").replaceChildren(pill("Drafted", post.drafted_at), pill("Approved", post.approved_at), pill("Published", post.published_at));
  const link = modal.querySelector("[data-ledger-modal-link]");
  link.href = post.published_url;
  link.textContent = `See it on ${network} ↗`;
  modal.hidden = false;
  document.body.classList.add("ledger-modal-open");
  modal.querySelector(".ledger-modal-card")?.focus();
}

function ledgerItem(post) {
  const network = NETWORKS[post.platform] || "Post";
  const title = cardTitle(post.title || `${network} post`);
  const card = element("button", { type: "button", className: "ledger-card" });
  card.append(
    element("span", { className: "ledger-card-top" }, [
      element("span", { className: `ledger-badge ledger-badge-${post.platform || "post"}`, textContent: network }),
      element("span", { className: "ledger-verified" }, [element("span", { className: "ledger-dot", ariaHidden: "true" }), "Verified"]),
    ]),
    element("strong", { className: "ledger-card-title", textContent: title }),
    element("span", { className: "ledger-card-meta", textContent: publishedMeta(post) }),
    element("span", { className: "ledger-card-inspect", textContent: "Inspect ↗" }),
  );
  card.addEventListener("click", () => openModal(post));
  return element("li", { className: "ledger-card-wrap" }, [card]);
}

function showStatus(mcpStatus) {
  const text = liveStatus(mcpStatus);
  document.querySelectorAll("[data-mcp-strip]").forEach((strip) => {
    if (!text) return;
    strip.dataset.state = "live";
    strip.querySelector("[data-mcp-state]").textContent = text;
  });
  const note = document.querySelector("[data-mcp-note]");
  if (!note) return;
  if (text) note.textContent = `The last check passed. ${mcpStatus.toolsCount} tools answered.`;
  else note.textContent = mcpStatus ? "The last check did not pass, so nothing is marked as verified. It runs again shortly." : "The live check can’t be reached right now, so nothing is marked as verified.";
}

function showLedger(dogfoodPosts) {
  document.querySelectorAll("[data-ledger]").forEach((section) => {
    const preview = section.dataset.ledger === "preview";
    const rows = ledgerRows(dogfoodPosts, preview ? PREVIEW_ROWS : undefined);
    const list = section.querySelector("[data-ledger-rows]");
    list.classList.add("ledger-cards");
    list.replaceChildren(...rows.map(ledgerItem));
    list.hidden = !rows.length;
    if (preview) {
      section.hidden = !rows.length;
      return;
    }
    section.querySelector("[data-ledger-locked]").hidden = Boolean(rows.length) || !dogfoodPosts;
    section.querySelector("[data-ledger-offline]").hidden = Boolean(dogfoodPosts);
  });
}

export async function loadProof() {
  if (!document.querySelector("[data-mcp-strip], [data-ledger]")) return;
  let proof = {};
  try {
    const response = await fetch(PROOF_URL, { credentials: "omit", signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (response.ok) proof = await response.json();
  } catch {
    // Offline is a normal state: the page then says so and claims nothing.
  }
  showStatus(proof.mcpStatus);
  showLedger(proof.dogfoodPosts);
  if (liveStatus(proof.mcpStatus)) setInterval(() => showStatus(proof.mcpStatus), 60_000);
}
