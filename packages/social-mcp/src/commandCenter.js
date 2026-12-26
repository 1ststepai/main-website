/**
 * Brand Command Center: one read of a workspace, ranked into what needs attention, how each brand is
 * doing, and what is lined up. The desk page and the MCP tool use the same brief, so a person and their
 * AI always see the same facts. It reads stored connection status only and never calls a network.
 */
import { performanceBrief } from "./analytics.js";
import { awaitsApproval } from "./approval.js";
import { brandLogoPath } from "./brandLogo.js";
import { mcpError } from "./errors.js";
import { heldForPayment, networkName, plainReason } from "./notifications.js";
import { ONE_BRAND_LOGINS } from "./platforms.js";
import { contentType, hasTitle } from "./postView.js";
import { profileTrust } from "./trust.js";

const SNAPSHOT_TTL_MS = 45_000;
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const COLLISION_MS = HOUR;
const SILENT_DAYS = 7;
const MIX_DAYS = 30;
const MAX_DAYS = 30;
const MAX_ATTENTION = 10;
const MAX_UPCOMING = 25;
const EXCERPT_CHARS = 80;
const NETWORKS = ["facebook", "instagram", "youtube", "linkedin", "pinterest", "tiktok"];
const OPEN = new Set(["draft", "scheduled", "publishing", "failed", "on_hold", "delivery_uncertain"]);

export const COMMAND_CENTER_PATH = "/?tab=command-center";

/** One entry per engine. It goes away with the engine and is rebuilt after any write. */
const snapshots = new WeakMap();

function groupBy(rows, key) {
  const groups = new Map();
  for (const row of rows) {
    const id = key(row);
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(row);
  }
  return groups;
}

const time = (value) => {
  const at = Date.parse(value || "");
  return Number.isFinite(at) ? at : null;
};

function clip(text, max) {
  const flat = String(text || "").replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
}

/** Stored provider errors can quote a link or a server path. Neither belongs in a summary. */
function safeReason(post) {
  const text = plainReason(post)
    .replace(/https?:\/\/\S+/g, "a link")
    .replace(/(?:[A-Za-z]:)?(?:[\\/][\w.@~-]+){2,}/g, "a file");
  return clip(text, 160);
}

function needsApproval(post, brand) {
  // Auto-post brands send scheduled posts without a sign-off. YouTube always waits for a person.
  if (post.platform !== "youtube" && post.status === "scheduled" && brand.trust_mode === "full_auto_post") return false;
  return awaitsApproval(post);
}

export const excerptOf = (post) => clip((hasTitle(post.platform) && post.title) || post.caption || post.title || post.description || "Untitled post", EXCERPT_CHARS);

function toRow(post, brand) {
  return {
    id: post.id,
    profile_id: post.profile_id,
    platform: post.platform,
    status: post.status,
    needs_approval: needsApproval(post, brand),
    type: contentType(post),
    excerpt: excerptOf(post),
    reason: post.status === "failed" || heldForPayment(post) ? safeReason(post) : "",
    scheduled: time(post.scheduled_at),
    sent: ["published", "handed_off"].includes(post.status) ? time(post.published_at || post.updated_at) : null,
    created: time(post.created_at) || 0,
    updated: time(post.updated_at) || 0,
    quality: Number.isFinite(post.quality_score?.total) ? post.quality_score.total : null,
  };
}

function readSnapshot(engine, now) {
  const { profiles, connections, posts, accountActions } = engine.store.readWorkspace();
  const brands = new Map(
    profiles.map((profile) => {
      const trust = profileTrust(profile);
      return [
        profile.id,
        {
          id: profile.id,
          name: profile.name || profile.id,
          voice: clip(profile.voice, 280),
          trust_mode: trust.mode,
          read_only: Boolean(profile.read_only),
          logo_path: brandLogoPath(profile, connections),
        },
      ];
    }),
  );
  const rows = [];
  for (const post of posts) {
    const brand = brands.get(post.profile_id);
    if (!brand || post.sample_only) continue;
    const row = toRow(post, brand);
    // Old published posts only matter for the content mix, so they do not stay in memory.
    if (OPEN.has(row.status) || (row.sent && now - row.sent <= MIX_DAYS * DAY)) rows.push(row);
  }
  const actions = accountActions.filter((row) => row.status === "pending");
  return {
    brands,
    // Same rule as the Approval Queue, so its badge shows one number on every tab.
    queue_count: posts.filter(awaitsApproval).length + actions.length,
    has_posts: posts.some((post) => !post.sample_only),
    posts: groupBy(rows, (row) => row.profile_id),
    connections: new Map(
      connections.map((row) => [
        `${row.profile_id}:${row.platform}`,
        { status: !row.status || row.status === "connected" ? "connected" : "needs_reconnect", account: row.account_label || "" },
      ]),
    ),
    actions: groupBy(
      actions.filter((row) => brands.has(row.profile_id)),
      (row) => row.profile_id,
    ),
  };
}

