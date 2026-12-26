/**
 * Owner email notifications for post status. They work the same whichever AI
 * (or none) created the post, because they are derived from the post store.
 */
import { createHash } from "node:crypto";
import { approvalIsValid } from "./approval.js";
import { isTikTokInboxHandoff } from "./tiktokInbox.js";

export const NOTIFICATION_DEFAULTS = Object.freeze({
  problems: true,
  daily_recap: true,
  approvals: false,
  published: false,
});

export const NOTIFICATION_PREFS = Object.freeze([
  {
    key: "problems",
    title: "Posting problems",
    detail: "Email me when a post did not publish, or an account needs to be reconnected.",
    recommended: true,
  },
  {
    key: "daily_recap",
    title: "Daily recap",
    detail: "One summary email per day when there are drafts waiting, posts published, or problems.",
    recommended: true,
  },
  {
    key: "approvals",
    title: "Drafts waiting for approval",
    detail: "Email me right away whenever a draft is waiting for my approval.",
    recommended: false,
  },
  {
    key: "published",
    title: "Published posts",
    detail: "Email me right away whenever a post is published.",
    recommended: false,
  },
]);

export const EMAIL_ALERTS_COPY =
  "Your connected AI sees post status live. By default, PostPath only emails you if something fails and sends one daily recap on active days—turn on instant per-post emails below if you want them.";

const NETWORK_NAMES = { facebook: "Facebook", instagram: "Instagram", youtube: "YouTube", tiktok: "TikTok", linkedin: "LinkedIn", x: "X", threads: "Threads", pinterest: "Pinterest", bluesky: "Bluesky", google_business: "Google Business", reddit: "Reddit" };
const DEFAULT_QUIET_MS = 60_000;
const RETRY_AFTER_MS = 5 * 60_000;
const MAX_ATTEMPTS = 5;
const DAILY_CAP = 30;
const MAX_REMEMBERED = 500;
const DAY_MS = 24 * 60 * 60 * 1000;
const DAILY_RECAP_HOUR_UTC = 14;
const NEW_WORKSPACE_GRACE_MS = 60_000;
const SUMMARY_LIMIT = 12;

export function notificationPrefs(tenant) {
  return Object.fromEntries(
    NOTIFICATION_PREFS.map(({ key }) => {
      const value = tenant?.notifications?.[key];
      if (value === true || value === false) return [key, value];
      return [key, NOTIFICATION_DEFAULTS[key] === true];
    }),
  );
}

export function networkName(platform) {
  return NETWORK_NAMES[String(platform || "").toLowerCase()] || "your social account";
}

export function plainReason(post) {
  const network = networkName(post.platform);
  const code = String(post.error?.code || "");
  if (/reconnect|not_connected|auth_failed/.test(code)) return `${network} needs to be reconnected.`;
  if (/(?:^media_)|(?:validation_failed)/.test(code)) return `${network} could not use the image or video on this post.`;
  if (code === "publishing_off") return "Publishing was still turned off for this brand.";
  if (code === "approval_required") return "The post changed after it was approved, so it needs a new approval.";
  if (code === "plan_past_due") return "Your subscription payment is past due.";
  return String(post.error?.message || "The network did not accept the post.");
}

export function heldForPayment(post) {
  return post.status === "on_hold" && post.error?.code === "plan_past_due";
}

function didNotGoOut(post) {
  return !post.sample_only && (["failed", "delivery_uncertain"].includes(post.status) || heldForPayment(post));
}

function excerpt(post) {
  const text = String(post.caption || post.title || post.description || "Untitled post").replace(/\s+/g, " ").trim();
  return text.length > 120 ? `${text.slice(0, 117)}...` : text;
}

function brandName(engine, profileId) {
  return engine.store.getProfile(profileId)?.name || profileId || "Brand";
}

function headline(engine, post) {
  return `${brandName(engine, post.profile_id)} on ${networkName(post.platform)}: "${excerpt(post)}"`;
}

function liveUrl(post) {
  return /^https:\/\//i.test(post?.published_url || "") ? post.published_url : null;
}

