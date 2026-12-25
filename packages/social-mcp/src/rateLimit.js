import { isIP } from "node:net";
import { mcpError } from "./errors.js";
import { isLoopbackHost } from "./publicUrl.js";

const buckets = new Map();
const BUCKET_TTL_MS = 24 * 60 * 60 * 1000;
let lastPrune = 0;

export const TIER_LIMITS = Object.freeze({
  free: { api_per_min: 60, mcp_per_min: 20, drafts_per_day: 20, publishes_per_day: 5 },
  trial: { api_per_min: 120, mcp_per_min: 60, drafts_per_day: 150, publishes_per_day: 75 },
  pro: { api_per_min: 120, mcp_per_min: 60, drafts_per_day: 150, publishes_per_day: 75 },
  agency: { api_per_min: 300, mcp_per_min: 180, drafts_per_day: 1000, publishes_per_day: 375 },
  scale: { api_per_min: 600, mcp_per_min: 400, drafts_per_day: 4000, publishes_per_day: 1250 },
});

function socketIp(req) {
  return String(req.socket?.remoteAddress || "").replace(/^::ffff:/, "") || "unknown";
}

function loopbackAddress(value) {
  const host = String(value || "").replace(/^::ffff:/, "").replace(/^\[|\]$/g, "");
  return host === "127.0.0.1" || host === "::1" || isLoopbackHost(host);
}

/** A proxy in another container reaches PostPath from a private address, not from this machine's own. */
function privateAddress(value) {
  if (/^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(value)) return isIP(value) === 4;
  return isIP(value) === 6 && /^f[cd]/i.test(value);
}

/** Forwarded addresses count only when the operator says there is a proxy and the caller could be it. */
export function trustedProxy(req, env = process.env) {
  const remote = socketIp(req);
  if (!loopbackAddress(remote) && !privateAddress(remote)) return false;
  const flag = String(env.POSTPATH_TRUST_PROXY || "").trim().toLowerCase();
  return flag === "1" || flag === "true" || flag === "on";
}

export function clientIp(req, env = process.env) {
  if (trustedProxy(req, env)) {
    const hops = String(req.headers["x-forwarded-for"] || "")
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
    if (hops.length) return hops.at(-1);
    const trustRealIp = String(env.POSTPATH_TRUST_X_REAL_IP || "").trim().toLowerCase();
    if (trustRealIp === "1" || trustRealIp === "true" || trustRealIp === "on") {
      const realIp = String(req.headers["x-real-ip"] || "").trim();
      if (realIp) return realIp;
    }
  }
  return socketIp(req);
}

export function pruneRateLimits(now = Date.now()) {
  if (now - lastPrune < 30_000 && buckets.size < 5_000) return;
  lastPrune = now;
  for (const [key, row] of buckets) {
    const stale = (row.reset && now > row.reset + BUCKET_TTL_MS) || (row.lockUntil && now > row.lockUntil + BUCKET_TTL_MS);
    if (stale || (!row.reset && !row.lockUntil)) buckets.delete(key);
  }
}

function hit(key, limit, windowMs, now = Date.now()) {
  pruneRateLimits(now);
  const row = buckets.get(key) || { count: 0, reset: now + windowMs, failures: 0, lockUntil: 0 };
  if (now > row.reset) {
    row.count = 0;
    row.reset = now + windowMs;
  }
  row.count += 1;
  buckets.set(key, row);
  if (row.count > limit) {
    throw mcpError("rate_limited", "Too many requests. Try again later.", 429);
  }
  return row;
}

export function assertIpLimit(req, name, limit, windowMs, env = process.env) {
  hit(`${name}:${clientIp(req, env)}`, limit, windowMs);
}

/** For mail to one address, however many computers ask for it. */
export function assertEmailLimit(email, name, limit, windowMs) {
  hit(`${name}:email:${normalizeEmail(email).normalized}`, limit, windowMs);
}

/** For work one workspace pays for however many addresses it comes from, such as sending invite emails. */
export function assertWorkspaceLimit(tenantId, name, limit, windowMs) {
  hit(`${name}:tenant:${tenantId}`, limit, windowMs);
}

function pinBucketKey(req, env, tenantId) {
  return `pin:${clientIp(req, env)}:${String(tenantId || "owner")}`;
}

export function recordPinFailure(req, now = Date.now(), env = process.env, tenantId = "owner") {
  const key = pinBucketKey(req, env, tenantId);
  const row = buckets.get(key) || { count: 0, reset: now + 15 * 60 * 1000, failures: 0, lockUntil: 0 };
  if (now > row.reset) {
    row.failures = 0;
    row.reset = now + 15 * 60 * 1000;
  }
  row.failures += 1;
  if (row.failures >= 5) {
    const extra = Math.min(15 * 60 * 1000, 1000 * 2 ** (row.failures - 5));
    row.lockUntil = now + extra;
  }
  buckets.set(key, row);
}

export function assertPinNotLocked(req, now = Date.now(), env = process.env, tenantId = "owner") {
  const row = buckets.get(pinBucketKey(req, env, tenantId));
  if (row?.lockUntil && now < row.lockUntil) {
    throw mcpError("pin_locked", "Too many PIN failures. Try again later.", 429);
  }
}

export function clearPinFailures(req, env = process.env, tenantId = "owner") {
  buckets.delete(pinBucketKey(req, env, tenantId));
}

export function limitsForPlan(plan) {
  return TIER_LIMITS[String(plan || "free").toLowerCase()] || TIER_LIMITS.free;
}

export function assertPlanRateLimit(req, { plan, tenantId, kind = "api", env = process.env } = {}) {
  const limits = limitsForPlan(plan);
  const perMin = kind === "mcp" ? limits.mcp_per_min : limits.api_per_min;
  if (tenantId) {
    hit(`${kind}:tenant:${tenantId}`, perMin, 60_000);
  } else {
    hit(`${kind}:ip:${clientIp(req, env)}`, Math.min(perMin, 30), 60_000);
  }
  hit(`${kind}:global`, 4_000, 60_000);
}

export function resetRateLimits() {
  buckets.clear();
  lastPrune = 0;
}

const DISPOSABLE = new Set([
  "mailinator.com",
  "guerrillamail.com",
  "10minutemail.com",
  "tempmail.com",
  "yopmail.com",
  "trashmail.com",
  "sharklasers.com",
]);

/** One bare address: no display name, list, comment, or quoting that a mail provider could read as someone else. */
const PLAIN_EMAIL = /^([a-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64})@((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)$/;

export function normalizeEmail(value) {
  const raw = (typeof value === "string" ? value : "").trim().toLowerCase();
  const [, local, domain] = (raw.length <= 254 && raw.match(PLAIN_EMAIL)) || [];
  if (!local) {
    throw mcpError("invalid_email", "Enter one plain email address, like you@example.com.", 400);
  }
  if (DISPOSABLE.has(domain)) {
    throw mcpError("disposable_email", "Disposable email addresses cannot create a workspace.", 400);
  }
  let mailbox = local.split("+")[0];
  if (domain === "gmail.com" || domain === "googlemail.com") mailbox = mailbox.replace(/\./g, "");
  return { email: `${local}@${domain}`, normalized: `${mailbox}@${domain === "googlemail.com" ? "gmail.com" : domain}` };
}