function snapshotFor(engine, now) {
  const revision = engine.store.revision();
  const cached = snapshots.get(engine);
  if (cached && cached.revision === revision && now >= cached.at && now - cached.at < SNAPSHOT_TTL_MS) return cached.snapshot;
  const snapshot = readSnapshot(engine, now);
  snapshots.set(engine, { revision, at: now, snapshot });
  return snapshot;
}

function resolveBrand(brands, wanted) {
  const text = String(wanted || "").trim();
  if (!text) return null;
  if (brands.has(text)) return brands.get(text);
  const name = text.toLowerCase();
  const matches = [...brands.values()].filter((brand) => brand.name.toLowerCase() === name || brand.id === name);
  if (matches.length === 1) return matches[0];
  const names = [...brands.values()].map((brand) => brand.name).slice(0, 50).join(", ");
  throw mcpError("unknown_profile", `No brand matches "${clip(text, 64)}". Brands in this workspace: ${names || "none yet"}.`, 404);
}

const providerOf = (platform) => (platform === "youtube" || ONE_BRAND_LOGINS[platform] ? platform : "meta");
const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;
const iso = (ms) => (ms === null ? null : new Date(ms).toISOString());
const link = (label, url) => ({ type: "link", label, url });

function reviewUrl(base, postId) {
  return `${base}/owner/review/${encodeURIComponent(postId)}?return=${encodeURIComponent(COMMAND_CENTER_PATH)}`;
}

function item(kind, priority, brand, fields) {
  return { kind, priority, profile_id: brand.id, brand: brand.name, ...fields };
}

function postFields(row) {
  return { platform: row.platform, post_id: row.id, content_type: row.type.label, excerpt: row.excerpt, due_at: iso(row.scheduled) };
}

/** One entry per sign-in, since a single Meta login covers Facebook and Instagram. */
function reconnectItems({ brand, posts, connectionOf, base }) {
  const broken = NETWORKS.filter((platform) => connectionOf(platform)?.status === "needs_reconnect");
  return [...groupBy(broken, providerOf)].map(([provider, platforms]) => {
    const held = posts.filter((row) => platforms.includes(row.platform) && ["on_hold", "failed"].includes(row.status)).length;
    const label = platforms.map(networkName).join(" & ");
    return item("reconnect_needed", 1, brand, {
      platform: platforms[0],
      title: `Reconnect ${label}`,
      detail: held ? `${plural(held, "post")} waiting until you sign in again.` : "New posts cannot go out until you sign in again.",
      count: held,
      due_at: null,
      action: link("Reconnect", `${base}/reconnect/${provider}${ONE_BRAND_LOGINS[provider] ? `?brand=${encodeURIComponent(brand.id)}` : ""}`),
      next_tool: { name: "connect_socials", arguments: { profile_id: brand.id, network: provider } },
    });
  });
}

