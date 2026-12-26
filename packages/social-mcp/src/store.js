import { existsSync, readFileSync, renameSync, rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { METRIC_NETWORKS, accountIdOf, createPostMetrics, createPostMetricsTables } from "./analytics.js";
import { createAiCreditTables } from "./aiCredits.js";
import { createBrandMemory, createBrandMemoryTables } from "./brandMemory.js";
import { createLiveStudioTables } from "./liveStudio.js";
import { createEvergreenStore, createEvergreenTables } from "./evergreenStore.js";
import { createWorkspaceSettings, createWorkspaceSettingsTables } from "./workspaceSettings.js";
import { decryptJson, encryptJson, loadOrCreateKey } from "./crypto.js";
import { mcpError } from "./errors.js";
import { paths } from "./home.js";
import { socialId } from "./ids.js";

function emptyMcpAuth() {
  return { clients: {}, consents: {}, codes: {}, grants: {}, tokens: {} };
}

function emptyDb() {
  return {
    version: 1,
    profiles: {},
    connections: {},
    posts: {},
    assets: {},
    discoveries: {},
    accountActions: {},
    mcpAuth: emptyMcpAuth(),
    audit: [],
    notices: [],
    onboarding: {
      mapping_saved_at: null,
      safe_mode: true,
      publishing_enabled: {},
      first_draft: { status: "idle", post_id: null },
      practice_created: false,
    },
    idempotency: {},
    reconnect: {},
    autolists: {},
  };
}

/** The uploads a post uses, whether it lists them, only links to one, or could restore them from its approved version. */
export function postAssetIds(post) {
  return [post, post?.approved_snapshot].flatMap((version) => {
    const linked = /\/media\/assets\/([^/?#]+)/.exec(String(version?.media_url || ""))?.[1];
    return [...(Array.isArray(version?.media) ? version.media : []), ...(linked ? [linked] : [])];
  });
}

function connectionKey(profileId, platform) {
  return `${profileId}:${platform}`;
}

export function normalizeProfileId(id) {
  const raw = String(id || "").trim().toLowerCase();
  let out = "";
  for (const ch of raw) {
    if ((ch >= "a" && ch <= "z") || (ch >= "0" && ch <= "9") || ch === "_" || ch === "-") {
      out += ch;
    } else if (out && !out.endsWith("-")) {
      out += "-";
    }
    if (out.length >= 64) break;
  }
  while (out.startsWith("-")) out = out.slice(1);
  while (out.endsWith("-")) out = out.slice(0, -1);
  return out.slice(0, 64);
}

export function createStore({ home, env = process.env, now = () => Date.now(), getBillingPolicy, tenantId = "owner" } = {}) {
  let billingPolicyFn = getBillingPolicy;
  const homePaths = paths(home);
  const key = loadOrCreateKey(homePaths, env);
  const sqlite = openSqlite(homePaths);
  const postMetrics = createPostMetrics({ sqlite, now });
  const brandMemory = createBrandMemory({ sqlite, now, performanceOf: postMetrics.summary });
  const evergreen = createEvergreenStore({ sqlite, tenantId, now });
  const workspaceSettings = createWorkspaceSettings({ sqlite });
  let db = loadDb(homePaths, sqlite);
  retireLegacyFile(homePaths.dbFile);
  let writes = 0;

  /** Changes whenever this store, or another process on the same vault, saves anything. */
  function revision() {
    return `${writes}:${sqlite.prepare("PRAGMA data_version").get().data_version}`;
  }

  /** True when `name` was last claimed at least `ms` ago. Kept in the vault, so a restart or a second engine cannot skip the wait. */
  function claimCooldown(name, ms) {
    const at = now();
    return (
      sqlite
        .prepare("INSERT INTO kv(k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v WHERE CAST(kv.v AS INTEGER) <= ?")
        .run(`cooldown:${name}`, String(at), at - ms).changes > 0
    );
  }

  function reload() {
    db = loadDb(homePaths, sqlite);
  }

  function persist() {
    writes += 1;
    persistSqlite(sqlite, db);
  }

  function listProfiles() {
    reload();
    return Object.values(db.profiles).sort((a, b) => a.name.localeCompare(b.name));
  }

  function getProfile(profileId) {
    reload();
    return db.profiles[String(profileId || "")] || null;
  }

  function billingPolicy() {
    return typeof billingPolicyFn === "function" ? billingPolicyFn() : null;
  }

  function assertBrandSlotAvailable() {
    const policy = billingPolicy();
    if (!policy || policy.max_brands == null) return { ok: true };
    const count = Object.keys(db.profiles).length;
    if (count >= Number(policy.max_brands)) {
      throw mcpError(
        "brand_limit",
        `This workspace is limited to ${policy.max_brands} brand(s) on the ${policy.plan || "current"} plan.`,
        403,
      );
    }
    return { ok: true, max_brands: policy.max_brands, plan: policy.plan };
  }

  function assertProfileWritable(profileId) {
    const profile = db.profiles[String(profileId || "")];
    if (profile?.read_only) {
      throw mcpError("brand_read_only", "This brand is read-only after the trial ended. Upgrade to edit it.", 403);
    }
  }

  function applyReadOnlyOverflow() {
    const policy = billingPolicy();
    if (!policy || policy.max_brands == null) return false;
    const ordered = Object.values(db.profiles).sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
    let changed = false;
    ordered.forEach((profile, index) => {
      const readOnly = index >= Number(policy.max_brands);
      if (Boolean(profile.read_only) !== readOnly) changed = true;
      profile.read_only = readOnly;
    });
    return changed;
  }

  /** Everything the Command Center needs, from one parse of the vault. */
  function readWorkspace() {
    reload();
    return {
      profiles: Object.values(db.profiles).sort((a, b) => a.name.localeCompare(b.name)),
      connections: Object.values(db.connections).map(publicConnection),
      posts: Object.values(db.posts),
      accountActions: Object.values(db.accountActions || {}),
    };
  }

  function upsertProfile({ id, name, voice, timezone }) {
    reload();
    const profileId = normalizeProfileId(id);
    if (profileId.length < 2 || !/^[a-z0-9]/.test(profileId)) {
      throw mcpError("invalid_profile", "Profile id must be 2–64 chars: letters, numbers, _ or -.");
    }
    const stamp = new Date(now()).toISOString();
    const existing = db.profiles[profileId];
    if (!existing) assertBrandSlotAvailable();
    if (existing) assertProfileWritable(profileId);
    const nextVoice = voice == null ? existing?.voice || "" : String(voice).trim().slice(0, 280);
    const profile = {
      id: profileId,
      name: String(name || existing?.name || profileId).trim().slice(0, 120) || profileId,
      voice: nextVoice,
      trust_mode: existing?.trust_mode || "review",
      read_only: existing?.read_only || false,
      ...(existing?.logo_url ? { logo_url: existing.logo_url } : {}),
      ...(timezone || existing?.timezone ? { timezone: String(timezone || existing.timezone).slice(0, 80) } : {}),
      ...(existing?.cadence ? { cadence: existing.cadence } : {}),
      ...(existing?.cadence_conflict ? { cadence_conflict: existing.cadence_conflict } : {}),
      created_at: existing?.created_at || stamp,
      updated_at: stamp,
    };
    db.profiles[profileId] = profile;
    persist();
    applyReadOnlyOverflow();
    persist();
    return db.profiles[profileId];
  }

  function listConnections(profileId) {
    reload();
    return Object.values(db.connections)
      .filter((row) => !profileId || row.profile_id === profileId)
      .map(publicConnection);
  }

  function getConnection(profileId, platform) {
    reload();
    return db.connections[connectionKey(profileId, platform)] || null;
  }

  /** A Page and its Instagram account name each other in their records, so only the account's own id says who holds it. */
  function assertUniqueSocialAccount(record) {
    const accountId = socialAccountId(record);
    if (!accountId) return;
    const holder = Object.values(db.connections).find(
      (row) => row.platform === record.platform && row.profile_id !== record.profile_id && socialAccountId(row) === accountId,
    );
    if (!holder) return;
    const kind = { facebook: "Facebook Page", instagram: "Instagram account", youtube: "YouTube channel", linkedin: "LinkedIn profile", pinterest: "Pinterest account", tiktok: "TikTok account" }[record.platform];
    throw mcpError("account_already_linked", `That ${kind} is already linked to another brand.`, 409);
  }

  function saveConnection(record, secrets) {
    reload();
    assertProfileWritable(record.profile_id);
    assertUniqueSocialAccount(record);
    const stamp = new Date(now()).toISOString();
    const keyName = connectionKey(record.profile_id, record.platform);
    const existing = db.connections[keyName];
    if (existing) assertReplacementAllowed(existing, record, now());
    db.connections[keyName] = {
      ...record,
      status: record.status || "connected",
      status_reason: record.status_reason || null,
      status_changed_at: record.status_changed_at || stamp,
      secrets_enc: encryptJson(secrets, `conn:${record.platform}`, key),
      connected_at: existing?.connected_at || stamp,
      account_bound_at: existing?.account_bound_at || stamp,
      updated_at: stamp,
    };
    persist();
    if (METRIC_NETWORKS.includes(record.platform)) postMetrics.keepOnlyAccount(record.profile_id, record.platform, accountIdOf(record));
    return publicConnection(db.connections[keyName]);
  }

  function readSecrets(profileId, platform) {
    const row = getConnection(profileId, platform);
    if (!row?.secrets_enc) return null;
    return decryptJson(row.secrets_enc, `conn:${platform}`, key);
  }

  function updateSecrets(profileId, platform, secrets) {
    reload();
    const row = db.connections[connectionKey(profileId, platform)];
    if (!row) throw mcpError("not_connected", `${platform} is not connected for this profile.`, 409);
    row.secrets_enc = encryptJson(secrets, `conn:${platform}`, key);
    row.updated_at = new Date(now()).toISOString();
    persist();
  }

  /** Pinterest only: the account's boards and the one new Pins go to. */
  function saveBoards(profileId, { boards, board_id, board_name }) {
    reload();
    const row = db.connections[connectionKey(profileId, "pinterest")];
    if (!row) throw mcpError("not_connected", "pinterest is not connected for this profile.", 409);
    Object.assign(row, { boards, board_id, board_name, updated_at: new Date(now()).toISOString() });
    persist();
    return publicConnection(row);
  }

  function deleteConnection(profileId, platform) {
    reload();
    delete db.connections[connectionKey(profileId, platform)];
    persist();
    dropLegacyCopy();
    postMetrics.clear(profileId, platform);
  }

  function markConnectionStatus(profileId, platform, { status, reason, provider_code } = {}) {
    reload();
    const row = db.connections[connectionKey(profileId, platform)];
    if (!row) return null;
    const stamp = new Date(now()).toISOString();
    const previousStatus = row.status || "connected";
    row.status = status || row.status || "connected";
    row.status_reason = reason || null;
    row.status_provider_code = provider_code ?? row.status_provider_code ?? null;
    // Health checks re-mark dead accounts every run; keep the time of the first change.
    if (row.status !== previousStatus) row.status_changed_at = stamp;
    row.updated_at = stamp;
    persist();
    return publicConnection(row);
  }

  /** Live verification stamps. Transient warnings leave status and last_verified_at alone. */
  function updateConnectionVerify(profileId, platform, { last_verified_at, last_verify_error, last_verify_warning } = {}) {
    reload();
    const row = db.connections[connectionKey(profileId, platform)];
    if (!row) return null;
    if (last_verified_at !== undefined) row.last_verified_at = last_verified_at;
    if (last_verify_error !== undefined) row.last_verify_error = last_verify_error;
    if (last_verify_warning !== undefined) row.last_verify_warning = last_verify_warning;
    persist();
    return publicConnection(row);
  }

  function listPosts({ profileId, status } = {}) {
    reload();
    if (status || profileId) {
      const rows = sqlite
        .prepare(
          `SELECT json FROM posts WHERE (?1 IS NULL OR profile_id = ?1) AND (?2 IS NULL OR status = ?2) ORDER BY updated_at DESC`,
        )
        .all(profileId || null, status || null);
      if (rows.length || Object.keys(db.posts).length === 0) {
        return rows.map((row) => publicPost(JSON.parse(row.json)));
      }
    }
    return Object.values(db.posts)
      .filter((post) => !profileId || post.profile_id === profileId)
      .filter((post) => !status || post.status === status)
      .sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)))
      .map(publicPost);
  }

  function getPost(postId) {
    reload();
    return db.posts[String(postId || "")] || null;
  }

  function savePost(post, { create = false } = {}) {
    reload();
    if (create && db.posts[post.id]) {
      throw mcpError("conflict", "Post already exists.", 409);
    }
    db.posts[post.id] = post;
    persist();
    return publicPost(post);
  }

  /** Someone who deletes something expects it gone, so the copy an upgrade set aside goes too. */
  function dropLegacyCopy() {
    rmSync(legacyCopy(homePaths.dbFile), { force: true });
  }

  function forgetPosts(gone) {
    const ids = new Set(Object.keys(db.posts).filter((id) => gone(db.posts[id])));
    for (const id of ids) delete db.posts[id];
    for (const [key, row] of Object.entries(db.idempotency || {})) if (ids.has(row?.post_id)) delete db.idempotency[key];
    db.notices = (db.notices || []).filter((row) => !ids.has(row.post_id));
    dropLegacyCopy();
    return [...ids];
  }

  function deletePost(postId) {
    reload();
    const [id] = forgetPosts((post) => post.id === String(postId || ""));
    if (!id) return false;
    persist();
    postMetrics.forgetPost(id);
    return true;
  }

  /** Removes a brand with everything stored under it. Audit rows stay, so there is a record that it happened. */
  function deleteProfile(profileId) {
    reload();
    const id = String(profileId || "");
    if (!db.profiles[id]) return false;
    delete db.profiles[id];
    forgetPosts((post) => post.profile_id === id);
    for (const [key, row] of Object.entries(db.connections)) if (row.profile_id === id) delete db.connections[key];
    for (const table of ["accountActions", "discoveries", "autolists"]) {
      for (const [key, row] of Object.entries(db[table] || {})) if (row.profile_id === id) delete db[table][key];
    }
    db.notices = db.notices.filter((row) => row.profile_id !== id);
    if (db.onboarding?.publishing_enabled) delete db.onboarding.publishing_enabled[id];
    applyReadOnlyOverflow();
    persist();
    postMetrics.forgetBrand(id);
    brandMemory.forgetBrand(id);
    return true;
  }

  function appendAudit(entry) {
    reload();
    db.audit.push(entry);
    if (db.audit.length > 1000) db.audit = db.audit.slice(-1000);
    persist();
  }

  function exportPublic() {
    return {
      profiles: listProfiles(),
      connections: listConnections(),
      posts: listPosts(),
    };
  }

  function readMcpAuth() {
    reload();
    if (!db.mcpAuth) db.mcpAuth = emptyMcpAuth();
    return db.mcpAuth;
  }

  function withMcpAuth(mutator) {
    const auth = readMcpAuth();
    const result = mutator(auth);
    persist();
    return result;
  }

  function saveAsset(asset) {
    reload();
    db.assets[asset.id] = asset;
    persist();
    return asset;
  }

  function getAsset(assetId) {
    reload();
    return db.assets[String(assetId || "")] || null;
  }

  function listAssets() {
    reload();
    return Object.values(db.assets || {});
  }

  /** Drops uploads that only deleted posts used. Returns the files for the caller to remove. */
  function dropUnusedAssets(assetIds) {
    reload();
    const posts = Object.values(db.posts);
    const used = new Set(posts.flatMap(postAssetIds));
    const usedFiles = new Set(posts.flatMap((post) => [post.media_path, post.approved_snapshot?.media_path]).filter(Boolean));
    const files = [];
    for (const id of new Set(assetIds)) {
      if (used.has(id) || !db.assets[id] || usedFiles.has(db.assets[id].media_path)) continue;
      if (db.assets[id].media_path) files.push(db.assets[id].media_path);
      delete db.assets[id];
    }
    persist();
    return files;
  }

  function saveDiscovery(discovery) {
    reload();
    db.discoveries[discovery.id] = discovery;
    persist();
    return discovery;
  }

  function listNotices() {
    reload();
    return Array.isArray(db.notices) ? db.notices.slice() : [];
  }

  function addNotice(notice) {
    reload();
    if (!Array.isArray(db.notices)) db.notices = [];
    const key = String(notice?.dedupe_key || "");
    if (key && db.notices.some((row) => row.dedupe_key === key && !row.read)) {
      return db.notices.find((row) => row.dedupe_key === key && !row.read);
    }
    const row = {
      id: socialId("note"),
      at: new Date(now()).toISOString(),
      read: false,
      ...notice,
    };
    db.notices.push(row);
    if (db.notices.length > 200) db.notices = db.notices.slice(-200);
    persist();
    return row;
  }

  function getNotifyState() {
    reload();
    return db.notifyState || { since: null, sent: {} };
  }

  function saveNotifyState(next) {
    reload();
    db.notifyState = next;
    persist();
    return next;
  }

  function getOnboarding() {
    reload();
    if (!db.onboarding) db.onboarding = emptyDb().onboarding;
    return db.onboarding;
  }

  function saveOnboarding(next) {
    reload();
    db.onboarding = { ...emptyDb().onboarding, ...db.onboarding, ...next };
    persist();
    return db.onboarding;
  }

  function getIdempotency(key) {
    reload();
    return db.idempotency?.[String(key || "")] || null;
  }

  function saveIdempotency(key, value) {
    reload();
    if (!db.idempotency) db.idempotency = {};
    db.idempotency[String(key)] = value;
    persist();
    return value;
  }

  function listAutolists(profileId) {
    reload();
    return Object.values(db.autolists || {})
      .filter((row) => !profileId || row.profile_id === profileId)
      .map((row) => ({
        ...row,
        privacy_status: row.platform === "youtube" ? row.privacy_status || "private" : "public",
      }));
  }

  function getReconnectState(provider) {
    reload();
    return db.reconnect?.[String(provider || "")] || null;
  }

  function saveReconnectState(provider, value) {
    reload();
    if (!db.reconnect) db.reconnect = {};
    db.reconnect[String(provider)] = value;
    persist();
    return value;
  }

  function getDiscovery(id) {
    reload();
    return db.discoveries[String(id || "")] || null;
  }

  function listAccountActions({ status } = {}) {
    reload();
    return Object.values(db.accountActions || {})
      .filter((row) => !status || row.status === status)
      .sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)));
  }

  function getAccountAction(id) {
    reload();
    return (db.accountActions || {})[String(id || "")] || null;
  }

  function saveAccountAction(action) {
    reload();
    if (!db.accountActions) db.accountActions = {};
    db.accountActions[action.id] = action;
    persist();
    return action;
  }

  function setBrandLogo(profileId, logoUrl) {
    reload();
    assertProfileWritable(profileId);
    const profile = db.profiles[profileId];
    if (!profile) throw mcpError("invalid_profile", "That brand was not found.", 404);
    if (logoUrl) profile.logo_url = logoUrl;
    else delete profile.logo_url;
    profile.updated_at = new Date(now()).toISOString();
    persist();
    return profile;
  }

  function setTrustMode(profileId, mode) {
    const profile = getProfile(profileId);
    if (!profile) throw mcpError("unknown_profile", "Unknown profile.", 404);
    profile.trust_mode = mode;
    profile.updated_at = new Date(now()).toISOString();
    persist();
    return profile;
  }

  function patchProfile(profileId, patch = {}) {
    reload();
    assertProfileWritable(profileId);
    const profile = db.profiles[String(profileId || "")];
    if (!profile) throw mcpError("unknown_profile", "Unknown profile.", 404);
    Object.assign(profile, patch, { updated_at: new Date(now()).toISOString() });
    persist();
    return profile;
  }

  return {
    key,
    homePaths,
    revision,
    claimCooldown,
    readWorkspace,
    close: () => sqlite.close(),
    listProfiles,
    getProfile,
    upsertProfile,
    setBrandLogo,
    setTrustMode,
    patchProfile,
    listConnections,
    getConnection,
    saveConnection,
    readSecrets,
    updateSecrets,
    saveBoards,
    deleteConnection,
    markConnectionStatus,
    updateConnectionVerify,
    listPosts,
    getPost,
    savePost,
    deletePost,
    deleteProfile,
    saveAsset,
    getAsset,
    listAssets,
    dropUnusedAssets,
    saveDiscovery,
    getDiscovery,
    listNotices,
    addNotice,
    getNotifyState,
    saveNotifyState,
    getOnboarding,
    saveOnboarding,
    getIdempotency,
    saveIdempotency,
    getReconnectState,
    saveReconnectState,
    listAutolists,
    listAccountActions,
    getAccountAction,
    saveAccountAction,
    readMcpAuth,
    withMcpAuth,
    appendAudit,
    exportPublic,
    newId: socialId,
    sqlite,
    postMetrics,
    brandMemory,
    evergreen,
    workspaceSettings,
    incrementCounter: (scope, name, period) => incrementCounter(sqlite, scope, name, period),
    readCounter: (scope, name, period) => readCounter(sqlite, scope, name, period),
    assertBrandSlotAvailable,
    assertProfileWritable,
    bindBillingPolicy: (next) => {
      billingPolicyFn = next;
    },
    applyReadOnlyOverflow: () => {
      reload();
      // Runs on every request, so it only writes when a brand actually changed.
      if (applyReadOnlyOverflow()) persist();
    },
  };
}

