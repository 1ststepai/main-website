import { createServer } from "node:http";
import { DEFAULT_OAUTH_PORT, listenPort } from "../home.js";
import { signState, verifyState } from "../crypto.js";
import { readCookie } from "../cookies.js";
import { logSafe, mcpError } from "../errors.js";
import { tryOpenBrowser } from "../browserOpen.js";
import { SOCIAL_CALLBACK_PATHS, isHostedMode, publicBase, socialRedirectUri } from "../publicUrl.js";
import { authorizationUrl, createPkcePair, exchangeCode, keptBoard, missingProviders, oauthConfig } from "./providers.js";
import { CONNECT_ORDER } from "../home.js";
import { oauthResultPage } from "../pages.js";

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
}

export const OAUTH_NONCE_COOKIE = "postpath_oauth_nonce";

export function oauthNonceCookie(nonce, env = process.env, workspaceId = "") {
  const value = workspaceId ? `${workspaceId}:${nonce}` : nonce;
  const flags = [
    `${OAUTH_NONCE_COOKIE}=${encodeURIComponent(value)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    "Max-Age=900",
  ];
  if (isHostedMode(env)) flags.push("Secure");
  return flags.join("; ");
}

export function oauthNonceMatches(cookieValue, nonce, workspaceId) {
  const raw = String(cookieValue || "");
  if (!nonce) return false;
  if (workspaceId && raw === `${workspaceId}:${nonce}`) return true;
  return raw === nonce;
}

export function readOauthNonce(req) {
  return readCookie(req, OAUTH_NONCE_COOKIE);
}

function htmlPage(title, body) {
  return `<!doctype html>
<html><head><meta charset="utf-8"><title>${title}</title>
<style>
  body{font-family:ui-sans-serif,system-ui,sans-serif;background:#0b1220;color:#e8eefc;display:grid;place-items:center;min-height:100vh;margin:0}
  main{max-width:34rem;padding:2rem;border:1px solid #243149;border-radius:16px;background:#121a2b}
  h1{font-size:1.25rem;margin:0 0 .75rem} p{line-height:1.5;color:#b7c3da}
  a{color:#7db7ff}
</style></head>
<body><main><h1>${title}</h1>${body}</main></body></html>`;
}

const PROVIDER_ALIASES = {
  instagram: "meta",
  facebook: "meta",
  google_business: "google_business",
};

function normalizeProvider(item) {
  const key = String(item || "").trim();
  if (PROVIDER_ALIASES[key]) return PROVIDER_ALIASES[key];
  return key;
}

function providerStillNeeded(provider, connections) {
  const have = (platform) =>
    connections.some((row) => row.platform === platform && (!row.status || row.status === "connected"));
  if (provider === "youtube") return !have("youtube");
  if (provider === "tiktok") return !have("tiktok");
  if (provider === "meta") return !(have("facebook") && have("instagram"));
  if (provider === "linkedin") return !have("linkedin");
  if (provider === "x") return !have("x");
  if (provider === "threads") return !have("threads");
  if (provider === "pinterest") return !have("pinterest");
  if (provider === "google_business") return !have("google_business");
  if (provider === "reddit") return !have("reddit");
  if (provider === "snapchat") return !have("snapchat");
  return true;
}

export function createOAuthRuntime({
  store,
  env = process.env,
  fetchImpl = fetch,
  port: requestedPort = listenPort(env.SOCIAL_MCP_OAUTH_PORT, DEFAULT_OAUTH_PORT),
  onDiscovery,
  tenantId = "owner",
  stateKey,
  bindOAuthIdentity,
} = {}) {
  const signingKey = stateKey || store.key;
  let port = listenPort(requestedPort, DEFAULT_OAUTH_PORT);
  let server = null;
  let redirectUri = socialRedirectUri(env, port);
  const pendingStates = new Map();

  function refreshRedirect() {
    redirectUri = socialRedirectUri(env, port);
    return redirectUri;
  }

  async function bindConnectedIdentities({ state, exchanged, fetchImpl, bindOAuthIdentity, tenantId }) {
    const firstSecrets = Object.values(exchanged.platforms || {})[0]?.secrets || {};
    if (state.provider === "meta") {
      const metaUserId = await readMetaUserId(firstSecrets.user_access_token, fetchImpl);
      if (metaUserId) bindOAuthIdentity({ tenantId, provider: "meta", accountId: metaUserId });
      for (const bundle of Object.values(exchanged.platforms || {})) {
        if (bundle.record?.page_id) bindOAuthIdentity({ tenantId, provider: "page", accountId: bundle.record.page_id });
        if (bundle.record?.instagram_id) {
          bindOAuthIdentity({ tenantId, provider: "instagram", accountId: bundle.record.instagram_id });
        }
      }
    }
    if (state.provider === "youtube" || state.provider === "google_business") {
      const googleId = await readGoogleAccountId(firstSecrets.access_token, fetchImpl);
      if (googleId) bindOAuthIdentity({ tenantId, provider: "google", accountId: googleId });
      const channelId = exchanged.platforms?.youtube?.record?.channel_id;
      if (channelId) bindOAuthIdentity({ tenantId, provider: "youtube_channel", accountId: channelId });
    }
    if (state.provider === "linkedin") {
      bindOAuthIdentity({ tenantId, provider: "linkedin", accountId: exchanged.platforms.linkedin.record.person_urn });
    }
    if (state.provider === "pinterest") {
      bindOAuthIdentity({ tenantId, provider: "pinterest", accountId: exchanged.platforms.pinterest.record.pinterest_user_id });
    }
    if (state.provider === "tiktok") {
      bindOAuthIdentity({ tenantId, provider: "tiktok", accountId: exchanged.platforms.tiktok.record.open_id });
    }
  }

  async function readMetaUserId(token, fetchImpl) {
    try {
      const meUrl = new URL("https://graph.facebook.com/v22.0/me");
      meUrl.searchParams.set("fields", "id");
      const me = await fetchImpl(meUrl, { headers: { authorization: `Bearer ${token || ""}` } });
      const mePayload = JSON.parse(await me.text());
      return String(mePayload?.id || "");
    } catch {
      return "";
    }
  }

  async function readGoogleAccountId(token, fetchImpl) {
    try {
      const me = await fetchImpl("https://www.googleapis.com/oauth2/v2/userinfo", {
        headers: { authorization: `Bearer ${token || ""}` },
      });
      const payload = JSON.parse(await me.text());
      return String(payload?.id || payload?.sub || "");
    } catch {
      return "";
    }
  }

  async function finishCallback(url, req) {
    if (req) {
      const stateToken = url.searchParams.get("state");
      if (stateToken) {
        const preview = verifyState(stateToken, signingKey);
        if (preview.browser_nonce && !oauthNonceMatches(readOauthNonce(req), preview.browser_nonce, preview.tenant_id || tenantId)) {
          throw mcpError("invalid_state", "The connection attempt is not bound to this browser.", 403);
        }
      }
    }
    const error = url.searchParams.get("error");
    if (error) {
      return {
        status: 400,
        html: oauthResultPage({
          ok: false,
          heading: "Connection cancelled",
          body: "The social sign-in was cancelled. You can try again from your workspace.",
        }),
      };
    }
    const code = url.searchParams.get("code");
    const stateToken = url.searchParams.get("state");
    if (!code || !stateToken) {
      return {
        status: 400,
        html: oauthResultPage({
          ok: false,
          heading: "Connection did not finish",
          body: "Start again from your workspace and tap Connect.",
        }),
      };
    }
    const state = verifyState(stateToken, signingKey);
    const pending = pendingStates.get(state.nonce);
    pendingStates.delete(state.nonce);
    if (!pending || pending.exp < Date.now()) {
      throw mcpError("invalid_state", "The connection attempt expired or was already used. Start again.");
    }
    if (state.browser_nonce && pending.browser_nonce && state.browser_nonce !== pending.browser_nonce) {
      throw mcpError("invalid_state", "The connection attempt is not bound to this browser.");
    }
    state.code_verifier = pending.code_verifier || "";
    if (state.tenant_id && tenantId && state.tenant_id !== tenantId) {
      throw mcpError("invalid_state", "The connection attempt belongs to a different workspace.");
    }
    if (Date.now() - Number(state.ts || 0) > 15 * 60 * 1000) {
      throw mcpError("invalid_state", "The connection attempt expired. Start again.");
    }
    refreshRedirect();
    const config = oauthConfig(env, redirectUri);
    if (state.discovery && typeof onDiscovery === "function") {
      const next = await onDiscovery({ state, code, config });
      return next;
    }
    const exchanged = await exchangeCode(state.provider, {
      code,
      config,
      fetchImpl,
      codeVerifier: state.code_verifier || "",
    });
    if (typeof bindOAuthIdentity === "function") {
      await bindConnectedIdentities({ state, exchanged, fetchImpl, bindOAuthIdentity, tenantId });
    }
    for (const [platform, bundle] of Object.entries(exchanged.platforms || {})) {
      store.saveConnection(
        {
          profile_id: state.profile_id,
          ...bundle.record,
          ...keptBoard(bundle.record, store.getConnection(state.profile_id, platform)),
        },
        bundle.secrets,
      );
      store.appendAudit({
        id: store.newId("aud"),
        at: new Date().toISOString(),
        action: "connected",
        profile_id: state.profile_id,
        platform,
        detail: bundle.record.account_label,
      });
    }

    const chain = Array.isArray(state.chain) ? state.chain : [];
    const next = chain[0];
    if (next) {
      const nextUrl = await beginProvider(state.profile_id, next, chain.slice(1), { open: false });
      return { status: 302, location: nextUrl };
    }
    const heading =
      state.provider === "youtube"
        ? "YouTube connected!"
        : state.provider === "meta"
          ? "Facebook & Instagram connected!"
          : state.provider === "linkedin"
            ? "LinkedIn connected!"
            : state.provider === "pinterest"
              ? "Pinterest connected!"
              : state.provider === "tiktok"
                ? "TikTok connected!"
                : "Accounts connected!";
    return {
      status: 200,
      html: oauthResultPage({
        ok: true,
        heading,
        body: "You can continue to your workspace. Nothing publishes until you approve it.",
      }),
    };
  }

  const CALLBACK_HEADERS = {
    "content-type": "text/html; charset=utf-8",
    "x-frame-options": "DENY",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; sandbox",
  };

  async function handleCallbackRequest(req, res) {
    try {
      const host = req.headers.host || `127.0.0.1:${port}`;
      const url = new URL(req.url || "/", `http://${host}`);
      if (!SOCIAL_CALLBACK_PATHS.includes(url.pathname)) {
        res.writeHead(404, CALLBACK_HEADERS);
        res.end(oauthResultPage({ ok: false, heading: "Page not found", body: "Go back to your workspace and start the connection again." }));
        return;
      }
      const result = await finishCallback(url, req);
      if (result.location) {
        res.writeHead(302, { location: result.location });
        res.end();
        return;
      }
      res.writeHead(result.status || 200, CALLBACK_HEADERS);
      res.end(result.html);
    } catch (error) {
      if (!(error.statusCode < 500)) console.error("[postpath] account connection failed", logSafe(error?.code || "error"), logSafe(error?.message));
      res.writeHead(error.statusCode || 500, CALLBACK_HEADERS);
      res.end(
        oauthResultPage({
          ok: false,
          heading: "Connection failed",
          body: (error.statusCode < 500 && error.message) || "The connection did not finish. Try again from your workspace.",
        }),
      );
    }
  }

  async function ensureListening() {
    refreshRedirect();
    if (isHostedMode(env) || socialRedirectUri(env, port).includes("/oauth/callback") && !socialRedirectUri(env, port).includes(`:${port}/`)) {
      return redirectUri;
    }
    if (server?.listening) return redirectUri;
    server = createServer(handleCallbackRequest);
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, "127.0.0.1", () => {
        const address = server.address();
        if (address && typeof address === "object" && Number.isInteger(address.port)) {
          port = address.port;
          env.SOCIAL_MCP_OAUTH_PORT = String(port);
        }
        redirectUri = socialRedirectUri(env, port);
        resolve();
      });
    });
    return redirectUri;
  }

  async function beginProvider(profileId, provider, remainingChain = [], { open = true, discovery = false, extraState = {} } = {}) {
    await ensureListening();
    refreshRedirect();
    const config = oauthConfig(env, redirectUri);
    const pkce = provider === "x" || provider === "tiktok" ? createPkcePair() : null;
    const nonce = store.newId("nonce");
    const browserNonce = store.newId("oauthnonce");
    pendingStates.set(nonce, {
      code_verifier: pkce?.verifier || "",
      pkce,
      browser_nonce: browserNonce,
      exp: Date.now() + 15 * 60 * 1000,
    });
    const state = signState(
      {
        profile_id: profileId,
        provider,
        chain: remainingChain,
        ts: Date.now(),
        nonce,
        browser_nonce: browserNonce,
        discovery: Boolean(discovery),
        tenant_id: tenantId,
        ...extraState,
      },
      signingKey,
    );
    const providerUrl = authorizationUrl(provider, { state, config, pkce });
    const url = `${publicBase(env)}/oauth/connect?state=${encodeURIComponent(state)}`;
    const browser = open ? await tryOpenBrowser(url, env) : { opened: false };
    return { url, provider_url: providerUrl, browser_nonce: browserNonce, browser_opened: Boolean(browser.opened) };
  }

  function startConnect(stateToken) {
    const state = verifyState(stateToken, signingKey);
    const pending = pendingStates.get(state.nonce);
    if (!pending || pending.exp < Date.now() || pending.browser_nonce !== state.browser_nonce) {
      throw mcpError("invalid_state", "The connection attempt expired or was already used. Start again.");
    }
    const config = oauthConfig(env, refreshRedirect());
    return {
      location: authorizationUrl(state.provider, { state: stateToken, config, pkce: pending.pkce }),
      cookie: oauthNonceCookie(state.browser_nonce, env, state.tenant_id || tenantId),
    };
  }

  async function connectAccounts(profileId, { platforms, open = true } = {}) {
    const profile = store.getProfile(profileId);
    if (!profile) throw mcpError("unknown_profile", "Create the profile first with upsert_profile.");
    await ensureListening();
    const connections = store.listConnections(profileId);
    const requested = platforms?.length
      ? platforms.map(normalizeProvider).filter((item) => CONNECT_ORDER.includes(item))
      : missingProviders(connections);
    const steps = [];
    for (const item of requested.length ? requested : CONNECT_ORDER) {
      const provider = normalizeProvider(item);
      if (!steps.includes(provider) && CONNECT_ORDER.includes(provider)) steps.push(provider);
    }
    const filtered = steps.filter((provider) => providerStillNeeded(provider, connections));
    if (!filtered.length) {
      return {
        profile_id: profileId,
        status: "complete",
        connections: store.listConnections(profileId),
        message: "All requested networks are already connected.",
      };
    }
    const [first, ...rest] = filtered;
    const started = await beginProvider(profileId, first, rest, { open });
    return {
      profile_id: profileId,
      status: "pending",
      started: first,
      remaining: rest,
      authorize_url: started.url,
      connect_url: started.url,
      browser_opened: started.browser_opened,
      redirect_uri: redirectUri,
      message: started.browser_opened
        ? "Browser opened for sign-in. Finish each consent screen; the chain continues automatically."
        : `Open this sign-in link to continue: ${started.url}`,
    };
  }

  async function stop() {
    if (!server) return;
    await new Promise((resolve) => server.close(() => resolve()));
    server = null;
  }

  return {
    connectAccounts,
    beginProvider,
    startConnect,
    ensureListening,
    handleCallbackRequest,
    finishCallback,
    stop,
    /** Sign-ins in progress live in this process only, so an engine with one must stay in memory. */
    busy: () => Boolean(server) || [...pendingStates.values()].some((row) => row.exp >= Date.now()),
    get redirectUri() {
      refreshRedirect();
      return redirectUri;
    },
  };
}

export { htmlPage };
