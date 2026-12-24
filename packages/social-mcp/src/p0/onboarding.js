import { guidedFirstDraftPrompt, PRACTICE_LABEL, SAFE_MODE_BANNER } from "./copy.js";

export const AI_CLIENTS = [
  {
    id: "claude",
    name: "Claude",
    steps: "Open Claude, add PostPath as a connector, and sign in when asked.",
  },
  {
    id: "chatgpt",
    name: "ChatGPT",
    steps: "Open ChatGPT connectors, add PostPath, and sign in when asked.",
  },
  {
    id: "cursor",
    name: "Cursor",
    steps: "In Cursor, enable PostPath, then restart Cursor.",
  },
  {
    id: "grok",
    name: "Grok / Gemini",
    steps: "Copy the PostPath address below and paste it into your AI app's connector settings.",
  },
];

export function emptyOnboarding() {
  return {
    mapping_saved_at: null,
    safe_mode: true,
    publishing_enabled: {},
    first_draft: {
      status: "idle",
      post_id: null,
    },
    practice_created: false,
  };
}

export function practiceCaption(brandName) {
  return `${PRACTICE_LABEL}: sample post for ${brandName}. This will not publish.`;
}

function firstDraftStatus(pendingDraft, onboarding) {
  if (pendingDraft) return "Draft received";
  if (onboarding?.first_draft?.status === "waiting") return "Waiting for your AI…";
  return onboarding?.first_draft?.status || "idle";
}

export function onboardingView({ onboarding, profiles, connections, mcpUrl, pendingDraft }) {
  const brands = (profiles || []).map((profile) => {
    const linked = (connections || []).filter((row) => row.profile_id === profile.id);
    return {
      profile_id: profile.id,
      name: profile.name,
      publishing_enabled: Boolean(onboarding?.publishing_enabled?.[profile.id]),
      accounts: linked.map((row) => ({
        platform: row.platform,
        name: row.account_label,
        avatar: row.avatar || "",
      })),
    };
  });
  const firstBrand = brands[0];
  return {
    banner: onboarding?.mapping_saved_at ? SAFE_MODE_BANNER : null,
    safe_mode: onboarding?.safe_mode !== false,
    mapping_saved: Boolean(onboarding?.mapping_saved_at),
    brands,
    guided_prompt: guidedFirstDraftPrompt(firstBrand?.name || "your brand"),
    first_draft_status: firstDraftStatus(pendingDraft, onboarding),
    connect_ai: {
      mcp_url: mcpUrl,
      clients: AI_CLIENTS,
      readiness: {
        connected: (connections || []).length > 0,
        can_create_drafts: (connections || []).length > 0,
        cannot_approve_or_publish: true,
      },
    },
  };
}

export function nextValidSlot(originalIso, nowMs) {
  const original = Date.parse(originalIso || "");
  if (Number.isFinite(original) && original > nowMs + 30_000) return new Date(original).toISOString();
  const next = new Date(nowMs + 15 * 60 * 1000);
  next.setSeconds(0, 0);
  return next.toISOString();
}
