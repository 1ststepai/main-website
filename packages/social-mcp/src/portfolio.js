/**
 * How every brand is doing on every network, for the Command Center page.
 *
 * Reads the workspace's own database and nothing else. The number of queries is fixed, however many brands there
 * are. A number no network gave stays null and carries the reason, so the page never has to show a made-up zero.
 *
 * Networks are never added together. YouTube's rules go further: numbers from channels with different owners may
 * not be combined, and new numbers may not be worked out from its counts. So YouTube has no averages, and with
 * more than one channel each channel is listed on its own.
 */
import { DAY, KEEP_MS, METRIC_NETWORKS, isMeta } from "./analytics.js";
import { excerptOf } from "./commandCenter.js";
import { networkName } from "./notifications.js";
import { postThumbnailPath } from "./postThumbnail.js";
import { contentType } from "./postView.js";

export const RANGES = { "7d": 7, "30d": 30, "90d": 90 };
const TOP_POSTS = 3;
const NOT_OFFERED = { linkedin: "Not offered by LinkedIn yet", pinterest: "Not read from Pinterest yet" };

export const parseRange = (value) => (Object.hasOwn(RANGES, value) ? value : "30d");

const PUBLISHED = `
  SELECT id, profile_id, json, json_extract(json, '$.platform') AS platform
  FROM posts
  WHERE status = 'published'
    AND json_extract(json, '$.published_at') >= :since
    AND COALESCE(json_extract(json, '$.sample_only'), 0) = 0
    AND (:brand = '' OR profile_id = :brand)
    AND NOT (
      json_extract(json, '$.platform') = 'tiktok'
      AND (
        json_extract(json, '$.tiktok_publish_mode') = 'inbox'
        OR json_extract(json, '$.publish_mode') = 'inbox'
        OR json_extract(json, '$.handoff') IN ('tiktok_inbox', 'inbox_handoff', 'draft_inbox')
        OR json_extract(json, '$.delivery_mode') IN ('tiktok_inbox', 'inbox_handoff', 'draft_inbox')
      )
    )`;
const MEASURED = "m.profile_id = p.profile_id AND m.post_id = p.id AND m.measured_at >= :keep";
/** Null when a network gave none of the four. */
const INTERACTIONS = `CASE WHEN COALESCE(m.likes, m.comments, m.shares, m.saves) IS NOT NULL
  THEN COALESCE(m.likes, 0) + COALESCE(m.comments, 0) + COALESCE(m.shares, 0) + COALESCE(m.saves, 0) END`;
const SUMMED = ["views", "likes", "comments", "shares"];

function readRows(sqlite, { since, keep, brand }) {
  const posts = sqlite
    .prepare(
      `WITH p AS (${PUBLISHED})
       SELECT p.profile_id, p.platform, COUNT(*) AS posts, COUNT(m.measured_at) AS measured, MAX(m.measured_at) AS measured_at,
         ${SUMMED.map((key) => `SUM(m.${key}) AS ${key}, COUNT(m.${key}) AS ${key}_measured`).join(", ")},
         COUNT(CASE WHEN m.measured_at IS NOT NULL AND m.format IS NOT 'image' THEN 1 END) AS not_photos,
         ROUND(AVG(CASE WHEN p.platform IN ('facebook', 'instagram') THEN ${INTERACTIONS} END), 1) AS average_interactions
       FROM p LEFT JOIN post_metrics m ON ${MEASURED}
       GROUP BY p.profile_id, p.platform`,
    )
    .all({ since, keep, brand });
  // The newest day that has a number, or the newest try when there never was one.
  const channels = sqlite
    .prepare(
      `SELECT profile_id, platform, followers, total_views, measured_at FROM (
         SELECT *, ROW_NUMBER() OVER (PARTITION BY profile_id, platform ORDER BY (followers IS NOT NULL OR total_views IS NOT NULL) DESC, day DESC) AS place
         FROM channel_metrics_daily WHERE measured_at >= :keep AND (:brand = '' OR profile_id = :brand)
       ) WHERE place = 1`,
    )
    .all({ keep, brand });
  const statuses = sqlite.prepare("SELECT profile_id, platform, status FROM post_metrics_networks").all();
  const top = sqlite
    .prepare(
      `WITH p AS (${PUBLISHED}),
       scored AS (
         SELECT p.profile_id, p.platform, p.id, p.json, m.views, m.likes, m.comments, m.shares,
           CASE WHEN p.platform = 'youtube' THEN m.views ELSE ${INTERACTIONS} END AS score
         FROM p JOIN post_metrics m ON ${MEASURED}
       )
       SELECT * FROM (SELECT *, ROW_NUMBER() OVER (PARTITION BY platform ORDER BY score DESC, id) AS place FROM scored WHERE score > 0)
       WHERE place <= ${TOP_POSTS} ORDER BY platform, place`,
    )
    .all({ since, keep, brand });
  return { posts, channels, statuses, top };
}

