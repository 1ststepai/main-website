import { mcpError } from "./errors.js";

const buckets = new Map();

export const TIER_LIMITS = Object.freeze({
  free: { api_per_min: 60, mcp_per_min: 20, drafts_per_day: 20, publishes_per_day: 5 },
  trial: { api_per_min: 120, mcp_per_min: 60, drafts_per_day: 150, publishes_per_day: 75 },
  pro: { api_per_min: 120, mcp_per_min: 60, drafts_per_day: 150, publishes_per_day: 75 },
  agency: { api_per_min: 300, mcp_per_min: 180, drafts_per_day: 1000, publishes_per_day: 375 },
  scale: { api_per_min: 600, mcp_per_min: 400, drafts_per_day: 4000, publishes_per_day: 1250 },
});

export function clientIp(req) {
  const forwarded = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  return forwarded || req.socket?.remoteAddress || "unknown";
}

function hit(key, limit, windowMs, now = Date.now()) {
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

export function assertIpLimit(req, name, limit, windowMs) {
  hit(`${name}:${clientIp(req)}`, limit, windowMs);
}

export function recordPinFailure(req, now = Date.now()) {
  const key = `pin:${clientIp(req)}`;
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

export function assertPinNotLocked(req, now = Date.now()) {
  const row = buckets.get(`pin:${clientIp(req)}`);
  if (row?.lockUntil && now < row.lockUntil) {
    throw mcpError("pin_locked", "Too many PIN failures. Try again later.", 429);
  }
}

export function clearPinFailures(req) {
  buckets.delete(`pin:${clientIp(req)}`);
}

export function limitsForPlan(plan) {
  return TIER_LIMITS[String(plan || "free").toLowerCase()] || TIER_LIMITS.free;
}

export function resetRateLimits() {
  buckets.clear();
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

export function normalizeEmail(value) {
  const raw = String(value || "").trim().toLowerCase();
  const [local, domain] = raw.split("@");
  if (!local || !domain || !domain.includes(".")) {
    throw mcpError("invalid_email", "A valid email is required to create a workspace.", 400);
  }
  if (DISPOSABLE.has(domain)) {
    throw mcpError("disposable_email", "Disposable email addresses cannot create a workspace.", 400);
  }
  let mailbox = local.split("+")[0];
  if (domain === "gmail.com" || domain === "googlemail.com") mailbox = mailbox.replace(/\./g, "");
  return { email: raw, normalized: `${mailbox}@${domain === "googlemail.com" ? "gmail.com" : domain}` };
}
