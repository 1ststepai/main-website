const PROOF_URL = "https://mcp.postpath.dev/public/proof";
const DATA_URLS = ["/roadmap-data.json", "/postpath/roadmap-data.json"];

function proofNote(mcpStatus) {
  if (mcpStatus?.healthy !== true || !mcpStatus.lastCheckedAt) return "";
  return "Live server check passed. Room 1 stays as shown above.";
}

async function readJson(url) {
  const response = await fetch(url, { credentials: "omit", signal: AbortSignal.timeout(8000) });
  if (!response.ok) return null;
  return response.json();
}

export async function hydrateRoadmapLive() {
  const note = document.querySelector("[data-roadmap-proof]");
  if (!note) return;
  try {
    const proof = await readJson(PROOF_URL);
    const text = proofNote(proof?.mcpStatus);
    if (text) {
      note.hidden = false;
      note.textContent = text;
    }
  } catch {
    // Static HTML already rendered. A failed check changes nothing.
  }
  for (const url of DATA_URLS) {
    try {
      const data = await readJson(url);
      if (data?.lastUpdated) {
        document.querySelectorAll(".roadmap-updated time").forEach((node) => {
          node.dateTime = data.lastUpdated;
          node.textContent = data.lastUpdated;
        });
        break;
      }
    } catch {
      // Keep the build-time date.
    }
  }
}

void hydrateRoadmapLive();
