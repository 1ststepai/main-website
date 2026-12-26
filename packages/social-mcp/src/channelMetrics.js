/**
 * Channel totals: how many people follow each connected Page, Instagram account, and YouTube channel.
 *
 * One small read per account per UTC day, after the posts, whether or not any post was due. Only the counts are
 * kept. A number the network did not give is stored as null, never as zero.
 */
import {
  HOUR,
  PAUSE_MS,
  PLATFORM_ID,
  accountGuard,
  accountIdOf,
  graphUrl,
  isMeta,
  isPaused,
  metaProblem,
  metricConnections,
  read,
  readSecretsSafely,
  utcDay,
  youtubeProblem,
  youtubeToken,
} from "./analytics.js";

const YOUTUBE_CHANNELS = "https://www.googleapis.com/youtube/v3/channels";
/** Someone who just fixed a sign-in should not have to wait for tomorrow's read. */
const RETRY_MS = HOUR / 6;
/** Problems with the whole account. Anything else only means this one number is not available. */
const ACCOUNT_PROBLEMS = new Set(["rate_limited", "needs_reconnect", "unavailable"]);

async function readMeta({ accountId, secrets, get }) {
  const token = secrets?.page_access_token;
  if (!token) return { problem: "needs_reconnect" };
  const answer = await get(graphUrl(accountId, { fields: "followers_count" }), { token, problemOf: metaProblem });
  return { ...answer, counts: { followers: answer.payload?.followers_count } };
}

async function readYouTube({ accountId, secrets, oauth, get, fetchImpl, now, signal }) {
  const { token, problem } = await youtubeToken({ secrets, oauth, fetchImpl, now, signal });
  if (problem) return { problem };
  const answer = await get(`${YOUTUBE_CHANNELS}?${new URLSearchParams({ part: "statistics", id: accountId })}`, { token, problemOf: youtubeProblem });
  const stats = answer.payload?.items?.[0]?.statistics || {};
  // YouTube sends 0 for a hidden count, which would read as a channel nobody follows.
  const hidden = stats.hiddenSubscriberCount === true;
  return { ...answer, counts: { followers: hidden ? null : stats.subscriberCount, total_views: stats.viewCount, hidden } };
}

/** Never throws for a network problem. `stopped` holds the networks that already refused something in this run. */
export async function refreshChannelMetrics({ store, oauth, fetchImpl = fetch, now = () => Date.now(), profileId = null, background = false, stopped = new Set(), signal, skipYoutube = false }) {
  const metrics = store.postMetrics;
  const keyOf = ({ profile_id, platform }) => `${profile_id}:${platform}`;
  // One Meta app serves every brand, so a limit hit for one of them ends the extra reads for all of them.
  let metaIsBusy = [...stopped].some((key) => {
    const split = key.lastIndexOf(":");
    return isMeta(key.slice(split + 1)) && metrics.network(key.slice(0, split), key.slice(split + 1))?.status === "rate_limited";
  });

  for (const connection of metricConnections(store, profileId)) {
    if (signal?.aborted) return;
    const { profile_id, platform } = connection;
    if (skipYoutube && platform === "youtube") continue;
    const accountId = accountIdOf(connection);
    if (!PLATFORM_ID.test(accountId) || stopped.has(keyOf(connection))) continue;
    if (connection.status && connection.status !== "connected") continue;
    if (isMeta(platform) && metaIsBusy) continue;
    const state = metrics.network(profile_id, platform);
    if (isPaused(state, { now: now(), background })) continue;
    const today = metrics.channelOn(profile_id, platform, accountId, utcDay(now()));
    const empty = today && today.followers === null && today.total_views === null;
    if (today && (background || !empty || now() - today.measured_at < RETRY_MS)) continue;

    const sameAccount = accountGuard(store, connection);
    const answer = await (isMeta(platform) ? readMeta : readYouTube)({
      accountId,
      secrets: readSecretsSafely(store, connection),
      oauth,
      fetchImpl,
      now,
      signal,
      get: (url, options) => read(url, { ...options, fetchImpl, signal, now }),
    });
    if (signal?.aborted) return;
    if (!sameAccount()) continue;

    metrics.saveChannel(profile_id, platform, accountId, answer.problem ? {} : answer.counts);
    const limited = answer.problem === "rate_limited" || answer.nearLimit;
    if (limited && isMeta(platform)) metaIsBusy = true;
    // One missed answer here should not mark an account down that just gave its post numbers.
    const missed = answer.problem === "unavailable" && ["ok", "partial"].includes(state?.status);
    if (limited || (ACCOUNT_PROBLEMS.has(answer.problem) && !missed)) {
      metrics.saveNetwork(profile_id, platform, { accountId, status: limited ? "rate_limited" : answer.problem, pausedUntil: now() + (answer.wait || PAUSE_MS) });
    } else if (answer.problem === "missing_permission" && !state) {
      metrics.saveNetwork(profile_id, platform, { accountId, status: "missing_permission" });
    } else if (!answer.problem && state && (ACCOUNT_PROBLEMS.has(state.status) || (state.status === "missing_permission" && !state.paused_until))) {
      // The account answers again, and there may be no post left to say so.
      metrics.clearNetwork(profile_id, platform);
    }
  }
}
