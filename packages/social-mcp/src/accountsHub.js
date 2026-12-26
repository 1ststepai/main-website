/**
 * Accounts Hub: every brand's Facebook, Instagram, YouTube, LinkedIn, TikTok, and Pinterest
 * channels in one list. Reads only the signed-in workspace's public connection rows.
 */
import { channelAvatarPath } from "./brandLogo.js";
import { PLATFORM_LABELS, providerForPlatform } from "./platforms.js";

export const ACCOUNTS_PATH = "/?tab=accounts";
export const ACCOUNTS_PLATFORMS = Object.freeze(["facebook", "instagram", "youtube", "linkedin", "tiktok", "pinterest"]);

const ALWAYS_ON = new Set(["facebook", "instagram", "youtube"]);

export function accountsHref({ brandId = "", platform = "all", attention = false } = {}) {
  return [
    ACCOUNTS_PATH,
    brandId && `brand=${encodeURIComponent(brandId)}`,
    platform && platform !== "all" && `platform=${encodeURIComponent(platform)}`,
    attention && "attention=1",
  ]
    .filter(Boolean)
    .join("&");
}

export function parseAccountsState(params, { brandIds = [] } = {}) {
  const askedBrand = String(params?.get?.("brand") || "");
  const askedPlatform = String(params?.get?.("platform") || "all");
  return {
    brandId: brandIds.includes(askedBrand) ? askedBrand : "",
    platform: ACCOUNTS_PLATFORMS.includes(askedPlatform) ? askedPlatform : "all",
    attention: params?.get?.("attention") === "1",
  };
}

export function accountsReturnPath(value) {
  const path = String(value || "").trim();
  return path === ACCOUNTS_PATH || path.startsWith(`${ACCOUNTS_PATH}&`) ? path : "";
}

function isConnected(row) {
  return Boolean(row) && (!row.status || row.status === "connected");
}

function rowStatus(row) {
  if (!row) return "not_connected";
  return isConnected(row) ? "connected" : "needs_reconnect";
}

function displayName(label, platform) {
  const text = String(label || "").trim();
  if (!text) return PLATFORM_LABELS[platform] || "Account";
  return text.replace(/^@/, "") || text;
}

function handleOf(label) {
  const text = String(label || "").trim();
  return text.startsWith("@") ? text : "";
}

function initialOf(label, brandName) {
  const source = String(label || brandName || "?").replace(/^@/, "").trim();
  return [...source][0] || "?";
}

function platformReady(platform, configured) {
  if (ALWAYS_ON.has(platform)) return true;
  return Boolean(configured?.[platform]);
}

function connectProvider(platform) {
  const provider = providerForPlatform(platform);
  return provider === "meta" ? "meta" : provider || platform;
}

function stampOf(row) {
  return row?.updated_at || row?.status_changed_at || row?.connected_at || "";
}

