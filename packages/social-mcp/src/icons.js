import { readFileSync } from "node:fs";

const PATHS = {
  command: '<rect x="4" y="4" width="7" height="9" rx="2"/><rect x="13.5" y="4" width="6.5" height="5" rx="2"/><rect x="13.5" y="11.5" width="6.5" height="8.5" rx="2"/><rect x="4" y="15.5" width="7" height="4.5" rx="1.8"/>',
  start: '<path d="M5 19c0-6.5 3-8.5 7-8.5s7-2 7-6"/><circle cx="5" cy="19" r="2"/><path d="m15.5 7.5 3.5-3.5 3 3.5"/>',
  socials: '<circle cx="6" cy="12" r="2.75"/><circle cx="17.5" cy="5.5" r="2.75"/><circle cx="17.5" cy="18.5" r="2.75"/><path d="m8.5 10.7 6.5-3.8M8.5 13.3l6.5 3.8"/>',
  accounts: '<circle cx="12" cy="8" r="3.1"/><path d="M5.4 19c.5-3.5 2.9-5.3 6.6-5.3s6.1 1.8 6.6 5.3"/><path d="m16.4 10.6 1.5 1.5 3.1-3.3"/>',
  ai: '<path d="M11 4.5c.7 4.3 2.2 5.8 6.5 6.5-4.3.7-5.8 2.2-6.5 6.5-.7-4.3-2.2-5.8-6.5-6.5 4.3-.7 5.8-2.2 6.5-6.5Z"/><path d="M18.5 15.5v5M16 18h5"/>',
  queue: '<path d="M4 13.5V7a2.5 2.5 0 0 1 2.5-2.5h11A2.5 2.5 0 0 1 20 7v10a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 17v-3.5Zm0 0h4l1.5 2.5h5l1.5-2.5h4"/><path d="m9.5 8.8 1.8 1.8 3.4-3.4"/>',
  billing: '<rect x="3" y="5.5" width="18" height="13" rx="2.5"/><path d="M3 10h18M7 14.8h3.5"/>',
  settings: '<path d="M18 10a6 6 0 1 0-12 0c0 5-2 6.5-2 6.5h16S18 15 18 10Z"/><path d="M10.2 19.5a2 2 0 0 0 3.6 0"/>',
  guide: '<path d="M12 6.8C10 5.3 7.5 4.8 4 5v13c3.5-.2 6 .3 8 1.8 2-1.5 4.5-2 8-1.8V5c-3.5-.2-6 .3-8 1.8Zm0 0v13"/>',
  plus: '<path d="M12 5.5v13M5.5 12h13"/>',
  chevron: '<path d="m7 10 5 5 5-5"/>',
  next: '<path d="m9 6 6 6-6 6"/>',
  arrow: '<path d="M5 12h13.5M13 6.5l5.5 5.5-5.5 5.5"/>',
  check: '<path class="tick" d="m5.5 12.5 4.3 4.3 8.7-9.3"/>',
  copy: '<rect x="8.5" y="8.5" width="11.5" height="11.5" rx="2.5"/><path d="M15.5 8.5V6.5A2.5 2.5 0 0 0 13 4H6.5A2.5 2.5 0 0 0 4 6.5V13a2.5 2.5 0 0 0 2.5 2.5h2"/>',
  external: '<path d="M13.5 5H19v5.5M19 5l-8 8M17 14v3.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 5 17.5v-9A1.5 1.5 0 0 1 6.5 7H10"/>',
  alert: '<path d="M12 4.5 3.5 19h17L12 4.5Z"/><path d="M12 10.5v3.7M12 16.7v.1"/>',
  recap: '<rect x="4" y="5.5" width="16" height="14" rx="2.5"/><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4M8.5 14.5h7"/>',
  clock: '<circle cx="12" cy="12" r="8"/><path d="M12 7.5V12l3 2"/>',
  send: '<path d="M20 4 3.8 10.2l6.7 3.3L13.8 20 20 4ZM10.5 13.5 20 4"/>',
  eye: '<path d="M3 12s3.2-6 9-6 9 6 9 6-3.2 6-9 6-9-6-9-6Z"/><circle cx="12" cy="12" r="2.6"/>',
  image: '<rect x="4" y="5" width="16" height="14" rx="2.5"/><circle cx="9" cy="10" r="1.6"/><path d="m5 17.5 4.5-4 3 2.5 3-3 4 4"/>',
  video: '<rect x="3.5" y="5.5" width="17" height="13" rx="3"/><path d="m10.3 9.3 4.7 2.7-4.7 2.7Z"/>',
  layers: '<rect x="8" y="4" width="12" height="12" rx="2.5"/><path d="M5 8.2A2.5 2.5 0 0 0 4 10.3V17a3 3 0 0 0 3 3h6.7a2.5 2.5 0 0 0 2.1-1"/>',
  short: '<rect x="7" y="3.5" width="10" height="17" rx="2.5"/><path d="m10.8 9.5 3.7 2.5-3.7 2.5Z"/>',
  chart: '<path d="M4 20h16M7 16.5v-5M12 16.5V5M17 16.5v-8"/>',
  calendar: '<rect x="4" y="5.5" width="16" height="14" rx="2.5"/><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4"/>',
  back: '<path d="M19 12H5.5M11 6.5 5.5 12l5.5 5.5"/>',
  edit: '<path d="M4.5 19.5 5.6 15 15.8 4.8a2.2 2.2 0 0 1 3.1 0l.3.3a2.2 2.2 0 0 1 0 3.1L9 18.4l-4.5 1.1ZM14 6.6l3.4 3.4"/>',
  text: '<path d="M5 7h14M5 12h14M5 17h8.5"/>',
  shield: '<path d="M12 3.8 5 6.5v5c0 4.3 2.9 7.3 7 8.7 4.1-1.4 7-4.4 7-8.7v-5l-7-2.7Z"/><path d="m9 12 2.2 2.2L15.2 10"/>',
  refresh: '<path d="M19 12a7 7 0 1 1-2-4.9L19 9M19 4.5V9h-4.5"/>',
  signout: '<path d="M14 5H7.5A1.5 1.5 0 0 0 6 6.5v11A1.5 1.5 0 0 0 7.5 19H14M11 12h9M16.5 8.5 20 12l-3.5 3.5"/>',
  mail: '<rect x="3.5" y="5.5" width="17" height="13" rx="2.5"/><path d="m4.5 7.5 7.5 5.7 7.5-5.7"/>',
  team: '<circle cx="9" cy="8.5" r="3.2"/><path d="M3.5 19c.4-3.4 2.6-5.2 5.5-5.2s5.1 1.8 5.5 5.2M15.5 5.6a3.2 3.2 0 0 1 0 5.8M17.4 14.2c1.8.7 2.9 2.4 3.1 4.8"/>',
  link: '<path d="M10 14a3.8 3.8 0 0 0 5.4 0l3-3A3.8 3.8 0 0 0 13 5.6l-1 1M14 10a3.8 3.8 0 0 0-5.4 0l-3 3a3.8 3.8 0 0 0 5.4 5.4l1-1"/>',
  trash: '<path d="M5 7h14M9.5 7V5.2A1.2 1.2 0 0 1 10.7 4h2.6a1.2 1.2 0 0 1 1.2 1.2V7M7 7l.8 11.2A2 2 0 0 0 9.8 20h4.4a2 2 0 0 0 2-1.8L17 7M10.3 11v5M13.7 11v5"/>',
  close: '<path d="m6.5 6.5 11 11M17.5 6.5l-11 11"/>',
  more: '<circle cx="6" cy="12" r="1.35" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.35" fill="currentColor" stroke="none"/><circle cx="18" cy="12" r="1.35" fill="currentColor" stroke="none"/>',
  live: '<circle cx="12" cy="12" r="3.2"/><path d="M7.2 7.2a6.8 6.8 0 0 0 0 9.6M16.8 7.2a6.8 6.8 0 0 1 0 9.6M4.6 4.6a10.4 10.4 0 0 0 0 14.8M19.4 4.6a10.4 10.4 0 0 1 0 14.8"/>',
  menu: '<path d="M5 7.5h14M5 12h14M5 16.5h14"/>',
  tune: '<path d="M4 8h9M17 8h3M4 16h3M11 16h9"/><circle cx="15" cy="8" r="2"/><circle cx="9" cy="16" r="2"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.1 5.1l1.6 1.6M17.3 17.3l1.6 1.6M18.9 5.1l-1.6 1.6M6.7 17.3l-1.6 1.6"/>',
  moon: '<path d="M19.5 13.2A7.5 7.5 0 1 1 10.8 4.5 6 6 0 0 0 19.5 13.2Z"/>',
  system: '<rect x="3.5" y="4.5" width="17" height="12" rx="2"/><path d="M8 19.5h8M12 16.5v3"/>',
};

