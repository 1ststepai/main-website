/**
 * Owner email notifications for post status. They work the same whichever AI
 * (or none) created the post, because they are derived from the post store.
 */
import { createHash } from "node:crypto";
import { approvalIsValid } from "./approval.js";

export const NOTIFICATION_PREFS = Object.freeze([
  { key: "approvals", label: "A draft is waiting for my approval" },
  { key: "published", label: "A post was published (with a link when the network gives one)" },
  { key: "problems", label: "A post did not publish, or an account needs to be reconnected" },
]);

const NETWORK_NAMES = { facebook: "Facebook", instagram: "Instagram", youtube: "YouTube", tiktok: "TikTok", linkedin: "LinkedIn", x: "X" };
const DEFAULT_QUIET_MS = 60_000;
const RETRY_AFTER_MS = 5 * 60_000;
const MAX_ATTEMPTS = 5;
const DAILY_CAP = 30;
const MAX_REMEMBERED = 500;

export function notificationPrefs(tenant) {
  return Object.fromEntries(NOTIFICATION_PREFS.map(({ key }) => [key, tenant?.notifications?.[key] !== false]));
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

function excerpt(post) {
  const text = String(post.caption || post.title || post.description || "Untitled post").replace(/\s+/g, " ").trim();
  return text.length > 120 ? `${text.slice(0, 117)}...` : text;
}

function headline(engine, post) {
  const brand = engine.store.getProfile(post.profile_id)?.name || post.profile_id;
  return `${brand} on ${networkName(post.platform)}: "${excerpt(post)}"`;
}

function approvalEvents(engine, { since, cutoff }) {
  return engine
    .listPendingApprovals()
    .items.filter((item) => item.kind === "post")
    .map((item) => ({ item, post: engine.store.getPost(item.id) }))
    .filter(({ post }) => {
      if (!post || post.sample_only || post.status === "failed") return false;
      if (engine.store.getProfile(post.profile_id)?.trust_mode === "full_auto_post") return false;
      const at = String(post.updated_at || "");
      return at >= since && at <= cutoff && !approvalIsValid(post);
    })
    .map(({ item, post }) => ({ key: `approval:${post.id}:${item.content_hash}`, lines: [headline(engine, post)] }));
}

function publishedEvents(engine, { since }) {
  return engine.store
    .listPosts()
    .filter((post) => !post.sample_only && ["published", "handed_off"].includes(post.status) && String(post.published_at || "") >= since)
    .map((post) => {
      const lines = [headline(engine, post)];
      if (post.status === "handed_off") lines.push(`Sent to ${networkName(post.platform)} as a draft. Open the ${networkName(post.platform)} app to finish it.`);
      else if (post.platform === "youtube" && post.privacy_status !== "public") lines.push("It is not public yet. Change its visibility in YouTube Studio when you are ready.");
      lines.push(post.published_url ? `View it: ${post.published_url}` : `Open ${networkName(post.platform)} to see it.`);
      return { key: `published:${post.id}`, lines };
    });
}

function problemEvents(engine, { since, baseUrl }) {
  const failed = engine.store
    .listPosts()
    .filter((post) => !post.sample_only && ["failed", "delivery_uncertain"].includes(post.status) && String(post.updated_at || "") >= since)
    .map((post) => {
      const uncertain = post.status === "delivery_uncertain";
      return {
        key: `failed:${post.id}:${post.updated_at}`,
        lines: [
          headline(engine, post),
          uncertain
            ? `We could not confirm that it went out. Check ${networkName(post.platform)} before sending it again.`
            : `Why: ${plainReason(post)}`,
          uncertain ? `Details: ${baseUrl}/owner` : `Fix it and try again: ${baseUrl}/owner`,
        ],
      };
    });
  const disconnected = engine.store
    .listConnections()
    .filter((row) => row.status && row.status !== "connected" && String(row.status_changed_at || "") >= since)
    .map((row) => {
      const held = engine.store.listPosts({ profileId: row.profile_id, status: "on_hold" }).filter((post) => post.platform === row.platform).length;
      const lines = [`${networkName(row.platform)}${row.account_label ? ` (${row.account_label})` : ""} needs to be reconnected.`];
      if (held) lines.push(`${held} scheduled post${held === 1 ? " is" : "s are"} on hold until you do.`);
      lines.push(`Reconnect: ${baseUrl}/?tab=socials`);
      return { key: `reconnect:${row.profile_id}:${row.platform}:${row.status_changed_at}`, lines };
    });
  return [...failed, ...disconnected];
}

function compose(category, events, baseUrl) {
  const count = events.length;
  const subjects = {
    approvals: count === 1 ? "A PostPath draft is waiting for your approval" : `${count} PostPath drafts are waiting for your approval`,
    published: count === 1 ? "Your post is published" : `${count} posts are published`,
    problems: count === 1 ? "Action needed: PostPath could not post" : `Action needed: ${count} PostPath problems`,
  };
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
  return { subject: subjects[category], text };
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
  const next = {
    since,
    sent: { ...state.sent },
    retry: { ...(state.retry || {}) },
    day: today,
    count: state.day === today ? Number(state.count || 0) : 0,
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
    const retry = next.retry[category] || { attempts: 0, at: 0 };
    if (now() < retry.at || next.count >= DAILY_CAP) continue;
    const message = compose(category, fresh, baseUrl);
    const digest = createHash("sha256").update(fresh.map((event) => event.key).join("|")).digest("hex").slice(0, 32);
    let result;
    try {
      result = await mailer.send({ to: email, ...message, idempotencyKey: `${tenant?.id || "owner"}:${category}:${digest}` });
    } catch (error) {
      result = { ok: false, error: error.message };
    }
    if (result?.ok === false) {
      const attempts = retry.attempts + 1;
      console.error("[postpath] notification email failed", category, `attempt ${attempts}`);
      if (attempts < MAX_ATTEMPTS) {
        next.retry[category] = { attempts, at: now() + RETRY_AFTER_MS };
        continue;
      }
    } else {
      next.count += 1;
      delivered.push({ category, ...message });
    }
    delete next.retry[category];
    markSent();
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
