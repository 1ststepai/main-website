/**
 * Counts whether clients who approve a post go on to use PostPath themselves. Only monthly totals are kept:
 * no name, email, address, workspace, post, or link is stored with them.
 */
import { readCookie } from "./cookies.js";
import { isHostedMode } from "./publicUrl.js";

export const GROWTH_SCOPE = "growth";
export const CTA_SHOWN = "client_approval_cta_shown";
export const SIGNUP_REF = "client_approval_signup_ref";
export const REF_COOKIE = "postpath_ref";
const REF_VALUE = "client_approve";
const REF_DAYS = 30;

export function countGrowth(store, name, now = Date.now()) {
  try {
    store.incrementCounter(GROWTH_SCOPE, name, new Date(now).toISOString().slice(0, 7));
  } catch (error) {
    console.error("[postpath] growth total was not counted", error?.message);
  }
}

function refCookie(value, maxAge, env) {
  return [`${REF_COOKIE}=${value}`, "Path=/", "HttpOnly", "SameSite=Lax", `Max-Age=${maxAge}`, ...(isHostedMode(env) ? ["Secure"] : [])].join("; ");
}

/** The cookie to set when someone arrives from the client approval card, or "". It says only where they came from. */
export function refCookieFor(url, env) {
  const fromCard = url.searchParams.get("utm_source") === REF_VALUE && url.searchParams.get("utm_medium") === "product_loop";
  return fromCard ? refCookie(REF_VALUE, REF_DAYS * 24 * 60 * 60, env) : "";
}

export const hasClientRef = (req) => readCookie(req, REF_COOKIE) === REF_VALUE;
export const clearRefCookie = (env) => refCookie("", 0, env);