/** Decorative inline icon. The label next to it carries the meaning. */
export function icon(name, className = "") {
  return `<svg class="icon${className ? ` ${className}` : ""}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${PATHS[name] || ""}</svg>`;
}

const BRAND_TILES = new Set(["facebook", "instagram", "youtube", "linkedin", "pinterest", "tiktok", "claude", "cursor", "grok", "chatgpt", "gemini"]);

export function brandTile(name, size = 36) {
  if (!BRAND_TILES.has(name)) return `<span class="tile tile-generic">${icon("send")}</span>`;
  return `<img class="tile" src="/assets/brands/${name}.svg" width="${size}" height="${size}" alt="" />`;
}

export const GOOGLE_G =
  '<svg class="icon" viewBox="0 0 48 48" aria-hidden="true" focusable="false"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>';

/** Inline copy of the mark for pages whose CSP blocks every external file. */
export const MARK_SVG = readFileSync(new URL("./desk/public/assets/postpath-mark.svg", import.meta.url), "utf8")
  .replace(/<title>.*?<\/title>\s*/, "")
  .replace(' role="img" aria-label="PostPath"', ' width="34" height="34" aria-hidden="true"');

/** Empty-queue artwork: drafts travelling along the brand path into a checked tray. */
export const QUEUE_EMPTY_ART = `<svg class="empty-art" viewBox="0 0 320 176" fill="none" aria-hidden="true" focusable="false">
<defs>
<linearGradient id="eaTrail" x1="0" y1="150" x2="320" y2="30" gradientUnits="userSpaceOnUse"><stop stop-color="#22D3EE" stop-opacity="0"/><stop offset=".3" stop-color="#22D3EE"/><stop offset=".55" stop-color="#8B5CF6"/><stop offset=".85" stop-color="#FB7185"/><stop offset="1" stop-color="#F97316" stop-opacity="0"/></linearGradient>
<linearGradient id="eaCard" x1="110" y1="24" x2="210" y2="150" gradientUnits="userSpaceOnUse"><stop stop-color="#1E293B"/><stop offset="1" stop-color="#0B1222"/></linearGradient>
<linearGradient id="eaBadge" x1="188" y1="98" x2="228" y2="138" gradientUnits="userSpaceOnUse"><stop stop-color="#34D399"/><stop offset="1" stop-color="#0EA5E9"/></linearGradient>
</defs>
<g stroke="url(#eaTrail)" stroke-linecap="round"><path class="trail" stroke-width="2.5" d="M4 150C80 150 92 96 160 92s96-34 156-62"/><path class="trail t2" stroke-width="1.25" opacity=".6" d="M4 162c84 0 100-48 162-54s98-30 150-58"/><path class="trail t3" stroke-width="1.25" opacity=".45" d="M4 136c70 0 92-54 154-60s100-32 158-62"/></g>
<rect x="92" y="38" width="104" height="112" rx="14" transform="rotate(-7 92 38)" fill="#0F172A" stroke="#94A3B8" stroke-opacity=".2"/>
<rect x="112" y="24" width="104" height="122" rx="14" fill="url(#eaCard)" stroke="#94A3B8" stroke-opacity=".32"/>
<circle cx="128" cy="41" r="6.5" fill="#3B82F6"/><path d="M141 38.5h38M141 45h22" stroke="#94A3B8" stroke-opacity=".6" stroke-width="3" stroke-linecap="round"/>
<rect x="122" y="56" width="84" height="48" rx="8" fill="#8B5CF6" fill-opacity=".16"/><path d="m126 98 18-18 13 11 15-17 28 25" stroke="#A78BFA" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/><circle cx="138" cy="70" r="5" fill="#FB7185"/>
<path d="M122 116h62M122 127h40" stroke="#94A3B8" stroke-opacity=".45" stroke-width="3.5" stroke-linecap="round"/>
<circle cx="210" cy="122" r="21" fill="#060913"/><circle cx="210" cy="122" r="17" fill="url(#eaBadge)"/><path class="tick" d="m202 122.5 5.5 5.5 10.5-11" stroke="#fff" stroke-width="3.25" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;
