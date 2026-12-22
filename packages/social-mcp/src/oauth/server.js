import { createServer } from "node:http";
import { DEFAULT_OAUTH_PORT } from "../home.js";
import { signState, verifyState } from "../crypto.js";
import { mcpError } from "../errors.js";
import { tryOpenBrowser } from "../browserOpen.js";
import { isHostedMode, socialRedirectUri } from "../publicUrl.js";
import { authorizationUrl, createPkcePair, exchangeCode, missingProviders, oauthConfig } from "./providers.js";
import { CONNECT_ORDER } from "../home.js";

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
  const have = (platform) => connections.some((row) => row.platform === platform);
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
  port = Number(env.SOCIAL_MCP_OAUTH_PORT || DEFAULT_OAUTH_PORT),
  onDiscovery,
} = {}) {
  let server = null;
  let redirectUri = socialRedirectUri(env, port);

  function refreshRedirect() {
    redirectUri = socialRedirectUri(env, port);
    return redirectUri;
  }

  async function finishCallback(url) {
    const error = url.searchParams.get("error");
    if (error) {
      return { status: 400, html: htmlPage("Connection cancelled", `<p>${String(error)}</p>`) };
    }
    const code = url.searchParams.get("code");
    const stateToken = url.searchParams.get("state");
    if (!code || !stateToken) {
      return { status: 400, html: htmlPage("Missing code", "<p>Restart connect_accounts.</p>") };
    }
    const state = verifyState(stateToken, store.key);
    if (Date.now() - Number(state.ts || 0) > 15 * 60 * 1000) {
      throw mcpError("invalid_state", "The connection attempt expired. Start again.");
    }
    refreshRedirect();
    if(state.provider==='meta_page'){
      const discovery=store.getDiscovery(state.discovery_id),attempt=discovery?.page_oauth_attempt;
      if(!state.discovery||!attempt||attempt.used||state.nonce!==attempt.nonce||state.profile_id!==discovery.profile_id||state.redirect_uri!==redirectUri||attempt.redirect_uri!==redirectUri||state.meta_app_id!==String(env.META_APP_ID||'').trim()||attempt.app_id!==state.meta_app_id||!Number.isFinite(state.ts)||state.ts>Date.now()||Date.now()-state.ts>15*60*1000)throw mcpError('invalid_state','Page consent state/brand/redirect is unavailable, expired or already used.',403);
      discovery.page_oauth_attempt={...attempt,used:true};store.saveDiscovery(discovery);
    }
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
    for (const [platform, bundle] of Object.entries(exchanged.platforms || {})) {
      store.saveConnection(
        {
          profile_id: state.profile_id,
          ...bundle.record,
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
    return {
      status: 200,
      html: htmlPage(
        "Connected",
        `<p>Profile <strong>${state.profile_id}</strong> is linked. You can close this tab and return to your AI client.</p>`,
      ),
    };
  }

  async function handleCallbackRequest(req, res) {
    try {
      const host = req.headers.host || `127.0.0.1:${port}`;
      const url = new URL(req.url || "/", `http://${host}`);
      if (url.pathname !== "/oauth/callback") {
        res.writeHead(404, { "content-type": "text/html; charset=utf-8" });
        res.end(htmlPage("Not found", "<p>Use connect_accounts from your AI client.</p>"));
        return;
      }
      const result = await finishCallback(url);
      if (result.location) {
        res.writeHead(302, { location: result.location });
        res.end();
        return;
      }
      res.writeHead(result.status || 200, { "content-type": "text/html; charset=utf-8" });
      res.end(result.html);
    } catch (error) {
      res.writeHead(error.statusCode || 500, { "content-type": "text/html; charset=utf-8" });
      res.end(htmlPage("Connection failed", `<p>${error.message || "Unexpected error."}</p>`));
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
        redirectUri = socialRedirectUri(env, port);
        resolve();
      });
    });
    return redirectUri;
  }

  async function beginProvider(profileId, provider, remainingChain = [], { open = true, discovery = false, extraState = {} } = {}) {
    if(provider==='meta_page'&&new URL(refreshRedirect()).protocol!=='https:')throw mcpError('oauth_callback_not_ready','Page-only consent requires a trusted HTTPS callback exactly allowlisted in Meta.',503);
    await ensureListening();
    refreshRedirect();
    const config = oauthConfig(env, redirectUri);
    const pkce = provider === "x" ? createPkcePair() : null;
    const state = signState(
      {
        profile_id: profileId,
        provider,
        chain: remainingChain,
        ts: Date.now(),
        nonce: store.newId("nonce"),
        code_verifier: pkce?.verifier || "",
        discovery: Boolean(discovery),
        ...(provider==='meta_page'?{redirect_uri:redirectUri,meta_app_id:config.meta.appId}:{}),
        ...extraState,
      },
      store.key,
    );
    if(provider==='meta_page'){
      if(!discovery||!extraState.discovery_id)throw mcpError('invalid_state','Page-only consent requires owner discovery and exact Page selection.',403);
      const row=store.getDiscovery(extraState.discovery_id);if(!row||row.profile_id!==profileId)throw mcpError('invalid_state','Page discovery brand mismatch.',403);
      const signed=verifyState(state,store.key);row.page_oauth_attempt={nonce:signed.nonce,redirect_uri:redirectUri,app_id:config.meta.appId,used:false};store.saveDiscovery(row);
    }
    const url = authorizationUrl(provider, { state, config, pkce });
    const browser = open ? await tryOpenBrowser(url, env) : { opened: false };
    return { url, browser_opened: Boolean(browser.opened) };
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
    ensureListening,
    handleCallbackRequest,
    finishCallback,
    stop,
    get redirectUri() {
      refreshRedirect();
      return redirectUri;
    },
  };
}

export { htmlPage };
