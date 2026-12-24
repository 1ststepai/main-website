import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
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
  };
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

export function createStore({ home, env = process.env, now = () => Date.now(), getBillingPolicy } = {}) {
  const homePaths = paths(home);
  const key = loadOrCreateKey(homePaths, env);
  let db = loadDb(homePaths.dbFile);

  function reload() {
    db = loadDb(homePaths.dbFile);
  }

  function persist() {
    const tmp = `${homePaths.dbFile}.${process.pid}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(db, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
    renameSync(tmp, homePaths.dbFile);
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
    return typeof getBillingPolicy === "function" ? getBillingPolicy() : null;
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
    if (!policy || policy.max_brands == null) return;
    const ordered = Object.values(db.profiles).sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
    ordered.forEach((profile, index) => {
      profile.read_only = index >= Number(policy.max_brands);
    });
  }

  function upsertProfile({ id, name }) {
    reload();
    const profileId = normalizeProfileId(id);
    if (profileId.length < 2 || !/^[a-z0-9]/.test(profileId)) {
      throw mcpError("invalid_profile", "Profile id must be 2–64 chars: letters, numbers, _ or -.");
    }
    const stamp = new Date(now()).toISOString();
    const existing = db.profiles[profileId];
    if (!existing) assertBrandSlotAvailable();
    if (existing) assertProfileWritable(profileId);
    const profile = {
      id: profileId,
      name: String(name || existing?.name || profileId).trim().slice(0, 120) || profileId,
      trust_mode: existing?.trust_mode || "review",
      read_only: existing?.read_only || false,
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

  function assertUniqueSocialAccount(record) {
    const ids = [
      record.page_id ? ["page_id", record.page_id] : null,
      record.instagram_id ? ["instagram_id", record.instagram_id] : null,
      record.channel_id ? ["channel_id", record.channel_id] : null,
    ].filter(Boolean);
    for (const row of Object.values(db.connections)) {
      if (row.profile_id === record.profile_id && row.platform === record.platform) continue;
      for (const [field, value] of ids) {
        if (value && row[field] && String(row[field]) === String(value) && row.profile_id !== record.profile_id) {
          throw mcpError("account_already_linked", `That ${field.replace("_id", "")} is already linked to another brand.`, 409);
        }
      }
    }
  }

  function saveConnection(record, secrets) {
    reload();
    assertProfileWritable(record.profile_id);
    assertUniqueSocialAccount(record);
    const stamp = new Date(now()).toISOString();
    const keyName = connectionKey(record.profile_id, record.platform);
    const existing = db.connections[keyName];
    db.connections[keyName] = {
      ...record,
      status: record.status || "connected",
      status_reason: record.status_reason || null,
      status_changed_at: record.status_changed_at || stamp,
      secrets_enc: encryptJson(secrets, `conn:${record.platform}`, key),
      connected_at: existing?.connected_at || stamp,
      updated_at: stamp,
    };
    persist();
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

  function deleteConnection(profileId, platform) {
    reload();
    delete db.connections[connectionKey(profileId, platform)];
    persist();
  }

  function markConnectionStatus(profileId, platform, { status, reason, provider_code } = {}) {
    reload();
    const row = db.connections[connectionKey(profileId, platform)];
    if (!row) return null;
    const stamp = new Date(now()).toISOString();
    row.status = status || row.status || "connected";
    row.status_reason = reason || null;
    row.status_provider_code = provider_code ?? row.status_provider_code ?? null;
    row.status_changed_at = stamp;
    row.updated_at = stamp;
    persist();
    return publicConnection(row);
  }

  function listPosts({ profileId, status } = {}) {
    reload();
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

  function saveDiscovery(discovery) {
    reload();
    db.discoveries[discovery.id] = discovery;
    persist();
    return discovery;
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

  function setTrustMode(profileId, mode) {
    const profile = getProfile(profileId);
    if (!profile) throw mcpError("unknown_profile", "Unknown profile.", 404);
    profile.trust_mode = mode;
    profile.updated_at = new Date(now()).toISOString();
    persist();
    return profile;
  }

  return {
    key,
    homePaths,
    listProfiles,
    getProfile,
    upsertProfile,
    setTrustMode,
    listConnections,
    getConnection,
    saveConnection,
    readSecrets,
    updateSecrets,
    deleteConnection,
    markConnectionStatus,
    listPosts,
    getPost,
    savePost,
    saveAsset,
    getAsset,
    saveDiscovery,
    getDiscovery,
    listAccountActions,
    getAccountAction,
    saveAccountAction,
    readMcpAuth,
    withMcpAuth,
    appendAudit,
    exportPublic,
    newId: socialId,
    assertBrandSlotAvailable,
    assertProfileWritable,
    applyReadOnlyOverflow: () => {
      reload();
      applyReadOnlyOverflow();
      persist();
    },
  };
}

function loadDb(file) {
  if (!existsSync(file)) return emptyDb();
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8"));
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
    };
  } catch {
    throw mcpError("db_corrupt", "Local PostPath database could not be read.", 503);
  }
}

function publicConnection(row) {
  if (!row) return null;
  const { secrets_enc, ...rest } = row;
  const status = rest.status || (secrets_enc ? "connected" : "disconnected");
  return {
    ...rest,
    status,
    status_reason: rest.status_reason || null,
    status_changed_at: rest.status_changed_at || rest.updated_at || rest.connected_at || null,
    has_secrets: Boolean(secrets_enc),
  };
}

function publicPost(post) {
  if (!post) return null;
  return { ...post };
}
