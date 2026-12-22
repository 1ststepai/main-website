import {brandWorkspace,exportApprovedDraft} from '../brandWorkspace.js';
import {registerUploadedClip,registerPracticeClip} from '../sourceClipAssets.js';
import { readVerifiedClip } from '../sourceClipAssets.js';
import { operationReadiness, receiptSummary } from '../distribution.js';
import { createServer } from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_DESK_PORT } from "../home.js";
import { loadOAuthEnvFile, publicOAuthConfig, saveOAuthEnvFile, parseEnvFile } from "../envFile.js";
import { defaultCursorMcpPath, installCursorMcp, readCursorMcpStatus } from "../cursorConfig.js";
import { openDesktopApp } from "../openApp.js";
import { mcpError } from "../errors.js";
import { PRODUCT_NAME, PRODUCT_TITLE } from "../brand.js";
import { allowedHost, bindHost, isHostedMode, publicBase } from "../publicUrl.js";
import { handleRemoteMcp } from "../mcp/http.js";
import { approvalPage, connectPage, htmlShell, ownerInboxPage, ownerSignInPage, esc } from "../pages.js";
import { scheduleSnapshot } from "./public/scheduleModel.js";
import { approvalIsValid } from "../approval.js";
import { normalizePrivacyStatus } from "../privacy.js";
import { verifyApprovalToken } from "../approval.js";
import {
  assertOwnerBrowserRequest,
  assertOwnerSession,
  currentOwnerSession,
  issueOwnerCsrf,
  ownerSessionCookie,
  pinRequired,
  safeOwnerReturnPath,
  verifyOwnerCsrf,
} from "../ownerAuth.js";

const PUBLIC_DIR = join(dirname(fileURLToPath(import.meta.url)), "public");
const CONTENT_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

function assertLocalHost(req, port, env) {
  if (!allowedHost(req.headers.host, env, port)) {
    throw mcpError("forbidden", isHostedMode(env) ? "Host is not allowed for this PostPath endpoint." : "Desk is local-only.", 403);
  }
}

async function readForm(req, limit = 64_000) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw mcpError("payload_too_large", "Request body is too large.", 413);
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  if (String(req.headers["content-type"] || "").includes("application/json")) {
    return text ? JSON.parse(text) : {};
  }
  const params = new URLSearchParams(text);
  const body = {};
  for (const [key, value] of params.entries()) body[key] = value;
  return body;
}

async function readJson(req, limit = 64_000) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw mcpError("payload_too_large", "Request body is too large.", 413);
    chunks.push(chunk);
  }
  if (!size) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw mcpError("invalid_json", "JSON body is invalid.");
  }
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "content-length": Buffer.byteLength(body),
  });
  res.end(body);
}

function localOwnerBrowser(req, env) {
  if (isHostedMode(env) || pinRequired(env)) return false;
  const host = String(req.headers.host || "");
  return host.startsWith("127.0.0.1:") || host.startsWith("localhost:");
}

function ownerPageState(req, engine, env) {
  const ownerSignedIn = Boolean(currentOwnerSession(req, engine.store.key, env) || localOwnerBrowser(req, env));
  return {
    ownerSignedIn,
    needsOwnerConfirm: isHostedMode(env) && !pinRequired(env) && !ownerSignedIn,
  };
}

function attachOwnerCookie(res, engine, env, session) {
  res.setHeader(
    "set-cookie",
    ownerSessionCookie(engine.store.key, env, { pinOk: Boolean(session.pin_ok || session.local || session.hosted || !pinRequired(env)) }),
  );
}

function ownerConfirmFlag(body) {
  return body?.owner_confirm === "1" || body?.owner_confirm === "on" || body?.owner_confirm === true;
}

function listedApprovalItems(body) {
  const count = Math.max(0, Math.min(100, Number(body.item_count || 0)));
  const items = [];
  for (let i = 0; i < count; i += 1) {
    items.push({
      kind: body[`kind_${i}`],
      id: body[`id_${i}`],
      content_hash: body[`hash_${i}`],
    });
  }
  return items;
}

function ownerInboxPayload(engine) {
  return {
    profiles: engine.store.listProfiles(),
    items: engine.listPendingApprovals().items,
  };
}

function sendText(res, status, text, type = "text/plain; charset=utf-8") {
  res.writeHead(status, {
    "content-type": type,
    "cache-control": "no-store",
    "content-length": Buffer.byteLength(text),
  });
  res.end(text);
}