function openSqlite(homePaths) {
  const sqlite = new DatabaseSync(homePaths.sqliteFile);
  sqlite.exec("PRAGMA journal_mode=WAL");
  sqlite.exec("PRAGMA synchronous=NORMAL");
  sqlite.exec("PRAGMA busy_timeout=5000");
  sqlite.exec(`CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL)`);
  sqlite.exec(`CREATE TABLE IF NOT EXISTS posts (
    id TEXT PRIMARY KEY,
    profile_id TEXT,
    status TEXT,
    scheduled_at TEXT,
    updated_at TEXT,
    json TEXT NOT NULL
  )`);
  sqlite.exec(`CREATE INDEX IF NOT EXISTS posts_status_sched ON posts(status, scheduled_at)`);
  sqlite.exec(`CREATE INDEX IF NOT EXISTS posts_workspace_brand ON posts(profile_id, status)`);
  sqlite.exec(`CREATE TABLE IF NOT EXISTS counters (
    scope TEXT NOT NULL,
    name TEXT NOT NULL,
    period TEXT NOT NULL,
    value INTEGER NOT NULL,
    PRIMARY KEY (scope, name, period)
  )`);
  createBrandMemoryTables(sqlite);
  createPostMetricsTables(sqlite);
  createLiveStudioTables(sqlite);
  createEvergreenTables(sqlite);
  createAiCreditTables(sqlite);
  createWorkspaceSettingsTables(sqlite);
  return sqlite;
}