export function relativeCheckAge(iso, now = Date.now()) {
  const at = Date.parse(iso || "");
  if (!Number.isFinite(at)) return "";
  const delta = Math.max(0, now - at);
  const minutes = Math.floor(delta / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

export function freshnessCopy(row, now = Date.now()) {
  if (!row || row.status === "not_connected") return "";
  if (row.status === "needs_reconnect") {
    const reason = String(row.last_verify_error || row.status_reason || "Reconnect this account.").trim();
    return `Needs reconnect — ${reason}`;
  }
  if (!row.last_verified_at) return "Not checked yet";
  const age = relativeCheckAge(row.last_verified_at, now);
  return age ? `Live · checked ${age}` : "Live";
}

export function verifySummaryBanner({ live, total, needs_reconnect: broken, warnings } = {}) {
  const verified = Number(live);
  const count = Number(total);
  if (!Number.isFinite(verified) || !Number.isFinite(count) || count < 0) return "";
  const parts = [`Verified ${verified} of ${count} connections live`];
  if (Number(broken) > 0) parts.push(`${Number(broken)} needs reconnect`);
  if (Number(warnings) > 0) parts.push(`${Number(warnings)} could not be checked`);
  return parts.join(" · ");
}

function nextAction({ brands, rows, configured }) {
  if (!brands.length) {
    return {
      kind: "create_brand",
      text: "Create a brand first. Then you can connect Facebook, Instagram, YouTube, and the other channels.",
      href: "/?tab=start",
      label: "Create a brand",
    };
  }
  const broken = rows.find((row) => row.status === "needs_reconnect");
  if (broken) {
    return {
      kind: "reconnect",
      text: `Reconnect ${PLATFORM_LABELS[broken.platform]} for ${broken.brand_name} so scheduled posts can go out.`,
      href: broken.reconnect_href,
      label: `Reconnect ${PLATFORM_LABELS[broken.platform]}`,
    };
  }
  const soon = rows.find((row) => row.token_expiring);
  if (soon) {
    return {
      kind: "reconnect",
      text: soon.expiry_warning || `Reconnect ${PLATFORM_LABELS[soon.platform]} for ${soon.brand_name} before the login expires.`,
      href: soon.reconnect_href,
      label: `Reconnect ${PLATFORM_LABELS[soon.platform]}`,
    };
  }
  const missing = rows.find((row) => row.status === "not_connected" && row.available);
  if (missing) {
    return {
      kind: "connect",
      text: `Connect ${PLATFORM_LABELS[missing.platform]} for ${missing.brand_name}.`,
      href: missing.connect_href,
      label: `Connect ${PLATFORM_LABELS[missing.platform]}`,
    };
  }
  const blocked = rows.find((row) => row.status === "not_connected" && !row.available);
  if (blocked) {
    return {
      kind: "unavailable",
      text: `${PLATFORM_LABELS[blocked.platform]} is not set up on this PostPath server yet. Facebook, Instagram, and YouTube can still be connected.`,
      href: "/?tab=socials",
      label: "Open Socials",
    };
  }
  return {
    kind: "ok",
    text: "Every listed channel is connected. Open Socials if you need posting settings or a Pinterest board.",
    href: "/?tab=socials",
    label: "Open Socials",
  };
}

/**
 * One row per brand and platform. Unknown brands and other workspaces never appear,
 * because the caller passes only this workspace's profiles and public connections.
 */
export function buildAccountsHub({
  profiles = [],
  connections = [],
  params = new URLSearchParams(),
  configured = {},
  now = Date.now(),
} = {}) {
  const brands = (profiles || []).map((profile) => ({
    id: profile.id,
    name: profile.name || profile.id,
    logo_path: profile.logo_path || "",
  }));
  const brandIds = brands.map((brand) => brand.id);
  const state = parseAccountsState(params instanceof URLSearchParams ? params : new URLSearchParams(params), { brandIds });
  const byKey = new Map();
  for (const row of connections || []) {
    if (!brandIds.includes(row.profile_id) || !ACCOUNTS_PLATFORMS.includes(row.platform)) continue;
    byKey.set(`${row.profile_id}:${row.platform}`, row);
  }

  const allRows = [];
  for (const brand of brands) {
    for (const platform of ACCOUNTS_PLATFORMS) {
      const connection = byKey.get(`${brand.id}:${platform}`) || null;
      const status = rowStatus(connection);
      const available = platformReady(platform, configured);
      const provider = connectProvider(platform);
      const label = connection?.account_label || "";
      allRows.push({
        profile_id: brand.id,
        brand_name: brand.name,
        logo_path: brand.logo_path,
        avatar_path: channelAvatarPath(brand.id, platform, connection?.avatar),
        platform,
        platform_label: PLATFORM_LABELS[platform],
        status,
        account_label: label,
        display_name: status === "not_connected" ? "Not connected" : displayName(label, platform),
        handle: handleOf(label),
        initial: initialOf(label, brand.name),
        updated_at: stampOf(connection),
        status_reason: status === "needs_reconnect" ? connection?.status_reason || connection?.expiry_warning || "" : connection?.expiry_warning || "",
        last_verified_at: connection?.last_verified_at || "",
        last_verify_error: connection?.last_verify_error || "",
        last_verify_warning: connection?.last_verify_warning || "",
        freshness: freshnessCopy({ ...connection, status }, now),
        token_expiring: Boolean(connection?.token_expiring),
        expiry_warning: connection?.expiry_warning || "",
        available,
        connect_href: `/connect/start?provider=${encodeURIComponent(provider)}&brand=${encodeURIComponent(brand.id)}`,
        reconnect_href: `/reconnect/${encodeURIComponent(provider)}?brand=${encodeURIComponent(brand.id)}`,
        can_connect: status === "not_connected" && available,
        can_reconnect: (status === "needs_reconnect" || Boolean(connection?.token_expiring)) && available,
        can_disconnect: status !== "not_connected",
      });
    }
  }

  const scoped = allRows.filter((row) => {
    if (state.brandId && row.profile_id !== state.brandId) return false;
    if (state.platform !== "all" && row.platform !== state.platform) return false;
    if (state.attention && row.status !== "needs_reconnect" && !row.token_expiring) return false;
    return true;
  });

  const healthRows = state.brandId ? allRows.filter((row) => row.profile_id === state.brandId) : allRows;
  const connected = healthRows.filter((row) => row.status === "connected").length;
  const needsReconnect = healthRows.filter((row) => row.status === "needs_reconnect").length;
  const notConnected = healthRows.filter((row) => row.status === "not_connected").length;

  return {
    state,
    brands,
    platforms: ACCOUNTS_PLATFORMS,
    rows: scoped,
    health: {
      connected,
      needs_reconnect: needsReconnect,
      not_connected: notConnected,
      total: healthRows.length,
    },
    next: nextAction({ brands: state.brandId ? brands.filter((brand) => brand.id === state.brandId) : brands, rows: healthRows, configured }),
    href: accountsHref(state),
  };
}
