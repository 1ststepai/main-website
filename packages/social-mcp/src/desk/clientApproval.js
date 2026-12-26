/**
 * The only routes a visitor without an account can use to act on a post. They never read or set a cookie, so
 * being signed in changes nothing here, and a client link opens nothing anywhere else.
 */
import { existsSync } from "node:fs";
import { REJECT_REASONS } from "../brandMemory.js";
import { brandLogoUrl, loadBrandLogo, monogramSvg } from "../brandLogo.js";
import { CLIENT_NOTE_MAX, oneLine } from "../clientLinks.js";
import { clientApprovalPage, clientNotePage } from "../clientPage.js";
import { logSafe, mcpError } from "../errors.js";
import { contentType, hasTitle, isLater, pinDetails, postLink, postedText } from "../postView.js";
import { currentPort } from "../home.js";
import { isHostedMode, publicBase } from "../publicUrl.js";
import { assertIpLimit, clientIp } from "../rateLimit.js";
import { flagOn } from "../complianceFlags.js";
import { draftContentHash } from "../approval.js";
import { CTA_SHOWN, countGrowth } from "../growth.js";
import { clientBrandingHidden, clientLinksIncluded } from "../trial.js";
import { sendFile } from "./sendFile.js";

const PREFIX = "/client-approve";
const ROUTE = /^\/client-approve\/([A-Za-z0-9_-]{59})(?:\/(logo|shown|media\/(\d{1,2})))?$/;
const MINUTE = 60_000;

export function isClientApprovalPath(pathname) {
  return pathname === PREFIX || pathname.startsWith(`${PREFIX}/`);
}

/** The token is the client's only credential, so it must not reach a log. */
export function withoutClientToken(pathname) {
  return isClientApprovalPath(pathname) ? `${PREFIX}/[link]` : pathname;
}

/** Stricter than the owner check, which also trusts pages on this computer. */
function assertSameOrigin(req, env, port) {
  const expected = [publicBase(env, currentPort(port)), ...(isHostedMode(env) ? [] : [`http://${req.headers.host}`])].map((base) => new URL(base).origin);
  const site = String(req.headers["sec-fetch-site"] || "same-origin");
  let origin = String(req.headers.origin || "");
  if (!origin) {
    try {
      origin = new URL(String(req.headers.referer || "")).origin;
    } catch {
      origin = "";
    }
  }
  if (site !== "same-origin" || !expected.includes(origin)) throw mcpError("forbidden", "This answer did not come from the client page.", 403);
}