/** One transaction, so another process never reads the vault with its posts table half rebuilt. */
function persistSqlite(sqlite, db) {
  sqlite.exec("BEGIN IMMEDIATE");
  try {
    sqlite.prepare("INSERT INTO kv(k, v) VALUES('db', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v").run(JSON.stringify(db));
    sqlite.exec("DELETE FROM posts");
    const insert = sqlite.prepare(
      "INSERT INTO posts(id, profile_id, status, scheduled_at, updated_at, json) VALUES (?, ?, ?, ?, ?, ?)",
    );
    for (const post of Object.values(db.posts || {})) {
      insert.run(post.id, post.profile_id || "", post.status || "", post.scheduled_at || null, post.updated_at || "", JSON.stringify(post));
    }
    sqlite.exec("COMMIT");
  } catch (error) {
    sqlite.exec("ROLLBACK");
    throw error;
  }
}

function incrementCounter(sqlite, scope, name, period) {
  sqlite
    .prepare(
      `INSERT INTO counters(scope, name, period, value) VALUES (?, ?, ?, 1)
       ON CONFLICT(scope, name, period) DO UPDATE SET value = value + 1`,
    )
    .run(scope, name, period);
  return readCounter(sqlite, scope, name, period);
}

function readCounter(sqlite, scope, name, period) {
  const row = sqlite.prepare("SELECT value FROM counters WHERE scope = ? AND name = ? AND period = ?").get(scope, name, period);
  return Number(row?.value || 0);
}

