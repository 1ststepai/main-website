import { mcpError } from "../errors.js";
import { normalizeProfileId, socialAccountId } from "../store.js";

export function suggestBrandId(name, profiles, fallback) {
  const slug = normalizeProfileId(name);
  const list = profiles || [];
  const exact = list.find((profile) => profile.id === slug || normalizeProfileId(profile.name) === slug);
  if (exact) return exact.id;
  const partial = list.find((profile) => {
    const hay = `${profile.id} ${profile.name}`.toLowerCase();
    return slug && hay.includes(slug);
  });
  if (partial) return partial.id;
  return fallback || "";
}

export function discoveredAccountRows({ network, pages = [], channels = [], members = [], profiles = [], fallbackProfileId = "" }) {
  if (network === "meta") {
    const rows = [];
    for (const page of pages) {
      rows.push({
        kind: "facebook_page",
        platform: "facebook",
        account_id: String(page.id),
        page_id: String(page.id),
        name: String(page.name || page.id),
        avatar: page.avatar || page.picture || "",
        instagram_id: page.instagram_id || null,
        suggested_profile_id: suggestBrandId(page.name, profiles, fallbackProfileId),
      });
      if (page.instagram_id) {
        const igName = page.instagram_username ? `@${page.instagram_username}` : String(page.instagram_id);
        rows.push({
          kind: "instagram_account",
          platform: "instagram",
          account_id: String(page.instagram_id),
          instagram_id: String(page.instagram_id),
          page_id: String(page.id),
          name: igName,
          avatar: page.instagram_avatar || page.avatar || "",
          suggested_profile_id: suggestBrandId(page.instagram_username || page.name, profiles, fallbackProfileId),
        });
      }
    }
    return rows;
  }
  if (network === "linkedin") {
    // A person's name says nothing about the brand, so only the brand they started from is suggested.
    return members.map((member) => ({
      kind: "linkedin_profile",
      platform: "linkedin",
      account_id: member.person_urn,
      person_urn: member.person_urn,
      name: member.account_label,
      avatar: member.avatar || "",
      suggested_profile_id: fallbackProfileId || "",
    }));
  }
  if (network === "pinterest") {
    return members.map((member) => ({
      kind: "pinterest_account",
      platform: "pinterest",
      account_id: member.pinterest_user_id,
      pinterest_user_id: member.pinterest_user_id,
      name: member.account_label,
      avatar: member.avatar || "",
      boards: member.boards,
      suggested_profile_id: fallbackProfileId || "",
    }));
  }
  if (network === "tiktok") {
    return members.map((member) => ({
      kind: "tiktok_account",
      platform: "tiktok",
      account_id: member.open_id,
      open_id: member.open_id,
      name: member.account_label,
      avatar: member.avatar || "",
      suggested_profile_id: fallbackProfileId || "",
    }));
  }
  return (channels || []).map((channel) => ({
    kind: "youtube_channel",
    platform: "youtube",
    account_id: String(channel.channel_id),
    channel_id: String(channel.channel_id),
    name: String(channel.title || channel.account_label || channel.channel_id),
    avatar: channel.avatar || "",
    suggested_profile_id: suggestBrandId(channel.title || channel.account_label, profiles, fallbackProfileId),
  }));
}

/**
 * What the workspace already has connected beats any guess from a name or from the brand the link was made for.
 * A guess is dropped when saving it would replace the account that brand already uses on the same network.
 */
export function matchConnectedAccounts(accounts, connections) {
  return (accounts || []).map((account) => {
    const row = { ...account, platform: account.platform || (account.channel_id ? "youtube" : "facebook") };
    const accountId = socialAccountId(row);
    const holder = accountId && connections.find((item) => item.platform === row.platform && socialAccountId(item) === accountId);
    if (holder) return { ...row, connected_profile_id: holder.profile_id, suggested_profile_id: holder.profile_id, ...(holder.board_id ? { board_id: holder.board_id } : {}) };
    const free = (brand) => brand && !connections.some((item) => item.platform === row.platform && item.profile_id === brand);
    const sibling = connections.find((item) => ["page_id", "instagram_id"].some((key) => row[key] && String(row[key]) === String(item[key] || "")));
    return { ...row, suggested_profile_id: [sibling?.profile_id, row.suggested_profile_id].find(free) || "" };
  });
}

export function acceptAllMatches(rows) {
  return (rows || []).map((row) => ({
    ...row,
    include: true,
    profile_id: row.suggested_profile_id || "",
  }));
}

function inferredLinkPlatform(link) {
  if (link.channel_id) return "youtube";
  if (link.person_urn) return "linkedin";
  if (link.pinterest_user_id) return "pinterest";
  if (link.open_id) return "tiktok";
  if (link.instagram_id && !link.facebook) return "instagram";
  return "facebook";
}

export function assertOneAccountOneBrand(links) {
  const seen = new Map();
  for (const link of links || []) {
    const accountId = String(link.account_id || link.page_id || link.instagram_id || link.channel_id || link.person_urn || link.pinterest_user_id || link.open_id || "");
    const platform = String(link.platform || inferredLinkPlatform(link));
    const key = `${platform}:${accountId}`;
    if (!accountId) continue;
    const brand = String(link.profile_id || "");
    if (!brand || brand === "unassigned") continue;
    if (seen.has(key) && seen.get(key) !== brand) {
      throw mcpError("mapping_conflict", "Each account can belong to only one brand.", 409);
    }
    seen.set(key, brand);
  }
  return true;
}

export function filterAccountRows(rows, query) {
  const needle = String(query || "").trim().toLowerCase();
  if (!needle) return rows || [];
  return (rows || []).filter((row) => `${row.name} ${row.platform} ${row.account_id}`.toLowerCase().includes(needle));
}

export function unresolvedReconnectRows({ discovered, connections }) {
  const mapped = new Set(
    (connections || []).map((row) => `${row.platform}:${row.page_id || row.instagram_id || row.channel_id || row.person_urn || row.pinterest_user_id || row.open_id || ""}`),
  );
  const found = new Set((discovered || []).map((row) => `${row.platform}:${row.account_id}`));
  const added = (discovered || []).filter((row) => !mapped.has(`${row.platform}:${row.account_id}`));
  const missing = (connections || [])
    .filter((row) => ["facebook", "instagram", "youtube"].includes(row.platform))
    .filter((row) => !found.has(`${row.platform}:${row.page_id || row.instagram_id || row.channel_id || ""}`))
    .map((row) => ({
      platform: row.platform,
      account_id: row.page_id || row.instagram_id || row.channel_id,
      name: row.account_label,
      unresolved: "missing",
    }));
  return {
    added: added.map((row) => ({ ...row, unresolved: "new" })),
    missing,
  };
}