export function createClientApprovalRoutes({ links, runtime, env, port, fetchImpl, postAssets, sendApproved, readForm, sendText, securityHeaders, mediaHeaders }) {
  const HEADERS = { "x-robots-tag": "noindex, nofollow", "cache-control": "no-store" };
  const sendPage = (res, status, html) => sendText(res, status, html, "text/html; charset=utf-8", HEADERS);

  /** Everything the page may use, or the reason there is nothing to show. The plan is checked now, not only when the link was made. */
  function open(token) {
    const link = links.find(token);
    const tenant = link && runtime.tenants.getTenant(link.tenant_id);
    if (!tenant) return { state: "missing", code: 404 };
    const engine = runtime.engineFor(tenant.id);
    const post = engine.store.getPost(link.post_id);
    const profile = engine.store.getProfile(link.profile_id);
    let state = links.status(link, post);
    if (state === "open" && post?.platform === "youtube") state = "changed";
    if (state === "open" && (!clientLinksIncluded(tenant.plan) || !profile || profile.read_only)) state = "changed";
    return { state, code: ["approved", "changes"].includes(state) ? 200 : 410, link, engine, post, profile, whiteLabel: clientBrandingHidden(tenant) };
  }

  const viewable = (engine, post) => postAssets(engine, post).filter((asset) => asset.media_path && existsSync(asset.media_path));

  /** Only the page after an approval may carry the card, and only when the workspace has not turned branding off. */
  const notePage = (token, { state, whiteLabel }) =>
    clientNotePage(state, { whiteLabel, cardPath: state === "approved" && !whiteLabel ? `${PREFIX}/${token}/shown` : "" });

  function page(token, { link, engine, post, profile, whiteLabel }) {
    const path = `${PREFIX}/${token}`;
    const assets = viewable(engine, post);
    const ownHost = new URL(publicBase(env, currentPort(port))).host;
    let external = "";
    try {
      const url = new URL(String(post.media_url || ""));
      if (url.protocol === "https:" && url.host !== ownHost) external = url.toString();
    } catch {
      // No link to offer. The page says the media cannot be shown.
    }
    const previews = assets.length
      ? assets.map((asset, index) => ({ url: `${path}/media/${index}`, type: String(asset.mime || "").startsWith("video/") ? "video" : "image" }))
      : external
        ? [{ url: external, type: "link" }]
        : [];
    const attached = Array.isArray(post.media) && post.media.length ? post.media.length : post.media_url || post.media_path ? 1 : 0;
    const shown = previews[0]?.type;
    return clientApprovalPage({
      path,
      formKey: links.formKey(link, isLater(post.scheduled_at)),
      clientName: link.client_name,
      brandName: profile.name || "this brand",
      item: {
        platform: post.platform,
        headline: hasTitle(post.platform) ? post.title || "" : "",
        text: postedText(post),
        content_type: contentType(shown === "video" || shown === "image" ? { ...post, media_content_type: `${shown}/*` } : post),
        scheduled_at: post.scheduled_at,
        previews,
        link: postLink(post),
        pin: pinDetails(post),
      },
      expiresAt: link.expires_at,
      mediaHidden: previews.length < attached,
      whiteLabel,
    });
  }

  async function answer(req, res, token) {
    assertIpLimit(req, "client-answer", 20, MINUTE, env);
    assertSameOrigin(req, env, port);
    const body = await readForm(req, 8_000);
    const found = open(token);
    const { state, link, engine, post, whiteLabel } = found;
    const decision = body.decision === "approve" ? "approve" : body.decision === "changes" ? "changes" : "";
    const done = () => {
      res.writeHead(303, { location: `${PREFIX}/${token}`, ...securityHeaders, ...HEADERS });
      res.end();
    };
    if (["approved", "changes"].includes(state)) {
      if (decision === link.decision) return done();
      return sendPage(res, 409, clientNotePage("answered", { whiteLabel }));
    }
    if (post?.platform === "youtube") return sendPage(res, 403, clientNotePage("blocked", { whiteLabel }));
    if (state !== "open") return sendPage(res, found.code, notePage(token, found));
    if (!decision || !links.formKeyMatches(link, isLater(post.scheduled_at), body.form)) return sendPage(res, 403, clientNotePage("blocked", { whiteLabel }));
    if (decision === "approve" && !flagOn(body.authorized)) return sendPage(res, 403, clientNotePage("blocked", { whiteLabel }));
    const reason = decision === "changes" && Object.hasOwn(REJECT_REASONS, String(body.reason)) ? body.reason : "";
    const note = decision === "changes" ? oneLine(body.note, CLIENT_NOTE_MAX) : "";
    const authorizedAt = decision === "approve" ? Date.now() : null;
    const authorizedIp = decision === "approve" ? clientIp(req, env) : "";
    const revisionHash = decision === "approve" ? draftContentHash(post) : "";
    // Nothing waits between the checks above and this claim, so no edit or second answer can slip in between.
    if (!links.claim(link, { decision, reason, note, authorizedAt, authorizedIp, revisionHash })) return sendPage(res, 409, clientNotePage("answered", { whiteLabel }));
    try {
      await engine.ownerDecide({
        post_id: post.id,
        decision: decision === "approve" ? "approve" : "reject",
        scheduled_at: post.scheduled_at,
        reason,
        note,
        by: { role: "client", link_id: link.id, authorized: decision === "approve", authorized_at: authorizedAt, authorized_ip: authorizedIp, revision_hash: revisionHash },
      });
    } catch (error) {
      links.release(link);
      throw error;
    }
    if (decision === "approve") {
      try {
        await sendApproved(engine, engine.store.getPost(post.id));
      } catch (error) {
        // The approval stands. The team sees the post as approved but not sent, with a button to send it.
        console.error("[postpath] client approval was saved but not queued", logSafe(error?.code || "error"), logSafe(error?.message));
      }
    }
    return done();
  }

  /** The browser reports that it showed the card. The rule of once per 30 days is kept there, so no client is tracked here. */
  function cardShown(req, res, token) {
    assertIpLimit(req, "client-card", 20, MINUTE, env);
    assertSameOrigin(req, env, port);
    const { state, link, whiteLabel } = open(token);
    if (state === "approved" && !whiteLabel && links.markCtaShown(link)) countGrowth(runtime.ownerEngine.store, CTA_SHOWN);
    res.writeHead(204, { ...securityHeaders, ...HEADERS });
    res.end();
  }

  async function handle(req, res, url) {
    const [, token, extra, index] = ROUTE.exec(url.pathname) || [];
    try {
      if (!token || !["GET", "POST"].includes(req.method) || (extra && (req.method === "POST") !== (extra === "shown"))) {
        sendPage(res, 404, clientNotePage("missing"));
        return;
      }
      if (extra === "shown") {
        cardShown(req, res, token);
        return;
      }
      if (req.method === "POST") {
        await answer(req, res, token);
        return;
      }
      assertIpLimit(req, "client-view", 240, MINUTE, env);
      const found = open(token);
      if (!extra) {
        if (found.state === "open") sendPage(res, 200, page(token, found));
        else sendPage(res, found.code, notePage(token, found));
        return;
      }
      if (found.state !== "open") {
        sendText(res, 404, "Not found", undefined, HEADERS);
        return;
      }
      const { engine, post, profile } = found;
      if (extra === "logo") {
        const connections = engine.store.listConnections(profile.id);
        const logo = brandLogoUrl(profile, connections) ? await loadBrandLogo({ mediaDir: engine.store.homePaths.mediaDir, profile, connections, fetchImpl }) : null;
        const bytes = logo ? logo.bytes : Buffer.from(monogramSvg({ name: profile.name }));
        res.writeHead(200, { ...mediaHeaders, ...HEADERS, "content-type": logo ? logo.mime : "image/svg+xml", "content-length": bytes.length });
        res.end(bytes);
        return;
      }
      const asset = viewable(engine, post)[Number(index)];
      if (!asset) {
        sendText(res, 404, "Not found", undefined, HEADERS);
        return;
      }
      sendFile(req, res, asset, { ...mediaHeaders, ...HEADERS, "content-disposition": "inline", "cache-control": "private, no-store" });
    } catch (error) {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      const status = error?.statusCode || 500;
      if (status >= 500) console.error("[postpath] client link failed", logSafe(error?.code || "error"), logSafe(error?.message));
      sendPage(res, status, clientNotePage(status === 429 ? "busy" : status === 403 ? "blocked" : "error"));
    }
  }

  return { handle };
}
