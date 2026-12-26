/**
 * Per-tenant Evergreen Vault. Rows stay in SQLite, scoped by tenant_id + profile_id + platform.
 */
import { socialId } from "./ids.js";

export const DEFAULT_EVERGREEN_COOLDOWN_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

export function createEvergreenTables(sqlite) {
  sqlite.exec(`CREATE TABLE IF NOT EXISTS evergreen_items (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    profile_id TEXT NOT NULL,
    platform TEXT NOT NULL,
    post_id TEXT,
    caption TEXT,
    title TEXT,
    description TEXT,
    tags_json TEXT NOT NULL DEFAULT '[]',
    media_json TEXT NOT NULL DEFAULT '[]',
    media_url TEXT,
    media_path TEXT,
    media_content_type TEXT,
    evergreen_hooks TEXT NOT NULL DEFAULT '[]',
    evergreen_cooldown_days INTEGER NOT NULL DEFAULT 30,
    last_recycled_at TEXT,
    recycle_count INTEGER NOT NULL DEFAULT 0,
    hook_index INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`);
  sqlite.exec(`CREATE INDEX IF NOT EXISTS evergreen_scope ON evergreen_items(tenant_id, profile_id, platform, active)`);
}

function parseJson(value, fallback) {
  try {
    const parsed = JSON.parse(value || "");
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

function existingEvergreen(input, { get, findByPost }) {
  if (input.id) return get(input.id);
  if (input.post_id) return findByPost(input.post_id);
  return null;
}

function rowToItem(row) {
  if (!row) return null;
  return {
    id: row.id,
    tenant_id: row.tenant_id,
    profile_id: row.profile_id,
    platform: row.platform,
    post_id: row.post_id || null,
    caption: row.caption || "",
    title: row.title || "",
    description: row.description || "",
    tags: parseJson(row.tags_json, []),
    media: parseJson(row.media_json, []),
    media_url: row.media_url || null,
    media_path: row.media_path || null,
    media_content_type: row.media_content_type || null,
    evergreen_hooks: parseJson(row.evergreen_hooks, []),
    evergreen_cooldown_days: Number(row.evergreen_cooldown_days) || DEFAULT_EVERGREEN_COOLDOWN_DAYS,
    last_recycled_at: row.last_recycled_at || null,
    recycle_count: Number(row.recycle_count) || 0,
    hook_index: Number(row.hook_index) || 0,
    active: Boolean(row.active),
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export function evergreenEligible(item, now = Date.now()) {
  if (!item?.active) return false;
  if (!item.last_recycled_at) return true;
  const last = Date.parse(item.last_recycled_at);
  if (!Number.isFinite(last)) return true;
  const days = Number(item.evergreen_cooldown_days) || DEFAULT_EVERGREEN_COOLDOWN_DAYS;
  return now - last >= days * DAY_MS;
}

export function createEvergreenStore({ sqlite, tenantId = "owner", now = () => Date.now() }) {
  createEvergreenTables(sqlite);

  function stamp() {
    return new Date(now()).toISOString();
  }

  function get(id) {
    return rowToItem(sqlite.prepare("SELECT * FROM evergreen_items WHERE id = ? AND tenant_id = ?").get(String(id || ""), tenantId));
  }

  function findByPost(postId) {
    return rowToItem(
      sqlite.prepare("SELECT * FROM evergreen_items WHERE tenant_id = ? AND post_id = ? AND active = 1").get(tenantId, String(postId || "")),
    );
  }

  function list({ profileId = "", platform = "", activeOnly = true } = {}) {
    const rows = sqlite
      .prepare(
        `SELECT * FROM evergreen_items
         WHERE tenant_id = ?
           AND (? = '' OR profile_id = ?)
           AND (? = '' OR platform = ?)
           AND (? = 0 OR active = 1)
         ORDER BY COALESCE(last_recycled_at, created_at) ASC, created_at ASC`,
      )
      .all(tenantId, profileId, profileId, platform, platform, activeOnly ? 1 : 0);
    return rows.map(rowToItem);
  }

  function save(input) {
    const existing = existingEvergreen(input, { get, findByPost });
    const at = stamp();
    const hooks = Array.isArray(input.evergreen_hooks)
      ? input.evergreen_hooks.map((hook) => String(hook || "").trim()).filter(Boolean).slice(0, 3)
      : existing?.evergreen_hooks || [];
    const cooldown = Math.max(1, Math.min(365, Number(input.evergreen_cooldown_days ?? existing?.evergreen_cooldown_days ?? DEFAULT_EVERGREEN_COOLDOWN_DAYS) || DEFAULT_EVERGREEN_COOLDOWN_DAYS));
    const item = {
      id: existing?.id || socialId("evg"),
      tenant_id: tenantId,
      profile_id: String(input.profile_id || existing?.profile_id || ""),
      platform: String(input.platform || existing?.platform || ""),
      post_id: input.post_id === undefined ? existing?.post_id || null : input.post_id || null,
      caption: String(input.caption ?? existing?.caption ?? ""),
      title: String(input.title ?? existing?.title ?? ""),
      description: String(input.description ?? existing?.description ?? ""),
      tags: Array.isArray(input.tags) ? input.tags : existing?.tags || [],
      media: Array.isArray(input.media) ? input.media : existing?.media || [],
      media_url: input.media_url === undefined ? existing?.media_url || null : input.media_url || null,
      media_path: input.media_path === undefined ? existing?.media_path || null : input.media_path || null,
      media_content_type: input.media_content_type === undefined ? existing?.media_content_type || null : input.media_content_type || null,
      evergreen_hooks: hooks,
      evergreen_cooldown_days: cooldown,
      last_recycled_at: existing?.last_recycled_at || null,
      recycle_count: existing?.recycle_count || 0,
      hook_index: existing?.hook_index || 0,
      active: input.active === undefined ? true : Boolean(input.active),
      created_at: existing?.created_at || at,
      updated_at: at,
    };
    sqlite
      .prepare(
        `INSERT INTO evergreen_items(
          id, tenant_id, profile_id, platform, post_id, caption, title, description, tags_json, media_json,
          media_url, media_path, media_content_type, evergreen_hooks, evergreen_cooldown_days, last_recycled_at,
          recycle_count, hook_index, active, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          profile_id = excluded.profile_id,
          platform = excluded.platform,
          post_id = excluded.post_id,
          caption = excluded.caption,
          title = excluded.title,
          description = excluded.description,
          tags_json = excluded.tags_json,
          media_json = excluded.media_json,
          media_url = excluded.media_url,
          media_path = excluded.media_path,
          media_content_type = excluded.media_content_type,
          evergreen_hooks = excluded.evergreen_hooks,
          evergreen_cooldown_days = excluded.evergreen_cooldown_days,
          last_recycled_at = excluded.last_recycled_at,
          recycle_count = excluded.recycle_count,
          hook_index = excluded.hook_index,
          active = excluded.active,
          updated_at = excluded.updated_at`,
      )
      .run(
        item.id,
        item.tenant_id,
        item.profile_id,
        item.platform,
        item.post_id,
        item.caption,
        item.title,
        item.description,
        JSON.stringify(item.tags),
        JSON.stringify(item.media),
        item.media_url,
        item.media_path,
        item.media_content_type,
        JSON.stringify(item.evergreen_hooks),
        item.evergreen_cooldown_days,
        item.last_recycled_at,
        item.recycle_count,
        item.hook_index,
        item.active ? 1 : 0,
        item.created_at,
        item.updated_at,
      );
    return get(item.id);
  }

  function claimRecycle(id, { now = Date.now() } = {}) {
    const item = get(id);
    if (!evergreenEligible(item, now)) return null;
    const previous = item.last_recycled_at || "";
    const at = new Date(now).toISOString();
    const result = sqlite
      .prepare(
        `UPDATE evergreen_items
         SET last_recycled_at = ?, updated_at = ?
         WHERE id = ? AND tenant_id = ? AND active = 1 AND IFNULL(last_recycled_at, '') = ?`,
      )
      .run(at, at, id, tenantId, previous);
    return result.changes > 0 ? get(id) : null;
  }

  function markRecycled(id, { hookIndex, at } = {}) {
    const item = get(id);
    if (!item) return null;
    sqlite
      .prepare(
        `UPDATE evergreen_items
         SET last_recycled_at = ?, recycle_count = recycle_count + 1, hook_index = ?, updated_at = ?
         WHERE id = ? AND tenant_id = ?`,
      )
      .run(at || stamp(), Number.isFinite(hookIndex) ? hookIndex : item.hook_index, stamp(), id, tenantId);
    return get(id);
  }

  function deactivate(id) {
    sqlite.prepare("UPDATE evergreen_items SET active = 0, updated_at = ? WHERE id = ? AND tenant_id = ?").run(stamp(), String(id || ""), tenantId);
    return get(id);
  }

  function deactivatePost(postId) {
    sqlite
      .prepare("UPDATE evergreen_items SET active = 0, updated_at = ? WHERE tenant_id = ? AND post_id = ?")
      .run(stamp(), tenantId, String(postId || ""));
  }

  return { get, findByPost, list, save, claimRecycle, markRecycled, deactivate, deactivatePost };
}
