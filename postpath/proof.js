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

function step(name, value) {
  const when = new Date(value).toLocaleString(undefined, { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
  return element("li", {}, [element("span", { textContent: name }), element("time", { dateTime: value, textContent: when })]);
}

function ledgerItem(post) {
  const network = NETWORKS[post.platform] || "the network";
  return element("li", { className: "ledger-row" }, [
    element("div", { className: "ledger-post" }, [
      element("strong", { textContent: post.title || `${network} post` }),
      element("a", { href: post.published_url, target: "_blank", rel: "noopener", textContent: `See it on ${network}` }),
    ]),
    element("ol", { className: "ledger-trail" }, [step("Drafted", post.drafted_at), step("Approved", post.approved_at), step("Published", post.published_at)]),
  ]);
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
    section.querySelector("[data-ledger-rows]").replaceChildren(...rows.map(ledgerItem));
    section.querySelector("[data-ledger-rows]").hidden = !rows.length;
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
