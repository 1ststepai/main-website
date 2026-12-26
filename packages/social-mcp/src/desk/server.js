import { createServer } from "node:http";
import { createHash, timingSafeEqual } from "node:crypto";
import { readFileSync, existsSync } from "node:fs";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_DESK_PORT, listenPort } from "../home.js";
import { loadOAuthEnvFile, publicOAuthConfig, saveOAuthEnvFile, parseEnvFile } from "../envFile.js";
import { installCursorMcp, readCursorMcpStatus } from "../cursorConfig.js";
import { openDesktopApp } from "../openApp.js";
import { logSafe, mcpError } from "../errors.js";
import { PRODUCT_NAME, PRODUCT_TITLE } from "../brand.js";
import { SOCIAL_CALLBACK_PATHS, allowedHost, bindHost, isHostedMode, publicBase } from "../publicUrl.js";
import { disconnectApp, listConnectedApps } from "../mcp/auth.js";
import { closeGrantSessions, handleRemoteMcp } from "../mcp/http.js";
import {
  approvalPage,
  beginnerGuidePage,
  clientLinkReadyPage,
  billingCancelPage,
  billingConfirmingPage,
  billingSuccessPage,
  billingUnavailablePage,
  connectPage,
  esc,
  checkoutConsentPage,
  foundingSoldOutPage,
  foundingThankYouPage,
  htmlShell,
  legacyPinSignInPage,
  magicLinkConfirmPage,
  magicLinkSentPage,
  messagePage,
  ownerSignInPage,
  sandboxSignInPage,
  workspacePage,
  workspaceSignInPage,
  resolveWorkspaceTab,
} from "../pages.js";
import { SETUP_INCOMPLETE_COPY, connectionsSetupState, publicErrorPayload } from "../p0/index.js";
import { clientVersion, createClientLinkStore } from "../clientLinks.js";
import { createRuntime } from "../runtime.js";
import { CONSENT_HEADERS, SECURITY_HEADERS } from "../securityHeaders.js";
import { applyThemeToHtml, themeFromRequest } from "../theme.js";
import { memberMayRequest, roleCan, roleLabel } from "../team.js";
import { createClientApprovalRoutes, isClientApprovalPath, withoutClientToken } from "./clientApproval.js";
import { sendFile } from "./sendFile.js";
import { createTeamRoutes } from "./teamRoutes.js";
import { retirePinAccess } from "../provenEmail.js";
import { OWNER_TENANT_ID, clearTenantCookieHeader, publicSignupAllowed, sandboxSignInAvailable } from "../tenants.js";
import {
  clearLoginNonceCookie,
  createMagicLinkStore,
  exchangeGoogleLogin,
  finishLoginState,
  googleLoginConfigured,
  googleLoginReusesYouTubeClient,
  magicLinkEmail,
  mailTransportLive,
  resolveWorkspaceForEmail,
  startGoogleLogin,
} from "../userAuth.js";
import {
  applyStripeEvent,
  cancelIncludedAddon,
  checkoutPathForPlan,
  checkoutSessionPaid,
  createCheckoutSession,
  createCreditPackCheckoutSession,
  createPortalSession,
  intendedPlanNext,
  normalizeTierId,
  purchaseIsLive,
  safeStripeRedirectUrl,
  verifyStripeWebhookSignature,
} from "../billing.js";
import { createFoundingSpots, foundingSaleEmail, isFoundingCheckout } from "../foundingSpots.js";
import { creditPackCreditsFromSession, creditPackSessionPaid, isCreditPackCheckout, isCreditPackRefund } from "../aiCredits.js";
import { flagOn } from "../complianceFlags.js";
import { buildCommandCenterBrief, COMMAND_CENTER_PATH, commandCenterFrame, commandCenterIsHome } from "../commandCenter.js";
import { commandCenterBody, commandCenterPreview, commandCenterState } from "../commandCenterPage.js";
import { CALENDAR_PLATFORMS, buildCalendarModel } from "../calendar.js";
import { calendarBody } from "../calendarPage.js";
import { accountsReturnPath, buildAccountsHub, verifySummaryBanner } from "../accountsHub.js";
import { LIVE_VERIFY_INTERVAL_MS } from "../accountHealth.js";
import { composerBody } from "./composerPage.js";
import { handleLiveHttp, handleLiveUpgrade, rejectLiveUpgrade } from "./liveRoutes.js";
import { releaseLiveRelaySignals, retainLiveRelaySignals, shutdownAllLiveRelays } from "../liveStudio.js";
import { cadenceStatus, cadenceStripHtml } from "../cadenceTracker.js";
import { weeklyGoalsCardHtml, weeklyGoalsFromEngine } from "../weeklyGoals.js";
import { composerSuggestionPayload, issueWorkspaceUpload, saveComposerDraft } from "./webMediaUpload.js";
import { accountsHubBody } from "../accountsHubPage.js";
import { readPortfolio } from "../portfolio.js";
import { isPaidPlan, paymentPastDue, publishingPausedForPayment } from "../pastDue.js";
import { PROOF_PATH, PROOF_PREVIEW_PREFIX, createPublicProof } from "../publicProof.js";
import { LIVE_STATS_PATH, createLiveStats } from "../liveStats.js";
import { SIGNUP_REF, clearRefCookie, countGrowth, hasClientRef, refCookieFor } from "../growth.js";
import { bccIncluded, clientBrandingHidden, clientBrandingOptional, clientLinksIncluded, dueReminderKeys, publicTrialState } from "../trial.js";
import { createMailer, trialReminderTemplate } from "../mailer.js";
import {
  assertEmailLimit,
  assertIpLimit,
  assertPinNotLocked,
  assertPlanRateLimit,
  assertWorkspaceLimit,
  clientIp,
  clearPinFailures,
  normalizeEmail,
  recordPinFailure,
} from "../rateLimit.js";
import { assertPublicHttpsUrl, uploadTokenTenantId, verifyMediaQuery } from "../mediaAssets.js";
import { normalizePrivacyStatus } from "../privacy.js";
import { approvalAlreadySettled, awaitsApproval, verifyApprovalToken } from "../approval.js";
import { brandLogoPath, loadBrandLogo, loadChannelAvatar, monogramSvg } from "../brandLogo.js";
import { loadPostThumbnail, postThumbnailPath } from "../postThumbnail.js";
import { linkedinConfigured, pinterestConfigured, tiktokConfigured } from "../livePlatforms.js";
import { ONE_BRAND_LOGINS, PLATFORM_LABELS } from "../platforms.js";
import { contentType, hasTitle, pinDetails, postLink, postedText } from "../postView.js";
import { NOTIFICATION_PREFS, networkName, notificationPrefs, sendPostNotifications } from "../notifications.js";
import {
  assertOwnerBrowserRequest,
  assertOwnerSession,
  assertPublicAuthReady,
  clearOwnerCookieHeader,
  currentOwnerSession,
  issueOwnerCsrf,
  ownerPinFingerprint,
  ownerSessionCookie,
  pinRequired,
  safeOwnerReturnPath,
  workspaceReturnPath,
  verifyOwnerCsrf,
} from "../ownerAuth.js";

const PUBLIC_DIR = join(dirname(fileURLToPath(import.meta.url)), "public");
const CONTENT_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

const REMINDER_RETRY_MS = 15 * 60 * 1000;

/** At four seconds each, the payment page checks for about a minute before it stops. */
const PAYMENT_CHECKS = 15;

function assertLocalHost(req, port, env) {
  if (!allowedHost(req.headers.host, env, port)) {
    throw mcpError("forbidden", isHostedMode(env) ? "Host is not allowed for this PostPath endpoint." : "Desk is local-only.", 403);
  }
}

async function readRaw(req, limit = 1_000_000) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw mcpError("payload_too_large", "Request body is too large.", 413);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function readForm(req, limit = 64_000) {
  const text = await readRaw(req, limit);
  if (String(req.headers["content-type"] || "").includes("application/json")) {
    return parseJson(text);
  }
  const params = new URLSearchParams(text);
  const body = {};
  for (const [key, value] of params.entries()) body[key] = value;
  return body;
}

function parseJson(text) {
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw mcpError("invalid_json", "JSON body is invalid.");
  }
}

async function readJson(req, limit = 64_000) {
  return parseJson(await readRaw(req, limit));
}

const MEDIA_HEADERS = {
  "x-content-type-options": "nosniff",
  "content-security-policy": "default-src 'none'; sandbox",
  "referrer-policy": "no-referrer",
};

function sendJson(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "content-length": Buffer.byteLength(body),
    ...SECURITY_HEADERS,
    ...extraHeaders,
  });
  res.end(body);
}

function requireSocialOauthSession(req, tenantId) {
  if (!deskRuntimeRef?.enabled && !isHostedMode(envRef) && !pinRequired(envRef)) return;
  const tenant = deskRuntimeRef?.tenantFromRequest(req);
  if (!tenant) throw mcpError("owner_auth_required", "Sign in to your workspace before connecting social accounts.", 401);
  if (tenantId && tenant.id !== tenantId) {
    throw mcpError("forbidden", "This connection attempt belongs to a different workspace.", 403);
  }
  if (!roleCan(tenant.role, "manage")) throw mcpError("role_forbidden", "Only the workspace owner can connect accounts.", 403);
}

function localOwnerBrowser(req, env) {
  if (isHostedMode(env) || pinRequired(env)) return false;
  const host = String(req.headers.host || "");
  return host.startsWith("127.0.0.1:") || host.startsWith("localhost:");
}

function pinFingerprintFor(engine, tenantId) {
  if (deskRuntimeRef?.pinFingerprint) return deskRuntimeRef.pinFingerprint(tenantId || engine.tenantId || "owner");
  const material = envRef.POSTPATH_OWNER_PIN_HASH || envRef.POSTPATH_OWNER_PIN || "";
  return ownerPinFingerprint(engine.store.key, material);
}

let deskRuntimeRef = null;
let envRef = process.env;

function ownerSessionOpts(req, engine, env) {
  const tenant = deskRuntimeRef?.tenantFromRequest(req);
  const tenantId = tenant?.id || engine.tenantId || "owner";
  return { tenantId, pinFp: pinFingerprintFor(engine, tenantId) };
}

function tenantSessionAuthenticated(req) {
  const tenant = deskRuntimeRef?.tenantFromRequest(req);
  return Boolean(tenant?.pin_ok);
}

function ownerPageState(req, engine, env) {
  const ownerSignedIn = Boolean(
    currentOwnerSession(req, engine.store.key, env, ownerSessionOpts(req, engine, env)) ||
      tenantSessionAuthenticated(req) ||
      localOwnerBrowser(req, env),
  );
  return {
    ownerSignedIn,
    needsOwnerConfirm: isHostedMode(env) && !pinRequired(env) && !ownerSignedIn,
  };
}

function loginPageOpts(next, error = "") {
  return {
    next,
    error,
    allowPublicSignup: publicSignupAllowed(envRef),
    googleEnabled: googleLoginConfigured(envRef),
    mailEnabled: mailTransportLive(envRef),
    sandboxEnabled: sandboxSignInAvailable(envRef),
  };
}

function appendCookie(res, cookie) {
  const existing = res.getHeader("set-cookie");
  if (!existing) res.setHeader("set-cookie", cookie);
  else if (Array.isArray(existing)) res.setHeader("set-cookie", [...existing, cookie]);
  else res.setHeader("set-cookie", [existing, cookie]);
}

function attachSession(res, { tenantId, memberId = "", identity = "" }) {
  deskRuntimeRef.attachTenantCookie(res, tenantId, { memberId, identity });
  if (memberId) {
    // The owner cookie carries no role, so a teammate never holds one, not even left over from another workspace.
    appendCookie(res, clearOwnerCookieHeader({ secure: isHostedMode(envRef) }));
    return;
  }
  const engine = deskRuntimeRef.engineFor(tenantId);
  appendCookie(
    res,
    ownerSessionCookie(engine.store.key, envRef, {
      pinOk: true,
      tenantId,
      pinFp: deskRuntimeRef.pinFingerprint(tenantId),
    }),
  );
}

function signedInRedirect(next) {
  const path = workspaceReturnPath(next || "/");
  return path === "/workspace" ? "/" : path;
}

function planIntentFromUrl(url) {
  const plan = url.searchParams.get("plan") || "";
  const bcc = url.searchParams.get("bcc") === "1";
  if (plan) return checkoutPathForPlan(plan, bcc);
  return url.searchParams.get("next") || "";
}

function loginNextFromRequest(url, fallback = "/workspace") {
  return workspaceReturnPath(planIntentFromUrl(url) || fallback);
}

const UNEXPECTED_COPY = "Something went wrong on our side. Nothing you did caused it. Try again in a minute.";

/** Only messages written for people are shown. Anything unplanned may carry paths, queries, or keys, so it stays in the log. */
function shownError(error) {
  if (error instanceof URIError) return { status: 400, code: "invalid_link", message: "That link is not valid. Go back and try again." };
  const status = error?.statusCode || 500;
  if (status === 500) return { status, code: "error", message: UNEXPECTED_COPY };
  // Our own request limit is about this visitor, not about a post a network refused.
  const message = error.code === "rate_limited" ? error.message : publicErrorPayload(error).message;
  return { status, code: error.code || "error", message: message || error.message || "Try again from your workspace." };
}

function logUnexpected(error, req) {
  if ((error?.statusCode || 500) < 500 || error instanceof URIError) return;
  console.error("[postpath]", logSafe(req.method), logSafe(requestPathname(req)), logSafe(error?.code || "error"), logSafe(error?.message));
}

function wantsJson(req) {
  return String(req.headers.accept || "").includes("application/json");
}

function wantsHtmlPage(req) {
  return String(req.headers.accept || "").includes("text/html");
}

function alreadySentPage(post, returnTo = "") {
  return messagePage({
    ...outcomeCopy({ state: "unchanged" }, post),
    title: "Already sent",
    heading: "Already sent",
    actionHref: returnTo || "/owner",
    actionLabel: returnTo ? "Back to Command Center" : "Back to Queue",
  });
}

/** Command Center and Calendar may ask to be returned to. Anything else keeps the normal result page. */
function workspaceComposeReturn(value) {
  const path = String(value || "").trim();
  if (!path.startsWith("/workspace") || path.startsWith("//") || path.includes("://") || path.includes("\\") || /[\u0000-\u001f]/.test(path)) {
    return "/workspace/compose";
  }
  return path;
}

function commandCenterReturn(value) {
  const path = safeOwnerReturnPath(value);
  if (path === COMMAND_CENTER_PATH || path.startsWith(`${COMMAND_CENTER_PATH}&`)) return path;
  if (path === "/?tab=calendar" || path.startsWith("/?tab=calendar&")) return path;
  return "";
}

function returnToCommandCenter(res, returnTo, state) {
  res.writeHead(303, { location: `${returnTo}&reviewed=${encodeURIComponent(state)}`, ...SECURITY_HEADERS });
  res.end();
}

function outcomeCopy(outcome, post, { manage = true } = {}) {
  const network = networkName(post.platform);
  if (!manage && ["not_connected", "payment_due"].includes(outcome.state)) {
    const why = outcome.state === "not_connected" ? `${network} is not connected for this brand` : "publishing is paused for this workspace";
    return { title: "Approved", heading: "Approved", body: `Approved, but ${why}. Ask the workspace owner to fix it and send the post.`, tone: "problem" };
  }
  const bodies = {
    practice: "This is a Practice post, so nothing was sent anywhere.",
    not_connected: `Approved, but ${network} is not connected for this brand. Connect it, then press Publish now in your Queue.`,
    scheduled: `It will go to ${network} at the scheduled time.`,
    sending: `It is being sent to ${network} now. Your Queue shows the result in about a minute.`,
    unchanged: "This post was already sent. Your Queue shows the result.",
    payment_due: "Approved, but publishing is paused because your last payment did not go through. Update your payment in Billing, then press Publish now in your Queue.",
  };
  const heading = outcome.state === "scheduled" ? "Approved and scheduled" : outcome.state === "sending" ? "Approved — sending now" : "Approved";
  let rollover = "";
  if (outcome.rolled_over === "next_week") rollover = " Rolled into next week because this week's goal is already hit.";
  else if (outcome.rolled_over === "next_day") rollover = " Rolled into the next open day because today's goal is already hit.";
  return { title: heading, heading, body: `${bodies[outcome.state] || ""}${rollover}`.trim(), tone: ["not_connected", "payment_due"].includes(outcome.state) ? "problem" : "success" };
}

/** Path for logging and error rendering. Never throws, even on a malformed request target. */
function requestPathname(req) {
  return withoutClientToken(String(req.url || "/").split("?")[0]);
}

function slugifyBrand(name) {
  return (
    String(name || "")
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 64) || "brand"
  );
}

function uniqueBrandId(engine, name) {
  const base = slugifyBrand(name);
  if (!engine.store.getProfile(base)) return base;
  for (let i = 2; i < 100; i += 1) {
    const id = `${base.slice(0, 60)}-${i}`;
    if (!engine.store.getProfile(id)) return id;
  }
  return `${base.slice(0, 48)}-${Date.now().toString(36)}`;
}

/** A second Checkout would bill the workspace twice, so plan changes go through the portal. */
function hasLiveSubscription(tenant) {
  return Boolean(
    tenant?.stripe_customer_id &&
      isPaidPlan(tenant.plan) &&
      ["active", "trialing", "past_due"].includes(tenant.subscription_status),
  );
}