function troubleItems({ brand, posts, connectionOf, base }) {
  return posts
    .filter((row) => ["failed", "on_hold", "delivery_uncertain"].includes(row.status))
    // The reconnect entry already counts these.
    .filter((row) => row.status === "delivery_uncertain" || connectionOf(row.platform)?.status !== "needs_reconnect")
    .sort((a, b) => b.updated - a.updated)
    .map((row) => {
      const network = networkName(row.platform);
      if (row.status === "delivery_uncertain") {
        return item("delivery_uncertain", 2, brand, {
          ...postFields(row),
          title: `Check ${network}: we could not confirm this post`,
          detail: `Look for it on ${network} before sending it again, so it is not posted twice.`,
          action: link("Inspect", `${base}/owner#your-posts`),
          next_tool: { name: "list_posts", arguments: { profile_id: brand.id, status: "delivery_uncertain" } },
        });
      }
      const held = row.status === "on_hold";
      const fields = {
        ...postFields(row),
        title: held ? `${network} post is on hold` : `${network} post did not publish`,
        detail: row.reason || "It was paused while the account was disconnected.",
      };
      if (!connectionOf(row.platform)) {
        const network_id = providerOf(row.platform);
        return item("failed_post", 2, brand, {
          ...fields,
          action: link(`Connect ${network}`, `${base}/connect/start?provider=${network_id}&brand=${encodeURIComponent(brand.id)}`),
          next_tool: { name: "connect_socials", arguments: { profile_id: brand.id, network: network_id } },
        });
      }
      if (row.needs_approval) {
        return item("failed_post", 2, brand, {
          ...fields,
          action: link("Review and send", reviewUrl(base, row.id)),
          next_tool: { name: "request_approval", arguments: { post_id: row.id } },
        });
      }
      return item("failed_post", 2, brand, {
        ...fields,
        action: { type: "retry", label: "Try again", url: `${base}/owner#your-posts`, post_id: row.id },
        next_tool: { name: "publish_post", arguments: { post_id: row.id } },
      });
    });
}

function approvalItems({ brand, posts, actions, base }) {
  const drafts = posts
    .filter((row) => row.needs_approval && row.status !== "failed")
    .map((row) => ({
      sort: row.scheduled ?? Infinity,
      created: row.created,
      ...item("approval_needed", 3, brand, {
        ...postFields(row),
        title: `Approve ${networkName(row.platform)} post`,
        detail: row.scheduled ? "It goes out at this time once you approve it." : "It publishes right after you approve it.",
        action: link("Review", reviewUrl(base, row.id)),
        next_tool: { name: "request_approval", arguments: { post_id: row.id } },
      }),
    }));
  const changes = actions.map((action) => ({
    sort: Infinity,
    created: time(action.created_at) || 0,
    ...item("approval_needed", 3, brand, {
      platform: action.platform,
      title: "Approve account change",
      detail: clip(action.summary || action.kind, 160),
      due_at: null,
      action: link("Review", `${base}/owner`),
      next_tool: null,
    }),
  }));
  return [...drafts, ...changes];
}

/** Runs of posts for one brand on one network where each follows the last within an hour. */
function collisionItems({ brand, posts, now }) {
  const upcoming = posts
    .filter((row) => ["draft", "scheduled"].includes(row.status) && row.scheduled !== null && row.scheduled >= now)
    .sort((a, b) => a.scheduled - b.scheduled);
  const found = [];
  for (const [platform, rows] of groupBy(upcoming, (row) => row.platform)) {
    let run = [];
    const close = () => {
      if (run.length > 1) found.push({ platform, run });
      run = [];
    };
    for (const row of rows) {
      if (run.length && row.scheduled - run.at(-1).scheduled > COLLISION_MS) close();
      run.push(row);
    }
    close();
  }
  return found.map(({ platform, run }) => {
    const network = networkName(platform);
    return item("schedule_collision", 4, brand, {
      platform,
      post_ids: run.slice(0, 5).map((row) => row.id),
      title: `${run.length} ${network} posts within an hour`,
      detail: "Posts this close together compete for the same audience. Spread them out.",
      count: run.length,
      due_at: iso(run[0].scheduled),
      excerpt: run[0].excerpt,
      action: {
        type: "prompt",
        label: "Copy AI prompt",
        prompt: `In PostPath, ${brand.name} has ${run.length} ${network} posts scheduled within an hour of each other. Suggest better times at least 3 hours apart, ask me to confirm them, then save the new times for my approval.`,
      },
      next_tool: { name: "list_posts", arguments: { profile_id: brand.id } },
    });
  });
}

function isSilent(brand, posts, now) {
  if (brand.read_only) return false;
  const span = SILENT_DAYS * DAY;
  return !posts.some(
    (row) =>
      (row.sent !== null && now - row.sent <= span) ||
      ["publishing", "delivery_uncertain"].includes(row.status) ||
      (["draft", "scheduled", "on_hold"].includes(row.status) && row.scheduled !== null && row.scheduled >= now && row.scheduled - now <= span),
  );
}

