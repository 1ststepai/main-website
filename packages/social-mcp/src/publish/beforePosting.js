import { mcpError } from "../errors.js";
import { isAmbiguousPublishFailure } from "../p0/errors.js";
import { PLATFORM_LABELS } from "../platforms.js";
import { isRetryablePublishFailure } from "./providerError.js";

/** For steps before the post is sent. Nothing exists yet, so a dropped connection is safe to try again. */
export async function beforePosting(platform, step) {
  try {
    return await step();
  } catch (error) {
    if (!isRetryablePublishFailure(error) && !isAmbiguousPublishFailure(error, null)) throw error;
    const safe = mcpError(error.code || `${platform}_upload_failed`, `${PLATFORM_LABELS[platform]} could not be reached. Try again in a few minutes.`, 502);
    safe.retryable = true;
    safe.provider_status = error.provider_status;
    throw safe;
  }
}