function postAssets(engine, post) {
  const ids = Array.isArray(post.media) && post.media.length ? post.media : [];
  const own = /\/media\/assets\/([^/?#]+)/.exec(String(post.media_url || ""))?.[1];
  return (ids.length ? ids : own ? [decodeURIComponent(own)] : []).map((id) => engine.store.getAsset(id)).filter(Boolean);
}

/** Same-origin previews of stored files and linked images. A linked video is offered as a plain link. */
function mediaPreviews(engine, post) {
  const assets = postAssets(engine, post);
  if (assets.length) {
    return assets.map((asset) => ({
      url: `/media/assets/${encodeURIComponent(asset.id)}`,
      type: String(asset.mime || "").startsWith("video/") ? "video" : "image",
    }));
  }
  if (!/^https:\/\//i.test(String(post.media_url || ""))) return [];
  const thumbnail = postThumbnailPath(post);
  return [thumbnail ? { url: thumbnail, type: "remote", source: post.media_url } : { url: post.media_url, type: "link" }];
}

/** Everything the owner must see before approving, so a queue card and the review page show the same post. */
function reviewItem(engine, post) {
  const account = engine.store
    .listConnections(post.profile_id)
    .find((row) => row.platform === post.platform && (!row.status || row.status === "connected"));
  const previews = mediaPreviews(engine, post);
  const shown = previews[0]?.type;
  return {
    id: post.id,
    profile_id: post.profile_id,
    platform: post.platform,
    headline: hasTitle(post.platform) ? post.title || "" : "",
    title: post.title || "",
    description: post.description || "",
    caption: post.caption || "",
    made_for_kids: Boolean(post.made_for_kids),
    text: postedText(post),
    content_type: contentType(shown === "video" || shown === "image" ? { ...post, media_content_type: `${shown}/*` } : post),
    scheduled_at: post.scheduled_at,
    privacy_status: normalizePrivacyStatus(post.platform, post.privacy_status),
    quality_score: post.quality_score || null,
    thumbnail_score: post.thumbnail_score || null,
    cover_url: post.thumbnail_asset_id ? `/media/assets/${encodeURIComponent(post.thumbnail_asset_id)}` : post.thumbnail_url || "",
    hold_reason: post.hold_reason || "",
    previews,
    link: postLink(post),
    pin: pinDetails(post),
    connected: Boolean(account),
    account_label: account?.account_label || "",
    publishing_on: engine.publishingEnabled(post.profile_id),
    changed: Boolean(post.approval_removed),
    sample_only: Boolean(post.sample_only),
    evergreen: Boolean(post.evergreen || engine.store.evergreen.findByPost(post.id)),
    editable:
      !post.sample_only &&
      !engine.store.getProfile(post.profile_id)?.read_only &&
      ["draft", "scheduled", "failed", "on_hold"].includes(post.status),
  };
}

const REVIEW_DECISIONS = ["approve", "reject", "save", "save_approve"];

/** What the owner changed on the page. Without JavaScript the picker stays in UTC, as its label says. */
function submittedEdits(body) {
  const edits = {};
  if (typeof body.text === "string") edits.text = body.text;
  if (typeof body.title === "string") edits.title = body.title;
  if (body.when === "now") edits.scheduled_at = null;
  if (body.when === "later") edits.scheduled_at = body.utc_at || (body.local_time ? `${body.local_time}Z` : "");
  return edits;
}

function queueItems(engine) {
  return engine.listPendingApprovals().items.map((item) => {
    const post = item.kind === "post" ? engine.store.getPost(item.id) : null;
    return post ? { ...item, ...reviewItem(engine, post), status: post.status } : item;
  });
}

function brandProfiles(engine) {
  const connections = engine.store.listConnections();
  return engine.store.listProfiles().map((profile) => ({ ...profile, logo_path: brandLogoPath(profile, connections) }));
}

function redirectSeeOther(res, location) {
  const target = location === "/" ? "/" : safeStripeRedirectUrl(location);
  res.writeHead(303, { location: target, ...SECURITY_HEADERS });
  res.end();
}

async function readCheckoutBody(req) {
  if (req.method !== "POST") return {};
  const contentType = String(req.headers["content-type"] || "");
  if (contentType.includes("application/json")) return readJson(req);
  return readForm(req);
}

function attachOwnerCookie(res, engine, env, session, req) {
  if (deskRuntimeRef?.tenantFromRequest(req)?.member_id) return;
  const opts = ownerSessionOpts(req, engine, env);
  res.setHeader(
    "set-cookie",
    ownerSessionCookie(engine.store.key, env, {
      pinOk: Boolean(session.pin_ok || session.local || session.hosted || !pinRequired(env)),
      tenantId: opts.tenantId,
      pinFp: opts.pinFp,
    }),
  );
}

function ownerConfirmFlag(body) {
  return body?.owner_confirm === "1" || body?.owner_confirm === "on" || body?.owner_confirm === true;
}

function countParam(params, name) {
  const value = Number(params.get(name) || 0);
  return Number.isInteger(value) && value > 0 ? value : 0;
}

/** Flash copy for the queue after Approve all. Query values are counts, never draft text. */
function rolloverBannerNote(params) {
  const rolledWeek = countParam(params, "rolled_week");
  const rolledDay = countParam(params, "rolled_day");
  return [
    rolledWeek ? `${rolledWeek} rolled into next week (weekly goal already hit)` : "",
    rolledDay ? `${rolledDay} rolled into the next day (daily goal already hit)` : "",
  ].filter(Boolean).join(" · ");
}

function approveAllBanner(params, manage) {
  if (!params.has("approved")) return "";
  const approved = Math.max(0, Number(params.get("approved") || 0) || 0);
  const scheduled = countParam(params, "scheduled");
  const youtube = countParam(params, "youtube");
  const skipped = countParam(params, "skipped");
  const waiting = countParam(params, "waiting");
  const rollover = rolloverBannerNote(params);
  const lead = approved ? `${approved} approved` : "Nothing was approved";
  return [
    rollover ? `${lead} · ${rollover}` : `${lead}.`,
    scheduled ? `${scheduled} post${scheduled === 1 ? "" : "s"} scheduled into open cadence windows.` : "",
    youtube ? "YouTube videos need individual approval." : "",
    skipped ? `${skipped} item${skipped === 1 ? "" : "s"} ${skipped === 1 ? "was" : "were"} not approved.` : "",
    params.get("sending") === "1" ? "Posts without a later time are being sent now." : "",
    params.get("payment") === "1" ? (manage ? "Publishing is paused until you update your payment in Billing." : "Publishing is paused for this workspace. Ask its owner.") : "",
    waiting ? `${waiting} need${waiting === 1 ? "s" : ""} a connected account first. ${manage ? "Connect it, then press Publish now in your Queue." : "Ask the workspace owner to connect it."}` : "",
  ].filter(Boolean).join(" ");
}

function rolloverCounts(posts) {
  let rolledWeek = 0;
  let rolledDay = 0;
  for (const post of posts || []) {
    const kind = post?.schedule_adjusted?.rolled_over || post?.rolled_over;
    if (kind === "next_week") rolledWeek += 1;
    else if (kind === "next_day") rolledDay += 1;
  }
  return { rolledWeek, rolledDay };
}

function withRolloverQuery(query, posts) {
  const { rolledWeek, rolledDay } = rolloverCounts(posts);
  if (rolledWeek) query.set("rolled_week", String(rolledWeek));
  if (rolledDay) query.set("rolled_day", String(rolledDay));
  return query;
}

/** The path always carries a link for the version on screen, so approving works after any earlier edit. */
function freshApprovePath(engine, post, params = {}) {
  const query = new URLSearchParams(Object.entries(params).filter(([, value]) => value)).toString();
  return `${new URL(engine.approvalFields(post).approval_url).pathname}${query ? `?${query}` : ""}`;
}

async function reviewPageHtml(req, engine, env, post, view = {}) {
  let tiktok = view.tiktok || null;
  if (!tiktok && post.platform === "tiktok" && !post.sample_only && engine.tiktokConfigured()) {
    try {
      tiktok = await engine.tiktokCreatorInfo(post.profile_id);
    } catch {
      tiktok = null;
    }
  }
  return approvalPage({
    access: view.access,
    post,
    item: reviewItem(engine, post),
    pinRequired: pinRequired(env),
    token: decodeURIComponent(freshApprovePath(engine, post).slice("/approve/".length)),
    profiles: brandProfiles(engine),
    posts: engine.store.listPosts(),
    pendingItems: engine.listPendingApprovals().items,
    tiktok,
    ...ownerPageState(req, engine, env),
    ...view,
  });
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

function sendText(res, status, text, type = "text/plain; charset=utf-8", extraHeaders = {}) {
  const body = type.includes("text/html") && typeof text === "string" ? applyThemeToHtml(text, res.postpathTheme || "dark") : text;
  res.writeHead(status, {
    "content-type": type,
    "cache-control": "no-store",
    "content-length": Buffer.byteLength(body),
    ...SECURITY_HEADERS,
    ...extraHeaders,
  });
  res.end(body);
}

function sendSignInError(req, res, error, next) {
  logUnexpected(error, req);
  const { status, message } = shownError(error);
  sendText(res, status, workspaceSignInPage(loginPageOpts(next, status === 500 ? message : error.message)), "text/html; charset=utf-8");
}

const PUBLIC_STATIC = new Map([
  ["/workspace.js", "/workspace.js"],
  ["/robots.txt", "/robots.txt"],
  ["/favicon.ico", "/favicon.ico"],
  ["/favicon.svg", "/assets/postpath-favicon.svg"],
  ["/apple-touch-icon.png", "/assets/postpath-touch-180.png"],
]);

/** The only files a signed-out visitor may load. A dot in a path proves nothing: approval tokens have one too. */
function isPublicStatic(req, pathname) {
  return req.method === "GET" && (PUBLIC_STATIC.has(pathname) || pathname.startsWith("/assets/"));
}

function serveStatic(relative, res, { versioned = false } = {}) {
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
  const cacheControl = versioned || relative.startsWith("/assets/fonts/") ? "public, max-age=31536000, immutable" : relative.startsWith("/assets/") ? "public, max-age=3600" : "no-store";
  res.writeHead(200, { "content-type": type, "cache-control": cacheControl, ...SECURITY_HEADERS });
  res.end(body);
}

function oauthReady(values) {
  return {
    google: Boolean(values.GOOGLE_OAUTH_CLIENT_ID && values.GOOGLE_OAUTH_CLIENT_SECRET),
    meta: Boolean(values.META_APP_ID && values.META_APP_SECRET),
    tiktok: Boolean(values.POSTPATH_TIKTOK_CLIENT_KEY && values.POSTPATH_TIKTOK_CLIENT_SECRET),
    linkedin: Boolean(values.POSTPATH_LINKEDIN_CLIENT_ID && values.POSTPATH_LINKEDIN_CLIENT_SECRET),
    x: Boolean(values.X_CLIENT_ID && values.X_CLIENT_SECRET),
    pinterest: Boolean(values.POSTPATH_PINTEREST_CLIENT_ID && values.POSTPATH_PINTEREST_CLIENT_SECRET),
    reddit: Boolean(values.REDDIT_CLIENT_ID && values.REDDIT_CLIENT_SECRET),
    snapchat: Boolean(values.SNAPCHAT_CLIENT_ID && values.SNAPCHAT_CLIENT_SECRET),
  };
}

function connectProvider(value) {
  return value === "youtube" || Object.hasOwn(ONE_BRAND_LOGINS, value) ? value : "meta";
}

function anyOauthReady(ready) {
  return Boolean(ready.google || ready.meta || ready.tiktok || ready.linkedin || ready.x || ready.pinterest || ready.reddit || ready.snapchat);
}

function resolveDueIntervalMs(env) {
  const raw = Number(env.SOCIAL_MCP_DUE_INTERVAL_MS);
  if (Number.isFinite(raw) && raw >= 1000) return Math.floor(raw);
  return 30_000;
}

/** 0 turns the background stats refresh off. */
function resolveMetricsIntervalMs(env) {
  const raw = Number(env.SOCIAL_MCP_METRICS_INTERVAL_MS || NaN);
  if (raw === 0) return 0;
  return raw >= 60_000 ? Math.floor(raw) : 15 * 60_000;
}

/** 0 turns the 6-hour live connection check off. Tests can shorten it. */
function resolveVerifyIntervalMs(env) {
  const raw = Number(env.POSTPATH_VERIFY_INTERVAL_MS || NaN);
  if (raw === 0) return 0;
  return raw >= 1000 ? Math.floor(raw) : LIVE_VERIFY_INTERVAL_MS;
}

export function createDeskServer({
  engine: rootEngine,
  env = process.env,
  port: requestedPort = listenPort(env.SOCIAL_MCP_DESK_PORT, DEFAULT_DESK_PORT),
  runtime,
  fetchImpl = fetch,
} = {}) {
  let port = listenPort(requestedPort, DEFAULT_DESK_PORT);
  const deskRuntime = runtime || createRuntime({ home: rootEngine.store.homePaths.root, env, engine: rootEngine, fetchImpl });
  deskRuntimeRef = deskRuntime;
  envRef = env;
  const homePaths = rootEngine.store.homePaths;
  const mailer = createMailer({ env, fetchImpl });
  const magicLinks = createMagicLinkStore({ home: homePaths.root, key: rootEngine.store.key });
  const foundingSpots = createFoundingSpots({ tenants: deskRuntime.tenants });
  const clientLinks = deskRuntime.enabled ? createClientLinkStore({ home: homePaths.root, key: rootEngine.store.key }) : null;
  const publicProof = createPublicProof({ engine: rootEngine, env, port: () => port });
  const liveStats = createLiveStats({ runtime: deskRuntime });
  const clientRoutes = clientLinks
    ? createClientApprovalRoutes({
        links: clientLinks,
        runtime: deskRuntime,
        env,
        port: () => port,
        fetchImpl,
        postAssets,
        sendApproved,
        readForm,
        sendText,
        securityHeaders: SECURITY_HEADERS,
        mediaHeaders: MEDIA_HEADERS,
      })
    : null;
  const teamRoutes = deskRuntime.enabled
    ? createTeamRoutes({ runtime: deskRuntime, env, port: () => port, mailer, attachIdentitySession, readForm, sendText, securityHeaders: SECURITY_HEADERS, teamPage })
    : null;

  /** Every Google or email sign-in, team join, and workspace switch ends here, so none of them can open a workspace whose old PIN still works. */
  function attachIdentitySession(res, target) {
    if (!target.memberId) {
      const ended = retirePinAccess({ tenants: deskRuntime.tenants, mcpStore: deskRuntime.mcpStore(), clientLinks, ...target });
      if (ended) {
        closeGrantSessions(ended);
        const { store } = deskRuntime.engineFor(target.tenantId);
        store.appendAudit({ id: store.newId("aud"), at: new Date().toISOString(), action: "workspace_pin_retired", by: { role: "owner" } });
      }
    }
    attachSession(res, target);
  }

  function requestEngine(req) {
    if (!deskRuntime.enabled) return rootEngine;
    const tenant = deskRuntime.tenantFromRequest(req);
    if (!tenant) return null;
    return deskRuntime.engineFor(tenant.id);
  }

  /** Who is looking, so pages offer only what this person can do. The routes enforce the same rules on their own. */
  function viewer(req) {
    const session = deskRuntime.enabled ? deskRuntime.tenantFromRequest(req) : null;
    const role = session?.role || "owner";
    return {
      role,
      roleLabel: roleLabel(role),
      manage: roleCan(role, "manage"),
      approve: roleCan(role, "approve"),
      connectAi: roleCan(role, "connect_ai"),
      commandCenter: roleCan(role, "command_center"),
      edit: roleCan(role, "edit"),
      member: Boolean(session?.member_id),
      memberId: session?.member_id || "",
      email: session?.member_email || "",
      identity: session?.identity || "",
      workspaces: session?.identity
        ? deskRuntime.team.workspacesFor(session.identity).map((row) => ({ ...row, current: row.tenant_id === session.id }))
        : [],
    };
  }

  /** Whoever runs this server, not the owner of some workspace on it. */
  function assertServerOwner(req) {
    const session = deskRuntime.tenantFromRequest(req);
    if (!session) throw mcpError("owner_auth_required", "Sign in with Google or an email link to get a workspace.", 401);
    if (session.id !== OWNER_TENANT_ID || !session.pin_ok || !roleCan(session.role, "manage")) {
      throw mcpError("forbidden", "Only the PostPath server owner can create a PIN workspace.", 403);
    }
    assertOwnerBrowserRequest(req, { env, port });
  }

  /** Kept with an approval or edit when someone other than the primary owner made it. */
  function actedBy(req) {
    const session = deskRuntime.enabled ? deskRuntime.tenantFromRequest(req) : null;
    return session?.member_id ? { role: session.role, member_id: session.member_id } : null;
  }

  function teamPage(req, extra) {
    return workspaceView(requestEngine(req), new URL("/?tab=team", publicBase(env, port)), { access: viewer(req), ...extra });
  }

  /** Google or an email link proved this address. A teammate lands in the workspace they were invited to. */
  function signInByEmail(req, res, { email, name, next, googleSubject = "" }) {
    const identity = normalizeEmail(email).normalized;
    const known = Boolean(deskRuntime.tenants.tenantIdForEmail(identity));
    const target = deskRuntime.team
      ? googleSubject
        ? deskRuntime.googleAccounts.signIn({ subject: googleSubject, email, name, next })
        : deskRuntime.team.resolveSignIn({ email, name, next })
      : { tenantId: resolveWorkspaceForEmail({ tenants: deskRuntime.tenants, env, email, name }).id };
    attachIdentitySession(res, target);
    if (!known && target.tenantId !== OWNER_TENANT_ID && deskRuntime.tenants.tenantIdForEmail(identity)) countReferredSignup(req, res);
  }

  /** The signed-in owner whose Google account is being linked or unlinked. */
  function googleSeat(req) {
    const session = deskRuntime.googleAccounts ? deskRuntime.tenantFromRequest(req) : null;
    if (!session) throw mcpError("owner_auth_required", "Sign in to your PostPath workspace first.", 401);
    if (!roleCan(session.role, "manage")) throw mcpError("role_forbidden", "Only a workspace owner can change Google sign-in.", 403);
    return { tenantId: session.id, memberId: session.member_id || "" };
  }

  function finishGoogleLink(req, asked, profile) {
    const seat = googleSeat(req);
    if (seat.tenantId !== asked.tenantId || seat.memberId !== asked.memberId) {
      throw mcpError("invalid_state", "You switched workspaces before Google finished, so nothing was linked. Try again.", 409);
    }
    deskRuntime.googleAccounts.link({ ...seat, subject: profile.subject, email: profile.email });
    auditGoogle(seat, "google_linked");
  }

  function auditGoogle({ tenantId, memberId }, action) {
    const { store } = deskRuntime.engineFor(tenantId);
    store.appendAudit({ id: store.newId("aud"), at: new Date().toISOString(), action, by: { role: "owner", ...(memberId ? { member_id: memberId } : {}) } });
  }

  function sendGoogleLinkError(req, res, error) {
    const engine = requestEngine(req);
    if (!engine) return sendSignInError(req, res, error, "/");
    logUnexpected(error, req);
    const { status, message } = shownError(error);
    return sendText(res, status, workspaceView(engine, new URL("/?tab=settings", publicBase(env, port)), { access: viewer(req), error: status === 500 ? message : error.message }), "text/html; charset=utf-8");
  }

  function googleView(tenantId, access) {
    const tenant = deskRuntime.googleAccounts && access.manage ? deskRuntime.tenants.getTenant(tenantId) : null;
    if (!tenant || tenant.sandbox) return null;
    return { available: googleLoginConfigured(env), email: deskRuntime.googleAccounts.linkFor({ tenantId, memberId: access.memberId })?.email || "" };
  }

  /** Called only when a new workspace was just made. */
  function countReferredSignup(req, res) {
    if (!hasClientRef(req)) return;
    countGrowth(rootEngine.store, SIGNUP_REF);
    appendCookie(res, clearRefCookie(env));
  }

  /** A link's row as a page needs it. The token is never here: it was only shown once. */
  function clientLinkView(engine, link) {
    const post = engine.store.getPost(link.post_id);
    return { ...link, state: clientLinks.status(link, post), post };
  }

  function clientLinkPanel(engine, post, access) {
    const tenant = clientLinks ? deskRuntime.tenants.getTenant(engine.tenantId) : null;
    if (!tenant || tenant.sandbox || !access.manage || post.sample_only) return null;
    return {
      included: clientLinksIncluded(tenant.plan),
      version: clientVersion(post),
      waiting: post.platform !== "youtube" && awaitsApproval(post) && !engine.store.getProfile(post.profile_id)?.read_only,
      youtube: post.platform === "youtube",
      links: clientLinks.forPost(tenant.id, post.id).map((link) => clientLinkView(engine, link)),
    };
  }

  async function settleFoundingCheckout(event, tenantId) {
    const session = event.data.object;
    if (!checkoutSessionPaid(session)) {
      if (event.type === "checkout.session.completed") foundingSpots.keepWhileClearing(tenantId, session.id);
      else foundingSpots.release(tenantId, session.id);
      return;
    }
    const sale = foundingSpots.recordSale(session, tenantId);
    if (sale.owner_told) return;
    const to = String(env.POSTPATH_OWNER_EMAIL || "").trim();
    if (!to) {
      console.error("[postpath] founding spot sold, but POSTPATH_OWNER_EMAIL is not set, so nobody was told", logSafe(session.id));
      return;
    }
    const mailed = await mailer.send({
      to,
      ...foundingSaleEmail({ sale, workspace: tenantId ? deskRuntime.tenants.getTenant(tenantId) : null }),
      idempotencyKey: `founding:${session.id}`,
    });
    // Stripe sends the event again after an error, which is what retries this email.
    if (mailed.ok === false) throw mcpError("mail_failed", "The founding spot alert could not be sent.", 503);
    foundingSpots.markOwnerTold(session.id);
  }

  /**
   * Sends the newest reminder that is due. Older ones that were missed are marked with it, because "23 days left" is
   * wrong by then. Nothing is marked until the mail provider accepts the message.
   */
  async function sendDueTrialReminders(tenant) {
    if (!tenant?.email || tenant.sandbox || tenant.kind === "owner" || Date.now() < (reminderRetryAt.get(tenant.id) || 0)) return;
    const due = dueReminderKeys(tenant);
    if (!due.length) return;
    const template = trialReminderTemplate({
      day: Number(due.at(-1).replace("day", "")),
      tenant,
      upgradeUrl: `${publicBase(env, port)}/billing/checkout?tier=starter`,
      settingsUrl: `${publicBase(env, port)}/?tab=settings`,
    });
    let sent = false;
    try {
      const mailed = await mailer.send({
        to: tenant.email,
        subject: template.subject,
        text: template.text,
        cta: template.cta,
        idempotencyKey: `${tenant.id}:${due.at(-1)}`,
      });
      sent = mailed.ok !== false;
    } catch (error) {
      console.error("[postpath] trial reminder failed for", tenant.id, logSafe(error?.message));
    }
    if (!sent) {
      reminderRetryAt.set(tenant.id, Date.now() + REMINDER_RETRY_MS);
      return;
    }
    reminderRetryAt.delete(tenant.id);
    const marked = Object.fromEntries(due.map((key) => [key, true]));
    deskRuntime.tenants.updateTenant(tenant.id, { trial_reminders_sent: { ...tenant.trial_reminders_sent, ...marked } });
  }

  function verifyRequestPin(req, pin) {
    const tenant = deskRuntime.tenantFromRequest(req);
    if (tenant && tenant.id !== OWNER_TENANT_ID) {
      return deskRuntime.tenants.verifyTenantPin(tenant.id, pin);
    }
    return undefined;
  }

  /** The workspace a settings form changes. Without workspaces, the owner's PIN session is what counts as signed in. */
  function signedInEngine(req, body) {
    if (!deskRuntime.enabled) ownerActionSession(req, rootEngine, body);
    const engine = requestEngine(req);
    if (!engine) throw mcpError("owner_auth_required", "Sign in to your PostPath workspace first.", 401);
    return engine;
  }

  function ownerActionSession(req, engine, body) {
    const opts = ownerSessionOpts(req, engine, env);
    const existing = currentOwnerSession(req, engine.store.key, env, opts);
    if (existing) return existing;
    if (tenantSessionAuthenticated(req)) {
      return { pin_ok: true, tenant_id: opts.tenantId, hosted: true };
    }
    const pin = body?.owner_pin || body?.pin || "";
    if (pinRequired(env)) assertPinNotLocked(req, Date.now(), env, opts.tenantId);
    try {
      const session = assertOwnerSession(req, {
        key: engine.store.key,
        env,
        pin: body.owner_pin,
        confirm: ownerConfirmFlag(body),
        verifyPin: verifyRequestPin(req, body.owner_pin) === undefined ? undefined : (value) => verifyRequestPin(req, value),
        ...opts,
      });
      if (pinRequired(env) && pin) clearPinFailures(req, env, opts.tenantId);
      return session;
    } catch (error) {
      if (pinRequired(env) && pin && (error.statusCode === 401 || error.code === "owner_auth_required")) {
        recordPinFailure(req, Date.now(), env, opts.tenantId);
      }
      throw error;
    }
  }
  const dueIntervalMs = resolveDueIntervalMs(env);
  const bootedAt = Date.now();
  const quietSeconds = Number(env.POSTPATH_NOTIFY_QUIET_SECONDS ?? 60);
  let dueTimer = null;
  let dueInFlight = false;
  let acceptingPublish = true;
  const verifyIntervalMs = resolveVerifyIntervalMs(env);
  let verifyTimer = null;
  let verifyRun = null;
  const verifyStop = new AbortController();
  const metricsIntervalMs = resolveMetricsIntervalMs(env);
  const reminderRetryAt = new Map();
  const metricsStop = new AbortController();
  let metricsRun = null;
  let metricsAt = 0;
  const ownerRefreshes = new Set();

  function notificationEmail(tenant) {
    if (!tenant || tenant.sandbox) return "";
    return tenant.email || (tenant.id === OWNER_TENANT_ID ? String(env.POSTPATH_OWNER_EMAIL || "") : "");
  }

  async function runPublishDue() {
    if (!acceptingPublish || dueInFlight) return;
    dueInFlight = true;
    try {
      clientLinks?.purge();
      if (deskRuntime.enabled) {
        for (const tenant of deskRuntime.tenants.listTenants()) {
          // One broken workspace must not stop publishing or email for the others.
          try {
            await deskRuntime.withBackgroundEngine(tenant.id, async (tenantEngine) => {
              try {
                await tenantEngine.fillCadenceFromEvergreen();
              } catch (error) {
                console.error("[postpath] evergreen fill failed for", tenant.id, error.message);
              }
              await tenantEngine.tickCadenceEscalation();
              await tenantEngine.publishDue();
              await sendDueTrialReminders(tenant);
              await sendPostNotifications({
                engine: tenantEngine,
                tenant: deskRuntime.tenants.getTenant(tenant.id),
                email: notificationEmail(tenant),
                mailer,
                baseUrl: publicBase(env, port),
                baselineAt: bootedAt,
                quietMs: Number.isFinite(quietSeconds) ? quietSeconds * 1000 : undefined,
              });
            });
          } catch (error) {
            console.error("[postpath] due loop failed for", tenant.id, error.message);
          }
        }
      } else {
        try {
          await rootEngine.fillCadenceFromEvergreen();
        } catch (error) {
          console.error("[postpath] evergreen fill failed", error.message);
        }
        await rootEngine.tickCadenceEscalation();
        await rootEngine.publishDue();
      }
    } catch (error) {
      console.error("[postpath] due loop failed", error.message);
    } finally {
      dueInFlight = false;
    }
    startMetricsRefresh();
  }

  /**
   * Starts after a publish cycle and is never waited on, so a slow network cannot hold up a scheduled post.
   * One workspace at a time, and only every so often.
   */
  function startMetricsRefresh() {
    if (!metricsIntervalMs || metricsRun || metricsStop.signal.aborted || Date.now() - metricsAt < metricsIntervalMs) return;
    metricsAt = Date.now();
    metricsRun = refreshAllMetrics().finally(() => {
      metricsRun = null;
    });
  }

  /** The page answers right away. A slow network only delays the numbers. */
  function startOwnerRefresh(engine) {
    const run = engine
      .ownerRefresh({ signal: metricsStop.signal })
      .catch((error) => console.error("[postpath] stats refresh failed for", engine.tenantId || "owner", error?.code || error?.name || "error"))
      .finally(() => ownerRefreshes.delete(run));
    ownerRefreshes.add(run);
  }

  async function refreshAllMetrics() {
    const { signal } = metricsStop;
    const refresh = async (id, work) => {
      try {
        await work();
      } catch (error) {
        console.error("[postpath] stats refresh failed for", id, error?.code || error?.name || "error");
      }
    };
    if (!deskRuntime.enabled) {
      await refresh("owner", () => rootEngine.refreshMetrics({ background: true, signal }));
      return;
    }
    for (const tenant of deskRuntime.tenants.listTenants()) {
      if (signal.aborted) return;
      await refresh(tenant.id, () => deskRuntime.withBackgroundEngine(tenant.id, (engine) => engine.refreshMetrics({ background: true, signal })));
    }
  }

  function startDueLoop() {
    if (dueTimer) return;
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

  async function verifyAllWorkspaces() {
    const { signal } = verifyStop;
    const run = async (id, work) => {
      try {
        await work();
      } catch (error) {
        console.error("[postpath] live verify failed for", id, error?.code || error?.name || "error");
      }
    };
    if (!deskRuntime.enabled) {
      await run("owner", () => rootEngine.verifyLiveConnections({ signal }));
      return;
    }
    for (const tenant of deskRuntime.tenants.listTenants()) {
      if (signal.aborted) return;
      await run(tenant.id, () => deskRuntime.withBackgroundEngine(tenant.id, (engine) => engine.verifyLiveConnections({ signal })));
    }
  }

  function startVerifyLoop() {
    if (!verifyIntervalMs || verifyTimer) return;
    verifyTimer = setInterval(() => {
      if (verifyRun || verifyStop.signal.aborted) return;
      verifyRun = verifyAllWorkspaces().finally(() => {
        verifyRun = null;
      });
    }, verifyIntervalMs);
    if (typeof verifyTimer.unref === "function") verifyTimer.unref();
  }

  function stopVerifyLoop() {
    if (verifyTimer) {
      clearInterval(verifyTimer);
      verifyTimer = null;
    }
    verifyStop.abort();
  }

  function snapshot(activeEngine = rootEngine) {
    loadOAuthEnvFile(homePaths, env);
    const envValues = existsSync(homePaths.oauthEnv)
      ? parseEnvFile(readFileSync(homePaths.oauthEnv, "utf8"))
      : {};
    const status = activeEngine.publicStatus();
    const cursor = readCursorMcpStatus();
    const ready = oauthReady(envValues);
    const scheduled_posts = activeEngine.store.listPosts({ status: "scheduled" });
    return {
      product: PRODUCT_NAME,
      product_title: PRODUCT_TITLE,
      oauth_redirect_uri: status.oauth_redirect_uri || "",
      connections_setup: connectionsSetupState(env),
      desk_url: `${publicBase(env, port)}/`,
      public_base_url: publicBase(env, port),
      mcp_url: `${publicBase(env, port)}/mcp`,
      pin_required: pinRequired(env),
      tenant_id: status.tenant_id || OWNER_TENANT_ID,
      multi_tenant: deskRuntime.enabled,
      trial: status.trial || (deskRuntime.enabled ? publicTrialState(deskRuntime.tenants.getTenant(status.tenant_id || OWNER_TENANT_ID)) : null),
      profiles: status.profiles,
      connections: status.connections,
      platforms: status.platforms,
      scheduled_posts,
      held_posts: activeEngine.store.listPosts().filter((post) => post.status === "on_hold" || post.status === "failed" || post.status === "delivery_uncertain"),
      notices: activeEngine.store.listNotices(),
      onboarding: activeEngine.deskOnboarding(),
      due_interval_ms: dueIntervalMs,
      oauth: publicOAuthConfig(envValues),
      oauth_ready: ready,
      cursor,
      next_step: !anyOauthReady(ready)
        ? "save_apps"
        : status.profiles.length === 0
          ? "create_profile"
          : "connect",
      weekly_goals: typeof activeEngine.weeklyGoals === "function" ? activeEngine.weeklyGoals() : null,
    };
  }

  function queueAndKick() {
    setImmediate(() => void runPublishDue());
  }

  /** Returns what happened so the page can tell the owner in plain words. */
  async function sendApproved(engine, post) {
    if (post.sample_only) return { state: "practice" };
    const connection = engine.store.getConnection(post.profile_id, post.platform);
    if (!connection || (connection.status && connection.status !== "connected")) return { state: "not_connected" };
    const later = Date.parse(post.scheduled_at || "") > Date.now();
    if (!later && engine.publishingPaused()) return { state: "payment_due" };
    const queuedResult = await engine.queueApprovedPost({ post_id: post.id });
    const { queued, post: saved } = queuedResult;
    if (!queued) return { state: "unchanged" };
    queueAndKick();
    return {
      state: Date.parse(saved.scheduled_at) > Date.now() ? "scheduled" : "sending",
      post: saved,
      rolled_over: queuedResult.rolled_over || saved.schedule_adjusted?.rolled_over || null,
      rollover_reason: queuedResult.rollover_reason || saved.schedule_adjusted?.rollover_reason || null,
    };
  }

  function workspaceTab(engine, url, extra) {
    if (url.pathname === "/owner") return "queue";
    if (url.pathname === "/owner/accounts") return "accounts";
    if (url.pathname === "/workspace/compose") return "compose";
    const { access } = extra;
    const asked = resolveWorkspaceTab(String(url.searchParams.get("tab") || extra.tab || ""));
    const home = access.commandCenter && commandCenterIsHome(engine) ? "command-center" : access.manage ? "start" : "queue";
    if (access.manage) return asked || home;
    const allowed = { queue: true, calendar: true, guide: true, compose: access.edit, ai: access.connectAi, "command-center": access.commandCenter && engine.commandCenterEntitled() };
    return allowed[asked] ? asked : home;
  }

  /** SQLite-only: posts, Brand Memory, and stored post metrics. Opening Calendar never calls a network. */
  function calendarView(engine, url, extra) {
    const profiles = brandProfiles(engine);
    const posts = engine.store.listPosts();
    const model = buildCalendarModel({
      profiles,
      posts,
      params: url.searchParams,
      now: engine.now(),
      performanceOf: (profileId) => engine.store.postMetrics.summary(profileId),
      memoryOf: (profileId) => {
        const profile = engine.store.getProfile(profileId);
        return profile ? engine.store.brandMemory.view(profile) : null;
      },
    });
    const snap = snapshot(engine);
    const cadenceQueue = engine.queueCadenceConflicts();
    const conflictBrands = (model.state.brandId ? cadenceQueue.brands.filter((row) => row.profile_id === model.state.brandId) : cadenceQueue.brands);
    const respaceHtml = extra.access?.manage && conflictBrands.length
      ? `<section class="cadence-banner" data-cadence-respace>${conflictBrands
          .map((row) => `<form method="post" action="/workspace/queue/respace"><input type="hidden" name="profile_id" value="${esc(row.profile_id)}" /><input type="hidden" name="return" value="/?tab=calendar${model.state.brandId ? `&brand=${encodeURIComponent(model.state.brandId)}` : ""}" /><button class="btn no" type="submit">Re-space Queue<span class="sr-only"> for ${esc(row.brand)}</span></button></form>`)
          .join("")}</section>`
      : "";
    return workspacePage({
      tab: "calendar",
      profiles,
      connections: snap.connections,
      pendingItems: queueItems(engine),
      posts,
      trial: snap.trial,
      selectedBrandId: model.state.brandId,
      cadenceQueue,
      respaced: url.searchParams.get("respaced") || "",
      calendar: {
        body: calendarBody({
          model,
          profiles,
          access: extra.access,
          platforms: CALENDAR_PLATFORMS.filter((platform) => platform !== "tiktok" || engine.tiktokConfigured()),
          cadenceHtml: cadenceStripHtml(cadenceStatus(engine, { brand_id: model.state.brandId, now: engine.now() }), { esc }),
          respaceHtml,
          actions: Object.fromEntries(
            posts
              .filter((post) => model.items.some((row) => row.id === post.id))
              .map((post) => [
                post.id,
                {
                  approve_path: new URL(engine.approvalFields(post).approval_url).pathname,
                  can_delete: Boolean(extra.access?.manage),
                },
              ]),
          ),
        }),
      },
      commandCenter: { entitled: engine.commandCenterEntitled(), body: "" },
      ...accountView(engine.tenantId),
      team: teamView(engine, extra),
      aiCredits: engine.getAiCredits(),
      ...extra,
    });
  }

  /** SQLite-only: this workspace's brands and public connection rows. Opening Accounts never calls a network. */
  function accountsView(engine, url, extra) {
    const profiles = brandProfiles(engine);
    const snap = snapshot(engine);
    const model = buildAccountsHub({
      profiles,
      connections: snap.connections,
      params: url.searchParams,
      configured: {
        linkedin: engine.linkedinConfigured(),
        pinterest: engine.pinterestConfigured(),
        tiktok: engine.tiktokConfigured(),
      },
      now: engine.now(),
    });
    const verifyBanner =
      url.searchParams.get("verify_error") ||
      (url.searchParams.has("verified")
        ? verifySummaryBanner({
            live: url.searchParams.get("verified"),
            total: url.searchParams.get("total"),
            needs_reconnect: url.searchParams.get("reconnect"),
            warnings: url.searchParams.get("warnings"),
          })
        : "");
    return workspacePage({
      tab: "accounts",
      profiles,
      connections: snap.connections,
      pendingItems: queueItems(engine),
      posts: engine.store.listPosts(),
      trial: snap.trial,
      selectedBrandId: model.state.brandId,
      linkedin: engine.linkedinConfigured(),
      pinterest: engine.pinterestConfigured(),
      tiktok: engine.tiktokConfigured(),
      accountsHub: {
        body: accountsHubBody({
          model,
          manage: extra.access?.manage !== false,
          csrf: extra.access?.manage === false ? "" : issueOwnerCsrf(engine.store.key, "/owner/accounts"),
          verifyBanner,
        }),
      },
      commandCenter: { entitled: engine.commandCenterEntitled(), body: "" },
      ...accountView(engine.tenantId),
      team: teamView(engine, extra),
      aiCredits: engine.getAiCredits(),
      ...extra,
    });
  }

  /** Built from the cached brief and one set of grouped queries. Opening it never calls a network. */
  function commandCenterView(engine, url, extra) {
    const frame = commandCenterFrame(engine);
    const asked = String(url.searchParams.get("brand") || "");
    const selectedBrandId = frame.brands.some((brand) => brand.id === asked) ? asked : "";
    const state = commandCenterState(url.searchParams, selectedBrandId);
    // Every attention item, because the brand list counts and sorts by them. The page shows the first few.
    const brief = buildCommandCenterBrief(engine, { profile_id: selectedBrandId, days: state.days, max_attention: Infinity, max_upcoming: 60, with_performance: false });
    const portfolio = readPortfolio({ sqlite: engine.store.sqlite, now: engine.now(), brands: brief.brands, range: state.range, brandId: selectedBrandId });
    return workspacePage({
      tab: "command-center",
      profiles: frame.brands,
      connections: frame.connections,
      pendingCount: frame.queue_count,
      trial: deskRuntime.enabled ? publicTrialState(deskRuntime.tenants.getTenant(engine.tenantId)) : null,
      selectedBrandId,
      ...accountView(engine.tenantId),
      team: teamView(engine, extra),
      commandCenter: {
        entitled: true,
        body: commandCenterBody({
          brief,
          portfolio,
          brands: frame.brands,
          state,
          reviewed: url.searchParams.get("reviewed") || "",
          refreshed: url.searchParams.get("refreshed") || "",
          access: extra.access,
          posts: engine.store.listPosts(),
          env,
        }),
      },
      aiCredits: engine.getAiCredits(),
      env,
      ...extra,
    });
  }

  function commandCenterOffer(tenantId) {
    const tenant = deskRuntime.tenants.getTenant(tenantId);
    return commandCenterPreview({ plan: tenant?.plan, status: tenant?.subscription_status, subscribed: hasLiveSubscription(tenant), addonUnpaid: Boolean(tenant?.bcc_subscription_id) });
  }

  function mcpConsentStamp(engine) {
    const tenant = deskRuntime.enabled ? deskRuntime.tenants.getTenant(engine.tenantId) : null;
    return tenant?.mcp_data_consent_at || engine.store.getOnboarding()?.mcp_data_consent_at || "";
  }

  function recordMcpConsent(engine) {
    const at = new Date().toISOString();
    if (deskRuntime.enabled && engine.tenantId && deskRuntime.tenants.getTenant(engine.tenantId)) {
      deskRuntime.tenants.updateTenant(engine.tenantId, { mcp_data_consent_at: at });
    }
    engine.store.saveOnboarding({ mcp_data_consent_at: at });
    return at;
  }

  /** Client answers matter most once a draft has left the queue, so they are listed apart from it. */
  function clientLinkOverview(engine, access) {
    if (!clientLinks) return null;
    const waiting = {};
    for (const link of clientLinks.openLinks(engine.tenantId)) {
      if (clientLinks.status(link, engine.store.getPost(link.post_id)) === "open") (waiting[link.post_id] ||= []).push(link);
    }
    const replies = clientLinks.replies(engine.tenantId).map((link) => {
      const row = clientLinkView(engine, link);
      return { ...row, review_url: row.state === "changes" && row.post?.approval?.status === "rejected" ? freshApprovePath(engine, row.post) : "" };
    });
    const tenant = deskRuntime.tenants.getTenant(engine.tenantId);
    return { waiting, replies, included: !tenant.sandbox && access.manage && clientLinksIncluded(tenant.plan) };
  }

  function connectedApps(engine) {
    const tenantId = engine.tenantId || OWNER_TENANT_ID;
    const members = deskRuntime.team?.view(tenantId).members || [];
    return listConnectedApps(deskRuntime.mcpStore(), tenantId).map((app) => ({ ...app, connected_by: members.find((row) => row.id === app.member_id)?.email || "" }));
  }

  /** A deleted post must not leave a client able to open or approve it. */
  function revokeClientLinks(engine, matches) {
    if (!clientLinks) return;
    for (const link of clientLinks.openLinks(engine.tenantId)) if (matches(link)) clientLinks.revoke({ tenantId: engine.tenantId, id: link.id });
  }

  function seeOther(res, location) {
    res.writeHead(303, { location, "cache-control": "no-store", ...SECURITY_HEADERS });
    res.end();
  }

  function teamView(engine, extra) {
    const tenant = deskRuntime.team && extra.access.manage ? deskRuntime.tenants.getTenant(engine.tenantId) : null;
    if (!tenant || tenant.sandbox) return null;
    return {
      ...deskRuntime.team.view(engine.tenantId),
      client_branding: clientLinksIncluded(tenant.plan) ? { available: clientBrandingOptional(tenant.plan), hidden: clientBrandingHidden(tenant) } : null,
    };
  }

  function workspaceView(engine, url, extra = {}) {
    const tab = workspaceTab(engine, url, extra);
    const entitled = engine.commandCenterEntitled();
    if (tab === "command-center" && entitled) return commandCenterView(engine, url, extra);
    if (tab === "calendar") return calendarView(engine, url, extra);
    if (tab === "accounts") return accountsView(engine, url, extra);
    const snap = snapshot(engine);
    const composePostId = tab === "compose" ? String(url.searchParams.get("post") || extra.postId || "") : "";
    const composePost = composePostId ? engine.store.getPost(composePostId) : null;
    return workspacePage({
      tab,
      compose:
        tab === "compose"
          ? composerBody({
              engine,
              env,
              profiles: brandProfiles(engine),
              selectedBrandId: String(url.searchParams.get("brand") || extra.selectedBrandId || composePost?.profile_id || ""),
              post: composePost,
              draft: {
                ...(extra.draft || {}),
                requested_platform: extra.draft?.platform || url.searchParams.get("platform") || "",
                scheduled_at: extra.draft?.scheduled_at || url.searchParams.get("scheduled_at") || "",
                when: extra.draft?.when || (url.searchParams.get("scheduled_at") ? "later" : extra.draft?.when),
                tab: extra.draft?.tab || url.searchParams.get("tab") || "",
              },
              error: extra.error || "",
              duplicate: extra.duplicate || null,
              aiCredits: engine.getAiCredits(),
            })
          : "",
      commandCenter: { entitled, body: tab === "command-center" ? commandCenterOffer(engine.tenantId) : "" },
      profiles: brandProfiles(engine),
      connections: snap.connections,
      linkedin: engine.linkedinConfigured(),
      pinterest: engine.pinterestConfigured(),
      tiktok: engine.tiktokConfigured(),
      boardsOf: (profileId) => engine.store.getConnection(profileId, "pinterest")?.boards || [],
      pendingItems: queueItems(engine),
      posts: engine.store.listPosts(),
      trial: snap.trial,
      mcpUrl: snap.mcp_url,
      tenantId: snap.tenant_id || "",
      setupBlocked: Boolean(snap.connections_setup?.public_configured && !snap.connections_setup?.ready),
      upgraded: url.searchParams.get("upgraded") === "1" && purchaseIsLive(deskRuntime.tenants.getTenant(engine.tenantId), ""),
      selectedBrandId: String(url.searchParams.get("brand") || extra.selectedBrandId || ""),
      ...accountView(engine.tenantId),
      saved: url.searchParams.get("saved") === "1",
      team: teamView(engine, extra),
      google: tab === "settings" ? googleView(engine.tenantId, extra.access) : null,
      teamDone: url.searchParams.get("done") || "",
      clientLinks: tab === "queue" ? clientLinkOverview(engine, extra.access) : null,
      memoryOf: (profile) => engine.store.brandMemory.view(profile),
      memoryDone: url.searchParams.get("memory") || "",
      connectedApps: tab === "ai" && extra.access.manage ? connectedApps(engine) : null,
      mcpConsentAt: mcpConsentStamp(engine),
      done: url.searchParams.get("done") || "",
      donePost: url.searchParams.get("post") || "",
      aiCredits: engine.getAiCredits(),
      env,
      sharePublicViralStats: Boolean(engine.store.workspaceSettings?.sharePublicViralStats?.()),
      cadenceQueue: engine.queueCadenceConflicts(),
      weeklyGoalsHtml: weeklyGoalsCardHtml(
        weeklyGoalsFromEngine(engine, { profile_id: String(url.searchParams.get("brand") || extra.selectedBrandId || "") }),
        { esc, brandId: String(url.searchParams.get("brand") || extra.selectedBrandId || "") },
      ),
      cadenceWebhookUrl: engine.store.workspaceSettings?.cadenceWebhookUrl?.() || "",
      cadenceEscalationMinutes: engine.store.workspaceSettings?.cadenceEscalationMinutes?.() || 60,
      respaced: url.searchParams.get("respaced") || "",
      ...extra,
      updatedLatestIds: extra.updatedLatestIds || (url.searchParams.get("updated") ? [url.searchParams.get("updated")] : []),
      approvedAll: extra.approvedAll || approveAllBanner(url.searchParams, Boolean(extra.access?.manage)),
    });
  }

  function accountView(tenantId) {
    const tenant = deskRuntime.enabled ? deskRuntime.tenants.getTenant(tenantId) : null;
    if (!tenant) return { userEmail: "", notifications: null, subscribed: false };
    return {
      userEmail: tenant.email || "",
      subscribed: hasLiveSubscription(tenant),
      paymentDue: paymentPastDue(tenant)
        ? { paused: publishingPausedForPayment(tenant), graceEndsAt: tenant.past_due_grace_ends_at }
        : null,
      notifications: notificationEmail(tenant)
        ? { email: notificationEmail(tenant), prefs: notificationPrefs(tenant) }
        : null,
    };
  }

  const server = createServer((req, res) => {
    handleRequest(req, res).catch((error) => {
      // Last line of defense: a failure while rendering an error must not take the process down.
      console.error("[postpath] request failed", logSafe(req.method), logSafe(requestPathname(req)), logSafe(error?.stack || error));
      try {
        if (!res.headersSent) sendText(res, 500, "Something went wrong. Go back and try again.");
        else res.destroy();
      } catch {
        res.destroy();
      }
    });
  });
  server.on("upgrade", (req, socket, head) => {
    try {
      assertLocalHost(req, port, env);
      const url = new URL(req.url || "/", `${publicBase(env, port)}`);
      if (!/^\/api\/live\/broadcasts\/[^/]+\/(ingest|health)$/.test(url.pathname)) {
        socket.destroy();
        return;
      }
      const gated = pinRequired(env) || deskRuntime.enabled;
      const engine = requestEngine(req) || (!deskRuntime.enabled ? rootEngine : null);
      if (!engine || (gated && !requestEngine(req) && deskRuntime.enabled)) {
        rejectLiveUpgrade(socket, 401, "Unauthorized");
        return;
      }
      if (
        pinRequired(env) &&
        !currentOwnerSession(req, engine.store.key, env, ownerSessionOpts(req, engine, env)) &&
        !tenantSessionAuthenticated(req) &&
        !localOwnerBrowser(req, env)
      ) {
        rejectLiveUpgrade(socket, 401, "Unauthorized");
        return;
      }
      const role = viewer(req).role;
      if (!memberMayRequest(role, "GET", url.pathname) && role !== "owner") {
        rejectLiveUpgrade(socket, 403, "Forbidden");
        return;
      }
      if (!handleLiveUpgrade({ req, socket, head, engine })) socket.destroy();
    } catch {
      rejectLiveUpgrade(socket, 401, "Unauthorized");
    }
  });

  async function handleRequest(req, res) {
    let engine = rootEngine;
    try {
      assertLocalHost(req, port, env);
      res.postpathTheme = themeFromRequest(req);
      const url = new URL(req.url || "/", `${publicBase(env, port)}`);

      if (req.method === "GET" && url.pathname === "/robots.txt") {
        sendText(
          res,
          200,
          [
            "User-agent: *",
            "Disallow: /workspace",
            "Disallow: /owner",
            "Disallow: /legacy",
            "Disallow: /sandbox",
            "Disallow: /auth/",
            "Disallow: /connect/",
            "Disallow: /approve/",
            "Disallow: /client-approve/",
            "Disallow: /team/",
            "Disallow: /billing/",
            "Disallow: /api/",
            "Disallow: /mcp",
            "Disallow: /media/",
            "Allow: /guide",
            "Sitemap: https://postpath.dev/sitemap.xml",
            "",
          ].join("\n"),
        );
        return;
      }

      // Before anything that reads a session: everyone gets the same public answer.
      if (url.pathname === LIVE_STATS_PATH && ["GET", "OPTIONS"].includes(req.method)) {
        const headers = liveStats.corsHeaders(req);
        if (req.method === "OPTIONS") {
          res.writeHead(204, { ...SECURITY_HEADERS, ...headers, "cache-control": "public, max-age=60" });
          res.end();
          return;
        }
        sendJson(res, 200, await liveStats.read(), { ...headers, "cache-control": "public, max-age=60" });
        return;
      }

      if (url.pathname === PROOF_PATH && ["GET", "OPTIONS"].includes(req.method)) {
        const headers = publicProof.corsHeaders(req);
        if (req.method === "GET") {
          sendJson(res, 200, await publicProof.read(), { ...headers, "cache-control": "public, max-age=60" });
          return;
        }
        res.writeHead(204, { ...SECURITY_HEADERS, ...headers });
        res.end();
        return;
      }

      if (url.pathname.startsWith(PROOF_PREVIEW_PREFIX) && ["GET", "OPTIONS"].includes(req.method)) {
        const headers = publicProof.corsHeaders(req);
        if (req.method === "OPTIONS") {
          res.writeHead(204, { ...SECURITY_HEADERS, ...headers });
          res.end();
          return;
        }
        const image = await publicProof.preview(decodeURIComponent(url.pathname.slice(PROOF_PREVIEW_PREFIX.length)));
        if (!image) {
          res.writeHead(404, { ...SECURITY_HEADERS, ...headers, "cache-control": "no-store" });
          res.end();
          return;
        }
        res.writeHead(200, {
          "content-type": image.mime,
          "cache-control": "public, max-age=300",
          "content-length": image.bytes.length,
          ...MEDIA_HEADERS,
          ...headers,
        });
        res.end(image.bytes);
        return;
      }

      // Before anything that reads a session: a client link opens one post and never touches a workspace route.
      if (clientRoutes && isClientApprovalPath(url.pathname)) {
        await clientRoutes.handle(req, res, url);
        return;
      }

      const member = deskRuntime.enabled ? deskRuntime.tenantFromRequest(req) : null;
      if (member && !memberMayRequest(member.role, req.method, url.pathname)) {
        throw mcpError("role_forbidden", `Your role in this workspace is ${roleLabel(member.role)}, which cannot do that. Ask the workspace owner.`, 403);
      }

      if (url.pathname.startsWith("/api/")) {
        const tenant = deskRuntime.tenantFromRequest(req);
        const plan = tenant?.id ? deskRuntime.tenants.getTenant(tenant.id)?.plan : "free";
        assertPlanRateLimit(req, { plan: plan || "free", tenantId: tenant?.id, kind: "api", env });
      }

      if (await handleRemoteMcp(req, res, { engine: rootEngine, env, port, runtime: deskRuntime })) return;

      if (req.method === "POST" && url.pathname === "/billing/webhook") {
        const raw = await readRaw(req);
        const secret = String(env.STRIPE_WEBHOOK_SECRET || "").trim();
        if (!secret) {
          throw mcpError("stripe_webhook_unconfigured", "Stripe webhook secret is not configured.", 503);
        }
        if (!verifyStripeWebhookSignature({ payload: raw, header: req.headers["stripe-signature"], secret })) {
          throw mcpError("stripe_signature", "Stripe webhook signature is invalid.", 401);
        }
        const event = raw ? JSON.parse(raw) : {};
        if (deskRuntime.tenants.hasEvent(event.id)) {
          sendJson(res, 200, { ok: true, received: true, duplicate: true });
          return;
        }
        const object = event?.data?.object || {};
        const tenantId =
          object?.metadata?.tenant_id ||
          object?.client_reference_id ||
          deskRuntime.tenants.tenantIdForCustomer(object?.customer);
        if (isCreditPackCheckout(event)) {
          if (tenantId && deskRuntime.tenants.getTenant(tenantId) && creditPackSessionPaid(object)) {
            deskRuntime.engineFor(tenantId).grantAiBonusCredits({
              sessionId: object.id,
              paymentIntent: typeof object.payment_intent === "string" ? object.payment_intent : object.payment_intent?.id || "",
              credits: creditPackCreditsFromSession(object, env),
            });
          }
          deskRuntime.tenants.rememberEvent(event.id);
          sendJson(res, 200, { ok: true, received: true, credit_pack: true });
          return;
        }
        if (isCreditPackRefund(event)) {
          const refundTenant =
            object?.metadata?.tenant_id ||
            deskRuntime.tenants.tenantIdForCustomer(object?.customer);
          if (refundTenant && deskRuntime.tenants.getTenant(refundTenant)) {
            deskRuntime.engineFor(refundTenant).clawbackAiBonusCredits({
              paymentIntent: typeof object.payment_intent === "string" ? object.payment_intent : object.payment_intent?.id || "",
            });
          }
          deskRuntime.tenants.rememberEvent(event.id);
          sendJson(res, 200, { ok: true, received: true, credit_pack_refund: true });
          return;
        }
        if (tenantId && deskRuntime.tenants.getTenant(tenantId)) {
          const current = deskRuntime.tenants.getTenant(tenantId);
          const next = deskRuntime.tenants.updateTenant(tenantId, applyStripeEvent(event, current, env));
          if (next.stripe_customer_id) deskRuntime.tenants.bindStripeCustomer(tenantId, next.stripe_customer_id);
          deskRuntime.engineFor(tenantId).store.applyReadOnlyOverflow();
          const canceledAddon = await cancelIncludedAddon({ tenant: next, env, fetchImpl });
          if (canceledAddon) deskRuntime.tenants.updateTenant(tenantId, canceledAddon);
        }
        if (isFoundingCheckout(event)) await settleFoundingCheckout(event, tenantId);
        // Last, so an update that failed above is applied when Stripe sends the event again.
        deskRuntime.tenants.rememberEvent(event.id);
        sendJson(res, 200, { ok: true, received: true, live: false });
        return;
      }

      if (req.method === "PUT" && url.pathname.startsWith("/media/upload/")) {
        const token = decodeURIComponent(url.pathname.slice("/media/upload/".length));
        const tenantId = uploadTokenTenantId(token) || (deskRuntime.enabled ? "" : "owner");
        if (!tenantId) throw mcpError("invalid_upload", "Upload link is not valid.", 400);
        let match = rootEngine;
        if (deskRuntime.enabled) {
          if (!deskRuntime.tenants.getTenant(tenantId)) throw mcpError("invalid_upload", "Upload link is not valid.", 400);
          match = deskRuntime.engineFor(tenantId);
        } else if (tenantId !== "owner" && tenantId !== (rootEngine.tenantId || "owner")) {
          throw mcpError("invalid_upload", "Upload link is not valid.", 400);
        }
        // The caller is often an AI, which gets the asset id but not where the file sits on this server.
        const { media_path: _path, ...asset } = await match.completeUpload(token, req);
        sendJson(res, 200, { ok: true, asset });
        return;
      }

      if (req.method === "GET" && url.pathname.startsWith("/media/assets/")) {
        const assetId = decodeURIComponent(url.pathname.slice("/media/assets/".length));
        const signedTenant = url.searchParams.get("tid") || "";
        const signedEngine =
          signedTenant && deskRuntime.enabled ? deskRuntime.engineFor(signedTenant) : rootEngine;
        const signedOk = verifyMediaQuery(
          {
            assetId,
            tenantId: signedTenant || signedEngine.tenantId || "owner",
            exp: url.searchParams.get("exp"),
            sig: url.searchParams.get("sig"),
          },
          signedEngine.store.key,
        );
        let candidate = null;
        if (signedOk) {
          candidate = signedEngine;
        } else {
          const tenant = deskRuntime.tenantFromRequest(req);
          const ownerOk = Boolean(
            currentOwnerSession(req, rootEngine.store.key, env, {
              tenantId: tenant?.id || rootEngine.tenantId || "owner",
              pinFp: pinFingerprintFor(rootEngine, tenant?.id || rootEngine.tenantId || "owner"),
            }) || localOwnerBrowser(req, env),
          );
          if (!tenant && !ownerOk) {
            throw mcpError("media_auth_required", "A signed media URL or workspace session is required.", 401);
          }
          if (deskRuntime.enabled && !tenant) {
            throw mcpError("forbidden", "This media asset belongs to another workspace.", 403);
          }
          candidate = tenant ? deskRuntime.engineFor(tenant.id) : rootEngine;
        }
        const asset = candidate.store.getAsset(assetId);
        if (!asset?.media_path || !existsSync(asset.media_path)) {
          throw mcpError("not_found", "Media asset not found.", 404);
        }
        sendFile(req, res, asset, {
          "content-disposition": `attachment; filename="${String(asset.filename || "download").replace(/["\r\n]/g, "")}"`,
          "cache-control": "no-store",
          ...MEDIA_HEADERS,
        });
        return;
      }

      if (req.method === "GET" && url.pathname === "/oauth/connect") {
        let scoped = rootEngine;
        const { verifyState } = await import("../crypto.js");
        const state = verifyState(url.searchParams.get("state"), rootEngine.store.key);
        requireSocialOauthSession(req, state?.tenant_id || rootEngine.tenantId || "owner");
        if (deskRuntime.enabled && state?.tenant_id) scoped = deskRuntime.engineFor(state.tenant_id);
        const started = scoped.oauth.startConnect(url.searchParams.get("state"));
        res.writeHead(302, { location: started.location, "set-cookie": started.cookie, ...SECURITY_HEADERS });
        res.end();
        return;
      }

      if (SOCIAL_CALLBACK_PATHS.includes(url.pathname)) {
        const callbackUrl = new URL(req.url || "/", `${publicBase(env, port)}`);
        let scoped = requestEngine(req) || engine;
        let stateTenant = "";
        try {
          const { verifyState } = await import("../crypto.js");
          const state = verifyState(callbackUrl.searchParams.get("state"), engine.store.key);
          stateTenant = state?.tenant_id || "";
          if (deskRuntime.enabled && stateTenant) scoped = deskRuntime.engineFor(stateTenant);
        } catch {
          // Fall through to the cookie-scoped or owner engine; callback handler reports invalid state.
        }
        requireSocialOauthSession(req, stateTenant || scoped.tenantId || "owner");
        await scoped.oauth.handleCallbackRequest(req, res);
        return;
      }

      if (req.method === "GET" && url.pathname === "/workspace") {
        const intended = planIntentFromUrl(url) || url.searchParams.get("next") || "/";
        if (!deskRuntime.enabled || deskRuntime.tenantFromRequest(req)) {
          res.writeHead(302, { location: signedInRedirect(intended), ...SECURITY_HEADERS });
          res.end();
          return;
        }
        const ref = refCookieFor(url, env);
        if (ref) appendCookie(res, ref);
        sendText(
          res,
          200,
          workspaceSignInPage(loginPageOpts(loginNextFromRequest(url, "/workspace"))),
          "text/html; charset=utf-8",
        );
        return;
      }

      if (req.method === "GET" && url.pathname === "/sandbox") {
        sendText(res, 200, sandboxSignInPage(), "text/html; charset=utf-8");
        return;
      }

      if (req.method === "GET" && (url.pathname === "/guide" || url.pathname === "/start")) {
        const signedIn = Boolean(deskRuntime.tenantFromRequest(req) || (!deskRuntime.enabled && !pinRequired(env)));
        const scoped = signedIn ? requestEngine(req) : null;
        sendText(res, 200, scoped ? workspaceView(scoped, url, { tab: "guide", access: viewer(req) }) : beginnerGuidePage({ signedIn }), "text/html; charset=utf-8");
        return;
      }

      if (req.method === "GET" && (url.pathname === "/legacy" || url.pathname === "/workspace/pin")) {
        sendText(
          res,
          200,
          legacyPinSignInPage({ next: workspaceReturnPath(url.searchParams.get("next") || "/workspace") }),
          "text/html; charset=utf-8",
        );
        return;
      }

      // A link rather than a form, because the page's form-action would block the redirect to Google.
      if (req.method === "GET" && url.pathname === "/auth/google") {
        try {
          const started = startGoogleLogin({
            env,
            port,
            key: rootEngine.store.key,
            next: workspaceReturnPath(intendedPlanNext({
              plan: url.searchParams.get("plan"),
              bcc: url.searchParams.get("bcc") === "1",
              next: url.searchParams.get("next") || "/",
            })),
          });
          res.writeHead(302, { location: started.location, "set-cookie": started.cookie, ...SECURITY_HEADERS });
          res.end();
        } catch (error) {
          sendSignInError(req, res, error, "/");
        }
        return;
      }

      if (req.method === "GET" && url.pathname === "/auth/google/callback") {
        let intendedNext = "/";
        let linking = false;
        appendCookie(res, clearLoginNonceCookie(env));
        try {
          const { state, secret } = finishLoginState(req, url.searchParams.get("state"), rootEngine.store.key);
          intendedNext = state.next;
          linking = Boolean(state.link);
          if (url.searchParams.get("error")) {
            throw mcpError("google_login_failed", "Google sign-in was cancelled.", 401);
          }
          const profile = await exchangeGoogleLogin({
            code: url.searchParams.get("code"),
            secret,
            env,
            port,
            fetchImpl,
          });
          if (linking) {
            finishGoogleLink(req, state.link, profile);
            seeOther(res, "/?tab=settings&done=google_linked");
            return;
          }
          signInByEmail(req, res, { email: profile.email, name: profile.name, next: signedInRedirect(state.next), googleSubject: profile.subject });
          res.writeHead(302, { location: signedInRedirect(state.next), ...SECURITY_HEADERS });
          res.end();
        } catch (error) {
          if (linking) sendGoogleLinkError(req, res, error);
          else sendSignInError(req, res, error, intendedNext);
        }
        return;
      }

      // A link rather than a form, because the page's form-action would block the redirect to Google.
      if (req.method === "GET" && url.pathname === "/auth/google/link") {
        try {
          const link = googleSeat(req);
          assertOwnerBrowserRequest(req, { env, port });
          const started = startGoogleLogin({ env, port, key: rootEngine.store.key, next: "/", link });
          res.writeHead(302, { location: started.location, "set-cookie": started.cookie, "cache-control": "no-store", ...SECURITY_HEADERS });
          res.end();
        } catch (error) {
          sendGoogleLinkError(req, res, error);
        }
        return;
      }

      if (req.method === "POST" && url.pathname === "/workspace/google/unlink") {
        assertOwnerBrowserRequest(req, { env, port });
        const seat = googleSeat(req);
        if (deskRuntime.googleAccounts.unlink(seat)) auditGoogle(seat, "google_unlinked");
        seeOther(res, "/?tab=settings&done=google_unlinked");
        return;
      }

      if (req.method === "POST" && url.pathname === "/auth/email") {
        const body = await readForm(req);
        const next = workspaceReturnPath(intendedPlanNext({
          plan: body.plan || url.searchParams.get("plan"),
          bcc: body.bcc === "1" || url.searchParams.get("bcc") === "1",
          next: body.next || "/",
        }));
        try {
          assertIpLimit(req, "magic-link", 5, 15 * 60 * 1000, env);
          // The higher limit stops inbox flooding. A low one for the address alone would let anyone lock its owner out.
          assertEmailLimit(body.email, `magic-link:${clientIp(req, env)}`, 5, 60 * 60 * 1000);
          assertEmailLimit(body.email, "magic-link", 30, 60 * 60 * 1000);
          const issued = magicLinks.issue({ email: body.email, next });
          const link = `${publicBase(env, port)}/auth/email/callback?token=${encodeURIComponent(issued.token)}`;
          const template = magicLinkEmail({ url: link, email: issued.email });
          const mailed = await mailer.send({
            to: issued.email,
            subject: template.subject,
            text: template.text,
            cta: template.cta,
            idempotencyKey: `magic:${issued.email}:${issued.exp}`,
          });
          if (mailTransportLive(env) && mailed.ok === false) {
            throw mcpError("mail_failed", "The sign-in email could not be sent. Try again in a few minutes.", 503);
          }
          sendText(res, 200, magicLinkSentPage({ mailEnabled: mailTransportLive(env), googleEnabled: googleLoginConfigured(env) }), "text/html; charset=utf-8");
        } catch (error) {
          sendSignInError(req, res, error, next);
        }
        return;
      }

      if (["GET", "POST"].includes(req.method) && url.pathname === "/auth/email/callback") {
        try {
          if (req.method === "GET") {
            const token = url.searchParams.get("token");
            sendText(res, 200, magicLinkConfirmPage({ token, email: magicLinks.peek(token).email }), "text/html; charset=utf-8", { ...CONSENT_HEADERS, "x-robots-tag": "noindex, nofollow" });
            return;
          }
          assertOwnerBrowserRequest(req, { env, port });
          const consumed = magicLinks.consume((await readForm(req)).token);
          const next = signedInRedirect(consumed.next);
          signInByEmail(req, res, { email: consumed.email, name: consumed.email.split("@")[0], next });
          res.writeHead(303, { location: next, "cache-control": "no-store", ...SECURITY_HEADERS });
          res.end();
        } catch (error) {
          sendSignInError(req, res, error, "/");
        }
        return;
      }

      if (teamRoutes && (await teamRoutes.handle(req, res, url))) return;

      if (req.method === "POST" && url.pathname === "/workspace/session") {
        const body = await readForm(req);
        const tenantId = body.tenant_id || OWNER_TENANT_ID;
        assertPinNotLocked(req, Date.now(), env, tenantId);
        let tenant;
        try {
          tenant = deskRuntime.signInTenant({ tenantId, pin: body.pin || body.owner_pin });
          clearPinFailures(req, env, tenantId);
        } catch (error) {
          recordPinFailure(req, Date.now(), env, tenantId);
          throw error;
        }
        deskRuntime.attachTenantCookie(res, tenant.id);
        res.writeHead(302, { location: workspaceReturnPath(body.next || "/workspace") });
        res.end();
        return;
      }

      if (req.method === "POST" && url.pathname === "/workspace/brand") {
        assertOwnerBrowserRequest(req, { env, port });
        const body = await readForm(req);
        const scoped = signedInEngine(req, body);
        const name = String(body.name || "").trim();
        if (!name) throw mcpError("invalid_profile", "Enter a brand or business name.", 400);
        const voice = String(body.voice || "").trim();
        const id = uniqueBrandId(scoped, name);
        try {
          await scoped.upsertProfile({ id, name, voice, timezone: String(body.timezone || "").trim() || undefined });
        } catch (error) {
          if (error.code === "brand_limit" && wantsHtmlPage(req)) {
            sendText(
              res,
              200,
              workspaceView(scoped, new URL("/?tab=socials", publicBase(env, port)), {
                access: viewer(req),
                error: error.message,
                brandLimitHit: true,
              }),
              "text/html; charset=utf-8",
            );
            return;
          }
          throw error;
        }
        res.writeHead(303, { location: `/?tab=socials&brand=${encodeURIComponent(id)}`, ...SECURITY_HEADERS });
        res.end();
        return;
      }

      if (req.method === "POST" && url.pathname === "/workspace/brand/logo") {
        assertOwnerBrowserRequest(req, { env, port });
        const body = await readForm(req);
        const scoped = signedInEngine(req, body);
        const profileId = String(body.profile_id || "").trim();
        const logoUrl = String(body.logo_url || "").trim();
        if (logoUrl) {
          try {
            if (logoUrl.length > 2000) throw new Error("too long");
            assertPublicHttpsUrl(logoUrl);
          } catch {
            throw mcpError("invalid_logo", "Enter a public https link to a PNG, JPG, or WebP image.", 400);
          }
        }
        scoped.store.setBrandLogo(profileId, logoUrl);
        res.writeHead(303, { location: `/?tab=socials&brand=${encodeURIComponent(profileId)}`, ...SECURITY_HEADERS });
        res.end();
        return;
      }

      if (req.method === "POST" && url.pathname === "/workspace/disconnect") {
        assertOwnerBrowserRequest(req, { env, port });
        const body = await readForm(req);
        const scoped = signedInEngine(req, body);
        const profileId = String(body.profile_id || "").trim();
        const platform = String(body.platform || "").trim();
        if (!profileId || !["facebook", "instagram", "youtube", "linkedin", "pinterest", "tiktok"].includes(platform)) {
          throw mcpError("invalid_request", "Choose a brand and a connected account to disconnect.", 400);
        }
        await scoped.disconnectAccount({ profile_id: profileId, platform });
        const back = accountsReturnPath(body.return) || `/?tab=socials&brand=${encodeURIComponent(profileId)}`;
        res.writeHead(303, { location: back, ...SECURITY_HEADERS });
        res.end();
        return;
      }

      if (req.method === "POST" && url.pathname === "/workspace/pinterest/board") {
        assertOwnerBrowserRequest(req, { env, port });
        const body = await readForm(req);
        const scoped = signedInEngine(req, body);
        const profileId = String(body.profile_id || "").trim();
        const boardId = String(body.board_id || "").trim();
        if (body.action !== "refresh" && !boardId) throw mcpError("invalid_request", "Choose a Pinterest board first.", 400);
        await scoped.setPinterestBoard({ profile_id: profileId, board_id: body.action === "refresh" ? "" : boardId });
        seeOther(res, `/?tab=socials&brand=${encodeURIComponent(profileId)}`);
        return;
      }

      if (req.method === "POST" && url.pathname === "/workspace/brand/delete") {
        assertOwnerBrowserRequest(req, { env, port });
        const body = await readForm(req);
        const scoped = signedInEngine(req, body);
        const { profile } = await scoped.deleteProfile({ profile_id: String(body.profile_id || "") });
        revokeClientLinks(scoped, (link) => link.profile_id === profile.id);
        seeOther(res, "/?tab=socials&done=brand");
        return;
      }

      if (req.method === "POST" && url.pathname === "/workspace/ai/consent") {
        assertOwnerBrowserRequest(req, { env, port });
        const body = await readForm(req);
        const scoped = signedInEngine(req, body);
        if (!flagOn(body.mcp_consent)) throw mcpError("consent_required", "Confirm the AI data-sharing notice before enabling the connection link.", 400);
        recordMcpConsent(scoped);
        seeOther(res, "/?tab=ai");
        return;
      }

      if (req.method === "POST" && url.pathname === "/workspace/ai/disconnect") {
        assertOwnerBrowserRequest(req, { env, port });
        const body = await readForm(req);
        const scoped = signedInEngine(req, body);
        const app = disconnectApp(deskRuntime.mcpStore(), { tenantId: scoped.tenantId || OWNER_TENANT_ID, appId: String(body.app_id || "") });
        if (app) closeGrantSessions(app.grant_ids);
        seeOther(res, "/?tab=ai&done=ai#connected-apps");
        return;
      }

      if (req.method === "GET" && url.pathname === "/api/workspace/viral-stats") {
        const scoped = requestEngine(req);
        if (!scoped) throw mcpError("owner_auth_required", "Sign in to your PostPath workspace first.", 401);
        if (!roleCan(viewer(req).role, "manage")) throw mcpError("role_forbidden", "Only the workspace owner can read this setting.", 403);
        sendJson(res, 200, { ok: true, share_public_viral_stats: scoped.store.workspaceSettings.sharePublicViralStats() });
        return;
      }

      if (req.method === "POST" && (url.pathname === "/api/workspace/viral-stats" || url.pathname === "/workspace/viral-stats")) {
        const scoped = requestEngine(req);
        if (!scoped) throw mcpError("owner_auth_required", "Sign in to your PostPath workspace first.", 401);
        if (!roleCan(viewer(req).role, "manage")) throw mcpError("role_forbidden", "Only the workspace owner can change this setting.", 403);
        assertOwnerBrowserRequest(req, { env, port });
        const json = String(req.headers["content-type"] || "").includes("application/json");
        const body = json ? await readJson(req) : await readForm(req);
        const enabled = body.share_public_viral_stats === true || body.share_public_viral_stats === "1" || body.share_public_viral_stats === "true";
        scoped.store.workspaceSettings.setSharePublicViralStats(enabled);
        liveStats.resetCache();
        if (!json && wantsHtmlPage(req)) {
          res.writeHead(303, { location: `/?tab=settings&saved=1&done=${enabled ? "viral_on" : "viral_off"}`, ...SECURITY_HEADERS });
          res.end();
          return;
        }
        sendJson(res, 200, { ok: true, share_public_viral_stats: enabled });
        return;
      }

      if (req.method === "POST" && url.pathname === "/workspace/notifications") {
        const scoped = requestEngine(req);
        if (!scoped || !deskRuntime.enabled) throw mcpError("owner_auth_required", "Sign in to your PostPath workspace first.", 401);
        assertOwnerBrowserRequest(req, { env, port });
        const body = await readForm(req);
        deskRuntime.tenants.updateTenant(scoped.tenantId, {
          notifications: Object.fromEntries(NOTIFICATION_PREFS.map(({ key }) => [key, body[key] === "1"])),
        });
        res.writeHead(303, { location: "/?tab=settings&saved=1", ...SECURITY_HEADERS });
        res.end();
        return;
      }

      if (req.method === "POST" && url.pathname === "/workspace/create") {
        if (!deskRuntime.enabled) throw mcpError("tenants_disabled", "Workspaces are available in hosted mode.", 409);
        assertServerOwner(req);
        const body = await readForm(req);
        const email = normalizeEmail(body.email);
        const created = deskRuntime.tenants.createTenant({
          name: body.name,
          pin: body.pin,
          email: email.email,
          email_normalized: email.normalized,
        });
        sendText(
          res,
          200,
          htmlShell("Workspace created", `<h1>Workspace created</h1><p>Workspace id: <code>${esc(created.tenant.id)}</code></p><p>Give this id and the PIN to the workspace's owner. The PIN cannot be recovered. It stops working once they sign in with an email link.</p><p><a class="btn yes big block" href="/">Back to your desk</a></p>`),
          "text/html; charset=utf-8",
        );
        return;
      }

      if (req.method === "POST" && url.pathname === "/sandbox") {
        if (!deskRuntime.sandboxEnabled) throw mcpError("sandbox_disabled", "Reviewer sandbox is disabled.", 403);
        assertIpLimit(req, "sandbox-create", 3, 24 * 60 * 60 * 1000, env);
        const body = await readForm(req);
        // Dedicated reviewer token only. Never fall back to the owner PIN.
        const sandboxToken = String(env.POSTPATH_SANDBOX_TOKEN || "").trim();
        if (!sandboxToken) {
          throw mcpError("sandbox_unconfigured", "Reviewer sandbox is not configured.", 503);
        }
        const presented = String(body.sandbox_token || "");
        const a = createHash("sha256").update(presented).digest();
        const b = createHash("sha256").update(sandboxToken).digest();
        if (!presented || !timingSafeEqual(a, b)) {
          throw mcpError("sandbox_forbidden", "Reviewer sandbox requires the sandbox token.", 403);
        }
        const created = deskRuntime.tenants.createTenant({ name: "Reviewer sandbox", pin: `sandbox-${Date.now()}`, sandbox: true });
        deskRuntime.attachTenantCookie(res, created.tenant.id);
        sendText(
          res,
          200,
          htmlShell(
            "Reviewer sandbox",
            `<h1>Isolated reviewer sandbox</h1><p>Workspace id: <code>${esc(created.tenant.id)}</code></p><p>Sandbox PIN: <code>${esc(created.pin)}</code></p><p>This workspace cannot see owner brands, tokens, or the queue.</p><p><a class="btn yes big block" href="${deskRuntime.enabled || isHostedMode(env) ? "/workspace" : "/"}">Open sandbox desk</a></p>`,
          ),
          "text/html; charset=utf-8",
        );
        return;
      }

      const gated = pinRequired(env) || deskRuntime.enabled;
      let deskEngine = rootEngine;
      if (gated) {
        const scoped = requestEngine(req);
        const publicStatic = isPublicStatic(req, url.pathname);
        if (!scoped && !publicStatic && url.pathname !== "/billing/webhook") {
          if (req.method === "GET" && !url.pathname.startsWith("/api/")) {
            sendText(
              res,
              200,
              workspaceSignInPage(loginPageOpts(loginNextFromRequest(url, `${url.pathname}${url.search}`))),
              "text/html; charset=utf-8",
            );
            return;
          }
          throw mcpError("owner_auth_required", "Sign in to your isolated PostPath workspace.", 401);
        }
        if (scoped) deskEngine = scoped;
        if (
          pinRequired(env) &&
          !currentOwnerSession(req, deskEngine.store.key, env, ownerSessionOpts(req, deskEngine, env)) &&
          !tenantSessionAuthenticated(req) &&
          !localOwnerBrowser(req, env)
        ) {
          const ownerExempt =
            url.pathname.startsWith("/owner") ||
            url.pathname.startsWith("/workspace") ||
            url.pathname.startsWith("/auth/") ||
            url.pathname === "/sandbox" ||
            url.pathname === "/legacy" ||
            publicStatic;
          if (!ownerExempt && req.method === "GET" && !url.pathname.startsWith("/api/")) {
            sendText(
              res,
              200,
              ownerSignInPage({
                pinRequired: true,
                next: safeOwnerReturnPath(`${url.pathname}${url.search}`),
                csrf: issueOwnerCsrf(deskEngine.store.key, safeOwnerReturnPath(`${url.pathname}${url.search}`)),
              }),
              "text/html; charset=utf-8",
            );
            return;
          }
          if (!ownerExempt && (url.pathname.startsWith("/api/") || url.pathname.startsWith("/media/"))) {
            throw mcpError("owner_auth_required", "Owner PIN is required.", 401);
          }
        }
      }
      engine = deskEngine;
      if (!["GET", "HEAD"].includes(req.method) && /^\/(?:api|posts)\//.test(url.pathname)) {
        assertOwnerBrowserRequest(req, { env, port });
      }

      if (await handleLiveHttp({ req, res, url, engine, viewer: viewer(req), sendJson, sendText, readJson })) {
        return;
      }

      if (req.method === "GET" && url.pathname === "/owner/accounts") {
        sendText(res, 200, workspaceView(engine, url, { access: viewer(req), ...ownerPageState(req, engine, env) }), "text/html; charset=utf-8");
        return;
      }

      if (req.method === "POST" && url.pathname === "/owner/accounts/verify-all") {
        assertOwnerBrowserRequest(req, { env, port });
        const body = await readForm(req);
        const session = ownerActionSession(req, engine, body);
        attachOwnerCookie(res, engine, env, session, req);
        if (!roleCan(viewer(req).role, "manage") && viewer(req).role !== "owner") {
          throw mcpError("role_forbidden", "Your role cannot verify social accounts.", 403);
        }
        if (!verifyOwnerCsrf(body.csrf, engine.store.key, "/owner/accounts")) {
          throw mcpError("forbidden", "This verify request expired. Open Accounts and try again.", 403);
        }
        try {
          assertWorkspaceLimit(engine.tenantId || "owner", "accounts-verify", 8, 10 * 60 * 1000);
        } catch (error) {
          seeOther(res, `/owner/accounts?verify_error=${encodeURIComponent("Wait a few minutes before verifying connections again.")}`);
          return;
        }
        const result = await engine.verifyLiveConnections();
        const query = new URLSearchParams({
          verified: String(result.live || 0),
          total: String(result.total || 0),
          reconnect: String(result.needs_reconnect || 0),
          warnings: String(result.warnings || 0),
        });
        seeOther(res, `/owner/accounts?${query}`);
        return;
      }

      if (req.method === "GET" && (url.pathname === "/owner" || url.pathname === "/owner/session")) {
        const signedIn = Boolean(
          currentOwnerSession(req, engine.store.key, env, ownerSessionOpts(req, engine, env)) ||
            tenantSessionAuthenticated(req) ||
            localOwnerBrowser(req, env),
        );
        if (signedIn && url.pathname === "/owner" && !url.searchParams.get("next")) {
          sendText(res, 200, workspaceView(engine, url, { access: viewer(req), ...ownerPageState(req, engine, env) }), "text/html; charset=utf-8");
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

      if (req.method === "GET" && url.pathname.startsWith("/owner/review/")) {
        if (!ownerPageState(req, engine, env).ownerSignedIn) {
          res.writeHead(302, { location: `/owner/session?next=${encodeURIComponent(`${url.pathname}${url.search}`)}`, ...SECURITY_HEADERS });
          res.end();
          return;
        }
        const fallback = viewer(req).commandCenter ? COMMAND_CENTER_PATH : "";
        const returnTo = commandCenterReturn(url.searchParams.get("return")) || fallback;
        const post = engine.store.getPost(decodeURIComponent(url.pathname.slice("/owner/review/".length)));
        if (!post) throw mcpError("not_found", "Post not found.", 404);
        res.writeHead(302, { location: freshApprovePath(engine, post, { return: returnTo }), "cache-control": "no-store", ...SECURITY_HEADERS });
        res.end();
        return;
      }

      if (req.method === "GET" && url.pathname === "/owner/approve-link") {
        // An open Queue page asks for this so its buttons outlive the 30 minutes a link lasts. A changed draft
        // comes back as stale so the page can refresh the card before anyone approves it.
        if (!ownerPageState(req, engine, env).ownerSignedIn) throw mcpError("owner_auth_required", "Sign in to your PostPath workspace first.", 401);
        const payload = verifyApprovalToken(url.searchParams.get("token"), engine.store.key, { allowExpired: true });
        const post = engine.store.getPost(payload.post_id);
        if (!post) throw mcpError("not_found", "Post not found.", 404);
        const stale = engine.approvalFields(post).content_hash !== payload.content_hash;
        sendJson(res, 200, { ok: true, stale, post_id: post.id, path: freshApprovePath(engine, post) });
        return;
      }

      if (req.method === "POST" && url.pathname === "/owner/trust") {
        assertOwnerBrowserRequest(req, { env, port });
        const body = await readForm(req);
        const session = ownerActionSession(req, engine, body);
        attachOwnerCookie(res, engine, env, session, req);
        await engine.setTrustMode({ profile_id: body.profile_id, mode: body.mode });
        if (body.mode === "auto_post") await engine.turnOnPublishing({ profile_id: body.profile_id });
        const ownerUrl = new URL(url);
        ownerUrl.pathname = "/";
        ownerUrl.search = `?tab=socials&brand=${encodeURIComponent(body.profile_id || "")}`;
        sendText(res, 200, workspaceView(engine, ownerUrl, { access: viewer(req), ownerSignedIn: true }), "text/html; charset=utf-8");
        return;
      }

      if (req.method === "POST" && url.pathname === "/workspace/brand/cadence") {
        assertOwnerBrowserRequest(req, { env, port });
        const body = await readForm(req);
        const scoped = signedInEngine(req, body);
        const cadence = Object.fromEntries(
          ["instagram", "facebook", "linkedin", "youtube", "tiktok", "pinterest", "x"].map((platform) => [
            platform,
            { max_per_day: body[`${platform}_max`], min_gap_hours: body[`${platform}_gap`] },
          ]),
        );
        scoped.updateBrandCadence({ profile_id: body.profile_id, cadence, timezone: String(body.timezone || "").trim() || undefined });
        res.writeHead(303, { location: `/?tab=socials&brand=${encodeURIComponent(body.profile_id || "")}&saved=1#brand-cadence`, ...SECURITY_HEADERS });
        res.end();
        return;
      }

      if (req.method === "POST" && url.pathname === "/workspace/queue/respace") {
        assertOwnerBrowserRequest(req, { env, port });
        const body = await readForm(req);
        const scoped = signedInEngine(req, body);
        const result = scoped.respaceQueue({ profile_id: body.profile_id });
        const back = String(body.return || "/owner");
        const join = back.includes("?") ? "&" : "?";
        res.writeHead(303, { location: `${back}${join}respaced=${encodeURIComponent(String(result.respaced))}`, ...SECURITY_HEADERS });
        res.end();
        return;
      }

      if (req.method === "POST" && url.pathname === "/workspace/cadence-settings") {
        assertOwnerBrowserRequest(req, { env, port });
        const body = await readForm(req);
        const scoped = signedInEngine(req, body);
        scoped.saveCadenceWorkspaceSettings({ webhook_url: body.webhook_url, escalation_minutes: body.escalation_minutes });
        res.writeHead(303, { location: "/?tab=settings&saved=1", ...SECURITY_HEADERS });
        res.end();
        return;
      }

      if (req.method === "POST" && url.pathname === "/workspace/brand/memory") {
        assertOwnerBrowserRequest(req, { env, port });
        const body = await readForm(req);
        const session = ownerActionSession(req, engine, body);
        attachOwnerCookie(res, engine, env, session, req);
        await engine.updateBrandMemory(body);
        const query = new URLSearchParams({ tab: "socials", brand: body.profile_id, memory: body.action });
        res.writeHead(303, { location: `/?${query}#brand-memory`, ...SECURITY_HEADERS });
        res.end();
        return;
      }

      if (req.method === "POST" && url.pathname === "/owner/approve-all") {
        assertOwnerBrowserRequest(req, { env, port });
        const body = await readForm(req);
        const session = ownerActionSession(req, engine, body);
        attachOwnerCookie(res, engine, env, session, req);
        const listed = listedApprovalItems(body).filter((item) => viewer(req).manage || item.kind !== "account_action");
        const result = await engine.ownerApproveAll({ items: listed, by: actedBy(req) });
        const outcomes = [];
        for (const item of result.approved) {
          if (item.kind !== "post") continue;
          const saved = engine.store.getPost(item.id);
          if (item.idempotent) {
            outcomes.push({
              state: saved?.status === "scheduled" && Date.parse(saved.scheduled_at || "") > Date.now() ? "scheduled" : "unchanged",
              post: saved,
            });
            continue;
          }
          outcomes.push(await sendApproved(engine, saved));
        }
        const waiting = outcomes.filter((outcome) => outcome.state === "not_connected").length;
        const scheduled = outcomes.filter((outcome) => outcome.state === "scheduled").length;
        const youtubeSkipped = result.skipped.filter((item) => item.code === "youtube_individual_approval").length;
        const otherSkipped = result.skipped.length - youtubeSkipped;
        const query = new URLSearchParams({ approved: String(result.approved.length) });
        if (scheduled) query.set("scheduled", String(scheduled));
        if (youtubeSkipped) query.set("youtube", String(youtubeSkipped));
        if (otherSkipped) query.set("skipped", String(otherSkipped));
        if (outcomes.some((outcome) => outcome.state === "sending")) query.set("sending", "1");
        if (outcomes.some((outcome) => outcome.state === "payment_due")) query.set("payment", "1");
        if (waiting) query.set("waiting", String(waiting));
        withRolloverQuery(
          query,
          outcomes.map((outcome) => outcome.post).filter(Boolean),
        );
        seeOther(res, `/owner?${query}`);
        return;
      }

      if (req.method === "POST" && url.pathname === "/owner/posts/send-back") {
        assertOwnerBrowserRequest(req, { env, port });
        const body = await readForm(req);
        const session = ownerActionSession(req, engine, body);
        attachOwnerCookie(res, engine, env, session, req);
        if (!viewer(req).approve) throw mcpError("role_forbidden", "Your role can edit drafts, not approve or reject them. Ask an Owner or Approver.", 403);
        const post = engine.store.getPost(String(body.post_id || ""));
        if (!post) throw mcpError("not_found", "Post not found.", 404);
        await engine.ownerDecide({ post_id: post.id, decision: "reject", reason: body.reason, note: body.note, by: actedBy(req) });
        seeOther(res, commandCenterReturn(body.return) || `/owner?done=sent-back&post=${encodeURIComponent(post.id)}`);
        return;
      }

      if (req.method === "POST" && url.pathname === "/owner/post/delete") {
        assertOwnerBrowserRequest(req, { env, port });
        const body = await readForm(req);
        const session = ownerActionSession(req, engine, body);
        attachOwnerCookie(res, engine, env, session, req);
        const { post } = await engine.deletePost({ post_id: String(body.post_id || ""), by: actedBy(req) });
        revokeClientLinks(engine, (link) => link.post_id === post.id);
        seeOther(res, commandCenterReturn(body.return) || "/owner?done=post");
        return;
      }

      if (req.method === "POST" && url.pathname === "/owner/metrics/refresh") {
        assertOwnerBrowserRequest(req, { env, port });
        const body = await readForm(req);
        const session = ownerActionSession(req, engine, body);
        attachOwnerCookie(res, engine, env, session, req);
        if (!engine.commandCenterEntitled()) throw mcpError("upgrade_required", "Brand Command Center is not on this workspace's plan.", 403);
        const started = engine.claimOwnerRefresh();
        if (started) startOwnerRefresh(engine);
        seeOther(res, `${commandCenterReturn(body.return) || COMMAND_CENTER_PATH}&refreshed=${started ? "started" : "wait"}`);
        return;
      }

      if (req.method === "POST" && url.pathname === "/owner/publish") {
        assertOwnerBrowserRequest(req, { env, port });
        const body = await readForm(req);
        const session = ownerActionSession(req, engine, body);
        attachOwnerCookie(res, engine, env, session, req);
        const post = engine.store.getPost(body.post_id);
        if (!post) throw mcpError("not_found", "Post not found.", 404);
        const outcome = await sendApproved(engine, post);
        const returnTo = commandCenterReturn(body.return);
        if (returnTo) {
          returnToCommandCenter(res, returnTo, outcome.state);
          return;
        }
        sendText(res, 200, messagePage({ ...outcomeCopy(outcome, post), actionHref: "/owner", actionLabel: "Back to Queue" }), "text/html; charset=utf-8");
        return;
      }

      if (req.method === "POST" && (url.pathname === "/owner/posts/retry" || url.pathname === "/owner/posts/reschedule" || url.pathname === "/owner/posts/move-to-draft")) {
        assertOwnerBrowserRequest(req, { env, port });
        const body = await readForm(req);
        const session = ownerActionSession(req, engine, body);
        attachOwnerCookie(res, engine, env, session, req);
        if (url.pathname === "/owner/posts/retry" && !roleCan(viewer(req).role, "approve") && viewer(req).role !== "owner") {
          throw mcpError("role_forbidden", "Your role cannot publish posts.", 403);
        }
        if (url.pathname !== "/owner/posts/move-to-draft" && !roleCan(viewer(req).role, "approve") && viewer(req).role !== "owner") {
          throw mcpError("role_forbidden", "Your role cannot retry or reschedule a failed post.", 403);
        }
        if (url.pathname === "/owner/posts/move-to-draft" && !roleCan(viewer(req).role, "edit")) {
          throw mcpError("role_forbidden", "Your role cannot edit drafts.", 403);
        }
        const post = engine.store.getPost(body.post_id);
        if (!post) throw mcpError("not_found", "Post not found.", 404);
        if (url.pathname === "/owner/posts/move-to-draft") await engine.movePostToDraft({ post_id: post.id });
        else if (url.pathname === "/owner/posts/reschedule") await engine.rescheduleFailedPost({ post_id: post.id, hours: body.hours || 1 });
        else await engine.retryFailedPost({ post_id: post.id });
        const back = commandCenterReturn(body.return) || "/owner";
        res.writeHead(303, { location: back, ...SECURITY_HEADERS });
        res.end();
        return;
      }

      if (req.method === "POST" && url.pathname === "/owner/session") {
        assertOwnerBrowserRequest(req, { env, port });
        const body = await readForm(req);
        const next = safeOwnerReturnPath(body.next || "/");
        if (!verifyOwnerCsrf(body.csrf, engine.store.key, next)) {
          throw mcpError("forbidden", "Owner sign-in expired. Open the PostPath page again.", 403);
        }
        const session = ownerActionSession(req, engine, body);
        const opts = ownerSessionOpts(req, engine, env);
        const cookie = ownerSessionCookie(engine.store.key, env, {
          pinOk: Boolean(session.pin_ok || session.local || session.hosted || !pinRequired(env)),
          tenantId: opts.tenantId,
          pinFp: opts.pinFp,
        });
        res.writeHead(302, { location: next, "set-cookie": cookie, ...SECURITY_HEADERS });
        res.end();
        return;
      }

      if (req.method === "POST" && (url.pathname === "/owner/logout" || url.pathname === "/workspace/logout")) {
        const cookies = [clearOwnerCookieHeader({ secure: isHostedMode(env) })];
        if (url.pathname === "/workspace/logout") cookies.push(clearTenantCookieHeader({ secure: isHostedMode(env) }));
        res.writeHead(302, { location: "/workspace", "set-cookie": cookies, ...SECURITY_HEADERS });
        res.end();
        return;
      }

      if (req.method === "GET" && url.pathname.startsWith("/approve/")) {
        const token = decodeURIComponent(url.pathname.slice("/approve/".length));
        const payload = verifyApprovalToken(token, engine.store.key, { allowExpired: ownerPageState(req, engine, env).ownerSignedIn });
        if (payload.expired) {
          res.writeHead(302, { location: `/owner/review/${encodeURIComponent(payload.post_id)}`, "cache-control": "no-store", ...SECURITY_HEADERS });
          res.end();
          return;
        }
        const post = engine.store.getPost(payload.post_id);
        if (!post) throw mcpError("not_found", "Post not found.", 404);
        if (["published", "publishing", "handed_off"].includes(post.status)) {
          sendText(res, 200, alreadySentPage(post, commandCenterReturn(url.searchParams.get("return"))), "text/html; charset=utf-8");
          return;
        }
        const access = viewer(req);
        const view = {
          access,
          clientLinks: clientLinkPanel(engine, post, access),
          returnTo: commandCenterReturn(url.searchParams.get("return")),
          saved: url.searchParams.get("saved") === "1",
          updated: url.searchParams.get("updated") === "1" || (awaitsApproval(post) && engine.approvalFields(post).content_hash !== payload.content_hash),
        };
        sendText(res, 200, await reviewPageHtml(req, engine, env, post, view), "text/html; charset=utf-8");
        return;
      }

      if (req.method === "POST" && url.pathname.startsWith("/approve/")) {
        assertOwnerBrowserRequest(req, { env, port });
        const token = decodeURIComponent(url.pathname.slice("/approve/".length));
        const payload = verifyApprovalToken(token, engine.store.key, { allowExpired: true });
        const body = await readForm(req);
        const saving = ["save", "save_approve"].includes(body.decision);
        const returnTo = commandCenterReturn(url.searchParams.get("return"));
        const access = viewer(req);
        if (body.decision !== "save" && !access.approve) {
          throw mcpError("role_forbidden", "Your role can edit drafts, not approve or reject them. Ask an Owner or Approver.", 403);
        }
        /** Nothing was saved, so the page comes back with the owner's words still in it. */
        const sendBack = async (status, error, view = {}) =>
          sendText(res, status, await reviewPageHtml(req, engine, env, engine.store.getPost(payload.post_id), { access, returnTo, error, draft: body, ...view }), "text/html; charset=utf-8");
        let session;
        try {
          session = ownerActionSession(req, engine, body);
        } catch (error) {
          if (!saving || payload.expired || error.statusCode !== 401 || !engine.store.getPost(payload.post_id)) throw error;
          await sendBack(401, error.message);
          return;
        }
        if (body.decision === "approve" && engine.store.getPost(payload.post_id)?.platform === "youtube" && !session) {
          throw mcpError("youtube_session_required", "YouTube approval needs a signed-in PostPath workspace session.", 401);
        }
        attachOwnerCookie(res, engine, env, session, req);
        const signedIn = { ownerSignedIn: true, needsOwnerConfirm: false };
        const post = engine.store.getPost(payload.post_id);
        if (!post) throw mcpError("not_found", "Post not found.", 404);
        if (body.decision === "approve" && approvalAlreadySettled(post)) {
          seeOther(res, returnTo || "/owner?approved=1");
          return;
        }
        if (["published", "publishing", "handed_off"].includes(post.status)) {
          sendText(res, 200, alreadySentPage(post, returnTo), "text/html; charset=utf-8");
          return;
        }
        if (!REVIEW_DECISIONS.includes(body.decision)) throw mcpError("invalid_decision", "Decision must be approve or reject.");
        const currentHash = engine.approvalFields(post).content_hash;
        const staleLink = currentHash !== payload.content_hash;
        if (staleLink && saving) {
          await sendBack(409, "This draft changed while you were editing, so nothing was saved. Your version is below. Saving it replaces the newer one.", { ...signedIn, newerText: postedText(post) });
          return;
        }
        if (payload.expired) {
          await sendBack(410, `This page was open for a while, so nothing was ${saving ? "saved" : "sent"} yet. Check the post and press ${saving ? "Save" : body.decision === "reject" ? "Reject" : "Approve"} again.`, signedIn);
          return;
        }
        if (staleLink) {
          const viewingLatest = body.from === "queue" && String(body.seen_hash || "") === currentHash && access.approve && awaitsApproval(post);
          if (!viewingLatest) {
            if (body.from === "queue" && access.approve) {
              seeOther(res, `/owner?updated=${encodeURIComponent(post.id)}#post-${encodeURIComponent(post.id)}`);
              return;
            }
            seeOther(res, freshApprovePath(engine, post, { updated: "1", return: returnTo }));
            return;
          }
        }
        let current = post;
        if (body.decision !== "reject") {
          try {
            ({ post: current } = await engine.ownerEditDraft({ post_id: post.id, ...submittedEdits(body), by: actedBy(req) }));
          } catch (error) {
            if (error.code !== "invalid_edit") throw error;
            await sendBack(400, error.message, { ...signedIn, invalid: error.field });
            return;
          }
        }
        if (body.decision === "save") {
          const location = body.from === "queue" ? `/owner?saved=1#post-${encodeURIComponent(post.id)}` : freshApprovePath(engine, current, { saved: "1", return: returnTo });
          res.writeHead(303, { location, "cache-control": "no-store", ...SECURITY_HEADERS });
          res.end();
          return;
        }
        const decision = body.decision === "reject" ? "reject" : "approve";
        const tiktok =
          post.platform === "tiktok"
            ? {
                publish_mode: body.publish_mode,
                privacy_level: body.privacy_level,
                allow_comment: body.allow_comment,
                allow_duet: body.allow_duet,
                allow_stitch: body.allow_stitch,
                commercial_disclosure: body.commercial_disclosure,
                your_brand: body.your_brand,
                branded_content: body.branded_content,
                music_confirmation: body.music_confirmation,
              }
            : null;
        try {
          await engine.ownerDecide({ post_id: post.id, decision, scheduled_at: current.scheduled_at, reason: body.reason, note: body.note, by: actedBy(req), tiktok });
        } catch (error) {
          if (!String(error.code || "").startsWith("tiktok_")) throw error;
          await sendBack(error.statusCode || 400, error.message, signedIn);
          return;
        }
        const outcome = decision === "approve" ? await sendApproved(engine, engine.store.getPost(post.id)) : { state: "rejected" };
        if (returnTo) {
          returnToCommandCenter(res, returnTo, outcome.state);
          return;
        }
        if (decision === "approve" && body.from === "queue" && outcome.rolled_over) {
          const query = new URLSearchParams({ approved: "1" });
          withRolloverQuery(query, [outcome.post || engine.store.getPost(post.id)]);
          seeOther(res, `/owner?${query}`);
          return;
        }
        const copy =
          decision === "approve"
            ? outcomeCopy(outcome, post, access)
            : { title: "Rejected", heading: "Rejected", body: "This draft was rejected. Nothing was published." };
        const backHref =
          decision === "approve" && outcome.rolled_over
            ? `/owner?${withRolloverQuery(new URLSearchParams({ approved: "1" }), [outcome.post || engine.store.getPost(post.id)])}`
            : "/owner";
        sendText(res, 200, messagePage({ ...copy, actionHref: backHref, actionLabel: "Back to Queue" }), "text/html; charset=utf-8");
        return;
      }

      if (clientLinks && req.method === "POST" && url.pathname === "/owner/client-link") {
        assertOwnerBrowserRequest(req, { env, port });
        const body = await readForm(req);
        ownerActionSession(req, engine, body);
        const session = deskRuntime.tenantFromRequest(req);
        const tenant = deskRuntime.tenants.getTenant(engine.tenantId);
        if (!roleCan(session?.role, "manage") || tenant.sandbox) throw mcpError("role_forbidden", "Only the workspace owner can send client links.", 403);
        if (!clientLinksIncluded(tenant.plan)) throw mcpError("upgrade_required", "Client approval links come with the Growth and Agency plans. You can upgrade in Billing.", 403);
        assertWorkspaceLimit(tenant.id, "client-link", 200, 60 * 60 * 1000);
        const post = engine.store.getPost(body.post_id);
        if (!post) throw mcpError("not_found", "Post not found.", 404);
        if (post.platform === "youtube") throw mcpError("youtube_session_required", "YouTube approval needs a signed-in PostPath workspace session.", 403);
        engine.store.assertProfileWritable(post.profile_id);
        if (body.version !== clientVersion(post)) throw mcpError("approval_void", "This draft changed after you opened the page. Review it again, then create the link.", 409);
        const created = clientLinks.create({ tenantId: tenant.id, post, days: body.days, clientName: body.client_name, createdBy: session.member_id || "owner" });
        const at = new Date().toISOString();
        engine.store.appendAudit({ id: engine.store.newId("aud"), at, action: "client_link_created", profile_id: post.profile_id, post_id: post.id, by: { role: "owner", link_id: created.link.id } });
        sendText(
          res,
          200,
          clientLinkReadyPage({
            url: `${publicBase(env, port)}/client-approve/${created.token}`,
            link: created.link,
            brandName: engine.store.getProfile(post.profile_id)?.name || "this brand",
            backHref: freshApprovePath(engine, post),
          }),
          "text/html; charset=utf-8",
        );
        return;
      }

      if (clientLinks && req.method === "POST" && url.pathname === "/owner/client-link/revoke") {
        assertOwnerBrowserRequest(req, { env, port });
        const body = await readForm(req);
        ownerActionSession(req, engine, body);
        if (!roleCan(deskRuntime.tenantFromRequest(req)?.role, "manage")) throw mcpError("role_forbidden", "Only the workspace owner can turn off client links.", 403);
        const link = clientLinks.revoke({ tenantId: engine.tenantId, id: body.link_id });
        const post = engine.store.getPost(link.post_id);
        engine.store.appendAudit({ id: engine.store.newId("aud"), at: new Date().toISOString(), action: "client_link_revoked", profile_id: link.profile_id, post_id: link.post_id, by: { role: "owner", link_id: link.id } });
        res.writeHead(303, { location: post ? `${freshApprovePath(engine, post)}#client-links` : "/owner", "cache-control": "no-store", ...SECURITY_HEADERS });
        res.end();
        return;
      }

      if (req.method === "GET" && url.pathname.startsWith("/reconnect/")) {
        const provider = url.pathname.endsWith("/google") ? "youtube" : connectProvider(url.pathname.split("/").pop());
        const started = await engine.startReconnect({ provider, profile_id: url.searchParams.get("brand") });
        res.writeHead(302, { location: started.connect_url, ...SECURITY_HEADERS });
        res.end();
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/reschedule-failed") {
        const body = await readJson(req);
        const result = await engine.rescheduleFailedPosts({ provider: body.provider || "meta" });
        sendJson(res, 200, { ok: true, ...result, ...snapshot(engine) });
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/posts/retry") {
        const body = await readJson(req);
        const result = await engine.retryFailedPost({ post_id: body.post_id });
        sendJson(res, 200, { ok: true, ...result });
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/posts/reschedule") {
        const body = await readJson(req);
        const result = await engine.rescheduleFailedPost({ post_id: body.post_id, hours: body.hours || 1 });
        sendJson(res, 200, { ok: true, ...result });
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/posts/move-to-draft") {
        const body = await readJson(req);
        const result = await engine.movePostToDraft({ post_id: body.post_id });
        sendJson(res, 200, { ok: true, ...result });
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/turn-on-publishing") {
        const body = await readJson(req);
        const result = await engine.turnOnPublishing({ profile_id: body.profile_id });
        sendJson(res, 200, { ok: true, ...result, ...snapshot(engine) });
        return;
      }

      if (req.method === "POST" && url.pathname.startsWith("/posts/") && url.pathname.endsWith("/restore")) {
        const postId = url.pathname.split("/")[2];
        await engine.restoreApprovedVersion({ post_id: postId });
        sendText(
          res,
          200,
          messagePage({
            title: "Approved version restored",
            heading: "Approved version restored",
            body: "Review it again before publishing.",
            actionHref: "/owner",
            actionLabel: "Back to Queue",
          }),
          "text/html; charset=utf-8",
        );
        return;
      }

      if (req.method === "POST" && (url.pathname === "/api/check-delivery" || url.pathname === "/owner/posts/check-delivery")) {
        const body = url.pathname === "/api/check-delivery" ? await readJson(req) : await readForm(req);
        const result = await engine.checkDelivery({ post_id: body.post_id });
        if (url.pathname === "/owner/posts/check-delivery" && wantsHtmlPage(req)) {
          const live = result.resolved && result.published_url ? result.published_url : "/owner";
          sendText(
            res,
            200,
            messagePage({
              title: result.resolved ? "Post is live" : "Could not confirm yet",
              heading: result.resolved ? "This post is live" : "Could not confirm yet",
              body: result.message,
              actionHref: live,
              actionLabel: result.resolved ? "View post" : "Back to Queue",
            }),
            "text/html; charset=utf-8",
          );
          return;
        }
        sendJson(res, 200, { ok: true, ...result });
        return;
      }

      if (req.method === "GET" && url.pathname === "/connect/start") {
        const provider = connectProvider(url.searchParams.get("provider"));
        if (!engine.store.listProfiles().length) {
          await engine.upsertProfile({ id: "brand", name: "My brand" });
        }
        const requested = String(url.searchParams.get("brand") || "").trim();
        const profileId = engine.store.getProfile(requested)?.id || engine.store.listProfiles()[0].id;
        const started = await engine.connectSocials({ profile_id: profileId, network: provider });
        res.writeHead(302, { location: `/connect/${started.discovery_id}/start?provider=${provider}`, ...SECURITY_HEADERS });
        res.end();
        return;
      }

      if (req.method === "GET" && url.pathname.startsWith("/connect/") && url.pathname.endsWith("/start")) {
        const id = url.pathname.split("/")[2];
        const provider = connectProvider(url.searchParams.get("provider"));
        const started = await engine.startDiscoveryOAuth(id, provider);
        const connect = engine.oauth.startConnect(new URL(started.url).searchParams.get("state"));
        res.writeHead(302, { location: connect.location, "set-cookie": connect.cookie, ...SECURITY_HEADERS });
        res.end();
        return;
      }

      if (req.method === "GET" && url.pathname.startsWith("/connect/")) {
        const id = url.pathname.split("/")[2];
        const discovery = engine.getDiscoveryPublic(id);
        if (!discovery) throw mcpError("not_found", "Connect session not found.", 404);
        const setup = connectionsSetupState(env);
        sendText(
          res,
          200,
          connectPage({
            discovery,
            profiles: engine.store.listProfiles(),
            pinRequired: pinRequired(env),
            setupMessage: setup.public_configured && !setup.ready ? SETUP_INCOMPLETE_COPY : "",
            linkedin: engine.linkedinConfigured(),
            pinterest: engine.pinterestConfigured(),
            tiktok: engine.tiktokConfigured(),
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
        const session = ownerActionSession(req, engine, body);
        attachOwnerCookie(res, engine, env, session, req);
        const discovery = engine.getDiscoveryPublic(id);
        const links = [];
        for (let i = 0; i < 50; i += 1) {
          if (!body[`pick_${i}`]) continue;
          links.push({
            page_id: body[`page_id_${i}`],
            person_urn: body[`person_urn_${i}`],
            pinterest_user_id: body[`pinterest_user_id_${i}`],
            open_id: body[`open_id_${i}`],
            board_id: body[`board_id_${i}`] || "",
            channel_id: body[`channel_id_${i}`],
            instagram_id: body[`instagram_id_${i}`],
            platform: body[`platform_${i}`],
            profile_id: body[`profile_id_${i}`],
            facebook: Boolean(body[`facebook_${i}`]) || body[`platform_${i}`] === "facebook" || (!body[`platform_${i}`] && body[`page_id_${i}`]),
            instagram: Boolean(body[`instagram_${i}`]) || body[`platform_${i}`] === "instagram",
          });
        }
        const linked = await engine.linkDiscoveredAccounts({ discovery_id: id, links });
        sendText(
          res,
          200,
          messagePage({
            title: "Accounts connected",
            tone: "success",
            heading: ONE_BRAND_LOGINS[discovery?.network] ? `${PLATFORM_LABELS[discovery.network]} connected` : "Facebook, Instagram, or YouTube connected",
            body: linked.onboarding?.banner || "Your accounts are saved. Nothing will publish until you approve it.",
            actionHref: "/",
            actionLabel: "Continue to Workspace",
          }),
          "text/html; charset=utf-8",
        );
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/trust-mode") {
        assertOwnerBrowserRequest(req, { env, port });
        const body = await readJson(req);
        const session = ownerActionSession(req, engine, body);
        attachOwnerCookie(res, engine, env, session, req);
        const result = await engine.setTrustMode({ profile_id: body.profile_id, mode: body.mode });
        sendJson(res, 200, { ok: true, ...result });
        return;
      }

      if (req.method === "GET" && url.pathname === "/api/status") {
        sendJson(res, 200, { ok: true, ...snapshot(engine) });
        return;
      }

      if (req.method === "GET" && url.pathname === "/api/accounts/verify") {
        const connections = engine.store.listConnections().map((row) => ({
          profile_id: row.profile_id,
          platform: row.platform,
          status: row.status,
          last_verified_at: row.last_verified_at || null,
          last_verify_error: row.last_verify_error || null,
          last_verify_warning: row.last_verify_warning || null,
        }));
        sendJson(res, 200, { ok: true, connections });
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/accounts/verify") {
        assertOwnerBrowserRequest(req, { env, port });
        const body = await readJson(req);
        const session = ownerActionSession(req, engine, body);
        attachOwnerCookie(res, engine, env, session, req);
        assertWorkspaceLimit(engine.tenantId || "owner", "accounts-verify", 8, 10 * 60 * 1000);
        const result = await engine.verifyLiveConnections({
          profile_id: body.profile_id,
          platform: body.platform,
        });
        sendJson(res, 200, { ok: true, ...result });
        return;
      }

      if (req.method === "GET" && url.pathname === "/api/ai/credits") {
        sendJson(res, 200, { ok: true, ...engine.getAiCredits() });
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/ai/keys") {
        if (!roleCan(viewer(req).role, "manage")) throw mcpError("role_forbidden", "Only the workspace owner can save AI keys.", 403);
        const json = String(req.headers["content-type"] || "").includes("application/json");
        const body = json ? await readJson(req) : await readForm(req);
        const saved = await engine.saveAiKey(body);
        if (!json && wantsHtmlPage(req)) {
          res.writeHead(303, { location: "/?tab=settings&saved=1#ai-credits", ...SECURITY_HEADERS });
          res.end();
          return;
        }
        sendJson(res, 200, { ok: true, key: saved, credits: engine.getAiCredits() });
        return;
      }

      if ((req.method === "DELETE" || req.method === "POST") && url.pathname.startsWith("/api/ai/keys/")) {
        if (!roleCan(viewer(req).role, "manage")) throw mcpError("role_forbidden", "Only the workspace owner can remove AI keys.", 403);
        const parts = url.pathname.split("/").filter(Boolean);
        const provider = decodeURIComponent(parts[3] || "");
        if (req.method === "POST" && parts[4] !== "delete") throw mcpError("not_found", "Unknown AI key action.", 404);
        const removed = engine.deleteAiKey(provider);
        if (req.method === "POST" && wantsHtmlPage(req)) {
          res.writeHead(303, { location: "/?tab=settings&saved=1#ai-credits", ...SECURITY_HEADERS });
          res.end();
          return;
        }
        sendJson(res, 200, { ok: true, key: removed, credits: engine.getAiCredits() });
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/ai/generate-copy") {
        if (!roleCan(viewer(req).role, "edit")) throw mcpError("role_forbidden", "Your role cannot draft posts.", 403);
        const json = String(req.headers["content-type"] || "").includes("application/json");
        const body = json ? await readJson(req) : await readForm(req);
        sendJson(res, 200, await engine.generatePostCopy(body));
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/ai/generate-image") {
        if (!roleCan(viewer(req).role, "edit")) throw mcpError("role_forbidden", "Your role cannot draft posts.", 403);
        const json = String(req.headers["content-type"] || "").includes("application/json");
        const body = json ? await readJson(req) : await readForm(req);
        sendJson(res, 200, await engine.generatePostImage(body));
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/ai/credits/topup") {
        if (!roleCan(viewer(req).role, "manage")) throw mcpError("role_forbidden", "Only the workspace owner can buy credits.", 403);
        const tenant = deskRuntime.tenantFromRequest(req);
        const billingTenant = tenant?.id ? deskRuntime.tenants.getTenant(tenant.id) : null;
        const checkout = await createCreditPackCheckoutSession({
          tenantId: billingTenant?.id || engine.tenantId,
          customerId: billingTenant?.stripe_customer_id,
          customerEmail: billingTenant?.email,
          successUrl: `${publicBase(env, port)}/?tab=billing&credits=1`,
          cancelUrl: `${publicBase(env, port)}/?tab=billing`,
          env,
          fetchImpl,
        });
        if (checkout.submitted && checkout.url && !wantsJson(req)) {
          res.writeHead(303, { location: checkout.url, ...SECURITY_HEADERS });
          res.end();
          return;
        }
        sendJson(res, 200, { ok: true, checkout });
        return;
      }

      if ((req.method === "POST" || req.method === "GET") && url.pathname === "/billing/checkout") {
        const body = await readCheckoutBody(req);
        const tenant = deskRuntime.tenantFromRequest(req);
        const tier = body.tier || body.plan || url.searchParams.get("tier") || url.searchParams.get("plan") || "pro";
        if (normalizeTierId(tier) === "free") {
          if (req.method === "GET" && !wantsJson(req)) {
            redirectSeeOther(res, "/");
            return;
          }
          sendJson(res, 200, { ok: true, tenant_id: tenant?.id || engine.tenantId, checkout: { submitted: false, free: true } });
          return;
        }
        const billingTenant = tenant?.id ? deskRuntime.tenants.getTenant(tenant.id) : null;
        const tierId = normalizeTierId(tier);
        const buysAddon = tierId === "brand_command_center";
        const hasAddon = Boolean(billingTenant && (billingTenant.bcc_subscription_id || billingTenant.bcc_enabled || bccIncluded(billingTenant.plan)));
        // The Billing Portal cannot add a second product to a subscription, so a Starter workspace buys the
        // add-on through its own Checkout. Anything else it already pays for, or owes for, is managed there.
        const usesPortal = buysAddon
          ? hasAddon || (hasLiveSubscription(billingTenant) && billingTenant.subscription_status === "past_due")
          : tierId !== "founding" && hasLiveSubscription(billingTenant);
        if (usesPortal) {
          if (wantsJson(req)) {
            sendJson(res, 200, { ok: true, portal: true, url: `${publicBase(env, port)}/billing/portal`, tenant_id: billingTenant.id });
            return;
          }
          res.writeHead(303, { location: "/billing/portal", ...SECURITY_HEADERS });
          res.end();
          return;
        }
        const checkoutConsented = tierId === "founding" ? flagOn(body.founding_terms) : flagOn(body.renewal_consent);
        const foundingAlreadySettled = tierId === "founding" && Boolean(billingTenant?.founding_spot);
        if (!checkoutConsented && !foundingAlreadySettled) {
          if (wantsJson(req)) {
            sendJson(res, 400, { ok: false, code: "checkout_consent_required", message: tierId === "founding" ? "Agree to the Founding Spot terms before checkout." : "Confirm automatic renewal and cancellation before checkout." });
            return;
          }
          sendText(res, 200, checkoutConsentPage({ tierId, bcc: body.bcc === true || body.bcc === "1" || url.searchParams.get("bcc") === "1" }), "text/html; charset=utf-8");
          return;
        }
        const openCheckout = (expiresAt) => createCheckoutSession({
          tier,
          expiresAt,
          bcc: !hasAddon && (body.bcc === true || body.bcc === "1" || url.searchParams.get("bcc") === "1"),
          successUrl: `${publicBase(env, port)}/billing/success?tier=${tierId}`,
          cancelUrl: `${publicBase(env, port)}/billing/cancel`,
          tenantId: tenant?.id || engine.tenantId,
          customerId: billingTenant?.stripe_customer_id,
          customerEmail: billingTenant?.email,
          env,
          fetchImpl,
        });
        let checkout;
        if (tierId === "founding") {
          const spot = await foundingSpots.open(tenant?.id || engine.tenantId, openCheckout);
          if (spot.state === "owned" || spot.state === "paying") {
            const done = "/billing/success?tier=founding";
            if (wantsJson(req)) sendJson(res, 200, { ok: true, owned: spot.state === "owned", url: `${publicBase(env, port)}${done}` });
            else {
              res.writeHead(303, { location: done, ...SECURITY_HEADERS });
              res.end();
            }
            return;
          }
          if (spot.state === "sold_out") {
            if (wantsHtmlPage(req) && !wantsJson(req)) sendText(res, 200, foundingSoldOutPage({ mayReopen: spot.mayReopen }), "text/html; charset=utf-8");
            else sendJson(res, 409, { ok: false, code: "founding_sold_out", message: "All founding spots are taken." });
            return;
          }
          checkout = spot.session || { submitted: true, url: spot.url };
        } else {
          checkout = await openCheckout();
        }
        if (checkout.submitted && checkout.url) {
          if (wantsJson(req)) {
            sendJson(res, 200, { ok: true, url: safeStripeRedirectUrl(checkout.url), tenant_id: tenant?.id || engine.tenantId });
            return;
          }
          redirectSeeOther(res, checkout.url);
          return;
        }
        if (wantsHtmlPage(req) && !wantsJson(req)) {
          sendText(res, 200, billingUnavailablePage({ message: "Paid checkout is not open on this server yet. You can keep setting up your workspace." }), "text/html; charset=utf-8");
          return;
        }
        sendJson(res, 200, { ok: true, tenant_id: tenant?.id || engine.tenantId, checkout });
        return;
      }

      if (req.method === "GET" && url.pathname === "/billing/success") {
        const tier = url.searchParams.get("tier") || "";
        const tenant = deskRuntime.tenants.getTenant(engine.tenantId);
        if (purchaseIsLive(tenant, tier)) {
          const founding = normalizeTierId(tier) === "founding";
          sendText(res, 200, founding ? foundingThankYouPage() : billingSuccessPage(), "text/html; charset=utf-8");
          return;
        }
        // Stripe confirms a payment separately, usually within seconds of sending the buyer back here.
        const checks = Math.max(0, Math.floor(Number(url.searchParams.get("check")) || 0));
        const waiting = checks < PAYMENT_CHECKS;
        const again = `/billing/success?${new URLSearchParams({ tier: normalizeTierId(tier), check: String(checks + 1) })}`;
        sendText(res, 200, billingConfirmingPage({ waiting }), "text/html; charset=utf-8", waiting ? { refresh: `4;url=${again}` } : {});
        return;
      }

      if (req.method === "GET" && url.pathname === "/billing/cancel") {
        sendText(res, 200, billingCancelPage(), "text/html; charset=utf-8");
        return;
      }

      if ((req.method === "POST" || req.method === "GET") && url.pathname === "/billing/portal") {
        const tenant = deskRuntime.tenants.getTenant(engine.tenantId);
        if (!tenant?.stripe_customer_id && wantsHtmlPage(req) && !wantsJson(req)) {
          res.writeHead(303, { location: "/?tab=billing", ...SECURITY_HEADERS });
          res.end();
          return;
        }
        const portal = await createPortalSession({
          customerId: tenant?.stripe_customer_id,
          returnUrl: `${publicBase(env, port)}/`,
          env,
          fetchImpl,
        });
        if (portal.submitted && portal.url) {
          if (wantsJson(req)) {
            sendJson(res, 200, { ok: true, url: safeStripeRedirectUrl(portal.url) });
            return;
          }
          redirectSeeOther(res, portal.url);
          return;
        }
        if (wantsHtmlPage(req) && !wantsJson(req)) {
          sendText(res, 200, billingUnavailablePage({ message: "Billing management is not open on this server yet." }), "text/html; charset=utf-8");
          return;
        }
        sendJson(res, 200, { ok: true, portal });
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/profile") {
        const body = await readJson(req);
        const result = await engine.upsertProfile({
          id: body.id || body.profile_id,
          name: body.name,
        });
        sendJson(res, 200, { ok: true, ...result, ...snapshot(engine) });
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/oauth-config") {
        const tenant = deskRuntime.tenantFromRequest(req);
        if (deskRuntime.enabled && (tenant?.id !== OWNER_TENANT_ID || tenant.member_id)) {
          throw mcpError("forbidden", "Only the server owner can change app credentials.", 403);
        }
        if (pinRequired(env) && !currentOwnerSession(req, rootEngine.store.key, env, ownerSessionOpts(req, rootEngine, env))) {
          throw mcpError("owner_auth_required", "Owner PIN is required to change app credentials.", 401);
        }
        const body = await readJson(req);
        const saved = saveOAuthEnvFile(body, homePaths);
        loadOAuthEnvFile(homePaths, env);
        sendJson(res, 200, { ok: true, oauth: publicOAuthConfig(saved.values), ...snapshot(engine) });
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
        sendJson(res, 200, { ok: true, connect: result, ...snapshot(engine) });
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
        sendJson(res, 200, { ok: true, connect: result, ...snapshot(engine) });
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/install-cursor") {
        if (isHostedMode(env)) throw mcpError("not_available", "Cursor can only be set up this way when PostPath runs on your own computer. Follow the steps under Connect AI instead.", 404);
        const installed = installCursorMcp();
        sendJson(res, 200, { ok: true, installed, ...snapshot(engine) });
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/cancel-scheduled") {
        const body = await readJson(req);
        const result = await engine.cancelScheduledPost({ post_id: body.post_id });
        sendJson(res, 200, { ok: true, ...result, ...snapshot(engine) });
        return;
      }

      if (req.method === "GET" && url.pathname.startsWith("/media/preview/")) {
        const post = engine.store.getPost(decodeURIComponent(url.pathname.slice("/media/preview/".length)));
        const image = post && (await loadPostThumbnail({ mediaDir: engine.store.homePaths.mediaDir, post, fetchImpl }));
        if (!image) {
          // 204: the post is fine, its link just has no picture to show, and the page falls back to the link.
          res.writeHead(post ? 204 : 404, SECURITY_HEADERS);
          res.end();
          return;
        }
        res.writeHead(200, { "content-type": image.mime, "cache-control": "private, max-age=300", "content-length": image.bytes.length, ...MEDIA_HEADERS });
        res.end(image.bytes);
        return;
      }

      if (req.method === "GET" && url.pathname.startsWith("/brand-logo/")) {
        const profile = engine.store.getProfile(decodeURIComponent(url.pathname.slice("/brand-logo/".length)));
        if (!profile) {
          sendText(res, 404, "Not found");
          return;
        }
        const channel = String(url.searchParams.get("channel") || "");
        const connections = engine.store.listConnections(profile.id);
        const channelRow = channel ? connections.find((row) => row.platform === channel) : null;
        const channelPicture = channelRow
          ? await loadChannelAvatar({ mediaDir: engine.store.homePaths.mediaDir, profile, connection: channelRow, fetchImpl })
          : null;
        const logo = channelPicture || (await loadBrandLogo({ mediaDir: engine.store.homePaths.mediaDir, profile, connections, fetchImpl }));
        const body = logo ? logo.bytes : Buffer.from(monogramSvg(profile));
        res.writeHead(200, { "content-type": logo ? logo.mime : "image/svg+xml", "cache-control": logo ? "private, max-age=86400" : "no-store", "content-length": body.length, ...MEDIA_HEADERS });
        res.end(body);
        return;
      }

      if (req.method === "GET" && url.pathname === "/workspace/compose") {
        if (!roleCan(viewer(req).role, "edit")) throw mcpError("role_forbidden", "Your role cannot create or edit drafts.", 403);
        sendText(res, 200, workspaceView(engine, url, { access: viewer(req), ...ownerPageState(req, engine, env) }), "text/html; charset=utf-8");
        return;
      }

      if (req.method === "POST" && url.pathname === "/workspace/compose") {
        assertOwnerBrowserRequest(req, { env, port });
        if (!roleCan(viewer(req).role, "edit")) throw mcpError("role_forbidden", "Your role cannot create or edit drafts.", 403);
        const raw = await readRaw(req);
        const body = String(req.headers["content-type"] || "").includes("application/json")
          ? parseJson(raw)
          : Object.fromEntries(new URLSearchParams(raw));
        if (!String(req.headers["content-type"] || "").includes("application/json")) {
          body.media = new URLSearchParams(raw).getAll("media");
        }
        try {
          const saved = await saveComposerDraft(engine, body, env);
          const flags = [
            "saved=1",
            saved.schedule_adjusted ? "spaced=1" : "",
            saved.duplicate_warning ? "dup=1" : "",
          ].filter(Boolean).join("&");
          const location = saved.schedule_adjusted || saved.duplicate_warning
            ? `/workspace/compose?post=${encodeURIComponent(saved.post.id)}&${flags}`
            : `/owner?saved=1`;
          res.writeHead(303, { location, ...SECURITY_HEADERS });
          res.end();
          return saved;
        } catch (error) {
          if (!wantsHtmlPage(req)) throw error;
          sendText(
            res,
            error.statusCode || error.status || 400,
            workspaceView(engine, new URL(`/workspace/compose${body.post_id ? `?post=${encodeURIComponent(body.post_id)}` : ""}`, publicBase(env, port)), {
              access: viewer(req),
              ...ownerPageState(req, engine, env),
              error: error.message,
              draft: body,
              duplicate: error.code === "duplicate_post" ? { message: error.message, fix_hints: error.fix_hints || [], post_id: error.conflicting_post_id } : null,
            }),
            "text/html; charset=utf-8",
          );
          return;
        }
      }

      if (req.method === "POST" && url.pathname === "/workspace/compose/auto-format") {
        assertOwnerBrowserRequest(req, { env, port });
        if (!roleCan(viewer(req).role, "edit")) throw mcpError("role_forbidden", "Your role cannot create or edit drafts.", 403);
        const body = await readForm(req);
        sendJson(res, 200, { ok: true, ...(await engine.autoFormatSavedDraft({ post_id: body.post_id })) });
        return;
      }

      if (req.method === "POST" && url.pathname === "/workspace/compose/score") {
        assertOwnerBrowserRequest(req, { env, port });
        if (!roleCan(viewer(req).role, "edit")) throw mcpError("role_forbidden", "Your role cannot create or edit drafts.", 403);
        const body = await readForm(req);
        const profile = engine.store.getProfile(String(body.profile_id || ""));
        const post = {
          ...body,
          tags: Array.isArray(body.tags) ? body.tags : String(body.tags || "").split(/[,\s]+/).filter(Boolean),
          media: Array.isArray(body.media) ? body.media : body.media ? [body.media] : [],
        };
        const thumb = post.thumbnail_asset_id ? engine.store.getAsset(post.thumbnail_asset_id) : null;
        const media = post.media?.[0] ? engine.store.getAsset(post.media[0]) : null;
        const { readFileSync } = await import("node:fs");
        const thumbnailBytes = thumb?.media_path ? readFileSync(thumb.media_path) : null;
        const mediaBytes = media?.media_path ? readFileSync(media.media_path) : null;
        const { scoreDraft } = await import("../qualityScorer.js");
        sendJson(res, 200, {
          ok: true,
          ...(await engine.scoreDraftPost({ ...post, profile_id: profile?.id })),
        });
        return;
      }

      if (req.method === "GET" && url.pathname === "/workspace/compose/playlists") {
        if (!roleCan(viewer(req).role, "edit")) throw mcpError("role_forbidden", "Your role cannot create or edit drafts.", 403);
        const brand = String(url.searchParams.get("brand") || "");
        sendJson(res, 200, { ok: true, ...(await engine.listYouTubePlaylistsForBrand(brand)) });
        return;
      }

      if (req.method === "POST" && url.pathname === "/workspace/compose/suggest") {
        assertOwnerBrowserRequest(req, { env, port });
        if (!roleCan(viewer(req).role, "edit")) throw mcpError("role_forbidden", "Your role cannot create or edit drafts.", 403);
        const body = await readForm(req);
        sendJson(res, 200, { ok: true, ...composerSuggestionPayload(engine, body) });
        return;
      }

      if (req.method === "GET" && url.pathname === "/workspace/compose/sample-csv") {
        if (!roleCan(viewer(req).role, "edit")) throw mcpError("role_forbidden", "Your role cannot create or edit drafts.", 403);
        const csv = engine.sampleCsv();
        res.writeHead(200, {
          "content-type": "text/csv; charset=utf-8",
          "content-disposition": 'attachment; filename="postpath-sample.csv"',
          "cache-control": "no-store",
          ...SECURITY_HEADERS,
        });
        res.end(csv);
        return;
      }

      if (req.method === "GET" && url.pathname === "/workspace/compose/evergreen") {
        if (!roleCan(viewer(req).role, "edit")) throw mcpError("role_forbidden", "Your role cannot create or edit drafts.", 403);
        sendJson(res, 200, { ok: true, ...engine.listEvergreen({ profile_id: url.searchParams.get("brand") || "", platform: url.searchParams.get("platform") || "" }) });
        return;
      }

      if (req.method === "POST" && url.pathname === "/workspace/compose/evergreen") {
        assertOwnerBrowserRequest(req, { env, port });
        if (!roleCan(viewer(req).role, "edit")) throw mcpError("role_forbidden", "Your role cannot create or edit drafts.", 403);
        const body = await readForm(req);
        const saved = await engine.saveEvergreen({
          post_id: body.post_id,
          evergreen: body.evergreen !== "0" && body.evergreen !== "false",
          evergreen_hooks: String(body.evergreen_hooks || "")
            .split(/\n/)
            .map((line) => line.trim())
            .filter(Boolean),
          evergreen_cooldown_days: body.evergreen_cooldown_days,
        });
        if (wantsHtmlPage(req)) {
          res.writeHead(303, { location: workspaceComposeReturn(body.return), ...SECURITY_HEADERS });
          res.end();
          return;
        }
        sendJson(res, 200, { ok: true, ...saved });
        return;
      }

      if (req.method === "POST" && url.pathname === "/workspace/compose/fill-evergreen") {
        assertOwnerBrowserRequest(req, { env, port });
        if (!roleCan(viewer(req).role, "edit")) throw mcpError("role_forbidden", "Your role cannot create or edit drafts.", 403);
        const body = String(req.headers["content-type"] || "").includes("application/json") ? await readJson(req) : await readForm(req);
        const allowSchedule = roleCan(viewer(req).role, "approve");
        const filled = body.evergreen_id
          ? await engine.recycleEvergreen({ evergreen_id: body.evergreen_id, allowSchedule })
          : await engine.fillCadenceFromEvergreen({ brand_id: body.brand_id || body.profile_id || "", allowSchedule });
        if (wantsHtmlPage(req)) {
          res.writeHead(303, { location: "/owner?saved=1", ...SECURITY_HEADERS });
          res.end();
          return;
        }
        sendJson(res, 200, { ok: true, ...filled });
        return;
      }

      if (req.method === "POST" && (url.pathname === "/api/compose/import-csv" || url.pathname === "/workspace/compose/import-csv")) {
        assertOwnerBrowserRequest(req, { env, port });
        if (!roleCan(viewer(req).role, "edit")) throw mcpError("role_forbidden", "Your role cannot create or edit drafts.", 403);
        const raw = await readRaw(req, 1_000_000);
        const contentType = String(req.headers["content-type"] || "");
        let csv = "";
        let previewOnly = url.searchParams.get("preview") === "1";
        if (contentType.includes("application/json")) {
          const body = parseJson(raw);
          csv = String(body.csv || body.text || "");
          previewOnly = previewOnly || Boolean(body.preview);
        } else if (contentType.includes("text/csv") || contentType.includes("text/plain")) {
          csv = raw;
        } else {
          const params = new URLSearchParams(raw);
          csv = String(params.get("csv") || params.get("text") || "");
          previewOnly = previewOnly || params.get("preview") === "1";
        }
        if (!csv.trim()) throw mcpError("invalid_csv", "Paste CSV text or upload a CSV file.", 400);
        if (previewOnly) {
          sendJson(res, 200, { ok: true, ...engine.previewCsvImport(csv) });
          return;
        }
        sendJson(res, 200, { ok: true, ...(await engine.importCsv(csv)) });
        return;
      }

      if (req.method === "POST" && url.pathname === "/workspace/media/upload-url") {
        assertOwnerBrowserRequest(req, { env, port });
        if (!roleCan(viewer(req).role, "edit")) throw mcpError("role_forbidden", "Your role cannot create or edit drafts.", 403);
        const body = await readForm(req);
        sendJson(res, 200, { ok: true, ...(await issueWorkspaceUpload(engine, body)) });
        return;
      }

      if (req.method === "GET" && url.pathname === "/") {
        sendText(res, 200, workspaceView(engine, url, { access: viewer(req), ...ownerPageState(req, engine, env) }), "text/html; charset=utf-8");
        return;
      }

      if (req.method === "GET" && extname(url.pathname)) {
        serveStatic(PUBLIC_STATIC.get(url.pathname) || url.pathname, res, { versioned: url.searchParams.has("v") });
        return;
      }

      if (wantsHtmlPage(req)) {
        sendText(
          res,
          404,
          messagePage({
            title: "Page not found",
            tone: "problem",
            heading: "That page is not here",
            body: "The link may be old or mistyped. Go back to PostPath to keep going.",
            actionHref: "/",
            actionLabel: "Back to PostPath",
          }),
          "text/html; charset=utf-8",
        );
        return;
      }
      sendJson(res, 404, { ok: false, message: "Not found" });
    } catch (error) {
      const { status, code, message } = shownError(error);
      logUnexpected(error, req);
      if (res.headersSent) {
        res.destroy();
        return;
      }
      if (wantsHtmlPage(req) && !requestPathname(req).startsWith("/api/")) {
        const heading = status === 401 ? "Please sign in again" : status === 403 ? "You cannot open that" : "Something went wrong";
        sendText(
          res,
          status,
          messagePage({
            title: heading,
            heading,
            tone: status === 401 ? "" : "problem",
            body: message,
            actionHref: status === 401 ? "/workspace" : "/",
            actionLabel: status === 401 ? "Sign in" : "Back to PostPath",
          }),
          "text/html; charset=utf-8",
        );
        return;
      }
      sendJson(
        res,
        status,
        {
          ok: false,
          code,
          message,
          next_action: status === 500 ? undefined : error.next_action || publicErrorPayload(error).action?.label,
          ...(error.conflicting_post_id ? { conflicting_post_id: error.conflicting_post_id, conflicting_status: error.conflicting_status, match: error.match, match_reason: error.match_reason } : {}),
          ...(error.fix_hints?.length ? { fix_hints: error.fix_hints } : {}),
        },
        error.retryAfter ? { "retry-after": String(error.retryAfter) } : {},
      );
    }
  }

  async function listen() {
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, bindHost(env), resolve);
    });
    const address = server.address();
    if (address && typeof address === "object" && Number.isInteger(address.port)) {
      port = address.port;
      env.SOCIAL_MCP_DESK_PORT = String(port);
    }
    // Warm OAuth listener so connect chain is ready.
    await rootEngine.oauth.ensureListening();
    return `${publicBase(env, port)}/`;
  }

  async function start({ open = true } = {}) {
    assertPublicAuthReady(env);
    if (env.POSTPATH_LINKEDIN_CLIENT_ID && !linkedinConfigured(env)) {
      console.warn("[postpath] LinkedIn stays off: set POSTPATH_LINKEDIN_CLIENT_SECRET too, and make POSTPATH_LINKEDIN_REDIRECT_URI, if set, this server's own callback address.");
    }
    if (env.POSTPATH_PINTEREST_CLIENT_ID && !pinterestConfigured(env)) {
      console.warn("[postpath] Pinterest stays off: set POSTPATH_PINTEREST_CLIENT_SECRET too. If set, POSTPATH_PINTEREST_REDIRECT_URI must be this server's own callback address and POSTPATH_PINTEREST_API_BASE an https address on pinterest.com.");
    }
    if (env.POSTPATH_TIKTOK_CLIENT_KEY && !tiktokConfigured(env)) {
      console.warn("[postpath] TikTok stays off: set POSTPATH_TIKTOK_CLIENT_SECRET too, and make POSTPATH_TIKTOK_REDIRECT_URI, if set, this server's own callback address.");
    }
    if (googleLoginReusesYouTubeClient(env)) {
      console.warn("Google sign-in is off: POSTPATH_GOOGLE_LOGIN_CLIENT_ID is the YouTube client. Create a separate Google client for sign-in.");
    }
    const url = await listen();
    retainLiveRelaySignals();
    startDueLoop();
    startVerifyLoop();
    if (open) openDesktopApp(url);
    return { url, port, due_interval_ms: dueIntervalMs };
  }

  async function drainPublishing() {
    acceptingPublish = false;
    stopDueLoop();
    const drainMs = Math.max(0, Number(env.POSTPATH_SHUTDOWN_DRAIN_MS) || 25_000);
    const deadline = Date.now() + drainMs;
    while (dueInFlight && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
  }

  async function stop({ closeStore = false } = {}) {
    await drainPublishing();
    stopVerifyLoop();
    metricsStop.abort();
    rootEngine.liveStudio?.shutdown();
    shutdownAllLiveRelays();
    releaseLiveRelaySignals();
    await Promise.all([metricsRun, verifyRun, ...ownerRefreshes]);
    await new Promise((resolve) => server.close(() => resolve()));
    clientLinks?.close();
    await deskRuntime.stop();
    if (closeStore) {
      try {
        rootEngine.store.close();
      } catch {
        // Store may already be closed after a previous shutdown.
      }
    }
  }

  return {
    start,
    stop,
    snapshot,
    get port() {
      return port;
    },
    startDueLoop,
    stopDueLoop,
    startVerifyLoop,
    stopVerifyLoop,
    runPublishDue,
    runtime: deskRuntime,
  };
}
