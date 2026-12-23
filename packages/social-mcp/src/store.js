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
    sources: {},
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

export function createStore({ home, env = process.env, now = () => Date.now() } = {}) {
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

  function upsertProfile({ id, name }) {
    reload();
    const profileId = normalizeProfileId(id);
    if (profileId.length < 2 || !/^[a-z0-9]/.test(profileId)) {
      throw mcpError("invalid_profile", "Profile id must be 2–64 chars: letters, numbers, _ or -.");
    }
    const stamp = new Date(now()).toISOString();
    const existing = db.profiles[profileId];
    const profile = {
      id: profileId,
      name: String(name || existing?.name || profileId).trim().slice(0, 120) || profileId,
      trust_mode: existing?.trust_mode || "review",
      created_at: existing?.created_at || stamp,
      updated_at: stamp,
    };
    db.profiles[profileId] = profile;
    persist();
    return profile;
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

  function saveConnection(record, secrets) {
    reload();
    const stamp = new Date(now()).toISOString();
    const keyName = connectionKey(record.profile_id, record.platform);
    const existing = db.connections[keyName];
    db.connections[keyName] = {
      ...record,
      secrets_enc: encryptJson(secrets, `conn:${record.platform}`, key),
      connected_at: existing?.connected_at || stamp,
      updated_at: stamp,
    };
    // Reconnecting can change the target account. Revoke both approvals and outstanding review links.
    for (const post of Object.values(db.posts)) {
      if (post.profile_id === record.profile_id && post.platform === record.platform
          && ["draft", "scheduled", "failed"].includes(post.status)) {
        post.approval = null;
        post.connection_revision = socialId("conn");
        post.updated_at = stamp;
      }
    }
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

  function importSourceBundle(source, drafts) {
    reload();
    if (!db.profiles[source.profile_id]) throw mcpError("unknown_profile", "Unknown brand.", 404);
    db.sources ||= {};
    const existing = db.sources[source.id];
    if (existing) return { source: existing, posts: Object.values(db.posts).filter(p => p.source_id === source.id && p.profile_id === source.profile_id), deduplicated: true };
    db.sources[source.id] = source;
    for (const post of drafts) db.posts[post.id] = post;
    persist();
    return { source, posts: drafts, deduplicated: false };
  }
  function listSources(profileId) {
    reload();
    return Object.values(db.sources || {}).filter(row => row.profile_id === profileId);
  }

  return {
    key,
    preparationTransaction: (fn, write=true) => { reload(); db.preparations ||= {}; const result=fn(db); if(write){persist();} return result; },
    importSourceBundle,
    listSources,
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
    listPosts,
    getPost,
    savePost,
    saveAsset,
    listSourceAssets: (profileId, sourceId) => { reload(); return Object.values(db.assets).filter(a => a.source_id && a.profile_id === profileId && (!sourceId || a.source_id === sourceId)); },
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
  return {
    ...rest,
    has_secrets: Boolean(secrets_enc),
  };
}

function publicPost(post) {
  if (!post) return null;
  return { ...post };
}