function pendingDrafts(engine) {
  return engine
    .listPendingApprovals()
    .items.filter((item) => item.kind === "post")
    .map((item) => ({ item, post: engine.store.getPost(item.id) }))
    .filter(({ post }) => {
      if (!post || post.sample_only || post.status === "failed") return false;
      if (engine.store.getProfile(post.profile_id)?.trust_mode === "full_auto_post") return false;
      return !approvalIsValid(post);
    });
}

function publishedSince(engine, sinceIso) {
  return engine.store
    .listPosts()
    .filter((post) => !post.sample_only && ["published", "handed_off"].includes(post.status) && !isTikTokInboxHandoff(post) && String(post.published_at || "") >= sinceIso);
}

function failedPosts(engine) {
  return engine.store.listPosts().filter(didNotGoOut);
}

function disconnectedAccounts(engine) {
  return engine.store.listConnections().filter((row) => row.status && row.status !== "connected");
}

function activityHasSignal(summary) {
  return (
    summary.recent_activity.pending_approvals.count > 0 ||
    summary.recent_activity.published_last_24h.count > 0 ||
    summary.alerts.failed_posts.length > 0 ||
    summary.alerts.disconnected_accounts.length > 0
  );
}

/**
 * Concise live workspace summary for connected AIs and the daily recap. The recap sets `problemsSince`, so a problem
 * it already reported is not repeated every day until someone fixes it.
 * Never includes server filesystem paths.
 */
export function workspaceActivitySummary(engine, { now = () => Date.now(), problemsSince = "" } = {}) {
  const since = new Date(now() - DAY_MS).toISOString();
  const pending = pendingDrafts(engine).map(({ post }) => ({
    id: post.id,
    brand: brandName(engine, post.profile_id),
    platform: post.platform,
    excerpt: excerpt(post),
  }));
  const published = publishedSince(engine, since).map((post) => ({
    id: post.id,
    brand: brandName(engine, post.profile_id),
    platform: post.platform,
    excerpt: excerpt(post),
    published_url: liveUrl(post),
  }));
  const failed = failedPosts(engine).filter((post) => String(post.updated_at || "") >= problemsSince).map((post) => ({
    id: post.id,
    brand: brandName(engine, post.profile_id),
    platform: post.platform,
    excerpt: excerpt(post),
    reason: post.status === "delivery_uncertain" ? `Could not confirm that it went out on ${networkName(post.platform)}.` : plainReason(post),
  }));
  const disconnected = disconnectedAccounts(engine).filter((row) => String(row.status_changed_at || "") >= problemsSince).map((row) => ({
    profile_id: row.profile_id,
    brand: brandName(engine, row.profile_id),
    platform: row.platform,
    account_label: row.account_label || null,
  }));
  const cadence = typeof engine.cadenceStatus === "function" ? engine.cadenceStatus({ now: now() }).behind : [];
  return {
    recent_activity: {
      pending_approvals: { count: pending.length, items: pending.slice(0, SUMMARY_LIMIT) },
      published_last_24h: { count: published.length, items: published.slice(0, SUMMARY_LIMIT) },
    },
    alerts: {
      failed_posts: failed.slice(0, SUMMARY_LIMIT),
      disconnected_accounts: disconnected.slice(0, SUMMARY_LIMIT),
      cadence_gaps: cadence.slice(0, SUMMARY_LIMIT).map((row) => ({
        brand: row.brand,
        platform: row.platform,
        status: row.status,
        suggestion: row.suggestion,
      })),
    },
  };
}

function approvalEvents(engine, { since, cutoff }) {
  return pendingDrafts(engine)
    .filter(({ item, post }) => {
      const at = String(post.updated_at || "");
      // The owner just wrote this version, so there is nothing to tell them.
      return at >= since && at <= cutoff && post.owner_saved_hash !== item.content_hash;
    })
    .map(({ item, post }) => ({ key: `approval:${post.id}:${item.content_hash}`, brand: brandName(engine, post.profile_id), lines: [headline(engine, post)] }));
}