const permission = (platform) => `Needs ${isMeta(platform) ? "Meta" : networkName(platform)} permission`;

/** Why there is no number to show for a whole account. */
function accountReason({ platform, connection, state }) {
  if (NOT_OFFERED[platform]) return NOT_OFFERED[platform];
  if (connection === "not_connected") return "Not connected";
  if (connection === "needs_reconnect" || state === "needs_reconnect") return "Reconnect to update";
  if (state === "missing_permission") return permission(platform);
  if (state === "rate_limited") return `Waiting on ${isMeta(platform) ? "Meta" : networkName(platform)}`;
  if (state === "unavailable") return `${networkName(platform)} did not answer`;
  return "";
}

function followersNote(account, channel) {
  const reason = accountReason(account);
  if (reason) return reason;
  if (!channel) return "Not measured yet";
  return account.platform === "youtube" && channel.total_views !== null ? "Hidden on YouTube" : "Not available";
}

function postNote(account, row, key) {
  const { platform, state } = account;
  if (NOT_OFFERED[platform]) return NOT_OFFERED[platform];
  if (platform === "youtube" && key === "shares") return "Not offered by YouTube";
  if (!row.posts) return "No posts in this range";
  if (!row.measured) return accountReason(account) || "Not measured yet";
  if (key === "views" && platform === "facebook" && !row.not_photos) return "Not offered for photos";
  if (key === "views" && isMeta(platform) && state === "partial") return permission(platform);
  return accountReason(account) || "Not available";
}

/** One number and what a reader has to know about it: why it is missing, or how much of it is there. */
function figure(value, note, { measured = 0, outOf = measured, of = 0 } = {}) {
  if (value === null || value === undefined) return { value: null, note };
  // The row already says how many posts were measured. This is for a number that covers fewer than that.
  return { value, note: measured < outOf ? `${measured} of ${of} posts` : "" };
}

const NO_POSTS = { posts: 0, measured: 0, not_photos: 0 };

function networkRow({ platform, connection, state, row = NO_POSTS, channel }) {
  const account = { platform, connection, state };
  const counted = (key) => figure(row[key], postNote(account, row, key), { measured: row[`${key}_measured`], outOf: row.measured, of: row.posts });
  const trouble = accountReason(account);
  return {
    platform,
    connection,
    posts: row.posts,
    measured: row.measured,
    followers: figure(channel?.followers, followersNote(account, channel)),
    ...(platform === "youtube" ? { channel_views: channel?.total_views ?? null } : {}),
    ...Object.fromEntries(SUMMED.map((key) => [key, counted(key)])),
    ...(isMeta(platform) ? { average_interactions: figure(row.average_interactions, postNote(account, row, "interactions")) } : {}),
    notes: [trouble, !NOT_OFFERED[platform] && row.measured && row.measured < row.posts ? `${row.measured} of ${row.posts} posts measured` : ""].filter(Boolean),
  };
}

const addKnown = (values) => {
  const known = values.filter((value) => value !== null);
  return known.length ? known.reduce((total, value) => total + value, 0) : null;
};

