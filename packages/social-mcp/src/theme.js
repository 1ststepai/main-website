import { readCookie } from "./cookies.js";

export const THEME_COOKIE = "postpath_theme";
export const THEME_STORAGE_KEY = "postpath:theme";
export const THEME_VALUES = Object.freeze(["light", "dark", "system"]);

const THEME_SET = new Set(THEME_VALUES);
const THEME_COLORS = Object.freeze({
  light: "#f8fafc",
  dark: "#060913",
  system: "#060913",
});

/** Missing or unknown values keep the executive dark desk. */
export function normalizeTheme(value) {
  const theme = String(value || "").trim().toLowerCase();
  return THEME_SET.has(theme) ? theme : "dark";
}

export function themeFromRequest(req) {
  return normalizeTheme(readCookie(req, THEME_COOKIE));
}

export function themeCookieHeader(theme, { secure = false } = {}) {
  const flags = [`${THEME_COOKIE}=${encodeURIComponent(normalizeTheme(theme))}`, "Path=/", "SameSite=Lax", "Max-Age=31536000"];
  if (secure) flags.push("Secure");
  return flags.join("; ");
}

export function themeColorFor(theme) {
  return THEME_COLORS[normalizeTheme(theme)] || THEME_COLORS.dark;
}

/** Stamp the saved preference on the HTML shell so the first paint matches the cookie. */
export function applyThemeToHtml(html, theme) {
  if (typeof html !== "string" || !html.includes("<html")) return html;
  const value = normalizeTheme(theme);
  const color = themeColorFor(value);
  let out = html.includes('data-theme="')
    ? html.replace(/data-theme="(?:light|dark|system)"/, `data-theme="${value}"`)
    : html.replace(/<html\b([^>]*)>/i, `<html$1 data-theme="${value}">`);
  if (out.includes('name="theme-color"')) {
    out = out.replace(/name="theme-color" content="[^"]*"/, `name="theme-color" content="${color}"`);
  }
  return out;
}