function publishedEvents(engine, { since }) {
  return publishedSince(engine, since).map((post) => {
    const lines = [headline(engine, post)];
    if (post.status === "handed_off") lines.push(`Sent to ${networkName(post.platform)} as a draft. Open the ${networkName(post.platform)} app to finish it.`);
    else if (post.platform === "youtube" && post.privacy_status !== "public") lines.push("It is not public yet. Change its visibility in YouTube Studio when you are ready.");
    lines.push(post.published_url ? `View it: ${post.published_url}` : `Open ${networkName(post.platform)} to see it.`);
    return { key: `published:${post.id}`, brand: brandName(engine, post.profile_id), lines };
  });
}

function problemEvents(engine, { since, baseUrl }) {
  const failed = engine.store
    .listPosts()
    .filter((post) => didNotGoOut(post) && String(post.updated_at || "") >= since)
    .map((post) => {
      const uncertain = post.status === "delivery_uncertain";
      return {
        key: `failed:${post.id}:${post.updated_at}`,
        brand: brandName(engine, post.profile_id),
        lines: [
          headline(engine, post),
          uncertain
            ? `We could not confirm that it went out. Check ${networkName(post.platform)} before sending it again.`
            : `Why: ${plainReason(post)}`,
          heldForPayment(post) ? `Update your payment: ${baseUrl}/?tab=billing` : uncertain ? `Details: ${baseUrl}/owner` : `Fix it and try again: ${baseUrl}/owner`,
        ],
      };
    });
  const disconnected = engine.store
    .listConnections()
    .filter((row) => row.status && row.status !== "connected" && String(row.status_changed_at || "") >= since)
    .map((row) => {
      const held = engine.store.listPosts({ profileId: row.profile_id, status: "on_hold" }).filter((post) => post.platform === row.platform && !heldForPayment(post)).length;
      const lines = [`${networkName(row.platform)}${row.account_label ? ` (${row.account_label})` : ""} needs to be reconnected.`];
      if (held) lines.push(`${held} scheduled post${held === 1 ? " is" : "s are"} on hold until you do.`);
      lines.push(`Reconnect: ${baseUrl}/?tab=accounts`);
      return { key: `reconnect:${row.profile_id}:${row.platform}:${row.status_changed_at}`, brand: brandName(engine, row.profile_id), network: networkName(row.platform), lines };
    });
  const expiring = (engine.publicStatus?.().connections || [])
    .filter((row) => row.token_expiring && (!row.status || row.status === "connected"))
    .map((row) => {
      const lines = [
        row.expiry_warning || `${networkName(row.platform)} login expires soon. Reconnect so scheduled posts keep going out.`,
        `Reconnect: ${baseUrl}/?tab=accounts`,
      ];
      return { key: `expiring:${row.profile_id}:${row.platform}:${row.token_expires_at}`, brand: brandName(engine, row.profile_id), network: networkName(row.platform), lines };
    });
  return [...failed, ...disconnected, ...expiring];
}

function queueCta(baseUrl) {
  return { label: "Review in Approval Queue", url: `${baseUrl}/owner` };
}

/** The Command Center is a paid feature, so other plans are not sent to its upgrade offer. */
function homeCta(engine, baseUrl) {
  if (engine.commandCenterEntitled()) return { label: "Open Command Center", url: `${baseUrl}/?tab=command-center` };
  return { label: "Open PostPath", url: `${baseUrl}/owner` };
}

/** A brand name is free text, so it is kept to one short line before it goes into a subject. */
function subjectName(name) {
  const line = String(name).replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim();
  return line.length > 40 ? `${line.slice(0, 39).trimEnd()}…` : line;
}

function subjectFor(category, events) {
  const count = events.length;
  const brands = [...new Set(events.map((event) => event.brand))];
  const [{ network }] = events;
  const what = {
    approvals: count === 1 ? "a post needs your approval" : `${count} posts need your approval`,
    published: count === 1 ? "your post is live" : `${count} posts are live`,
    problems: count > 1 ? `${count} posting problems need you` : network ? `reconnect ${network} to keep posting` : "a post did not go out",
  }[category];
  return `${brands.length === 1 ? subjectName(brands[0]) : `${brands.length} brands`}: ${what}`;
}