/** One network across the brands being shown. */
function networkCard(platform, rows) {
  const posts = rows.reduce((total, row) => total + row.posts, 0);
  const measured = rows.reduce((total, row) => total + row.measured, 0);
  const linked = rows.filter((row) => row.connection !== "not_connected");
  const card = { platform, accounts: linked.length, posts, measured };
  if (NOT_OFFERED[platform]) return { ...card, notes: [NOT_OFFERED[platform]] };
  if (!rows.length) return { ...card, notes: ["Not connected"] };
  if (rows.length === 1) {
    const [{ followers, views, likes, comments, notes }] = rows;
    return { ...card, followers, views, likes, comments, notes };
  }
  const reconnect = rows.filter((row) => row.notes.includes("Reconnect to update")).length;
  const notes = [reconnect ? `${reconnect} of ${linked.length} accounts need reconnecting` : "", measured && measured < posts ? `${measured} of ${posts} posts measured` : ""].filter(Boolean);
  if (platform === "youtube") {
    return { ...card, channels: rows.map(({ profile_id, brand, followers, views }) => ({ profile_id, brand, followers, views })), notes };
  }
  /** The shared reason when every account has the same one. */
  const why = (key) => {
    const reasons = new Set(rows.map((row) => row[key].note).filter((note) => note && note !== "No posts in this range"));
    if (!posts && key !== "followers") return "No posts in this range";
    return reasons.size === 1 ? [...reasons][0] : "Not available";
  };
  const across = (key) => {
    const known = rows.filter((row) => row[key].value !== null).length;
    const value = addKnown(rows.map((row) => row[key].value));
    if (value === null) return { value, note: why(key) };
    const expected = key === "followers" ? linked.length : rows.filter((row) => row.posts).length;
    return { value, note: known < expected ? `${known} of ${expected} accounts` : rows.some((row) => row[key].value !== null && row[key].note) ? "Some posts are missing" : "" };
  };
  return { ...card, followers: across("followers"), views: across("views"), likes: across("likes"), comments: across("comments"), notes };
}

function ownImage(post) {
  const own = /\/media\/assets\/([^/?#]+)/.exec(String(post.media_url || ""))?.[1];
  const id = (Array.isArray(post.media) && post.media[0]) || (own && decodeURIComponent(own));
  return id ? `/media/assets/${encodeURIComponent(id)}` : "";
}

function topPost({ json, place, score: _score, id, ...row }) {
  const post = JSON.parse(json);
  const type = contentType(post);
  return {
    ...row,
    post_id: id,
    place,
    type: type.id,
    excerpt: excerptOf(post),
    url: /^https:\/\//i.test(post.published_url || "") ? post.published_url : "",
    thumbnail: type.id === "photo" ? ownImage(post) || postThumbnailPath(post) : "",
  };
}

/** `brands` is the brief's own list, so the page shows one set of names, connections, and order throughout. */
export function readPortfolio({ sqlite, now, brands, range = "30d", brandId = "" }) {
  const days = RANGES[parseRange(range)];
  const { posts, channels, statuses, top } = readRows(sqlite, { since: new Date(now - days * DAY).toISOString(), keep: now - KEEP_MS, brand: brandId || "" });
  const byAccount = (rows) => new Map(rows.map((row) => [`${row.profile_id}:${row.platform}`, row]));
  const [postRows, channelRows, stateRows] = [posts, channels, statuses].map(byAccount);

  const perBrand = new Map(
    brands.map((brand) => [
      brand.profile_id,
      brand.channels
        .map(({ platform, status }) => {
          const key = `${brand.profile_id}:${platform}`;
          return { profile_id: brand.profile_id, brand: brand.name, ...networkRow({ platform, connection: status, state: stateRows.get(key)?.status, row: postRows.get(key), channel: channelRows.get(key) }) };
        })
        .filter((row) => row.connection !== "not_connected" || row.posts),
    ]),
  );
  const rows = [...perBrand.values()].flat();
  const shown = new Set(brands.map((brand) => brand.profile_id));
  const others = Object.keys(NOT_OFFERED).filter((platform) => rows.some((row) => row.platform === platform));
  const measured = [...posts, ...channels].filter((row) => row.measured_at !== null && (row.posts || row.followers !== null || row.total_views !== null)).map((row) => row.measured_at);
  return {
    range: parseRange(range),
    days,
    measured_at: measured.length ? new Date(Math.max(...measured)).toISOString() : null,
    published: rows.reduce((total, row) => total + row.posts, 0),
    networks: [...METRIC_NETWORKS, ...others].map((platform) => networkCard(platform, rows.filter((row) => row.platform === platform))),
    brands: perBrand,
    top: METRIC_NETWORKS.map((platform) => ({ platform, posts: top.filter((row) => row.platform === platform && shown.has(row.profile_id)).map(topPost) })).filter((group) => group.posts.length),
  };
}
