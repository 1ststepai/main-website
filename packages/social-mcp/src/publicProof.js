/**
 * What anyone may read about PostPath itself: its own published posts, and whether its MCP server works right now.
 *
 * Only the owner workspace's `postpath` brand is ever read. Fields are copied one by one, so a new field on a post
 * stays private until someone adds it here.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { logSafe } from "./errors.js";
import { fetchHardenedHttps, sniffMediaMime } from "./mediaAssets.js";
import { resolveSafeMediaPath } from "./mediaPath.js";
import { createSocialMcpServer } from "./mcp/tools.js";
import { postedText } from "./postView.js";
import { currentPort } from "./home.js";
import { publicBase } from "./publicUrl.js";
import { scoreDraft } from "./qualityScorer.js";

export const PROOF_PATH = "/public/proof";
export const PROOF_PREVIEW_PREFIX = "/public/proof/preview/";
export const PROOF_BRAND = "postpath";
export const PROOF_THRESHOLD = 3;
export const PROOF_HOSTS = Object.freeze(["Claude", "ChatGPT", "Grok", "Gemini", "Cursor"]);
const PROOF_TTL_MS = 5 * 60_000;
/** A failed check is tried again sooner, so one blip does not show as an outage for five minutes. */
const FAILED_TTL_MS = 30_000;
const CHECK_TIMEOUT_MS = 5_000;
const MAX_POSTS = 10;
const TITLE_MAX = 120;
const SHORT_TITLE_MAX = 32;
const PREVIEW_MAX_BYTES = 8 * 1024 * 1024;
const PREVIEW_TOKEN = /^[a-f0-9]{20}$/;
const IMAGE_EXT = /\.(jpe?g|png|webp|gif)(?:$|[?#])/i;
const VIDEO_EXT = /\.(mp4|mov|m4v|webm)(?:$|[?#])/i;

/** `list_accounts` lists channels, and `get_posting_permissions` is the tool that returns `brand_brief`. */
const CORE_TOOLS = ["create_draft", "publish_post", "list_accounts", "get_posting_permissions"];
const SITE_ORIGINS = new Set(["https://postpath.dev", "https://www.postpath.dev"]);
const POST_HOSTS = { facebook: "facebook.com", instagram: "instagram.com", youtube: "youtube.com" };

function publicPostUrl(post) {
  const host = Object.hasOwn(POST_HOSTS, post.platform) ? POST_HOSTS[post.platform] : "";
  try {
    const url = new URL(String(post.published_url || ""));
    return host && url.protocol === "https:" && (url.hostname === host || url.hostname === `www.${host}`) ? url.toString() : "";
  } catch {
    return "";
  }
}

/** YouTube can keep an upload private whatever was asked for, so only its own answer counts. */
function isPublic(post) {
  return post.platform !== "youtube" || (post.privacy_status === "public" && post.published_privacy_status === "public");
}

function cleanLine(value) {
  return String(value ?? "")
    .replace(/[\p{Cc}\p{Zl}\p{Zp}\u200B\u200E\u200F\u202A-\u202E\u2060-\u206F\uFEFF]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Trim to `max` characters on a whole-word boundary. Never cuts a word in half. */
export function wholeWord(value, max) {
  const line = cleanLine(value);
  const chars = [...line];
  if (chars.length <= max) return line;
  let end = max;
  if (!/\s/.test(chars[end] || "") && !/\s/.test(chars[end - 1] || "")) {
    while (end > 0 && !/\s/.test(chars[end - 1])) end -= 1;
  }
  return chars.slice(0, end).join("").trim();
}

export function previewToken(publishedUrl) {
  return createHash("sha256").update(String(publishedUrl || "")).digest("hex").slice(0, 20);
}

function ownMediaAssetId(mediaUrl) {
  try {
    const url = new URL(String(mediaUrl || ""), "https://mcp.postpath.dev");
    const match = /^\/media\/assets\/([^/?#]+)/.exec(url.pathname);
    return match ? decodeURIComponent(match[1]) : "";
  } catch {
    return "";
  }
}

function isVideoPost(post) {
  const mime = String(post.media_content_type || "").toLowerCase();
  if (mime.startsWith("video/")) return true;
  return VIDEO_EXT.test(String(post.media_url || post.media_path || post.media_urls?.[0] || ""));
}

function imageAsset(store, assetId) {
  if (!assetId || typeof store?.getAsset !== "function") return null;
  const asset = store.getAsset(assetId);
  if (!asset?.media_path || !existsSync(asset.media_path)) return null;
  const mime = String(asset.mime || "");
  if (mime.startsWith("video/")) return null;
  if (mime.startsWith("image/") || IMAGE_EXT.test(asset.media_path) || IMAGE_EXT.test(asset.filename || "")) return asset;
  return mime ? null : asset;
}

function httpsImageUrl(value) {
  const url = String(value || "");
  if (!/^https:\/\//i.test(url) || ownMediaAssetId(url)) return "";
  return url;
}

/** Cover first for video, then the post image. Signed workspace media URLs are never published. */
export function previewSource(post, store) {
  const cover = imageAsset(store, post.thumbnail_asset_id);
  if (cover) return { kind: "file", path: cover.media_path, mime: cover.mime };
  const coverUrl = httpsImageUrl(post.thumbnail_url);
  if (coverUrl) return { kind: "remote", url: coverUrl };
  if (isVideoPost(post)) return null;

  const asset = imageAsset(store, post.media?.[0] || ownMediaAssetId(post.media_url));
  if (asset) return { kind: "file", path: asset.media_path, mime: asset.mime };
  if (post.media_path && existsSync(post.media_path) && !VIDEO_EXT.test(post.media_path)) {
    return { kind: "file", path: post.media_path, mime: post.media_content_type };
  }
  const mediaUrl = httpsImageUrl(post.media_url);
  if (mediaUrl && !VIDEO_EXT.test(mediaUrl)) return { kind: "remote", url: mediaUrl };
  return null;
}

function previewUrl(token, previewBase) {
  const path = `${PROOF_PREVIEW_PREFIX}${token}`;
  return previewBase ? `${String(previewBase).replace(/\/$/, "")}${path}` : path;
}

function clampScore(value) {
  const score = Math.round(Number(value));
  return Number.isFinite(score) ? Math.max(0, Math.min(100, score)) : null;
}

/** Use the persisted 0–100 total when present; otherwise score the published draft now. */
export function ledgerQualityScore(post) {
  const persisted = post?.quality_score;
  if (typeof persisted === "number") return clampScore(persisted) ?? 0;
  if (persisted && persisted.total != null) return clampScore(persisted.total) ?? 0;
  return clampScore(scoreDraft(post).total) ?? 0;
}

export function averageQualityScore(posts) {
  if (!posts.length) return null;
  const total = posts.reduce((sum, post) => sum + (clampScore(post.quality_score) ?? 0), 0);
  return Math.round(total / posts.length);
}

function eligiblePost(post) {
  if (post.profile_id !== PROOF_BRAND || post.status !== "published" || post.sample_only || !isPublic(post)) return null;
  if (post.approval?.status !== "approved" || post.approval.practice) return null;
  const url = publicPostUrl(post);
  const steps = [post.created_at, post.approval.at, post.published_at].map((value) => Date.parse(value || ""));
  if (!url || steps.some(Number.isNaN) || steps[0] > steps[1] || steps[1] > steps[2]) return null;
  return { post, url, steps };
}

/** A row only when every step really happened, in order. Auto-post has no approval, so it never qualifies. */
function ledgerRow(post, store, previewBase) {
  const eligible = eligiblePost(post);
  if (!eligible) return null;
  const [drafted, approved, published] = eligible.steps.map((at) => new Date(at).toISOString());
  const source = post.title || postedText(post);
  const title = wholeWord(source, TITLE_MAX);
  const token = previewToken(eligible.url);
  return {
    platform: post.platform,
    title,
    short_title: wholeWord(title, SHORT_TITLE_MAX),
    preview_url: previewSource(post, store) ? previewUrl(token, previewBase) : "",
    quality_score: ledgerQualityScore(post),
    published_url: eligible.url,
    drafted_at: drafted,
    approved_at: approved,
    published_at: published,
  };
}

function eligibleLedgerPosts(ownerStore) {
  return ownerStore
    .listPosts({ profileId: PROOF_BRAND, status: "published" })
    .filter((post) => eligiblePost(post))
    .sort((a, b) => String(b.published_at).localeCompare(String(a.published_at)));
}

export function dogfoodLedger(ownerStore, { previewBase = "" } = {}) {
  const posts = eligibleLedgerPosts(ownerStore)
    .map((post) => ledgerRow(post, ownerStore, previewBase))
    .filter(Boolean)
    .slice(0, MAX_POSTS);
  return {
    threshold: PROOF_THRESHOLD,
    eligible: posts.length >= PROOF_THRESHOLD,
    label: "Our own account",
    avg_quality_score: averageQualityScore(posts),
    posts,
  };
}

function readLocalImage(path, mediaRoot) {
  try {
    const safe = mediaRoot ? resolveSafeMediaPath(path, mediaRoot) : path;
    if (!existsSync(safe)) return null;
    const bytes = readFileSync(safe);
    const mime = sniffMediaMime(bytes);
    return mime.startsWith("image/") ? { bytes, mime } : null;
  } catch {
    return null;
  }
}

async function readRemoteImage(url, fetchImpl) {
  try {
    const result = await fetchHardenedHttps(url, fetchImpl, { maxBytes: PREVIEW_MAX_BYTES, timeoutMs: 6000 });
    const bytes = result?.bytes ? Buffer.from(result.bytes) : null;
    const mime = bytes?.length ? sniffMediaMime(bytes) : "";
    return mime.startsWith("image/") ? { bytes, mime } : null;
  } catch {
    return null;
  }
}

/** Serves a preview only for a post that is currently on the public proof ledger. */
export async function readProofPreview({ store, token, fetchImpl = fetch }) {
  if (!PREVIEW_TOKEN.test(String(token || ""))) return null;
  const match = eligibleLedgerPosts(store)
    .slice(0, MAX_POSTS)
    .find((post) => previewToken(publicPostUrl(post)) === token);
  if (!match) return null;
  const source = previewSource(match, store);
  if (!source) return null;
  if (source.kind === "file") return readLocalImage(source.path, store.homePaths?.mediaDir);
  return readRemoteImage(source.url, fetchImpl);
}

/** Lists tools through a real MCP client, the way an AI app does after it signs in. */
async function listTools({ engine, env }) {
  const { server } = createSocialMcpServer({ engine, env });
  const client = new Client({ name: "postpath-self-check", version: "1" });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  try {
    await server.connect(serverSide);
    await client.connect(clientSide);
    return (await client.listTools(undefined, { timeout: CHECK_TIMEOUT_MS })).tools.map((tool) => tool.name);
  } finally {
    await client.close();
    await server.close();
  }
}

/** The running server has to answer the requests an AI app makes first: its sign-in metadata, then /mcp without a token. */
async function checkEndpoint({ env, port, fetchImpl }) {
  const bound = currentPort(port);
  const local = `http://127.0.0.1:${bound}`;
  const base = publicBase(env, bound);
  const get = (path, init) => fetchImpl(`${local}${path}`, { ...init, redirect: "manual", signal: AbortSignal.timeout(CHECK_TIMEOUT_MS) });
  const [resource, authorization, mcp] = await Promise.all([
    get("/.well-known/oauth-protected-resource").then((res) => res.json()),
    get("/.well-known/oauth-authorization-server").then((res) => res.json()),
    get("/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: "{}" }),
  ]);
  await mcp.body?.cancel();
  return (
    resource.resource === `${base}/mcp` &&
    resource.authorization_servers?.includes(base) &&
    authorization.token_endpoint === `${base}/oauth/token` &&
    authorization.code_challenge_methods_supported?.includes("S256") &&
    mcp.status === 401 &&
    /resource_metadata=/.test(mcp.headers.get("www-authenticate") || "")
  );
}

export async function checkMcp({ engine, env, port, now = Date.now, fetchImpl = fetch }) {
  let healthy = false;
  let toolsCount = 0;
  try {
    const [tools, endpoint] = await Promise.all([listTools({ engine, env }), checkEndpoint({ env, port, fetchImpl })]);
    toolsCount = tools.length;
    healthy = endpoint && CORE_TOOLS.every((name) => tools.includes(name));
  } catch (error) {
    console.error("[postpath] MCP self-check failed", logSafe(error?.code || error?.name || "error"), logSafe(error?.message));
  }
  return { healthy, hosts: [...PROOF_HOSTS], toolsCount, lastCheckedAt: new Date(now()).toISOString() };
}

/** Everyone who asks at once shares one check, so traffic here can never become load on the vault. */
export function createPublicProof({ engine, env, port, now = Date.now, check = checkMcp, fetchImpl = fetch }) {
  let cached = null;
  let expires = 0;
  let pending = null;
  async function refresh() {
    const bound = currentPort(port);
    const mcpStatus = await check({ engine, env, port: bound, now });
    cached = { dogfoodPosts: dogfoodLedger(engine.store, { previewBase: publicBase(env, bound) }), mcpStatus };
    expires = now() + (mcpStatus.healthy ? PROOF_TTL_MS : FAILED_TTL_MS);
    return cached;
  }

  async function read() {
    if (cached && now() < expires) return cached;
    pending ||= refresh().finally(() => {
      pending = null;
    });
    return pending;
  }

  function corsHeaders(req) {
    const origin = String(req.headers.origin || "");
    return { vary: "Origin", ...(SITE_ORIGINS.has(origin) ? { "access-control-allow-origin": origin, "access-control-allow-methods": "GET" } : {}) };
  }

  async function preview(token) {
    return readProofPreview({ store: engine.store, token, fetchImpl });
  }

  return { read, corsHeaders, preview };
}
