/**
 * Live tag, keyword, and mention ranking for the web composer.
 * Uses only the draft text, Brand Memory, and this brand's own posts. No extra API keys.
 */

const STOP = new Set(
  `a an the and or but if then so to of in on for with at by from as is are was were be been being it its this that these those i you we they he she my our your their me us them not no yes just about into over after before than too very can will would should could do does did done have has had having more most other some such only own same also up out off again further once here there when where why how all any both each few many much new now old see way who what which while during without within per via using use used make made get got go going come came like one two three first next last today tomorrow yesterday post posts caption draft`.split(
    /\s+/,
  ),
);

const HASHTAG = /#([\p{L}\p{N}_]{2,30})/gu;
const MENTION = /@([A-Za-z0-9._]{2,30})/g;

export function suggestionBadge(score) {
  if (score >= 80) return "Top match";
  if (score >= 60) return "Strong";
  return "Relevant";
}

function clamp(score) {
  return Math.max(0, Math.min(100, Math.round(score)));
}

function fold(value) {
  return String(value || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

function tokenize(text) {
  return fold(text)
    .replace(HASHTAG, " ")
    .replace(MENTION, " ")
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length >= 3 && !STOP.has(word) && !/^\d+$/.test(word));
}

function ngrams(words) {
  const counts = new Map();
  const add = (term) => counts.set(term, (counts.get(term) || 0) + 1);
  for (const word of words) add(word);
  for (let i = 0; i < words.length - 1; i += 1) add(`${words[i]} ${words[i + 1]}`);
  return counts;
}

function hashtagOf(term) {
  const clean = fold(term).replace(/[^a-z0-9]+/g, "");
  return clean.length >= 2 && clean.length <= 30 ? `#${clean}` : "";
}

function handleOf(label) {
  const text = String(label || "").trim();
  const match = text.match(/@?([A-Za-z0-9._]{2,30})/);
  return match ? `@${match[1].replace(/^@/, "")}` : "";
}

function postText(post) {
  return [post?.title, post?.caption, post?.description, ...(post?.tags || [])].filter(Boolean).join(" ");
}

function collectBrandSignals({ brand = {}, memory = {}, posts = [], connections = [] } = {}) {
  const hashtags = new Map();
  const keywords = new Map();
  const mentions = new Map();
  const bump = (map, key, amount) => {
    if (!key) return;
    map.set(key, (map.get(key) || 0) + amount);
  };

  const voiceWords = tokenize(`${brand.name || ""} ${brand.voice || ""} ${memory.voice || ""}`);
  for (const word of voiceWords) bump(keywords, word, 8);

  for (const rule of memory.rules || []) {
    for (const word of tokenize(rule.text || rule.value || "")) bump(keywords, word, 6);
  }

  for (const row of memory.observed || []) {
    for (const tag of row.top_hashtags || []) bump(hashtags, hashtagOf(tag.replace(/^#/, "")), 18);
  }

  const winners = new Set(
    (memory.performance?.winners || memory.performance?.top || [])
      .map((row) => row.post_id || row.id)
      .filter(Boolean),
  );

  for (const post of posts) {
    const text = postText(post);
    const approved = ["approved", "scheduled", "published"].includes(post.status) || post.approval;
    const weight = winners.has(post.id) ? 16 : approved ? 10 : 4;
    for (const tag of text.match(HASHTAG) || []) bump(hashtags, `#${fold(tag.slice(1))}`, weight);
    for (const handle of text.match(MENTION) || []) bump(mentions, handleOf(handle), weight);
    for (const tag of post.tags || []) bump(hashtags, hashtagOf(tag), weight);
    for (const word of tokenize(text)) bump(keywords, word, approved ? 5 : 2);
  }

  for (const row of connections) {
    const handle = handleOf(row.account_label) || handleOf(row.handle);
    if (handle) bump(mentions, handle, 22);
    for (const word of tokenize(row.account_label || "")) bump(keywords, word, 4);
  }

  if (brand.name) {
    const brandHandle = handleOf(`@${fold(brand.name).replace(/[^a-z0-9._]+/g, "")}`);
    if (brandHandle.length > 2) bump(mentions, brandHandle, 12);
  }

  return { hashtags, keywords, mentions };
}

function overlapScore(term, draftCounts, draftText) {
  const folded = fold(term).replace(/^[#@]/, "");
  const parts = folded.split(/[^a-z0-9]+/).filter(Boolean);
  let score = 0;
  if (draftText.includes(folded) || parts.every((part) => draftCounts.has(part))) score += 34;
  for (const part of parts) {
    if (draftCounts.has(part)) score += 6 + Math.min(8, (draftCounts.get(part) || 0) * 3);
  }
  if (parts.length > 1 && parts.every((part) => draftText.includes(part))) score += 12;
  if (parts.length === 1 && (parts[0] || "").length <= 3) score -= 8;
  return score;
}

function rankGroup(entries, { draftCounts, draftText, applied, dismissed, limit, kind }) {
  const seen = new Set();
  const rows = [];
  for (const [raw, brandScore] of entries) {
    const value = kind === "keyword" ? fold(raw) : raw;
    const key = fold(value);
    if (!value || seen.has(key) || dismissed.has(key) || applied.has(key)) continue;
    seen.add(key);
    const textScore = overlapScore(value, draftCounts, draftText);
    const score = clamp((draftText.trim() ? 16 : 28) + textScore + Math.min(40, brandScore));
    if (draftText.trim() && textScore < 8 && brandScore < 16) continue;
    rows.push({
      value,
      score,
      badge: suggestionBadge(score),
      kind,
    });
  }
  rows.sort((a, b) => b.score - a.score || (a.value < b.value ? -1 : 1));
  return rows.slice(0, limit);
}

function appliedSet({ text = "", tags = [], mentions = [] } = {}) {
  const applied = new Set();
  for (const tag of String(text).match(HASHTAG) || []) applied.add(fold(tag));
  for (const handle of String(text).match(MENTION) || []) applied.add(fold(handle));
  for (const tag of tags) applied.add(fold(hashtagOf(tag) || tag));
  for (const handle of mentions) applied.add(fold(handleOf(handle) || handle));
  return applied;
}

/** Rank hashtags, keywords, and mentions for the text currently in the composer. */
export function rankComposerSuggestions({
  text = "",
  title = "",
  description = "",
  tags = [],
  platform = "facebook",
  brand = {},
  memory = {},
  posts = [],
  connections = [],
  dismissed = [],
} = {}) {
  const draft = [title, text, description].filter(Boolean).join(" ");
  const draftCounts = ngrams(tokenize(draft));
  const draftText = fold(draft);
  const signals = collectBrandSignals({ brand, memory, posts, connections });
  const applied = appliedSet({ text: draft, tags });
  const hidden = new Set((dismissed || []).map((item) => fold(item)));

  for (const [term, count] of draftCounts) {
    const tag = hashtagOf(term);
    if (tag) signals.hashtags.set(tag, (signals.hashtags.get(tag) || 0) + 14 + count * 4);
    signals.keywords.set(term, (signals.keywords.get(term) || 0) + 16 + count * 5);
  }

  const keywords = rankGroup(signals.keywords, {
    draftCounts,
    draftText,
    applied,
    dismissed: hidden,
    limit: 6,
    kind: "keyword",
  });
  const hashtags = rankGroup(signals.hashtags, {
    draftCounts,
    draftText,
    applied,
    dismissed: hidden,
    limit: 6,
    kind: "hashtag",
  });
  const mentions = rankGroup(signals.mentions, {
    draftCounts,
    draftText,
    applied,
    dismissed: hidden,
    limit: 6,
    kind: "mention",
  });

  return {
    platform,
    hashtags,
    keywords,
    mentions,
    extracted: [...draftCounts.entries()]
      .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
      .slice(0, 8)
      .map(([term]) => term),
  };
}

export function normalizeHashtag(value) {
  return hashtagOf(String(value || "").replace(/^#/, ""));
}

export function normalizeMention(value) {
  return handleOf(value);
}

export function insertAtCursor(text, insert, start = text.length, end = start) {
  const source = String(text || "");
  const piece = String(insert || "").trim();
  if (!piece) return source;
  const from = Math.max(0, Math.min(source.length, Number(start) || 0));
  const to = Math.max(from, Math.min(source.length, Number(end) || from));
  const before = source.slice(0, from);
  const after = source.slice(to);
  const padBefore = before && !/\s$/.test(before) ? " " : "";
  const padAfter = after && !/^\s/.test(after) ? " " : "";
  return `${before}${padBefore}${piece}${padAfter}${after}`.replace(/\s+/g, " ").trimEnd();
}

export function acceptSuggestion({ caption = "", tags = [], platform = "facebook", suggestion } = {}) {
  const value = String(suggestion?.value || "").trim();
  const kind = suggestion?.kind || "";
  const nextTags = [...tags];
  let nextCaption = String(caption || "");
  if (!value) return { caption: nextCaption, tags: nextTags, applied: "" };
  if (kind === "hashtag") {
    const tag = normalizeHashtag(value);
    if (platform === "youtube") {
      const bare = tag.replace(/^#/, "");
      if (bare && !nextTags.includes(bare)) nextTags.push(bare);
    } else if (tag && !new RegExp(`(?:^|\\s)${tag}\\b`, "i").test(nextCaption)) {
      nextCaption = `${nextCaption.trim()} ${tag}`.trim();
    }
    return { caption: nextCaption, tags: nextTags, applied: tag };
  }
  if (kind === "keyword") {
    if (platform === "youtube") {
      const bare = value.replace(/^#/, "");
      if (bare && !nextTags.includes(bare)) nextTags.push(bare);
    } else if (!new RegExp(`(?:^|\\s)${value}\\b`, "i").test(nextCaption)) {
      nextCaption = `${nextCaption.trim()} ${value}`.trim();
    }
    return { caption: nextCaption, tags: nextTags, applied: value };
  }
  if (kind === "mention") {
    const handle = normalizeMention(value);
    if (handle && !new RegExp(`(?:^|\\s)${handle}\\b`, "i").test(nextCaption)) {
      nextCaption = `${nextCaption.trim()} ${handle}`.trim();
    }
    return { caption: nextCaption, tags: nextTags, applied: handle };
  }
  return { caption: nextCaption, tags: nextTags, applied: value };
}

export function dismissSuggestion(dismissed, value) {
  const next = [...(dismissed || [])];
  const key = String(value || "").trim();
  if (key && !next.includes(key)) next.push(key);
  return next;
}
