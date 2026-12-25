/**
 * What anyone may read about PostPath itself: its own published posts, and whether its MCP server works right now.
 *
 * Only the owner workspace's `postpath` brand is ever read. Fields are copied one by one, so a new field on a post
 * stays private until someone adds it here.
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { oneLine } from "./clientLinks.js";
import { logSafe } from "./errors.js";
import { createSocialMcpServer } from "./mcp/tools.js";
import { postedText } from "./postView.js";
import { publicBase } from "./publicUrl.js";

export const PROOF_PATH = "/public/proof";
export const PROOF_BRAND = "postpath";
export const PROOF_THRESHOLD = 3;
export const PROOF_HOSTS = Object.freeze(["Claude", "ChatGPT", "Grok", "Gemini", "Cursor"]);
const PROOF_TTL_MS = 5 * 60_000;
/** A failed check is tried again sooner, so one blip does not show as an outage for five minutes. */
const FAILED_TTL_MS = 30_000;
const CHECK_TIMEOUT_MS = 5_000;
const MAX_POSTS = 10;
const TITLE_MAX = 120;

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

/** A row only when every step really happened, in order. Auto-post has no approval, so it never qualifies. */
function ledgerRow(post) {
  if (post.profile_id !== PROOF_BRAND || post.status !== "published" || post.sample_only || !isPublic(post)) return null;
  if (post.approval?.status !== "approved" || post.approval.practice) return null;
  const url = publicPostUrl(post);
  const steps = [post.created_at, post.approval.at, post.published_at].map((value) => Date.parse(value || ""));
  if (!url || steps.some(Number.isNaN) || steps[0] > steps[1] || steps[1] > steps[2]) return null;
  const [drafted, approved, published] = steps.map((at) => new Date(at).toISOString());
  return {
    platform: post.platform,
    title: oneLine(post.title || postedText(post), TITLE_MAX),
    published_url: url,
    drafted_at: drafted,
    approved_at: approved,
    published_at: published,
  };
}

export function dogfoodLedger(ownerStore) {
  const posts = ownerStore
    .listPosts({ profileId: PROOF_BRAND, status: "published" })
    .map(ledgerRow)
    .filter(Boolean)
    .sort((a, b) => b.published_at.localeCompare(a.published_at));
  return { threshold: PROOF_THRESHOLD, eligible: posts.length >= PROOF_THRESHOLD, label: "Our own account", posts: posts.slice(0, MAX_POSTS) };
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
  const local = `http://127.0.0.1:${port}`;
  const base = publicBase(env, port);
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
export function createPublicProof({ engine, env, port, now = Date.now, check = checkMcp }) {
  let cached = null;
  let expires = 0;
  let pending = null;

  async function refresh() {
    const mcpStatus = await check({ engine, env, port, now });
    cached = { dogfoodPosts: dogfoodLedger(engine.store), mcpStatus };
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

  return { read, corsHeaders };
}