function compose(category, events, baseUrl, engine) {
  const intro = {
    approvals: ["Nothing goes live until you approve it.", `Review and approve: ${baseUrl}/owner`, ""],
    published: [],
    problems: [],
  };
  const text = [
    ...intro[category],
    ...events.flatMap((event) => [...event.lines, ""]),
    "PostPath by 1stStep.ai",
    `Choose which emails you get: ${baseUrl}/?tab=settings`,
  ].join("\n");
  return { subject: subjectFor(category, events), text, cta: category === "approvals" ? queueCta(baseUrl) : homeCta(engine, baseUrl) };
}

function recapLines(summary, baseUrl) {
  const pending = summary.recent_activity.pending_approvals;
  const published = summary.recent_activity.published_last_24h;
  const failed = summary.alerts.failed_posts;
  const disconnected = summary.alerts.disconnected_accounts;
  const cadence = summary.alerts.cadence_gaps || [];
  const lines = [];
  if (pending.count) {
    lines.push(pending.count === 1 ? "1 draft is waiting for your approval." : `${pending.count} drafts are waiting for your approval.`);
    for (const item of pending.items) lines.push(`- ${item.brand} on ${networkName(item.platform)}: "${item.excerpt}"`);
    lines.push(`Review and approve: ${baseUrl}/owner`, "");
  }
  if (published.count) {
    lines.push(published.count === 1 ? "1 post went out in the last 24 hours." : `${published.count} posts went out in the last 24 hours.`);
    for (const item of published.items) {
      lines.push(`- ${item.brand} on ${networkName(item.platform)}: "${item.excerpt}"`);
      if (item.published_url) lines.push(`  View it: ${item.published_url}`);
    }
    lines.push("");
  }
  if (failed.length || disconnected.length || cadence.length) {
    lines.push("Needs attention:");
    for (const item of failed) lines.push(`- ${item.brand} on ${networkName(item.platform)}: "${item.excerpt}". ${item.reason}`);
    for (const item of disconnected) {
      lines.push(`- ${networkName(item.platform)}${item.account_label ? ` (${item.account_label})` : ""} for ${item.brand} needs to be reconnected.`);
    }
    for (const item of cadence) lines.push(`- ${item.suggestion}`);
    lines.push(`Open PostPath: ${baseUrl}/owner`, "");
  }
  lines.push("PostPath by 1stStep.ai", `Choose which emails you get: ${baseUrl}/?tab=settings`);
  return lines;
}

function composeDailyRecap(summary, baseUrl, engine) {
  const pending = summary.recent_activity.pending_approvals.count;
  const published = summary.recent_activity.published_last_24h.count;
  const problems = summary.alerts.failed_posts.length + summary.alerts.disconnected_accounts.length;
  const bits = [];
  if (pending) bits.push(pending === 1 ? "1 draft waiting" : `${pending} drafts waiting`);
  if (published) bits.push(published === 1 ? "1 post published" : `${published} posts published`);
  if (problems) bits.push(problems === 1 ? "1 problem" : `${problems} problems`);
  return {
    subject: bits.length ? `PostPath daily recap: ${bits.join(", ")}` : "PostPath daily recap",
    text: recapLines(summary, baseUrl).join("\n"),
    cta: pending ? queueCta(baseUrl) : homeCta(engine, baseUrl),
  };
}

function recapDue({ nowMs, startedAt, lastAt }) {
  if (nowMs - startedAt < NEW_WORKSPACE_GRACE_MS) return false;
  if (new Date(nowMs).getUTCHours() < DAILY_RECAP_HOUR_UTC) return false;
  if (lastAt && nowMs - lastAt < DAY_MS) return false;
  return true;
}

