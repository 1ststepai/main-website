import { mcpError } from "../errors.js";
import { metaErrorFields } from "../accountHealth.js";

const META_RATE_CODES = new Set([4, 17, 32, 341, 613]);
const META_TEMPORARY_CODES = new Set([1, 2]);
/** Limits that clear within minutes. A used-up daily quota is not one of them, so it is not retried. */
const YOUTUBE_SHORT_LIMITS = new Set(["rateLimitExceeded", "userRateLimitExceeded"]);
/** The connection was never made, so the network cannot have received anything. */
const NEVER_CONNECTED = new Set(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "ENETUNREACH", "EHOSTUNREACH", "UND_ERR_CONNECT_TIMEOUT"]);
/** The connection dropped after it was made. The request may have arrived. */
const DROPPED = new Set(["ECONNRESET", "EPIPE", "ETIMEDOUT", "UND_ERR_SOCKET", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT"]);

export function isMetaRateCode(code) {
  return META_RATE_CODES.has(code) || (code >= 80000 && code < 80020);
}

function isShortLimit(status, payload) {
  const error = payload?.error;
  const reasons = Array.isArray(error?.errors) ? error.errors.map((row) => row?.reason) : [];
  if (reasons.length) return reasons.some((reason) => YOUTUBE_SHORT_LIMITS.has(reason));
  return status === 429 || isMetaRateCode(metaErrorFields(payload).code);
}

/**
 * What a network's refusal means for the post:
 * - `retryable`: nothing was posted and the cause usually clears on its own.
 * - `unconfirmed`: the network failed while it was creating the post, so it may be live.
 *
 * `creates` says what the request does. "nothing" is a step before the post exists. "post" creates it, and a
 * readable error means it was refused. "unsure" is a request whose errors cannot be trusted to mean refused.
 */
export function providerError(code, message, { response, payload, creates = "nothing" } = {}) {
  const error = mcpError(code, message, 502);
  const status = Number(response?.status) || 0;
  const broken = status >= 500;
  const refused = creates === "nothing" || (creates === "post" && Boolean(payload?.error));
  const temporary = broken || payload?.error?.is_transient === true;
  error.provider_status = status;
  // Instagram can answer "limit reached" for a post that did go live, so a second try could post it twice.
  if (creates === "unsure" && (temporary || isShortLimit(status, payload) || META_TEMPORARY_CODES.has(metaErrorFields(payload).code))) error.unconfirmed = true;
  else if (isShortLimit(status, payload)) error.retryable = true;
  else if (broken && !refused) error.unconfirmed = true;
  else if (temporary || (creates === "nothing" && META_TEMPORARY_CODES.has(metaErrorFields(payload).code))) error.retryable = true;
  return error;
}

function networkCode(error) {
  return String(error?.cause?.code || error?.code || "");
}

export function isRetryablePublishFailure(error) {
  return Boolean(error?.retryable) || NEVER_CONNECTED.has(networkCode(error));
}

export function mayHaveArrived(error) {
  return Boolean(error?.unconfirmed) || DROPPED.has(networkCode(error));
}