/** The id of the account a connection or discovered row stands for, not of the Page or Instagram account tied to it. */
export function socialAccountId(row) {
  return String({ facebook: row.page_id, instagram: row.instagram_id, youtube: row.channel_id, linkedin: row.person_urn, pinterest: row.pinterest_user_id, tiktok: row.open_id }[row.platform] || "");
}

function assertReplacementAllowed(existing, next, nowMs) {
  const fields = ["page_id", "instagram_id", "channel_id", "person_urn", "pinterest_user_id", "open_id"];
  for (const field of fields) {
    const before = existing[field] ? String(existing[field]) : "";
    const after = next[field] ? String(next[field]) : "";
    if (!before || !after || before === after) continue;
    const changedAt = Date.parse(existing.account_bound_at || existing.connected_at || existing.updated_at || "");
    if (Number.isFinite(changedAt) && nowMs - changedAt < 30 * 24 * 60 * 60 * 1000) {
      throw mcpError("account_swap_cooldown", "This brand cannot swap to a different social account for 30 days. Reconnect the same account instead.", 409);
    }
  }
}

/**
 * SQLite is the only copy that is written. A db.json from an older release is imported once, when SQLite holds
 * nothing yet, then set aside: left in place it would go stale and could bring old posts back.
 */
function loadDb(homePaths, sqlite) {
  const row = sqlite?.prepare("SELECT v FROM kv WHERE k = 'db'").get();
  if (row?.v) {
    try {
      return normalizeDb(JSON.parse(row.v));
    } catch {
      throw mcpError("db_corrupt", "Local PostPath database could not be read.", 503);
    }
  }
  const file = homePaths.dbFile;
  if (!existsSync(file)) return emptyDb();
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8"));
    const db = normalizeDb(parsed);
    persistSqlite(sqlite, db);
    retireLegacyFile(file);
    return db;
  } catch (error) {
    if (error.code === "db_corrupt") throw error;
    throw mcpError("db_corrupt", "Local PostPath database could not be read.", 503);
  }
}

