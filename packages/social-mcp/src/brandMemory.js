/**
 * Brand Memory: what an owner's own decisions say about how a brand posts.
 *
 * It lives in its own tables because persist() rewrites the main database blob and upsertProfile rebuilds
 * the profile. Learned rows hold numbers, allowlisted values, and hashtags only. Caption text is measured
 * and dropped, so a draft can never plant an instruction that a later AI session reads back.
 * The only free text is what the owner types into their own rules.
 * Results of published posts come from analytics.js as counts, never as words from a network.
 */
import { randomBytes } from "node:crypto";
import { performanceBrief } from "./analytics.js";
import { mcpError } from "./errors.js";
import { networkName } from "./notifications.js";
import { WEEKDAYS, contentType, postedText } from "./postView.js";

export const REJECT_REASONS = Object.freeze({
  too_long: "Too long",
  wrong_tone: "Wrong tone",
  too_many_hashtags: "Too many hashtags",
  wrong_media: "Wrong photo or video",
  wrong_time: "Wrong time",
  quality_too_low: "Quality too low",
  repeat_music: "Repeat music",
  off_brand: "Off-brand",
  wrong_info: "Wrong info",
});

export const MIN_DECISIONS = 5;
export const MAX_RULES = 5;
export const RULE_MAX_CHARS = 60;
export const VOICE_MAX_CHARS = 280;
const WINDOW = 50;
const AGREEMENT = 0.8;
const MAX_SUGGESTIONS = 3;
/** About 150 tokens. What the owner wrote always fits first; observed numbers use the space that is left. */
const BRIEF_MAX_BYTES = 600;
const LONG_DRAFT_RATIO = 3;

const MEDIA = { video: "video", short: "video", photo: "image", carousel: "carousel", text: "text" };
const MEDIA_WORDS = { video: "a video", image: "a photo", carousel: "a carousel", text: "text only" };
const AVOID_WORDS = {
  too_long: "write shorter captions",
  wrong_tone: "stay closer to the voice note",
  too_many_hashtags: "use fewer hashtags",
  wrong_media: "check which photo or video fits first",
  wrong_time: "check the posting time first",
  quality_too_low: "raise the quality before sending it back",
  repeat_music: "use different music",
  off_brand: "stay closer to the brand voice",
  wrong_info: "correct the facts",
};
const HASHTAG = /(?<![\p{L}\p{N}_&])#(?=[\p{N}_]*\p{L})[\p{L}\p{N}_]{2,30}(?![\p{L}\p{N}_])/gu;
const EMOJI = /\p{Emoji_Presentation}|\p{Emoji}\uFE0F/u;

export function createBrandMemoryTables(sqlite) {
  sqlite.exec(`CREATE TABLE IF NOT EXISTS brand_memory (
    profile_id TEXT PRIMARY KEY,
    paused INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
  )`);
  sqlite.exec(`CREATE TABLE IF NOT EXISTS brand_events (
    profile_id TEXT NOT NULL,
    post_id TEXT NOT NULL,
    decision TEXT NOT NULL CHECK (decision IN ('approved', 'rejected')),
    platform TEXT NOT NULL,
    chars INTEGER NOT NULL,
    hashtags INTEGER NOT NULL,
    tags TEXT NOT NULL,
    emoji INTEGER NOT NULL,
    media TEXT,
    weekday INTEGER,
    hour INTEGER,
    reason TEXT,
    at TEXT NOT NULL,
    edited_before_approve INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (profile_id, post_id, decision)
  )`);
  addEditedColumn(sqlite);
  sqlite.exec(`CREATE TABLE IF NOT EXISTS brand_rules (
    profile_id TEXT NOT NULL,
    id TEXT NOT NULL,
    source TEXT NOT NULL CHECK (source IN ('owner', 'learned')),
    status TEXT NOT NULL CHECK (status IN ('suggested', 'active', 'dismissed')),
    kind TEXT NOT NULL,
    platform TEXT,
    value TEXT NOT NULL,
    agree INTEGER,
    total INTEGER,
    created_at TEXT NOT NULL,
    PRIMARY KEY (profile_id, id)
  )`);
}