function silentItems({ brand, posts, now }) {
  if (!isSilent(brand, posts, now)) return [];
  return [
    item("silent_brand", 5, brand, {
      platform: null,
      title: "Nothing published or scheduled",
      detail: `No posts in the last ${SILENT_DAYS} days and none in the next ${SILENT_DAYS}.`,
      due_at: null,
      action: {
        type: "prompt",
        label: "Copy AI prompt",
        prompt: `Use PostPath to draft 3 posts for ${brand.name} for the next ${SILENT_DAYS} days. Read its voice notes and connected channels first, suggest a date and time for each, and save them for my approval. Never publish without my approval.`,
      },
      next_tool: { name: "create_draft", arguments: { profile_id: brand.id } },
    }),
  ];
}

function rankAttention(contexts) {
  const collect = (find) => contexts.flatMap(find);
  return [
    ...collect(reconnectItems).sort((a, b) => b.count - a.count),
    ...collect(troubleItems),
    ...collect(approvalItems)
      .sort((a, b) => (a.sort === b.sort ? a.created - b.created : a.sort - b.sort))
      .map(({ sort, created, ...rest }) => rest),
    ...collect(collisionItems).sort((a, b) => a.due_at.localeCompare(b.due_at)),
    ...collect(silentItems),
  ];
}

function brandSummary({ brand, posts, actions, connectionOf, performance, now, offered, skip_youtube = false }) {
  const mix = groupBy(
    posts.filter((row) => row.sent !== null || row.needs_approval || row.status === "scheduled"),
    (row) => row.type.label,
  );
  const upcoming = (row) => row.scheduled !== null && row.scheduled >= now && (row.needs_approval || row.status === "scheduled" || row.status === "draft");
  const next = posts.filter(upcoming).reduce((soonest, row) => (soonest === null || row.scheduled < soonest ? row.scheduled : soonest), null);
  const scored = posts.map((row) => row.quality).filter((value) => Number.isFinite(value));
  const week = now + 7 * DAY;
  const draft_pending_count = posts.filter((row) => row.needs_approval && row.status !== "failed").length;
  return {
    profile_id: brand.id,
    name: brand.name,
    voice: brand.voice,
    trust: brand.trust_mode === "review" ? "Review" : "Auto-post",
    read_only: brand.read_only,
    channels: NETWORKS.filter((platform) => (!skip_youtube || platform !== "youtube") && (offered[platform] !== false || connectionOf(platform))).map((platform) => ({
      platform,
      status: connectionOf(platform)?.status || "not_connected",
      account: connectionOf(platform)?.account || null,
    })),
    content_mix: [...mix.values()]
      .map((rows) => ({ type: rows[0].type.id, label: rows[0].type.label, count: rows.length }))
      .sort((a, b) => b.count - a.count),
    draft_pending_count,
    account_change_count: actions.length,
    pending_count: draft_pending_count + actions.length,
    queued_count: posts.filter((row) => ["draft", "scheduled", "on_hold"].includes(row.status) || row.needs_approval).length,
    scheduled_week_count: posts.filter((row) => upcoming(row) && row.scheduled <= week).length,
    avg_quality_score: scored.length ? Math.round(scored.reduce((total, value) => total + value, 0) / scored.length) : null,
    quality_scores: scored,
    next_scheduled_at: iso(next),
    silent: isSilent(brand, posts, now),
    performance,
  };
}

function upcomingRows({ brand, posts, now }, until, base) {
  return posts
    .filter((row) => ["draft", "scheduled", "on_hold"].includes(row.status) && row.scheduled !== null && row.scheduled >= now && row.scheduled <= until)
    .map((row) => ({
      profile_id: brand.id,
      brand: brand.name,
      post_id: row.id,
      platform: row.platform,
      content_type: row.type.label,
      type: row.type.id,
      status: row.needs_approval ? "needs_approval" : row.status === "on_hold" ? "on_hold" : row.status === "scheduled" ? "scheduled" : "draft",
      scheduled_at: iso(row.scheduled),
      excerpt: row.excerpt,
      ...(row.needs_approval ? { review_url: reviewUrl(base, row.id), next_tool: { name: "request_approval", arguments: { post_id: row.id } } } : {}),
    }));
}

