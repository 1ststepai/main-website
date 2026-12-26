/**
 * YouTube composer helpers: official categories, playlist listing, and TOS-safe tag ideas.
 * Tag ideas come only from the draft title/description and Brand Memory. Never from stored analytics.
 */
import { YOUTUBE_CATEGORIES } from "./videoCover.js";
import { ensureAccess } from "./publish/youtube.js";

const STOP = new Set("a an the and or but if then so to of in on for with at by from as is are was were be this that it you we they how why what when your our".split(" "));

function fold(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokens(text) {
  return fold(text)
    .split(" ")
    .filter((word) => word.length >= 3 && !STOP.has(word));
}

export function youtubeCategories() {
  return YOUTUBE_CATEGORIES;
}

export function suggestYouTubeTags({ title = "", description = "", tags = [], brand = {}, memory = {} } = {}) {
  const applied = new Set((tags || []).map((tag) => fold(tag)));
  const counts = new Map();
  const bump = (term, amount) => {
    const key = fold(term);
    if (!key || key.length < 3 || applied.has(key)) return;
    counts.set(key, (counts.get(key) || 0) + amount);
  };
  for (const word of tokens(`${title} ${description}`)) bump(word, 8);
  const words = tokens(`${title} ${description}`);
  for (let i = 0; i < words.length - 1; i += 1) bump(`${words[i]} ${words[i + 1]}`, 10);
  for (const word of tokens(`${brand.name || ""} ${brand.voice || ""} ${memory.voice || ""}`)) bump(word, 5);
  for (const rule of memory.rules || []) {
    for (const word of tokens(rule.text || rule.value || "")) bump(word, 4);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .slice(0, 8)
    .map(([value, score]) => ({ value, score: Math.min(100, 40 + score * 4), kind: "youtube_tag" }));
}

export async function listYouTubePlaylists({ secrets, oauth, fetchImpl = fetch, onSecrets }) {
  if (!secrets?.refresh_token && !secrets?.access_token) return { playlists: [], connected: false };
  try {
    const fresh = await ensureAccess({ secrets, oauth, fetchImpl });
    if (onSecrets && fresh !== secrets) await onSecrets(fresh);
    const response = await fetchImpl("https://www.googleapis.com/youtube/v3/playlists?part=snippet&mine=true&maxResults=50", {
      headers: { authorization: `Bearer ${fresh.access_token}` },
    });
    const payload = JSON.parse((await response.text?.()) || "{}");
    if (!response.ok) return { playlists: [], connected: true, error: payload?.error?.message || "Playlists could not be loaded." };
    return {
      connected: true,
      playlists: (payload.items || []).map((row) => ({
        id: String(row.id || ""),
        title: String(row.snippet?.title || "Playlist").slice(0, 120),
      })),
    };
  } catch {
    return { playlists: [], connected: false };
  }
}