async function deliver({ mailer, email, tenant, category, message, idempotencyKey, next, now, delivered }) {
  const retry = next.retry[category] || { attempts: 0, at: 0 };
  if (now() < retry.at || next.count >= DAILY_CAP) return false;
  let result;
  try {
    result = await mailer.send({ to: email, ...message, idempotencyKey });
  } catch (error) {
    result = { ok: false, error: error.message };
  }
  if (result?.ok === false) {
    const attempts = retry.attempts + 1;
    console.error("[postpath] notification email failed", category, `attempt ${attempts}`);
    if (attempts < MAX_ATTEMPTS) {
      next.retry[category] = { attempts, at: now() + RETRY_AFTER_MS };
      return false;
    }
  } else {
    next.count += 1;
    delivered.push({ category, ...message });
  }
  delete next.retry[category];
  return true;
}

/**
 * Send any new status emails for one workspace. Safe to call on every due-loop tick:
 * each event is emailed once, and history from before `baselineAt` is never sent.
 */
export async function sendPostNotifications({
  engine,
  tenant,
  email,
  mailer,
  baseUrl,
  baselineAt,
  now = () => Date.now(),
  quietMs = DEFAULT_QUIET_MS,
}) {
  if (!email) return [];
  const state = engine.store.getNotifyState();
  const since = state.since || new Date(baselineAt).toISOString();
  const today = new Date(now()).toISOString().slice(0, 10);
  const startedAt = state.started_at || new Date(now()).toISOString();
  const next = {
    since,
    started_at: startedAt,
    sent: { ...state.sent },
    retry: { ...(state.retry || {}) },
    day: today,
    count: state.day === today ? Number(state.count || 0) : 0,
    last_daily_recap_at: state.last_daily_recap_at || null,
  };
  const prefs = notificationPrefs(tenant);
  const context = { since, cutoff: new Date(now() - quietMs).toISOString(), baseUrl };
  const collectors = { approvals: approvalEvents, published: publishedEvents, problems: problemEvents };
  const delivered = [];

  for (const [category, collect] of Object.entries(collectors)) {
    const fresh = collect(engine, context).filter((event) => !next.sent[event.key]);
    if (!fresh.length) continue;
    const markSent = () => fresh.forEach((event) => { next.sent[event.key] = new Date(now()).toISOString(); });
    // Turned-off categories are still marked, so switching one on later does not replay old events.
    if (!prefs[category]) {
      markSent();
      continue;
    }
    const digest = createHash("sha256").update(fresh.map((event) => event.key).join("|")).digest("hex").slice(0, 32);
    const sent = await deliver({
      mailer,
      email,
      tenant,
      category,
      message: compose(category, fresh, baseUrl, engine),
      idempotencyKey: `${tenant?.id || "owner"}:${category}:${digest}`,
      next,
      now,
      delivered,
    });
    if (sent) markSent();
  }

  if (prefs.daily_recap) {
    const nowMs = now();
    const lastAt = next.last_daily_recap_at ? Date.parse(next.last_daily_recap_at) : 0;
    if (recapDue({ nowMs, startedAt: Date.parse(startedAt), lastAt })) {
      const summary = workspaceActivitySummary(engine, { now, problemsSince: next.last_daily_recap_at || new Date(nowMs - DAY_MS).toISOString() });
      if (activityHasSignal(summary)) {
        const utcDay = new Date(nowMs).toISOString().slice(0, 10);
        const sent = await deliver({
          mailer,
          email,
          tenant,
          category: "daily_recap",
          message: composeDailyRecap(summary, baseUrl, engine),
          idempotencyKey: `${tenant?.id || "owner"}:daily_recap:${utcDay}`,
          next,
          now,
          delivered,
        });
        if (sent) next.last_daily_recap_at = new Date(nowMs).toISOString();
      }
    }
  }

  const remembered = Object.entries(next.sent);
  if (remembered.length > MAX_REMEMBERED) {
    // `since` advances past forgotten entries so they cannot be sent twice.
    remembered.sort((a, b) => a[1].localeCompare(b[1]));
    const dropped = remembered.splice(0, remembered.length - MAX_REMEMBERED);
    next.since = dropped[dropped.length - 1][1];
    next.sent = Object.fromEntries(remembered);
  }
  if (JSON.stringify(next) !== JSON.stringify(state)) engine.store.saveNotifyState(next);
  return delivered;
}
