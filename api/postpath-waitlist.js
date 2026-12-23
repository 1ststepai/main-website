import { applyCors, getRequestHeader } from "../lib/http/cors.js";
import { checkRateLimit, setRateLimitHeaders } from "../lib/http/rateLimit.js";
import { insertWaitlistLead, isWaitlistHoneypotTriggered, normalizeWaitlistLead } from "../lib/postpath/waitlist.js";

const BODY_LIMIT = 4096;

function reply(res, status, payload) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(payload));
}

function readJsonBody(req) {
  const raw = typeof req.body === "string" ? req.body : JSON.stringify(req.body ?? {});
  if (Buffer.byteLength(raw, "utf8") > BODY_LIMIT) {
    const error = new Error("Request body is too large");
    error.statusCode = 413;
    error.code = "payload_too_large";
    throw error;
  }
  return typeof req.body === "object" && req.body ? req.body : JSON.parse(raw || "{}");
}

export function createPostpathWaitlistHandler(options = {}) {
  return async function postpathWaitlist(req, res) {
    if (!applyCors(req, res, { methods: ["POST", "OPTIONS"] })) {
      return reply(res, 403, { ok: false, code: "origin_not_allowed" });
    }
    if (req.method === "OPTIONS") {
      res.statusCode = 204;
      return res.end();
    }
    if (req.method !== "POST") {
      res.setHeader("Allow", "POST, OPTIONS");
      return reply(res, 405, { ok: false, code: "method_not_allowed" });
    }
    if (!String(getRequestHeader(req, "content-type")).toLowerCase().includes("application/json")) {
      return reply(res, 415, { ok: false, code: "json_required" });
    }

    const limit = checkRateLimit(req, "postpath-waitlist");
    setRateLimitHeaders(res, limit);
    if (!limit.allowed) {
      return reply(res, 429, { ok: false, code: "rate_limited" });
    }

    try {
      const body = readJsonBody(req);
      if (isWaitlistHoneypotTriggered(body)) {
        return reply(res, 200, {
          ok: true,
          duplicate: false,
          message: "You are on the PostPath early-access list.",
        });
      }
      const saved = await insertWaitlistLead(normalizeWaitlistLead(body), options);
      return reply(res, saved.duplicate ? 200 : 201, {
        ok: true,
        duplicate: saved.duplicate,
        message: saved.duplicate
          ? "You are already on the PostPath early-access list."
          : "You are on the PostPath early-access list.",
      });
    } catch (error) {
      const status = Number(error.statusCode) || (error instanceof SyntaxError ? 400 : 500);
      return reply(res, status, {
        ok: false,
        code: error.code || (status === 400 ? "invalid_request" : "internal_error"),
        message: status === 400 ? error.message : "Early access could not be saved. Please try again.",
      });
    }
  };
}

export default createPostpathWaitlistHandler();