/** Workspaces created before inline editing have the table without this column. */
function addEditedColumn(sqlite) {
  const exists = () => sqlite.prepare("PRAGMA table_info(brand_events)").all().some((column) => column.name === "edited_before_approve");
  if (exists()) return;
  try {
    sqlite.exec("ALTER TABLE brand_events ADD COLUMN edited_before_approve INTEGER NOT NULL DEFAULT 0");
  } catch (error) {
    // Another process opening the same vault may have added it first.
    if (!exists()) throw error;
  }
}

export function measurePost(post) {
  const text = postedText(post);
  const tags = (text.match(HASHTAG) || []).map((tag) => tag.toLowerCase());
  return {
    chars: [...text].length,
    hashtags: tags.length,
    tags: [...new Set(tags)].slice(0, 30),
    emoji: EMOJI.test(text),
    media: MEDIA[contentType(post).id] || null,
  };
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return Math.round(sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2);
}

/** [value, count] pairs, most common first. Ties sort by value, so the same history always gives the same answer. */
function ranked(values) {
  const counts = new Map();
  for (const value of values) counts.set(value, (counts.get(value) || 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
}

function byPlatform(events) {
  const groups = new Map();
  for (const event of events) groups.set(event.platform, [...(groups.get(event.platform) || []), event]);
  return [...groups].sort((a, b) => b[1].length - a[1].length || (a[0] < b[0] ? -1 : 1));
}

function rollup(events) {
  const media = ranked(events.map((event) => event.media).filter(Boolean))[0];
  const edited = events.filter((event) => event.edited_before_approve).length;
  const slots = ranked(events.filter((event) => event.hour != null).map((event) => `${event.weekday}-${event.hour}`));
  return {
    n: events.length,
    chars_p50: median(events.map((event) => event.chars)),
    hashtags_p50: median(events.map((event) => event.hashtags)),
    top_hashtags: ranked(events.flatMap((event) => event.tags))
      .filter(([, count]) => count > 1)
      .slice(0, 5)
      .map(([tag]) => tag),
    emoji_rate: Math.round((events.filter((event) => event.emoji).length / events.length) * 100) / 100,
    media: media?.[0] || null,
    slots: slots.slice(0, 3).map(([slot]) => {
      const [weekday, hour] = slot.split("-").map(Number);
      return { weekday, hour };
    }),
    ...(edited ? { edited_before_approve: edited } : {}),
  };
}

/** Everything the window agrees on strongly enough to offer the owner as a rule. */
function findPatterns(events) {
  const found = [];
  for (const [platform, group] of byPlatform(events)) {
    const add = (kind, value, agree, total) => {
      if (total >= MIN_DECISIONS && agree / total >= AGREEMENT) found.push({ id: `${platform}-${kind}`, platform, kind, value: String(value), agree, total });
    };
    const approved = group.filter((event) => event.decision === "approved");
    if (approved.length) {
      const chars = median(approved.map((event) => event.chars));
      const near = approved.filter((event) => Math.abs(event.chars - chars) <= Math.max(40, chars * 0.3));
      if (chars) add("chars", Math.max(10, Math.round(chars / 10) * 10), near.length, approved.length);

      const tags = median(approved.map((event) => event.hashtags));
      const usual = approved.filter((event) => Math.abs(event.hashtags - tags) <= 1);
      add("hashtags", Math.max(...usual.map((event) => event.hashtags), 0), usual.length, approved.length);

      const emoji = approved.filter((event) => event.emoji).length;
      if (emoji * 2 >= approved.length) add("emoji", "yes", emoji, approved.length);
      else add("emoji", "no", approved.length - emoji, approved.length);

      // YouTube only takes video, so that would not be a choice the owner made.
      const media = platform === "youtube" ? null : ranked(approved.map((event) => event.media).filter(Boolean))[0];
      if (media) add("media", media[0], media[1], approved.length);
    }
    const reasons = group.filter((event) => event.decision === "rejected" && event.reason).map((event) => event.reason);
    const top = ranked(reasons)[0];
    if (top) add("avoid", top[0], top[1], reasons.length);
  }
  return found;
}

/** Learned rules are always worded from this fixed list, never from a post. */
export function ruleText(rule) {
  if (rule.source === "owner") return `${rule.kind === "dont" ? "Don't" : "Do"}: ${rule.value}`;
  const count = Number(rule.value);
  const text = {
    chars: () => `keep captions near ${count} characters`,
    hashtags: () => (count ? `use ${count} hashtag${count === 1 ? "" : "s"} or fewer` : "skip hashtags"),
    emoji: () => (rule.value === "yes" ? "use an emoji" : "skip emoji"),
    media: () => `post ${MEDIA_WORDS[rule.value]}`,
    avoid: () => AVOID_WORDS[rule.value],
  }[rule.kind]();
  return `${networkName(rule.platform)}: ${text}`;
}

function briefStats(stats) {
  const { slots, ...rest } = stats;
  const full = { ...rest, top_times_utc: slots.map(({ weekday, hour }) => `${WEEKDAYS[weekday]} ${String(hour).padStart(2, "0")}:00`) };
  for (const key of ["top_hashtags", "top_times_utc"]) if (!full[key].length) delete full[key];
  if (!full.media) delete full.media;
  const { edited_before_approve: _edited, ...withoutEdits } = full;
  return [full, withoutEdits, { n: stats.n, chars_p50: stats.chars_p50, hashtags_p50: stats.hashtags_p50 }];
}

export function createBrandMemory({ sqlite, now = () => Date.now(), performanceOf = () => null }) {
  const stamp = () => new Date(now()).toISOString();

  function isPaused(profileId) {
    return Boolean(sqlite.prepare("SELECT paused FROM brand_memory WHERE profile_id = ?").get(profileId)?.paused);
  }

  function setPaused(profileId, paused) {
    sqlite
      .prepare(
        `INSERT INTO brand_memory(profile_id, paused, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(profile_id) DO UPDATE SET paused = excluded.paused, updated_at = excluded.updated_at`,
      )
      .run(profileId, paused ? 1 : 0, stamp());
  }

  function listEvents(profileId) {
    return sqlite
      .prepare("SELECT * FROM brand_events WHERE profile_id = ? ORDER BY at DESC, rowid DESC LIMIT ?")
      .all(profileId, WINDOW)
      .map((row) => ({ ...row, emoji: Boolean(row.emoji), tags: JSON.parse(row.tags) }));
  }

  function listRules(profileId, status) {
    return sqlite.prepare("SELECT * FROM brand_rules WHERE profile_id = ? AND status = ? ORDER BY source DESC, created_at, rowid").all(profileId, status);
  }

  function observed(profileId) {
    return byPlatform(listEvents(profileId).filter((event) => event.decision === "approved")).map(([platform, events]) => ({ platform, ...rollup(events) }));
  }

  /** Pinned and dismissed rules are the owner's answer, so new decisions only move open suggestions. */
  function refreshSuggestions(profileId) {
    const found = findPatterns(listEvents(profileId));
    const keep = new Set(found.map((rule) => rule.id));
    for (const rule of listRules(profileId, "suggested")) {
      if (!keep.has(rule.id)) sqlite.prepare("DELETE FROM brand_rules WHERE profile_id = ? AND id = ?").run(profileId, rule.id);
    }
    const save = sqlite.prepare(
      `INSERT INTO brand_rules(profile_id, id, source, status, kind, platform, value, agree, total, created_at)
       VALUES (?, ?, 'learned', 'suggested', ?, ?, ?, ?, ?, ?)
       ON CONFLICT(profile_id, id) DO UPDATE SET value = excluded.value, agree = excluded.agree, total = excluded.total
       WHERE status = 'suggested'`,
    );
    for (const rule of found) save.run(profileId, rule.id, rule.kind, rule.platform, rule.value, rule.agree, rule.total, stamp());
  }

  /** One row per post and decision, so approving, re-approving, and publishing one post is never counted twice. */
  function recordDecision(post, { decision, reason = null, scheduledAt = post.scheduled_at } = {}) {
    if (isPaused(post.profile_id)) return false;
    const facts = measurePost(post);
    const when = scheduledAt ? new Date(scheduledAt) : null;
    if (decision === "rejected") {
      sqlite.prepare("DELETE FROM brand_events WHERE profile_id = ? AND post_id = ? AND decision = 'approved'").run(post.profile_id, post.id);
    }
    sqlite
      .prepare(
        `INSERT OR REPLACE INTO brand_events(profile_id, post_id, decision, platform, chars, hashtags, tags, emoji, media, weekday, hour, reason, at, edited_before_approve)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        post.profile_id,
        post.id,
        decision,
        post.platform,
        facts.chars,
        facts.hashtags,
        JSON.stringify(facts.tags),
        facts.emoji ? 1 : 0,
        facts.media,
        when ? when.getUTCDay() : null,
        when ? when.getUTCHours() : null,
        decision === "rejected" && Object.hasOwn(REJECT_REASONS, String(reason)) ? reason : null,
        stamp(),
        decision === "approved" && post.edited_before_approve ? 1 : 0,
      );
    sqlite
      .prepare(
        `DELETE FROM brand_events WHERE profile_id = ?1 AND rowid NOT IN
         (SELECT rowid FROM brand_events WHERE profile_id = ?1 ORDER BY at DESC, rowid DESC LIMIT ?2)`,
      )
      .run(post.profile_id, WINDOW);
    refreshSuggestions(post.profile_id);
    return true;
  }

  /** Publishing is not a new decision. It only fills in when an approved post really went out. */
  function recordPublished(post) {
    if (isPaused(post.profile_id) || !post.published_at) return;
    const at = new Date(post.published_at);
    sqlite
      .prepare("UPDATE brand_events SET weekday = ?, hour = ? WHERE profile_id = ? AND post_id = ? AND decision = 'approved'")
      .run(at.getUTCDay(), at.getUTCHours(), post.profile_id, post.id);
    refreshSuggestions(post.profile_id);
  }

  function assertRoom(profileId) {
    if (listRules(profileId, "active").length >= MAX_RULES) {
      throw mcpError("rule_limit", `A brand can have ${MAX_RULES} rules. Remove one first.`, 409);
    }
  }

  function addOwnerRule(profileId, { kind, text }) {
    const value = String(text || "").replace(/[\p{C}\s]+/gu, " ").trim();
    if (!["do", "dont"].includes(kind)) throw mcpError("invalid_rule", "Choose Do or Don't for this rule.", 400);
    if (!value) throw mcpError("invalid_rule", "Write the rule first.", 400);
    if ([...value].length > RULE_MAX_CHARS) throw mcpError("invalid_rule", `Keep each rule to ${RULE_MAX_CHARS} characters.`, 400);
    const same = listRules(profileId, "active").some((rule) => rule.kind === kind && rule.value.toLowerCase() === value.toLowerCase());
    if (same) return;
    assertRoom(profileId);
    sqlite
      .prepare("INSERT INTO brand_rules(profile_id, id, source, status, kind, value, created_at) VALUES (?, ?, 'owner', 'active', ?, ?, ?)")
      .run(profileId, `rule_${randomBytes(8).toString("hex")}`, kind, value, stamp());
  }

  function requireRule(profileId, id, status) {
    const rule = listRules(profileId, status).find((row) => row.id === id);
    if (!rule) throw mcpError("not_found", "That rule is no longer there. Open the brand again.", 404);
    return rule;
  }

  function setStatus(profileId, id, status) {
    sqlite.prepare("UPDATE brand_rules SET status = ? WHERE profile_id = ? AND id = ?").run(status, profileId, id);
  }

  function pin(profileId, id) {
    requireRule(profileId, id, "suggested");
    assertRoom(profileId);
    setStatus(profileId, id, "active");
  }

  function dismiss(profileId, id) {
    requireRule(profileId, id, "suggested");
    setStatus(profileId, id, "dismissed");
  }

  /** A learned rule the owner takes down stays dismissed. Deleting it would offer it again on the next approval. */
  function removeRule(profileId, id) {
    const rule = requireRule(profileId, id, "active");
    if (rule.source === "learned") setStatus(profileId, id, "dismissed");
    else sqlite.prepare("DELETE FROM brand_rules WHERE profile_id = ? AND id = ?").run(profileId, id);
  }

  /** Clears everything PostPath learned. The owner's voice note and their own rules are theirs to remove. */
  function reset(profileId) {
    sqlite.prepare("DELETE FROM brand_events WHERE profile_id = ?").run(profileId);
    sqlite.prepare("DELETE FROM brand_rules WHERE profile_id = ? AND source = 'learned'").run(profileId);
  }

  function forgetBrand(profileId) {
    for (const table of ["brand_events", "brand_rules", "brand_memory"]) sqlite.prepare(`DELETE FROM ${table} WHERE profile_id = ?`).run(profileId);
  }

  /** What the owner sees on the brand card. */
  function view(profile) {
    const withText = (rule) => ({ ...rule, text: rule.source === "owner" ? rule.value : ruleText(rule) });
    return {
      voice: profile.voice || "",
      paused: isPaused(profile.id),
      rules: listRules(profile.id, "active").map(withText),
      suggestions: listRules(profile.id, "suggested")
        .sort((a, b) => b.total - a.total || b.agree - a.agree || (a.id < b.id ? -1 : 1))
        .slice(0, MAX_SUGGESTIONS)
        .map(withText),
      observed: observed(profile.id),
      performance: performanceOf(profile.id),
    };
  }

  /** What a connected AI reads. Suggestions stay out until the owner pins them. */
  function brief(profile) {
    const rules = listRules(profile.id, "active");
    const out = {
      voice: profile.voice || "",
      owner_rules: rules.filter((rule) => rule.source === "owner").map(ruleText),
      active_rules: rules.filter((rule) => rule.source === "learned").map(ruleText),
    };
    for (const { platform, ...stats } of observed(profile.id)) {
      if (stats.n < MIN_DECISIONS) continue;
      const fit = briefStats(stats)
        .map((entry) => ({ ...out.observed, [platform]: entry }))
        .find((next) => Buffer.byteLength(JSON.stringify({ ...out, observed: next })) <= BRIEF_MAX_BYTES);
      if (fit) out.observed = fit;
    }
    // Added last, so real results never push out what the owner wrote. It has its own fixed size.
    const performance = performanceBrief(performanceOf(profile.id));
    return performance ? { ...out, performance } : out;
  }

  /** Friendly notes for the assistant. They never block or change the draft. */
  function draftHints(post) {
    const facts = measurePost(post);
    const pinned = new Map(
      listRules(post.profile_id, "active")
        .filter((rule) => rule.source === "learned" && rule.platform === post.platform)
        .map((rule) => [rule.kind, rule.value]),
    );
    const usual = observed(post.profile_id).find((row) => row.platform === post.platform && row.n >= MIN_DECISIONS);
    const hints = [];
    const target = Number(pinned.get("chars") || usual?.chars_p50 || 0);
    if (target && facts.chars > target * LONG_DRAFT_RATIO) {
      hints.push(`This caption is ${facts.chars} characters. The owner ${pinned.has("chars") ? "pinned" : "usually approves"} about ${target} on ${networkName(post.platform)}. Consider a shorter one.`);
    }
    if (pinned.has("hashtags") && facts.hashtags > Number(pinned.get("hashtags"))) {
      hints.push(`This caption has ${facts.hashtags} hashtags. The owner pinned ${pinned.get("hashtags")} or fewer on ${networkName(post.platform)}.`);
    }
    if (pinned.has("media") && facts.media && facts.media !== pinned.get("media")) {
      hints.push(`The owner pinned "post ${MEDIA_WORDS[pinned.get("media")]}" for ${networkName(post.platform)}. This draft is ${MEDIA_WORDS[facts.media]}.`);
    }
    return hints;
  }

  return { isPaused, setPaused, recordDecision, recordPublished, addOwnerRule, pin, dismiss, removeRule, reset, forgetBrand, view, brief, draftHints };
}