const bounded = (value, fallback, max) => Math.min(max, Math.max(1, Math.floor(Number(value)) || fallback));

/** The limits are the MCP bounds. The desk page passes its own, and reads its numbers from the portfolio instead. */
export function buildCommandCenterBrief(engine, { profile_id, days = 7, max_attention = MAX_ATTENTION, max_upcoming = MAX_UPCOMING, with_performance = true, skip_youtube = false } = {}) {
  const now = engine.now();
  const base = engine.baseUrl();
  const span = bounded(days, 7, MAX_DAYS);
  const snapshot = snapshotFor(engine, now);
  const only = resolveBrand(snapshot.brands, profile_id);
  const contexts = (only ? [only] : [...snapshot.brands.values()]).map((brand) => ({
    brand,
    posts: (snapshot.posts.get(brand.id) || []).filter((row) => !skip_youtube || row.platform !== "youtube"),
    actions: (snapshot.actions.get(brand.id) || []).filter((row) => !skip_youtube || row.platform !== "youtube"),
    connectionOf: (platform) => (skip_youtube && platform === "youtube" ? null : snapshot.connections.get(`${brand.id}:${platform}`) || null),
    skip_youtube,
    // Read outside the snapshot: a stats refresh is not a workspace write, so it would not clear that cache.
    performance: with_performance ? performanceBrief(engine.store.postMetrics.summary(brand.id)) : null,
    base,
    now,
    offered: { linkedin: engine.linkedinConfigured(), pinterest: engine.pinterestConfigured(), tiktok: engine.tiktokConfigured(), youtube: skip_youtube ? false : undefined },
  }));
  const attention = rankAttention(contexts);
  const upcoming = contexts
    .flatMap((context) => upcomingRows(context, now + span * DAY, base))
    .sort((a, b) => a.scheduled_at.localeCompare(b.scheduled_at));
  const brands = contexts.map(brandSummary);
  const scored = brands.flatMap((brand) => brand.quality_scores);
  return {
    generated_at: iso(now),
    days: span,
    profile_id: only?.id || null,
    brand_count: snapshot.brands.size,
    command_center_url: `${base}${COMMAND_CENTER_PATH}`,
    attention_total: attention.length,
    attention: attention.slice(0, max_attention),
    brands: brands.map(({ quality_scores, ...brand }) => brand),
    waiting_approval: brands.reduce((total, brand) => total + brand.pending_count, 0),
    scheduled_this_week: brands.reduce((total, brand) => total + brand.scheduled_week_count, 0),
    avg_quality_score: scored.length ? Math.round(scored.reduce((total, value) => total + value, 0) / scored.length) : null,
    upcoming_total: upcoming.length,
    upcoming: upcoming.slice(0, max_upcoming),
  };
}

/** What the page frame needs around the brief, from the same snapshot. */
export function commandCenterFrame(engine) {
  const snapshot = snapshotFor(engine, engine.now());
  return {
    brands: [...snapshot.brands.values()],
    queue_count: snapshot.queue_count,
    connections: [...snapshot.connections].map(([key, row]) => {
      const split = key.lastIndexOf(":");
      return { profile_id: key.slice(0, split), platform: key.slice(split + 1), status: row.status };
    }),
  };
}

/** Lands people here once setup is behind them and there is more than one brand to watch. */
export function commandCenterIsHome(engine) {
  if (!engine.commandCenterEntitled()) return false;
  const snapshot = snapshotFor(engine, engine.now());
  return snapshot.brands.size > 1 && snapshot.connections.size > 0 && snapshot.has_posts;
}

export function commandCenterUpgrade(engine) {
  const billing_url = `${engine.baseUrl()}/?tab=billing`;
  return {
    ok: false,
    entitled: false,
    code: "upgrade_required",
    message: "Brand Command Center is not on this workspace's plan. It is included with Growth and Agency, or a +$29/mo add-on on Starter.",
    billing_url,
    next_action: "Give the owner the billing link. Until then, use status, list_posts, and list_accounts for the same brands.",
  };
}
