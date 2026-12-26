/**
 * Links a client opens without a PostPath account to approve one post or ask for changes.
 *
 * The token names one row here and nothing else. The row pins the workspace, the brand, and the exact version
 * of the post, so a link cannot reach another post and stops working once the post is edited.
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { awaitsApproval, draftContentHash } from "./approval.js";
import { mcpError } from "./errors.js";

export const CLIENT_LINK_DAYS = Object.freeze([1, 3, 7, 14, 30]);
export const DEFAULT_CLIENT_LINK_DAYS = 7;
export const CLIENT_NAME_MAX = 60;
export const CLIENT_NOTE_MAX = 280;
const MAX_OPEN_PER_POST = 10;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Names and notes belong to someone who has no account, so they are not kept forever. */
const KEEP_MS = 90 * DAY_MS;

const TOKEN = /^([A-Za-z0-9_-]{16})([A-Za-z0-9_-]{43})$/;

function sameText(left, right) {
  const a = Buffer.from(String(left));
  const b = Buffer.from(String(right));
  return a.length === b.length && timingSafeEqual(a, b);
}

/** One line of plain text. Invisible and direction-changing characters could make a reply read as something else. */
export function oneLine(value, max) {
  const line = String(value ?? "")
    .replace(/[\p{Cc}\p{Zl}\p{Zp}\u200B\u200E\u200F\u202A-\u202E\u2060-\u206F\uFEFF]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return [...line].slice(0, max).join("").trim();
}

/** Everything the client sees. The time is always included, even when the owner's own approval would not cover it. */
export function clientVersion(post) {
  return createHash("sha256")
    .update(JSON.stringify([post.id, post.profile_id, draftContentHash(post), post.scheduled_at || ""]))
    .digest("hex");
}

export function createClientLinkStore({ home, key, now = () => Date.now() }) {
  const db = new DatabaseSync(join(home, "client-links.sqlite"));
  db.exec("PRAGMA journal_mode=WAL");
  db.exec(`CREATE TABLE IF NOT EXISTS client_links (
    id TEXT PRIMARY KEY,
    hash TEXT NOT NULL,
    tenant_id TEXT NOT NULL,
    profile_id TEXT NOT NULL,
    post_id TEXT NOT NULL,
    version TEXT NOT NULL,
    client_name TEXT NOT NULL DEFAULT '',
    created_by TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    revoked_at INTEGER,
    decision TEXT,
    decided_at INTEGER,
    reason TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    cta_shown_at INTEGER,
    authorized_at INTEGER,
    authorized_ip TEXT NOT NULL DEFAULT '',
    revision_hash TEXT NOT NULL DEFAULT ''
  )`);
  if (!db.prepare("PRAGMA table_info(client_links)").all().some((column) => column.name === "cta_shown_at")) {
    db.exec("ALTER TABLE client_links ADD COLUMN cta_shown_at INTEGER");
  }
  for (const [name, spec] of [
    ["authorized_at", "INTEGER"],
    ["authorized_ip", "TEXT NOT NULL DEFAULT ''"],
    ["revision_hash", "TEXT NOT NULL DEFAULT ''"],
  ]) {
    if (!db.prepare("PRAGMA table_info(client_links)").all().some((column) => column.name === name)) {
      db.exec(`ALTER TABLE client_links ADD COLUMN ${name} ${spec}`);
    }
  }
  db.exec("CREATE INDEX IF NOT EXISTS client_links_post ON client_links(tenant_id, post_id)");
  db.exec("CREATE INDEX IF NOT EXISTS client_links_expiry ON client_links(expires_at)");
  const purge = () => db.prepare("DELETE FROM client_links WHERE expires_at < ?").run(now() - KEEP_MS);
  purge();

  const hashSecret = (id, secret) => createHmac("sha256", key).update(`client-link:${id}:${secret}`).digest("hex");
  const byId = db.prepare("SELECT * FROM client_links WHERE id = ?");

  /** The token is returned once and never stored, so nobody can read a working link back out of PostPath. */
  function create({ tenantId, post, days = DEFAULT_CLIENT_LINK_DAYS, clientName = "", createdBy = "" }) {
    const length = Number(days);
    if (!CLIENT_LINK_DAYS.includes(length)) throw mcpError("invalid_expiry", "Choose how long the link should work: 1, 3, 7, 14, or 30 days.", 400);
    if (post.sample_only) throw mcpError("sample_only", "This is a Practice post, so there is nothing to send to a client.", 409);
    if (!awaitsApproval(post)) throw mcpError("not_waiting", "This post is not waiting for approval, so there is nothing to send to a client.", 409);
    const at = now();
    purge();
    const open = db
      .prepare("SELECT COUNT(*) AS n FROM client_links WHERE tenant_id = ? AND post_id = ? AND decision IS NULL AND revoked_at IS NULL AND expires_at > ?")
      .get(tenantId, post.id, at).n;
    if (open >= MAX_OPEN_PER_POST) throw mcpError("too_many_links", `This post already has ${MAX_OPEN_PER_POST} open client links. Revoke one first.`, 409);
    const id = randomBytes(12).toString("base64url");
    const secret = randomBytes(32).toString("base64url");
    const expiresAt = at + length * DAY_MS;
    db.prepare(
      "INSERT INTO client_links(id, hash, tenant_id, profile_id, post_id, version, client_name, created_by, created_at, expires_at) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ).run(id, hashSecret(id, secret), tenantId, post.profile_id, post.id, clientVersion(post), oneLine(clientName, CLIENT_NAME_MAX), String(createdBy), at, expiresAt);
    return { token: `${id}${secret}`, link: byId.get(id) };
  }

  /** The row for a presented token, or null. A miss does the same work as a wrong secret. */
  function find(token) {
    const [, id = "", secret = ""] = TOKEN.exec(String(token || "")) || [];
    const row = id ? byId.get(id) : null;
    const matches = sameText(hashSecret(id, secret), row?.hash || hashSecret("", "none"));
    return row && matches ? row : null;
  }

  /** open, approved, changes, revoked, expired, or changed. `changed` covers any post this link no longer describes. */
  function status(link, post) {
    if (link.decision) return link.decision === "approve" ? "approved" : "changes";
    if (link.revoked_at) return "revoked";
    if (link.expires_at <= now()) return "expired";
    if (!post || post.sample_only || !awaitsApproval(post) || !sameText(clientVersion(post), link.version)) return "changed";
    return "open";
  }

  /** Proves the form came from the page for this link and version, and that a scheduled time has not passed since. */
  function formKey(link, scheduled) {
    return createHmac("sha256", key).update(`client-form:${link.id}:${link.version}:${scheduled ? "later" : "now"}`).digest("base64url");
  }

  function formKeyMatches(link, scheduled, value) {
    return sameText(formKey(link, scheduled), value || "");
  }

  /** True for the one request that gets to act. Two clicks at once cannot both win. */
  function claim(link, { decision, reason = "", note = "", authorizedAt = null, authorizedIp = "", revisionHash = "" }) {
    const at = now();
    return (
      db
        .prepare("UPDATE client_links SET decision = ?, decided_at = ?, reason = ?, note = ?, authorized_at = ?, authorized_ip = ?, revision_hash = ? WHERE id = ? AND decision IS NULL AND revoked_at IS NULL AND expires_at > ?")
        .run(decision, at, reason, note, authorizedAt, String(authorizedIp || "").slice(0, 80), String(revisionHash || "").slice(0, 80), link.id, at).changes === 1
    );
  }

  function release(link) {
    db.prepare("UPDATE client_links SET decision = NULL, decided_at = NULL, reason = '', note = '' WHERE id = ?").run(link.id);
  }

  /** True once per approved link, so repeating the request cannot raise the total. */
  function markCtaShown(link) {
    return db.prepare("UPDATE client_links SET cta_shown_at = ? WHERE id = ? AND decision = 'approve' AND cta_shown_at IS NULL").run(now(), link.id).changes === 1;
  }

  /** Works only on a link that is still undecided: revoking cannot take back an answer. */
  function revoke({ tenantId, id }) {
    const row = byId.get(String(id || ""));
    if (row?.tenant_id !== tenantId) throw mcpError("not_found", "That client link was not found.", 404);
    db.prepare("UPDATE client_links SET revoked_at = ? WHERE id = ? AND decision IS NULL AND revoked_at IS NULL").run(now(), row.id);
    return byId.get(row.id);
  }

  function forPost(tenantId, postId) {
    return db.prepare("SELECT * FROM client_links WHERE tenant_id = ? AND post_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 20").all(tenantId, postId);
  }

  function openLinks(tenantId) {
    return db.prepare("SELECT * FROM client_links WHERE tenant_id = ? AND decision IS NULL AND revoked_at IS NULL AND expires_at > ? ORDER BY expires_at").all(tenantId, now());
  }

  function replies(tenantId, { days = 14, limit = 10 } = {}) {
    return db.prepare("SELECT * FROM client_links WHERE tenant_id = ? AND decided_at > ? ORDER BY decided_at DESC, rowid DESC LIMIT ?").all(tenantId, now() - days * DAY_MS, limit);
  }

  return { create, find, status, formKey, formKeyMatches, claim, release, markCtaShown, revoke, forPost, openLinks, replies, purge, close: () => db.close() };
}
