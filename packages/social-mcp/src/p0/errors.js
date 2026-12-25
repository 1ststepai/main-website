import { mcpError } from "../errors.js";
import { mayHaveArrived } from "../publish/providerError.js";
import {
  checkOnPlatformCopy,
  deliveryUncertainCopy,
  platformLabel,
  reconnectActionCopy,
  SETUP_INCOMPLETE_COPY,
} from "./copy.js";

function textOf(value) {
  return String(value || "");
}

export function translateProviderError(error, { platform } = {}) {
  const code = textOf(error?.code);
  const message = textOf(error?.message);
  const combined = `${code} ${message} ${textOf(error?.payload?.error?.message)} ${textOf(error?.payload?.error_description)}`.toLowerCase();
  const providerCode = error?.provider_code || error?.payload?.error?.code || error?.payload?.error;
  const label = platformLabel(platform || error?.platform);

  if (code === "setup_incomplete" || combined.includes("isn't finished setting up")) {
    return {
      message: SETUP_INCOMPLETE_COPY,
      action: { id: "wait_setup", label: "Try again later" },
      log: { code, message, providerCode },
    };
  }

  if (
    code === "meta_auth_failed" ||
    code === "youtube_auth_failed" ||
    code === "linkedin_auth_failed" ||
    code === "pinterest_auth_failed" ||
    code === "needs_reconnect" ||
    Number(providerCode) === 190 ||
    combined.includes("oauth exception") ||
    combined.includes("oauthexception") ||
    combined.includes("invalid_grant") ||
    combined.includes("error validating access token") ||
    combined.includes("session has expired")
  ) {
    return {
      message: `${label} needs to be connected again before PostPath can post.`,
      action: { id: "reconnect", label: reconnectActionCopy(platform || error?.platform) },
      log: { code, message, providerCode },
    };
  }

  if (combined.includes("permission") || combined.includes("(#200)") || combined.includes("not authorized") || code === "permission_denied") {
    return {
      message: `${label} did not allow this post. Check that PostPath still has permission to publish.`,
      action: { id: "reconnect", label: reconnectActionCopy(platform || error?.platform) },
      log: { code, message, providerCode },
    };
  }

  if (combined.includes("limit") || combined.includes("too large") || combined.includes("quota") || code === "rate_limited") {
    return {
      message: `${label} would not accept this upload because of a size or posting limit.`,
      action: { id: "edit_draft", label: "Edit the draft" },
      log: { code, message, providerCode },
    };
  }

  if (code === "title_required") {
    return { message, action: { id: "edit_draft", label: "Edit the draft" }, log: { code, message, providerCode } };
  }

  if (code === "duplicate_post") {
    return {
      message: message || "This looks like a post you already sent. Open the earlier post instead of sending it again.",
      action: { id: "open_earlier", label: "Open the earlier post" },
      log: { code, message, providerCode },
    };
  }

  if (code === "idempotency_conflict") {
    return {
      message: "This request was already used with different content. Start a new draft instead of changing the old one.",
      action: { id: "new_draft", label: "Create a new draft" },
      log: { code, message, providerCode },
    };
  }

  if (code === "delivery_uncertain") {
    return {
      message: deliveryUncertainCopy(platform || error?.platform),
      action: { id: "check_platform", label: checkOnPlatformCopy(platform || error?.platform) },
      log: { code, message, providerCode },
    };
  }

  if (code === "sample_only") {
    return {
      message: "This is a Practice post. It stays on this desk and cannot be scheduled or published.",
      action: { id: "create_real_draft", label: "Ask your AI for a real draft" },
      log: { code, message, providerCode },
    };
  }

  if (code === "publishing_off") {
    return {
      message: "Publishing is still off for this brand. Approve the draft, then turn on publishing when you are ready.",
      action: { id: "turn_on_publishing", label: "Turn on publishing" },
      log: { code, message, providerCode },
    };
  }

  return {
    message: message && !/oauth|token|localhost|127\.0\.0\.1|\{|\}/i.test(message)
      ? message
      : `${label} could not finish this request. Try again, or reconnect if the account looks signed out.`,
    action: { id: "retry_or_reconnect", label: reconnectActionCopy(platform || error?.platform) },
    log: { code, message, providerCode },
  };
}

export function publicErrorPayload(error, { platform } = {}) {
  const translated = translateProviderError(error, { platform });
  return {
    ok: false,
    code: error?.code || "error",
    message: translated.message,
    action: translated.action,
  };
}

export function logProviderError(error, extra = {}) {
  const translated = translateProviderError(error, extra);
  console.error("[postpath]", translated.log, extra);
}

export function uncertainDeliveryError(platform) {
  const error = mcpError("delivery_uncertain", deliveryUncertainCopy(platform), 409);
  error.platform = platform;
  error.retry_forbidden = true;
  return error;
}

export function isAmbiguousPublishFailure(error, result) {
  if (result?.ambiguous || mayHaveArrived(error)) return true;
  const code = String(error?.code || "");
  const status = Number(error?.statusCode || error?.status || 0);
  if (code === "delivery_uncertain") return true;
  if (status === 504 || status === 502 || status === 0) {
    if (error?.publish_started) return true;
  }
  const message = String(error?.message || "").toLowerCase();
  if (message.includes("timed out") || message.includes("timeout") || message.includes("socket hang up")) return true;
  if (message.includes("network") && error?.publish_started) return true;
  return false;
}