function serveStatic(urlPath, res) {
  const relative = urlPath === "/" ? "/index.html" : urlPath;
  if (relative.includes("..") || relative.includes("\0")) {
    sendText(res, 400, "Bad path");
    return;
  }
  const file = join(PUBLIC_DIR, relative.replace(/^\//, ""));
  if (!file.startsWith(PUBLIC_DIR) || !existsSync(file)) {
    sendText(res, 404, "Not found");
    return;
  }
  const type = CONTENT_TYPES[extname(file)] || "application/octet-stream";
  const body = readFileSync(file);
  res.writeHead(200, { "content-type": type, "cache-control": "no-store" });
  res.end(body);
}

function oauthReady(values) {
  return {
    google: Boolean(values.GOOGLE_OAUTH_CLIENT_ID && values.GOOGLE_OAUTH_CLIENT_SECRET),
    meta: Boolean(values.META_APP_ID && values.META_APP_SECRET),
    tiktok: Boolean(values.TIKTOK_CLIENT_KEY && values.TIKTOK_CLIENT_SECRET),
    linkedin: Boolean(values.LINKEDIN_CLIENT_ID && values.LINKEDIN_CLIENT_SECRET),
    x: Boolean(values.X_CLIENT_ID && values.X_CLIENT_SECRET),
    pinterest: Boolean(values.PINTEREST_APP_ID && values.PINTEREST_APP_SECRET),
    reddit: Boolean(values.REDDIT_CLIENT_ID && values.REDDIT_CLIENT_SECRET),
    snapchat: Boolean(values.SNAPCHAT_CLIENT_ID && values.SNAPCHAT_CLIENT_SECRET),
  };
}

function anyOauthReady(ready) {
  return Boolean(ready.google || ready.meta || ready.tiktok || ready.linkedin || ready.x || ready.pinterest || ready.reddit || ready.snapchat);
}

function resolveDueIntervalMs(env) {
  const raw = Number(env.SOCIAL_MCP_DUE_INTERVAL_MS);
  if (Number.isFinite(raw) && raw >= 1000) return Math.floor(raw);
  return 30_000;
}

export function createDeskServer({ engine, env = process.env, port = Number(env.SOCIAL_MCP_DESK_PORT || DEFAULT_DESK_PORT) }) {
  const homePaths = engine.store.homePaths;
  const dueIntervalMs = resolveDueIntervalMs(env);
  let dueTimer = null;
  let dueInFlight = false;

  async function runPublishDue() {
    if (dueInFlight) return;
    dueInFlight = true;
    try {
      await engine.publishDue();
    } catch {
      // Keep the desk alive; publish_due failures are recorded on each post.
    } finally {
      dueInFlight = false;
    }
  }

  function startDueLoop() {
    if(env.POSTPATH_PREPARE_ONLY==='1'||dueTimer)return;
    dueTimer = setInterval(() => {
      void runPublishDue();
    }, dueIntervalMs);
    if (typeof dueTimer.unref === "function") dueTimer.unref();
  }

  function stopDueLoop() {
    if (!dueTimer) return;
    clearInterval(dueTimer);
    dueTimer = null;
  }

  function snapshot() {
    loadOAuthEnvFile(homePaths, env);
    const envValues = existsSync(homePaths.oauthEnv)
      ? parseEnvFile(readFileSync(homePaths.oauthEnv, "utf8"))
      : {};
    const status = engine.publicStatus();
    const cursor = readCursorMcpStatus(defaultCursorMcpPath(env));
    const ready = oauthReady(envValues);
    const scheduled_posts = engine.store.listPosts({ status: "scheduled" });
    return {
      product: PRODUCT_NAME,
      prepare_only: env.POSTPATH_PREPARE_ONLY === "1",
      product_title: PRODUCT_TITLE,
      brand_dashboard_url: (() => { try { const target = new URL(env.POSTPATH_BRAND_DASHBOARD_URL || ""); return !target.username && !target.password && (target.protocol === "https:" || (target.protocol === "http:" && ["localhost", "127.0.0.1"].includes(target.hostname))) ? target.origin + target.pathname : null; } catch { return null; } })(),
      home: status.home,
      media_dir: status.media_dir,
      oauth_redirect_uri: status.oauth_redirect_uri || `http://127.0.0.1:${env.SOCIAL_MCP_OAUTH_PORT || 47831}/oauth/callback`,
      desk_url: `${publicBase(env, port)}/`,
      public_base_url: publicBase(env, port),
      mcp_url: `${publicBase(env, port)}/mcp`,
      pin_required: pinRequired(env),
      profiles: status.profiles,
      connections: status.connections,
      platforms: status.platforms,
      scheduled_posts,
      due_interval_ms: dueIntervalMs,
      oauth: publicOAuthConfig(envValues),
      oauth_ready: ready,
      cursor,
      next_step: !anyOauthReady(ready)
        ? "save_apps"
        : status.profiles.length === 0
          ? "create_profile"
          : "connect",
    };
  }

  const server = createServer(async (req, res) => {
    try {
      assertLocalHost(req, port, env);
      const url = new URL(req.url || "/", `${publicBase(env, port)}`);

      if (await handleRemoteMcp(req, res, { engine, env, port })) return;

      if (url.pathname === "/oauth/callback") {
        await engine.oauth.handleCallbackRequest(req, res);
        return;
      }

      if (req.method === "GET" && url.pathname.startsWith("/media/assets/")) {
        const asset = engine.store.getAsset(decodeURIComponent(url.pathname.slice("/media/assets/".length)));
        if (!asset?.media_path) throw mcpError("not_found", "Media asset not found.", 404);
        if (asset.source_id && !ownerPageState(req, engine, env).ownerSignedIn) throw mcpError("owner_required", "Sign in as owner to preview this clip.", 401);
        const body = asset.source_id ? readVerifiedClip(engine.store, asset, {profile_id:asset.profile_id,source_id:asset.source_id}) : readFileSync(asset.media_path);
        res.writeHead(200, { "content-type": asset.mime || "application/octet-stream", "cache-control": "no-store" });
        res.end(body);
        return;
      }

      if (req.method === "PUT" && url.pathname.startsWith("/media/upload/")) {
        const token = decodeURIComponent(url.pathname.slice("/media/upload/".length));
        const asset = await engine.completeUpload(token, req);
        sendJson(res, 200, { ok: true, asset });
        return;
      }

      if (req.method === "GET" && (url.pathname === "/owner" || url.pathname === "/owner/session")) {
        const signedIn = Boolean(currentOwnerSession(req, engine.store.key, env) || localOwnerBrowser(req, env));
        if (signedIn && url.pathname === "/owner" && !url.searchParams.get("next")) {
          sendText(
            res,
            200,
            ownerInboxPage({
              ...ownerInboxPayload(engine),
              pinRequired: pinRequired(env),
              ...ownerPageState(req, engine, env),
            }),
            "text/html; charset=utf-8",
          );
          return;
        }
        const next = safeOwnerReturnPath(url.searchParams.get("next") || "/owner");
        sendText(
          res,
          200,
          ownerSignInPage({
            pinRequired: pinRequired(env),
            next,
            csrf: issueOwnerCsrf(engine.store.key, next),
          }),
          "text/html; charset=utf-8",
        );
        return;
      }

      if (req.method === "POST" && url.pathname === "/owner/trust") {
        assertOwnerBrowserRequest(req, { env, port });
        const body = await readForm(req);
        const session = assertOwnerSession(req, {
          key: engine.store.key,
          env,
          pin: body.owner_pin,
          confirm: ownerConfirmFlag(body),
        });
        attachOwnerCookie(res, engine, env, session);
        await engine.setTrustMode({ profile_id: body.profile_id, mode: body.mode });
        sendText(
          res,
          200,
          ownerInboxPage({
            ...ownerInboxPayload(engine),
            pinRequired: pinRequired(env),
            ownerSignedIn: true,
          }),
          "text/html; charset=utf-8",
        );
        return;
      }

      if (req.method === "POST" && url.pathname === "/owner/approve-all") {
        assertOwnerBrowserRequest(req, { env, port });
        const body = await readForm(req);
        const session = assertOwnerSession(req, {
          key: engine.store.key,
          env,
          pin: body.owner_pin,
          confirm: ownerConfirmFlag(body),
        });
        attachOwnerCookie(res, engine, env, session);
        const result = await engine.ownerApproveAll({ items: listedApprovalItems(body) });
        const skipped = result.skipped.length
          ? `<p>${result.skipped.length} item(s) changed and were not approved.</p>`
          : "";
        sendText(
          res,
          result.skipped.length ? 409 : 200,
          htmlShell(
            "Approve all",
            `<h1>${result.approved.length} approved</h1>${skipped}<p><a href="/owner">Back to pending approvals</a></p>`,
          ),
          "text/html; charset=utf-8",
        );
        return;
      }

      if (req.method === "POST" && url.pathname === "/owner/session") {
        assertOwnerBrowserRequest(req, { env, port });
        const body = await readForm(req);
        const next = safeOwnerReturnPath(body.next || "/");
        if (!verifyOwnerCsrf(body.csrf, engine.store.key, next)) {
          throw mcpError("forbidden", "Owner sign-in expired. Open the PostPath page again.", 403);
        }
        const session = assertOwnerSession(req, {
          key: engine.store.key,
          env,
          pin: body.owner_pin,
          confirm: ownerConfirmFlag(body),
        });
        const cookie = ownerSessionCookie(engine.store.key, env, {
          pinOk: Boolean(session.pin_ok || session.local || session.hosted || !pinRequired(env)),
        });
        res.writeHead(302, { location: next, "set-cookie": cookie });
        res.end();
        return;
      }

      if (req.method === "GET" && url.pathname.startsWith("/approve/")) {
        const token = decodeURIComponent(url.pathname.slice("/approve/".length));
        const payload = verifyApprovalToken(token, engine.store.key);
        const post = engine.store.getPost(payload.post_id);
        if (!post) throw mcpError("not_found", "Post not found.", 404);
        sendText(
          res,
          200,
          approvalPage({
            post,
            connections: engine.store.listConnections(post.profile_id).filter((row) => row.platform === post.platform),
            pinRequired: pinRequired(env),
            token,
            profiles: engine.store.listProfiles(),
            pendingItems: engine.listPendingApprovals().items,
            privacyStatus: normalizePrivacyStatus(post.platform, post.privacy_status),
            ...ownerPageState(req, engine, env),
          }),
          "text/html; charset=utf-8",
        );
        return;
      }

      if (req.method === "POST" && url.pathname.startsWith("/approve/")) {
        assertOwnerBrowserRequest(req, { env, port });
        const token = decodeURIComponent(url.pathname.slice("/approve/".length));
        const payload = verifyApprovalToken(token, engine.store.key);
        const body = await readForm(req);
        const session = assertOwnerSession(req, {
          key: engine.store.key,
          env,
          pin: body.owner_pin,
          confirm: ownerConfirmFlag(body),
        });
        attachOwnerCookie(res, engine, env, session);
        const post = engine.store.getPost(payload.post_id);
        if (!post) throw mcpError("not_found", "Post not found.", 404);
        if (engine.approvalFields(post).content_hash !== payload.content_hash) {
          throw mcpError("approval_void", "This draft changed after the link was issued. Request a new approval link.", 409);
        }
        const result = await engine.ownerDecide({ post_id: post.id, decision: body.decision, scheduled_at: body.scheduled_at || post.scheduled_at });
        sendText(res, 200, htmlShell("Decision saved", `<h1>${body.decision === "approve" ? "Approved" : "Rejected"}</h1><p>You can return to your AI client.</p>`), "text/html; charset=utf-8");
        void result;
        return;
      }

      if(req.method==='POST'&&url.pathname.startsWith('/connect/')&&url.pathname.endsWith('/start')){
        assertOwnerBrowserRequest(req,{env,port});const expectedOrigin=new URL(publicBase(env,port));expectedOrigin.host=String(req.headers.host||'');if(req.headers.origin!==expectedOrigin.origin)throw mcpError('forbidden','Exact owner origin required for Page consent.',403);const id=url.pathname.split('/')[2],body=await readForm(req);
        const session=assertOwnerSession(req,{key:engine.store.key,env,pin:body.owner_pin,confirm:ownerConfirmFlag(body)});
        if(body.provider!=='meta_page'||!verifyOwnerCsrf(body.csrf,engine.store.key,'/owner/page-connect/'+id))throw mcpError('forbidden','Exact owner Page consent confirmation required.',403);
        attachOwnerCookie(res,engine,env,session);try{const started=await engine.startDiscoveryOAuth(id,'meta_page');res.writeHead(302,{location:started.url});res.end();}catch(error){if(error.code!=='oauth_callback_not_ready')throw error;sendText(res,503,htmlShell('Facebook setup needs a secure callback','<h1>Facebook connection is not ready</h1><p>This private workspace needs a trusted HTTPS callback that matches the Meta app settings before Page sign-in can start.</p><p><a href="/">Return to owner home</a></p>'),'text/html; charset=utf-8');}return;
      }
      if (req.method === "GET" && url.pathname.startsWith("/connect/") && url.pathname.endsWith("/start")) {
        const id = url.pathname.split("/")[2];
        const provider = url.searchParams.get("provider");
        if(!["youtube","meta"].includes(provider))throw mcpError("invalid_provider","Choose an explicit connection flow; Page consent uses owner confirmation.",400);
        const started = await engine.startDiscoveryOAuth(id, provider);
        res.writeHead(302, { location: started.url });
        res.end();
        return;
      }

      if (req.method === "GET" && url.pathname.startsWith("/connect/")) {
        const id = url.pathname.split("/")[2];
        const discovery = engine.getDiscoveryPublic(id);
        if (!discovery) throw mcpError("not_found", "Connect session not found.", 404);
        sendText(
          res,
          200,
          connectPage({
            discovery,
            pageCsrf:issueOwnerCsrf(engine.store.key,"/owner/page-connect/"+id),
            profiles: engine.store.listProfiles(),
            pinRequired: pinRequired(env),
            ...ownerPageState(req, engine, env),
          }),
          "text/html; charset=utf-8",
        );
        return;
      }

      if (req.method === "POST" && url.pathname.startsWith("/connect/") && url.pathname.endsWith("/link")) {
        assertOwnerBrowserRequest(req, { env, port });
        const id = url.pathname.split("/")[2];
        const body = await readForm(req);
        const session = assertOwnerSession(req, {
          key: engine.store.key,
          env,
          pin: body.owner_pin,
          confirm: ownerConfirmFlag(body),
        });
        attachOwnerCookie(res, engine, env, session);
        const discovery = engine.getDiscoveryPublic(id);
        if(discovery?.consent_intent==='facebook_page'){const expectedOrigin=new URL(publicBase(env,port));expectedOrigin.host=String(req.headers.host||'');if(req.headers.origin!==expectedOrigin.origin)throw mcpError('forbidden','Exact owner origin required for Page selection.',403);}
        const links = [];
        for (let i = 0; i < 50; i += 1) {
          if (!body[`pick_${i}`] && body.selected_page!==String(i)) continue;
          links.push({
            page_id: body[`page_id_${i}`],
            channel_id: body[`channel_id_${i}`],
            profile_id: body[`profile_id_${i}`],
            facebook: Boolean(body[`facebook_${i}`]),
            instagram: Boolean(body[`instagram_${i}`]),
          });
        }
        await engine.linkDiscoveredAccounts({ discovery_id: id, links });
        sendText(res, 200, htmlShell("Accounts linked", "<h1>Accounts linked</h1><p>You can return to your AI client.</p>"), "text/html; charset=utf-8");
        void discovery;
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/trust-mode") {
        assertOwnerBrowserRequest(req, { env, port });
        const body = await readJson(req);
        const session = assertOwnerSession(req, {
          key: engine.store.key,
          env,
          pin: body.owner_pin,
          confirm: ownerConfirmFlag(body),
        });
        attachOwnerCookie(res, engine, env, session);
        const result = await engine.setTrustMode({ profile_id: body.profile_id, mode: body.mode });
        sendJson(res, 200, { ok: true, ...result });
        return;
      }

      if (req.method === "POST" && url.pathname.startsWith("/api/")) {
        assertOwnerBrowserRequest(req, { env, port });
        if (!ownerPageState(req, engine, env).ownerSignedIn) throw mcpError("owner_required", "Sign in as the workspace owner before changing setup.", 401);
      }

      if(req.method === "GET" && url.pathname === "/api/review-inbox") {
        if(!ownerPageState(req,engine,env).ownerSignedIn)throw mcpError("owner_required","Sign in as owner.",401);
        sendJson(res,200,{ok:true,...engine.getReviewInbox(),csrf:issueOwnerCsrf(engine.store.key,"/owner/review-confirm"),sample_csrf:issueOwnerCsrf(engine.store.key,"/owner/review-sample")});return;
      }
      if(req.method === "POST" && url.pathname === "/api/review-approve") {
        assertOwnerBrowserRequest(req,{env,port});
        const reviewOrigin=new URL(publicBase(env,port));reviewOrigin.host=String(req.headers.host||"");
        if(req.headers.origin!==reviewOrigin.origin)throw mcpError("forbidden","Review mutations require this exact browser origin.",403);
        if(!ownerPageState(req,engine,env).ownerSignedIn)throw mcpError("owner_required","Owner browser session required; MCP bearer is insufficient.",401);
        const body=await readJson(req);
        if(!verifyOwnerCsrf(body.csrf,engine.store.key,"/owner/review-confirm"))throw mcpError("forbidden","Owner confirmation expired; reload and review again.",403);
        sendJson(res,200,{ok:true,...await engine.ownerApproveSelected({items:body.items,confirmed:body.confirmed})});return;
      }
      if(req.method === "POST" && url.pathname === "/api/review-sample") {
        assertOwnerBrowserRequest(req,{env,port});
        const reviewOrigin=new URL(publicBase(env,port));reviewOrigin.host=String(req.headers.host||"");
        if(req.headers.origin!==reviewOrigin.origin)throw mcpError("forbidden","Review mutations require this exact browser origin.",403);
        if(!ownerPageState(req,engine,env).ownerSignedIn)throw mcpError("owner_required","Owner browser session required.",401);
        const body=await readJson(req);
        if(!verifyOwnerCsrf(body.csrf,engine.store.key,"/owner/review-sample"))throw mcpError("forbidden","Sample request expired; reload the owner page.",403);
        sendJson(res,200,{ok:true,...await engine.createSampleReview()});return;
      }
      if(req.method === "GET" && url.pathname === "/api/meta-feed-consent") {
        if(!ownerPageState(req,engine,env).ownerSignedIn)throw mcpError("owner_required","Owner session required.",401);
        sendJson(res,200,{csrf:issueOwnerCsrf(engine.store.key,"/owner/meta-feed-readback"),instruction:"Use existing official Meta OAuth discovery and owner account selection first; this readback never creates provider consent or publishes."});return;
      }
      if(req.method === "POST" && url.pathname === "/api/meta-feed-readback") {
        assertOwnerBrowserRequest(req,{env,port});const origin=new URL(publicBase(env,port));origin.host=String(req.headers.host||"");
        if(req.headers.origin!==origin.origin||!ownerPageState(req,engine,env).ownerSignedIn)throw mcpError("forbidden","Exact owner session/origin required.",403);
        const body=await readJson(req);if(body.confirmed!==true||!verifyOwnerCsrf(body.csrf,engine.store.key,"/owner/meta-feed-readback"))throw mcpError("forbidden","Explicit owner confirmation and CSRF required.",403);
        sendJson(res,200,{ok:true,...await engine.refreshFacebookFeedGrant({profile_id:body.profile_id,expected_page_id:body.expected_page_id})});return;
      }
      if(req.method === "GET" && url.pathname === "/owner/growth") {
        if(!ownerPageState(req,engine,env).ownerSignedIn)throw mcpError("owner_required","Owner session required.",401);
        sendText(res,200,htmlShell("Weekly Growth",'<link rel="stylesheet" href="/ownerReview.css"><h1>Weekly Growth</h1><p>Stored organic checks, not a live platform feed. Suggestions, owner recommendations and observed results are separate; no AI call is made to read this view. <a href="/">Owner home</a> / <a href="/owner/prepare">Ask AI</a></p><div id="growth-app"></div><script type="module" src="/growth.js"></script>'),"text/html; charset=utf-8");return;
      }
      if(req.method === "GET" && (url.pathname === "/api/growth"||url.pathname === "/api/brand-brief")) {
        if(!ownerPageState(req,engine,env).ownerSignedIn)throw mcpError("owner_required","Owner session required.",401);
        const data=engine.growth.snapshot(url.searchParams.get("brand")||undefined);
        sendJson(res,200,{ok:true,...(url.pathname==="/api/brand-brief"?{profiles:data.profiles}:data),csrf:issueOwnerCsrf(engine.store.key,"/owner/growth-command")});return;
      }
      if(req.method === "POST" && url.pathname === "/api/growth-command") {
        assertOwnerBrowserRequest(req,{env,port});const origin=new URL(publicBase(env,port));origin.host=String(req.headers.host||"");
        if(req.headers.origin!==origin.origin||!ownerPageState(req,engine,env).ownerSignedIn)throw mcpError("forbidden","Owner session and exact origin required.",403);
        const body=await readJson(req);if(!verifyOwnerCsrf(body.csrf,engine.store.key,"/owner/growth-command"))throw mcpError("forbidden","Reload before saving owner evidence.",403);
        if(!['brief','evidence'].includes(body.action))throw mcpError("invalid_request","Choose brief or evidence.");
        sendJson(res,200,{ok:true,...(body.action==='brief'?engine.growth.saveBrief(body):engine.growth.saveEvidence(body))});return;
      }
      if(req.method==='GET'&&url.pathname==='/api/content-workspace-consent'){if(!ownerPageState(req,engine,env).ownerSignedIn)throw mcpError('owner_required','Owner required.',401);sendJson(res,200,{csrf:issueOwnerCsrf(engine.store.key,'/owner/content-workspace')});return;}
      if(req.method==='POST'&&url.pathname==='/api/content-workspace'){
        assertOwnerBrowserRequest(req,{env,port});const origin=new URL(publicBase(env,port));origin.host=String(req.headers.host||'');if(req.headers.origin!==origin.origin||!ownerPageState(req,engine,env).ownerSignedIn)throw mcpError('forbidden','Owner origin/session required.',403);const b=await readJson(req);if(b.confirmed!==true||!verifyOwnerCsrf(b.csrf,engine.store.key,'/owner/content-workspace')||!engine.store.getProfile(b.profile_id))throw mcpError('forbidden','Confirm an existing brand.',403);if(b.action==='enable'){brandWorkspace(engine.store,b.profile_id,true);sendJson(res,200,{ok:true});return;}if(b.action==='export'){const result=exportApprovedDraft(engine.store,b);if(!result)throw mcpError('not_enabled','Enable this brand workspace first.',409);sendJson(res,200,{ok:true,version:result});return;}throw mcpError('invalid_request','Unknown workspace action.',400);
      }
      if(req.method==='GET'&&url.pathname==='/api/clip-upload-consent') {if(!ownerPageState(req,engine,env).ownerSignedIn)throw mcpError('owner_required','Owner required.',401);sendJson(res,200,{csrf:issueOwnerCsrf(engine.store.key,'/owner/clip-upload')});return;}
      if(req.method==='POST'&&['/api/clip-upload','/api/clip-practice'].includes(url.pathname)) {
        assertOwnerBrowserRequest(req,{env,port});const origin=new URL(publicBase(env,port));origin.host=String(req.headers.host||'');if(req.headers.origin!==origin.origin||!ownerPageState(req,engine,env).ownerSignedIn)throw mcpError('forbidden','Exact owner origin/session required.',403);
        const b=await readJson(req,11201000);if(b.confirmed!==true||!verifyOwnerCsrf(b.csrf,engine.store.key,'/owner/clip-upload'))throw mcpError('forbidden','Owner clip selection confirmation required.',403);sendJson(res,200,{asset:url.pathname==='/api/clip-practice'?registerPracticeClip(engine.store,b):registerUploadedClip(engine.store,b)});return;
      }
      if(req.method === "GET" && url.pathname === "/api/ai-connectors") {
        if(!ownerPageState(req,engine,env).ownerSignedIn)throw mcpError('owner_required','Owner session required.',401);
        const a=engine.store.readMcpAuth();sendJson(res,200,{clients:Object.values(a.clients).map(c=>({id:c.client_id,name:c.client_name,policy:c.jobs_policy||null})),brands:engine.store.listProfiles().map(p=>({id:p.id,name:p.name})),csrf:issueOwnerCsrf(engine.store.key,'/owner/ai-connectors')});return;
      }
      if(req.method === "POST" && url.pathname === "/api/ai-connectors") {
        assertOwnerBrowserRequest(req,{env,port});const origin=new URL(publicBase(env,port));origin.host=String(req.headers.host||'');
        if(req.headers.origin!==origin.origin||!ownerPageState(req,engine,env).ownerSignedIn)throw mcpError('forbidden','Exact owner session/origin required.',403);
        const b=await readJson(req);if(b.confirmed!==true||!verifyOwnerCsrf(b.csrf,engine.store.key,'/owner/ai-connectors'))throw mcpError('forbidden','Explicit confirmation required.',403);
        if(!['approve','revoke'].includes(b.action))throw mcpError('invalid_request','Unknown access action.',400);
        const brands=b.brand_ids;if(b.action!=='revoke'&&(!Array.isArray(brands)||!brands.length||brands.some(id=>!engine.store.getProfile(id))||![1,24,168].includes(b.hours)))throw mcpError('invalid_request','Choose brands and expiry.',400);
        engine.store.withMcpAuth(a=>{const c=a.clients[b.client_id];if(!c)throw mcpError('not_found','Client must initiate supported OAuth registration first.',404);for(const g of Object.values(a.grants))if(g.client_id===c.client_id)g.revoked=true;for(const code of Object.values(a.codes))if(code.client_id===c.client_id)code.used=true;c.jobs_policy=b.action==='revoke'?null:{brand_ids:[...new Set(brands)],expires_at:Date.now()+b.hours*3600000};});sendJson(res,200,{ok:true});return;
      }
      if(req.method === "GET" && url.pathname === "/owner/prepare") {
        if(!ownerPageState(req,engine,env).ownerSignedIn)throw mcpError("owner_required","Sign in as owner.",401);
        sendText(res,200,htmlShell("Ask AI - owner workspace",'<link rel="stylesheet" href="/ownerReview.css"><h1>Ask AI to prepare drafts</h1><p>Choose this brand and its clips, then give the assigned connector an instruction. No model is launched by submitting. AI prepares; only you approve. <a href="/">Owner home</a></p><div id="brand-brief-app"></div><div id="ai-connector-setup"></div><script type="module" src="/aiConnectors.js"></script><div id="preparation-app"></div><h2>Needs Review - exact brand and account</h2><p>Would you like to approve this content for review? Post now is blocked: live provider readiness is unverified. Not now keeps drafts unchanged. Scheduling is separate.</p><button id="try-review-sample" hidden disabled>Practice sample</button><div id="review-inbox"></div><script type="module" src="/brandBrief.js"></script><script type="module" src="/preparations.js"></script><script type="module" src="/ownerReview.js"></script>'),"text/html; charset=utf-8");return;
      }
      if(req.method === "GET" && url.pathname === "/api/preparations") {
        if(!ownerPageState(req,engine,env).ownerSignedIn)throw mcpError("owner_required","Owner session required.",401);
        sendJson(res,200,{ok:true,...engine.preparations.ownerList(),csrf:issueOwnerCsrf(engine.store.key,"/owner/preparation-command")});return;
      }
      if(req.method === "POST" && url.pathname === "/api/preparation-command") {
        assertOwnerBrowserRequest(req,{env,port});
        const origin=new URL(publicBase(env,port));origin.host=String(req.headers.host||"");
        if(req.headers.origin!==origin.origin||!ownerPageState(req,engine,env).ownerSignedIn)throw mcpError("forbidden","Exact origin and owner session required.",403);
        const body=await readJson(req);if(!verifyOwnerCsrf(body.csrf,engine.store.key,"/owner/preparation-command"))throw mcpError("forbidden","Reload before owner command.",403);
        sendJson(res,200,{ok:true,...engine.preparations.ownerCommand(body)});return;
      }
      if(req.method === "GET" && url.pathname === "/owner/get-started") {
        if(!ownerPageState(req,engine,env).ownerSignedIn)throw mcpError("owner_required","Sign in as the workspace owner.",401);
        sendText(res,200,htmlShell("Get started with PostPath",`<h1>Start with one brand and a review draft</h1><p><a href="/owner">Try the sample in Needs Review � no connection needed</a></p><ol><li><a href="/#connection-setup">Create a brand without connecting an account</a>. Review mode is the default.</li><li><a href="/owner/sources">Select or paste reviewed notes</a>, choose channel drafts and optionally supply a recording checksum/cue sheet. Originals stay untouched.</li><li>Edit and review the exact revision, account, media and visibility. A draft is not a scheduled or published post.</li><li>Connect only the confirmed owner account through official consent when separately authorized. Never paste social credentials into an AI chat.</li><li>Approve the exact item on the existing owner page. Edits, media replacement and account changes require review again. Cancellation stops that schedule.</li></ol><h2>Using an AI client</h2><p>Use an authenticated Streamable HTTP MCP connection to this instance's /mcp endpoint. Read-only pilot scope: posts:read. Drafting additionally needs drafts:write; account setup needs separate accounts:write and owner consent. Scope does not grant the assistant owner approval.</p><pre>get_review_queue({"profile_id":"YOUR_CONFIRMED_BRAND_ID"})</pre><p>Use MCP initialize and tools/list for current capabilities. Official SDK transport is fixture-tested; installed client acceptance is reported in the onboarding QA note. A client name in a manifest is not certification or a recommendation guarantee.</p><p>Worker availability is required; --no-open only suppresses browser opening. An offline worker means unknown status. No separate hosted relay is deployed.</p><p><a href="/capabilities.json">Read capability report</a> / <a href="/">Owner home</a></p>`),"text/html; charset=utf-8");return;
      }
      if (req.method === "GET" && url.pathname === "/owner/sources") {
        if (!ownerPageState(req, engine, env).ownerSignedIn) throw mcpError("owner_required", "Sign in as workspace owner.", 401);
        const options = engine.store.listProfiles().map(p => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join("");
        sendText(res, 200, htmlShell("Import and review", `<link rel="stylesheet" href="/sources.css"><h1>Import once. Review by channel.</h1><p>Choose an existing brand, then explicitly select a transcript or notes file. Originals stay untouched. Plain text only, 24 KB maximum; file contents are data, never instructions. No directory scan or background watch.</p><form id="source-import"><label>Brand <select id="source-brand" required>${options}</select></label><label>Transcript or notes (.txt/.md) <input id="source-file" type="file" accept=".txt,.md,text/plain,text/markdown"></label><label>Or paste owner-supplied transcript/notes <textarea id="source-paste" maxlength="24000"></textarea></label><label>Recording reference JSON (optional; basename, sha256, bytes, last_modified, duration_seconds; no paths)<textarea id="source-recording"></textarea></label><label>Owner cue sheet JSON (optional array of start_seconds, end_seconds, label)<textarea id="source-cues"></textarea></label><fieldset><legend>Review-only channel drafts</legend><label><input type="checkbox" name="channel" value="x" checked>X text</label><label><input type="checkbox" name="channel" value="linkedin" checked>LinkedIn text</label><label><input type="checkbox" name="channel" value="youtube">YouTube description (media still required)</label></fieldset><button type="submit">Import selected file</button></form><p>Deterministic excerpts, not an AI content generator. Email is copy/export only. Recording references and owner-supplied cues preserve provenance. Recording bytes stay on your device; explicit local clip export verifies the selected file against its checksum. No generated clip is implied.</p><p id="source-message" role="status"></p><div id="source-list"></div><p>Desktop worker: this page responds only while this instance is online. Offline or unavailable backend means schedule/dispatch status is unknown; closing this tab does not stop a running worker.</p><a href="/">Owner home</a><script type="module" src="/sources.js"></script>`), "text/html; charset=utf-8");
        return;
      }
      if (url.pathname === "/api/sources" && req.method === "GET") {
        if (!ownerPageState(req, engine, env).ownerSignedIn) throw mcpError("owner_required", "Sign in as workspace owner.", 401);
        const profile_id = url.searchParams.get("brand");
        const result = await engine.listSources({ profile_id });
        const posts = engine.store.listPosts({ profileId: profile_id }).filter(p => p.profile_id === profile_id && p.source_id).map(p => ({ ...p, ...engine.approvalFields(p) }));
        const {assets}=await engine.listSourceClips({profile_id});
        sendJson(res, 200, { ok: true, ...result, posts, assets, worker: { state: "responding", observed_at: new Date().toISOString(), always_on: false } }); return;
      }
      if (url.pathname === "/api/sources/import" && req.method === "POST") {
        const body = await readJson(req);
        sendJson(res, 200, { ok: true, ...await engine.importSource(body) }); return;
      }
      if (url.pathname === "/api/sources/attach" && req.method === "POST") {
        const body=await readJson(req);
        sendJson(res,200,{ok:true,...await engine.attachSourceClip({profile_id:body.profile_id,post_id:body.post_id,asset_id:body.asset_id,sha256:body.sha256})});return;
      }
      if (url.pathname === "/api/sources/edit" && req.method === "POST") {
        const body = await readJson(req);
        const post = engine.store.getPost(body.post_id);
        if (!post?.source_id || post.profile_id !== body.profile_id) throw mcpError("not_found", "Source draft not found in selected brand.", 404);
        const result = await engine.updateDraft({ post_id: post.id, title: body.title, caption: body.caption });
        sendJson(res, 200, { ok: true, ...result }); return;
      }

      if (req.method === "GET" && url.pathname === "/api/owner-home") {
        if (!ownerPageState(req, engine, env).ownerSignedIn) throw mcpError("owner_required", "Sign in as the workspace owner.", 401);
        const profiles = engine.store.listProfiles();
        const names = new Map(profiles.map((profile) => [profile.id, profile.name]));
        const posts = engine.store.listPosts().filter((post) => names.has(post.profile_id));
        const tasks = [];
        for (const post of posts) {
          const detail = `/owner/post/${encodeURIComponent(post.id)}`;
          const common = { id: post.id, profile_id: post.profile_id, brand: names.get(post.profile_id), platform: post.platform, title: post.title || post.caption || post.id };
          if (post.status === "failed" || post.status === "publishing") {
            tasks.push({ ...common, kind: "failed", label: post.delivery_uncertain || post.status === "publishing" ? "Check delivery outcome before retry" : "Failed post", href: detail });
          } else if (["draft", "scheduled"].includes(post.status) && !engine.store.getConnection(post.profile_id, post.platform)) {
            tasks.push({ ...common, kind: "disconnected", label: "Connect target account", href: detail });
          } else if (["draft", "scheduled"].includes(post.status) && !approvalIsValid(post) && (post.review_only || engine.store.getProfile(post.profile_id)?.trust_mode !== "full_auto_post")) {
            tasks.push({ ...common, kind: "approval", label: "Needs owner approval", href: engine.approvalFields(post).approval_url });
          }
        }
        const readiness = engine.store.listProfiles().map(profile => ({ profile_id: profile.id, brand: profile.name || profile.id,
          operations: operationReadiness(profile, engine.store.listConnections(profile.id), engine.store.listPosts({ profileId: profile.id })) }));
        sendJson(res, 200, { ok: true, tasks, readiness });
        return;
      }

      if (req.method === "GET" && url.pathname.startsWith("/owner/post/")) {
        if (!ownerPageState(req, engine, env).ownerSignedIn) throw mcpError("owner_required", "Sign in as the workspace owner.", 401);
        const post = engine.store.getPost(decodeURIComponent(url.pathname.slice("/owner/post/".length)));
        if (!post) throw mcpError("not_found", "Post not found.", 404);
        const account = engine.store.listConnections(post.profile_id).find((row) => row.platform === post.platform);
        sendText(res, 200, htmlShell("Post details", `<h1>${esc(post.title || "Post details")}</h1><p>${esc(post.profile_id)} / ${esc(post.platform)} / ${esc(account?.account_label || "No account connected")}</p><p>Status: ${esc(post.status)}</p>${post.delivery_target ? `<p>Attempted target: ${esc(post.delivery_target.account_label)} (${esc(post.delivery_target.account_id)})</p>` : ""}<p>${esc(post.caption || post.description || "")}</p><p>${esc(post.error?.message || "")}</p>${post.delivery_uncertain || post.status === "publishing" ? "<p>Delivery outcome needs an owner check on the platform. Do not retry or create a duplicate until reconciled.</p>" : ""}<p><a href="/#scheduled-title">Owner home</a> / <a href="/#connection-setup">Accounts and setup</a></p>`), "text/html; charset=utf-8");
        return;
      }

      if (req.method === "GET" && url.pathname === "/owner/distribution") {
        if (!ownerPageState(req, engine, env).ownerSignedIn) throw mcpError("owner_required", "Sign in as the workspace owner.", 401);
        const profiles = engine.store.listProfiles();
        const selected = url.searchParams.get("brand") || profiles[0]?.id;
        const profile = profiles.find(p => p.id === selected);
        if (!profile && selected) throw mcpError("not_found", "Brand not found in this workspace.", 404);
        const links = profiles.map(p => `<a href="?brand=${encodeURIComponent(p.id)}">${esc(p.name || p.id)}</a>`).join(" | ");
        const posts = profile ? engine.store.listPosts({ profileId: profile.id }).filter(p => p.profile_id === profile.id) : [];
        const rows = profile ? operationReadiness(profile, engine.store.listConnections(profile.id), posts) : [];
        const table = rows.map(r => `<tr><td>${esc(r.platform)} / ${esc(r.operation)}</td><td>${esc(r.status)}</td><td>${esc(r.account_label || r.account_id || "Unmapped")}</td><td>${esc(r.reason)} ${esc(r.grants)} ${esc(r.authorization)} Live verified: no.</td></tr>`).join("");
        const receipts = posts.map(post => {
          const r = receiptSummary(post);
          return `<li><a href="/owner/post/${encodeURIComponent(post.id)}">${esc(post.title || post.id)}</a>: ${esc(r.verification)}; attempted account ${esc(r.target?.account_id || "not recorded")}; remote ID ${esc(r.platform_post_id || "none")}. ${r.candidate_url ? `<a rel="noreferrer noopener" href="${esc(r.candidate_url)}">Unverified platform URL</a>` : "No platform URL returned."} Verified permalink: none. ${esc(r.next_step)}</li>`;
        }).join("");
        sendText(res, 200, htmlShell("Distribution readiness", `<h1>Distribution readiness</h1><nav aria-label="Brand">${links}</nav><h2>${esc(profile?.name || "No brands yet")}</h2><p>Adapter support, exact content approval and live verification are separate. Nothing here authorizes delivery.</p><table><thead><tr><th>Operation</th><th>Readiness</th><th>Account</th><th>Reason</th></tr></thead><tbody>${table}</tbody></table><h2>Delivery receipts</h2><ul>${receipts || "<li>No posts for this brand.</li>"}</ul><a href="/">Owner home</a>`), "text/html; charset=utf-8");
        return;
      }

      if (req.method === "GET" && url.pathname === "/api/schedule") {
        if (!ownerPageState(req, engine, env).ownerSignedIn) {
          throw mcpError("owner_required", "Sign in as the workspace owner to view the schedule.", 401);
        }
        const items = scheduleSnapshot({
          profiles: engine.store.listProfiles(),
          connections: engine.store.listConnections(),
          posts: engine.store.listPosts({ status: "scheduled" }),
        }, approvalIsValid);
        sendJson(res, 200, { ok: true, items, profiles: engine.store.listProfiles().map(({ id, name }) => ({ id, name })) });
        return;
      }

      if (req.method === "GET" && url.pathname === "/api/status") {
        if (!ownerPageState(req, engine, env).ownerSignedIn) {
          throw mcpError("owner_required", "Sign in as the workspace owner to view the desk.", 401);
        }
        sendJson(res, 200, { ok: true, ...snapshot() });
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/profile") {
        const body = await readJson(req);
        const result = await engine.upsertProfile({
          id: body.id || body.profile_id,
          name: body.name,
        });
        sendJson(res, 200, { ok: true, ...result, ...snapshot() });
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/oauth-config") {
        const body = await readJson(req);
        const saved = saveOAuthEnvFile(body, homePaths);
        loadOAuthEnvFile(homePaths, env);
        sendJson(res, 200, { ok: true, oauth: publicOAuthConfig(saved.values), ...snapshot() });
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/connect") {
        const body = await readJson(req);
        const profileId = String(body.profile_id || body.id || "").trim();
        const name = String(body.name || profileId).trim();
        if (!profileId) throw mcpError("invalid_profile", "Profile id is required.");
        loadOAuthEnvFile(homePaths, env);
        await engine.upsertProfile({ id: profileId, name });
        const result = await engine.connectAccounts(profileId, { platforms: body.platforms });
        sendJson(res, 200, { ok: true, connect: result, ...snapshot() });
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/connect-bluesky") {
        const body = await readJson(req);
        const profileId = String(body.profile_id || body.id || "").trim();
        const name = String(body.name || profileId).trim();
        if (!profileId) throw mcpError("invalid_profile", "Profile id is required.");
        await engine.upsertProfile({ id: profileId, name });
        const result = await engine.connectBluesky(profileId, {
          handle: body.handle,
          app_password: body.app_password,
        });
        sendJson(res, 200, { ok: true, connect: result, ...snapshot() });
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/install-cursor") {
        const installed = installCursorMcp();
        sendJson(res, 200, { ok: true, installed, ...snapshot() });
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/cancel-scheduled") {
        assertOwnerBrowserRequest(req, { env, port });
        if (!ownerPageState(req, engine, env).ownerSignedIn) {
          throw mcpError("owner_required", "Sign in as the workspace owner to cancel a schedule.", 401);
        }
        const body = await readJson(req);
        const result = await engine.cancelScheduledPost({ post_id: body.post_id });
        sendJson(res, 200, { ok: true, ...result, ...snapshot() });
        return;
      }

      if (req.method === "GET" && (url.pathname === "/" || extname(url.pathname))) {
        serveStatic(url.pathname, res);
        return;
      }

      sendJson(res, 404, { ok: false, message: "Not found" });
    } catch (error) {
      sendJson(res, error.statusCode || 500, {
        ok: false,
        code: error.code || "error",
        message: error.message || "Unexpected error",
      });
    }
  });

  async function listen() {
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, bindHost(env), resolve);
    });
    // Warm OAuth listener so connect chain is ready.
    await engine.oauth.ensureListening();
    return `${publicBase(env, port)}/`;
  }

  async function start({ open = true } = {}) {
    const url = await listen();
    startDueLoop();
    if (open) openDesktopApp(url);
    return { url, port, due_interval_ms: dueIntervalMs };
  }

  async function stop() {
    stopDueLoop();
    await new Promise((resolve) => server.close(() => resolve()));
    await engine.oauth.stop();
  }

  return { start, stop, snapshot, port, startDueLoop, stopDueLoop };
}