function legacyCopy(file) {
  return `${file}.migrated`;
}

function retireLegacyFile(file) {
  try {
    if (existsSync(file)) renameSync(file, legacyCopy(file));
  } catch (error) {
    console.error("[postpath] the old db.json could not be set aside", error?.code || "");
  }
}

function normalizeDb(parsed) {
  try {
    return {
      ...emptyDb(),
      ...parsed,
      profiles: parsed.profiles || {},
      connections: parsed.connections || {},
      posts: parsed.posts || {},
      assets: parsed.assets || {},
      discoveries: parsed.discoveries || {},
      accountActions: parsed.accountActions || {},
      mcpAuth: { ...emptyMcpAuth(), ...(parsed.mcpAuth || {}) },
      audit: Array.isArray(parsed.audit) ? parsed.audit : [],
      notices: Array.isArray(parsed.notices) ? parsed.notices : [],
      onboarding: { ...emptyDb().onboarding, ...parsed.onboarding },
      idempotency: parsed.idempotency || {},
      reconnect: parsed.reconnect || {},
      autolists: parsed.autolists || {},
    };
  } catch {
    throw mcpError("db_corrupt", "Local PostPath database could not be read.", 503);
  }
}

function publicConnection(row) {
  if (!row) return null;
  // Boards can number in the thousands, so only the callers that need them read them.
  const { secrets_enc, boards, ...rest } = row;
  const status = rest.status || (secrets_enc ? "connected" : "disconnected");
  return {
    ...rest,
    status,
    status_reason: rest.status_reason || null,
    status_changed_at: rest.status_changed_at || rest.updated_at || rest.connected_at || null,
    last_verified_at: rest.last_verified_at || null,
    last_verify_error: rest.last_verify_error || null,
    last_verify_warning: rest.last_verify_warning || null,
    has_secrets: Boolean(secrets_enc),
  };
}

function publicPost(post) {
  if (!post) return null;
  return { ...post };
}
