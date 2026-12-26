import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { buildCommandCenterBrief, commandCenterUpgrade } from "../commandCenter.js";
import { createEngine } from "../engine.js";
import { formatToolError, formatToolResult, mcpError } from "../errors.js";
import { paths } from "../home.js";
import { linkedinConfigured, mcpLivePlatforms, pinterestConfigured, tiktokConfigured } from "../livePlatforms.js";
import { LIVE_STUDIO_COMING_SOON, liveStudioEnabled } from "../liveStudio.js";
import { DRAFT_FIELD_LIMITS, captionLimit, descriptionLimit } from "../publish/validate.js";
import { loadOAuthEnvFile } from "../envFile.js";
import { countToolError } from "./friction.js";
import { postpathInstructionsForPinState } from "./instructions.js";
import { assertToolRole, roleMayUseTool } from "../team.js";
import { PUBLISH_SCOPES, assertTokenScope } from "./scopes.js";
import { gateEngineForExternal, stripYoutubeCommandCenter } from "./youtubeGate.js";

const HINTS = {
  read: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  write: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  connect: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  refresh: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  publish: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  destroy: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
};

export const DEFAULT_MCP_TOOLS = [
  "status",
  "command_center_brief",
  "upsert_profile",
  "list_accounts",
  "connect_socials",
  "upload_media",
  "create_draft",
  "update_draft",
  "score_draft",
  "request_approval",
  "schedule_post",
  "publish_post",
  "list_posts",
  "get_posting_permissions",
  "refresh_metrics",
  "get_cadence_status",
  "get_weekly_goals",
  "get_ai_credits",
  "generate_post_copy",
  "generate_post_image",
  "save_evergreen",
  "list_evergreen",
  "recycle_evergreen",
  "list_live_destinations",
  "get_live_broadcast_status",
  "create_live_broadcast_clips",
  "get_brand_cadence",
  "update_brand_cadence",
  "respace_queue",
];

function tool(handler, { auth, name, scope, onError, roots } = {}) {
  return async (args) => {
    try {
      if (scope) assertTokenScope(auth, scope);
      assertToolRole(auth?.role || "owner", name);
      return formatToolResult(await handler(args), { roots });
    } catch (error) {
      onError?.(error?.code);
      return formatToolError(error, { roots });
    }
  };
}

/** "A and B", or "A, B, and C". */
function inWords(names) {
  const list = names.filter(Boolean);
  return list.length < 3 ? list.join(" and ") : `${list.slice(0, -1).join(", ")}, and ${list.at(-1)}`;
}

export function mcpToolMode(env = process.env) {
  return String(env.POSTPATH_MCP_TOOLS || "").trim().toLowerCase() === "full" ? "full" : "default";
}

export function createSocialMcpServer({ engine, env = process.env, auth } = {}) {
  if (!engine) loadOAuthEnvFile(paths(), env);
  const eng = gateEngineForExternal(engine || createEngine({ env }));
  const mode = mcpToolMode(env);
  const linkedin = linkedinConfigured(env);
  const pinterest = pinterestConfigured(env);
  const tiktok = tiktokConfigured(env);
  const server = new McpServer(
    { name: "postpath", version: "0.1.0" },
    { instructions: postpathInstructionsForPinState(env) },
  );

  const countError = (name, code) =>
    countToolError(eng.store, { client: server.server.getClientVersion()?.name, tool: name, code, now: eng.now });

  // The SDK rejects bad arguments before any handler runs, and those are the mistakes most worth counting.
  const validate = server.validateToolInput;
  if (typeof validate === "function") {
    server.validateToolInput = async function countedValidation(entry, args, name) {
      try {
        return await validate.call(this, entry, args, name);
      } catch (error) {
        countError(name, "invalid_input");
        throw error;
      }
    };
  }

  function add(name, description, schema, hints, handler, scope) {
    if (mode !== "full" && !DEFAULT_MCP_TOOLS.includes(name)) return;
    if (!roleMayUseTool(auth?.role || "owner", name)) return;
    server.registerTool(
      name,
      {
        description,
        inputSchema: schema,
        annotations: {
          title: name,
          readOnlyHint: Boolean(hints.readOnlyHint),
          destructiveHint: Boolean(hints.destructiveHint),
          idempotentHint: Boolean(hints.idempotentHint),
          openWorldHint: Boolean(hints.openWorldHint),
        },
      },
      tool(handler, { auth, name, scope, roots: eng.vaultRoots, onError: (code) => countError(name, code) }),
    );
  }

  add(
    "status",
    "Show brands, voice notes, connected channels, live post activity, alerts, and the PostPath address. Read this yourself before drafting: never ask the user for a profile_id, brand ID, or slug. With one brand, use it. With several, match the brand name the user said, and ask them to pick a brand name only if it is unclear.",
    {},
    HINTS.read,
    async () => eng.publicStatus(),
    "posts:read",
  );

  add(
    "command_center_brief",
    "One read-only brief across every brand: what needs attention first, each brand's voice notes, channels, and content mix, and the posts coming up. Use it to plan work when status says command_center.entitled is true. Read brand ids from the result and never ask the user for a profile_id, brand ID, or slug; with one brand, use it, and with several, match the brand name the user said. Times are UTC, so convert them to the user's time zone.",
    {
      profile_id: z.string().min(2).max(120).optional().describe("Limit the brief to one brand. Accepts the brand's plain name or the id from status. Omit it for every brand."),
      days: z.number().int().min(1).max(30).default(7).describe("How many days ahead to list upcoming posts."),
    },
    HINTS.read,
    async (args) =>
      eng.commandCenterEntitled()
        ? { entitled: true, ...stripYoutubeCommandCenter(buildCommandCenterBrief(eng, { profile_id: args.profile_id, days: args.days, skip_youtube: true })) }
        : commandCenterUpgrade(eng),
    "posts:read",
  );

  add(
    "get_posting_permissions",
    "Show pin_required, owner hint, whether each brand is on Review or Auto-post, and brand_brief: the brand's voice, the owner's rules, and patterns from posts the owner approved. Read-only.",
    { profile_id: z.string().min(2).max(64).optional() },
    HINTS.read,
    async (args) => eng.getPostingPermissions(args.profile_id),
    "posts:read",
  );

  add(
    "upsert_profile",
    "Create or rename a brand workspace. Use this first when a new workspace has no brands yet. Pass a stable id and an optional display name. Returns compact JSON with the brand profile. If the call fails, follow next_action.",
    {
      id: z.string().min(2).max(64),
      name: z.string().min(1).max(120).optional(),
    },
    HINTS.write,
    async ({ id, name }) => eng.upsertProfile({ id, name }),
    "drafts:write",
  );

  add(
    "list_accounts",
    `List brands and connected accounts. If a login expired, status is needs_reconnect and reconnect_url is a clickable sign-in link. Each brand carries a read-only brand_brief with its voice, the owner's rules, and patterns from approved posts. Omit profile_id to list every brand.${pinterest ? " With a profile_id, a Pinterest account also lists its boards and default board_id." : ""}`,
    { profile_id: z.string().min(2).max(64).optional() },
    HINTS.read,
    async (args) => eng.listAccounts(args.profile_id),
    "accounts:read",
  );

  add(
    "check_account_health",
    `Check ${inWords(["Meta", linkedin && "LinkedIn", pinterest && "Pinterest", tiktok && "TikTok"])} logins. Expired logins become needs_reconnect. YouTube account health is only available in the PostPath workspace.`,
    { profile_id: z.string().min(2).max(64).optional(), platform: z.string().min(2).max(40).optional() },
    HINTS.read,
    async (args) => eng.checkAccountHealth(args),
    "accounts:read",
  );

  add(
    "connect_socials",
    "Return a clickable connect_url. The owner signs in once and maps every discovered account.",
    {
      profile_id: z.string().min(2).max(64).optional(),
      network: z.enum(["meta", ...(linkedin ? ["linkedin"] : []), ...(pinterest ? ["pinterest"] : []), ...(tiktok ? ["tiktok"] : [])]).optional(),
    },
    HINTS.connect,
    async (args) => eng.connectSocials(args),
    "accounts:write",
  );

  add(
    "connect_accounts",
    "Start the local OAuth connect chain. Always returns authorize_url.",
    {
      profile_id: z.string().min(2).max(64),
      platforms: z
        .array(z.enum(["meta", "tiktok", "instagram", "facebook", "linkedin", "x", "threads", "pinterest", "google_business", "reddit", "snapchat"]))
        .optional(),
    },
    HINTS.connect,
    async (args) => eng.connectAccounts(args.profile_id, { platforms: args.platforms }),
    "accounts:write",
  );

  add(
    "connect_bluesky",
    "Connect Bluesky with a handle and app password.",
    {
      profile_id: z.string().min(2).max(64),
      handle: z.string().min(2).max(120),
      app_password: z.string().min(8).max(200),
    },
    HINTS.connect,
    async (args) => eng.connectBluesky(args.profile_id, { handle: args.handle, app_password: args.app_password }),
    "accounts:write",
  );

  add(
    "upload_media",
    "Upload one media file. Pass filename, mime, and size to get a signed upload_url, or pass a public https source to import it. Do not send base64.",
    {
      filename: z.string().min(1).max(80).optional(),
      mime: z.string().min(3).max(80).optional(),
      size: z.number().int().min(1).max(100 * 1024 * 1024).optional(),
      source: z.string().min(1).max(2000).optional(),
    },
    HINTS.write,
    async (args) => eng.uploadMedia(args),
    "drafts:write",
  );

  add(
    "stage_media",
    "Legacy base64 upload. Prefer upload_media.",
    {
      filename: z.string().min(1).max(80),
      bytes_base64: z.string().min(1).max(12_000_000),
      mime: z.string().optional(),
    },
    HINTS.write,
    async (args) => eng.stageMedia(args),
    "drafts:write",
  );

  add(
    "create_upload_url",
    "Legacy signed upload URL. Prefer upload_media.",
    {
      filename: z.string().min(1).max(80),
      mime: z.string().min(3).max(80),
      size: z.number().int().min(1).max(100 * 1024 * 1024),
    },
    HINTS.write,
    async (args) => eng.createUploadUrl(args),
    "drafts:write",
  );

  add(
    "import_media",
    "Legacy URL import. Prefer upload_media.",
    { source: z.string().min(1).max(2000) },
    HINTS.connect,
    async (args) => eng.importMedia(args),
    "drafts:write",
  );

  // LinkedIn allows longer text than the others, so the schema takes its limit and this holds the rest to theirs.
  const captionMax = captionLimit(linkedin ? "linkedin" : "");
  function assertWordsFit({ caption, description }, platform) {
    for (const [name, text, limit] of [["Captions", caption, captionLimit(platform)], ["Descriptions", description, descriptionLimit(platform)]]) {
      if (text && text.length > limit) throw mcpError("invalid_input", `${name} on this network can be up to ${limit} characters.`);
    }
  }
  const pinFields = pinterest
    ? {
        link: z.string().max(DRAFT_FIELD_LIMITS.link_url).optional().describe("Pinterest only: the web address the Pin opens. Send an empty string to remove it."),
        board_id: z.string().max(40).optional().describe("Pinterest only: a board id from this brand's boards in list_accounts. Leave it out to use the brand's default board."),
        alt_text: z.string().max(DRAFT_FIELD_LIMITS.alt_text).optional().describe("Pinterest only: describes the image for people who cannot see it. Send an empty string to remove it."),
      }
    : {};
  const draftInput = ({ link, ...args }) => (link === undefined ? args : { ...args, link_url: link });
  const linkField = linkedin
    ? {
        link_url: z
          .string()
          .max(DRAFT_FIELD_LIMITS.link_url)
          .optional()
          .describe("LinkedIn only: a web address to attach as a link preview. title is its headline. Cannot be combined with an image. Send an empty string to remove it."),
      }
    : {};

  const draftFields = {
    profile_id: z.string().min(2).max(64),
    platform: z.enum(mcpLivePlatforms(env)),
    title: z.string().max(100).optional(),
    description: z.string().max(5000).optional(),
    caption: z.string().max(captionMax).optional(),
    tags: z.array(z.string().max(40)).max(30).optional(),
    privacy_status: z.enum(["private", "unlisted", "public"]).optional(),
    made_with_ai: z.boolean().optional().describe("Optional. Marks the draft as made with AI so supported networks can disclose it."),
    media_path: z.string().optional(),
    media_url: z.string().url().optional(),
    media_content_type: z.string().optional(),
    media: z.array(z.string().min(4).max(80)).max(10).optional(),
    scheduled_at: z
      .string()
      .max(40)
      .optional()
      .describe("Proposed publish time as an ISO time with a UTC offset. The owner approves the time together with the post, and nothing is scheduled before that."),
    thumbnail_asset_id: z.string().max(80).optional().describe("Optional custom cover image asset id from upload_media. JPG, PNG, or WebP under 2 MB."),
    thumbnail_url: z.string().url().optional().describe("Optional public https cover image URL."),
    cover_timestamp_ms: z.number().int().min(0).optional().describe("Optional frame timestamp in milliseconds for a frame-based cover."),
    thumbnail_overlay_text: z.string().max(80).optional().describe("Optional short overlay text used on a generated cover. Keep it to 0–5 words."),
    video_duration_ms: z.number().int().min(0).optional(),
    idempotency_key: z.string().min(4).max(120).optional(),
    music_track: z.string().max(160).optional().describe("Optional background music track name. PostPath flags a reuse of the same track on this brand."),
    audio_fingerprint: z.string().max(160).optional().describe("Optional audio fingerprint when the track name is unknown."),
    allow_duplicate: z.boolean().optional().describe("Set true only when the owner asked to queue a repeated caption or media file."),
    ...linkField,
    ...pinFields,
  };

  function mcpDraftedBy() {
    const client = String(auth?.client_name || server.server.getClientVersion?.()?.name || "AI app").slice(0, 120);
    return { source: "mcp", client };
  }

  add(
    "create_draft",
    `Create a draft for Facebook, Instagram${linkedin ? ", LinkedIn" : ""}${pinterest ? ", or Pinterest" : ""}${tiktok ? ", or TikTok" : ""}. YouTube is only available in the PostPath website. ${inWords(["Facebook", "Instagram", linkedin && "LinkedIn", pinterest && "Pinterest"])} are always Public.${tiktok ? " TikTok drafts need a video file; the owner chooses Direct Post or Draft Inbox, privacy, and interaction settings on Approve." : ""} Pass scheduled_at to propose a date and time for the owner to approve with the post. A repeated caption or media file is refused unless allow_duplicate is true. brand_hints and fix_hints, when present, are concrete fixes to make before the owner reviews. Retrying the same idempotency_key returns the existing draft.`,
    draftFields,
    HINTS.write,
    async (args) => {
      assertWordsFit(args, args.platform);
      return eng.createDraft({ ...draftInput(args), drafted_by: mcpDraftedBy() });
    },
    "drafts:write",
  );

  add(
    "update_draft",
    "Update a draft, including its proposed scheduled_at. Any edit removes a previous approval.",
    {
      post_id: z.string().min(8),
      title: z.string().max(100).optional(),
      description: z.string().max(5000).optional(),
      caption: z.string().max(captionMax).optional(),
      tags: z.array(z.string().max(40)).max(30).optional(),
      privacy_status: z.enum(["private", "unlisted", "public"]).optional(),
      made_with_ai: z.boolean().optional(),
      media_path: z.string().optional(),
      media_url: z.string().url().optional(),
      media_content_type: z.string().optional(),
      media: z.array(z.string().min(4).max(80)).max(10).optional(),
      scheduled_at: z.string().max(40).optional().describe("New proposed publish time as an ISO time with a UTC offset."),
      thumbnail_asset_id: z.string().max(80).optional(),
      thumbnail_url: z.string().url().optional(),
      cover_timestamp_ms: z.number().int().min(0).optional(),
      thumbnail_overlay_text: z.string().max(80).optional(),
      video_duration_ms: z.number().int().min(0).optional(),
      music_track: z.string().max(160).optional(),
      audio_fingerprint: z.string().max(160).optional(),
      allow_duplicate: z.boolean().optional(),
      ...linkField,
      ...pinFields,
    },
    HINTS.write,
    async (args) => {
      assertWordsFit(args, eng.store.getPost(args.post_id)?.platform);
      return eng.updateDraft(draftInput(args));
    },
  );

  add(
    "score_draft",
    "Score a draft and return concrete fix_hints before it reaches the owner. Pass post_id for a saved draft, or brand, platform, caption, and optional music_track. Does not create or publish.",
    {
      post_id: z.string().min(8).optional(),
      profile_id: z.string().min(2).max(64).optional(),
      platform: z.string().min(2).max(32).optional(),
      caption: z.string().max(captionMax).optional(),
      title: z.string().max(100).optional(),
      description: z.string().max(5000).optional(),
      music_track: z.string().max(160).optional(),
      audio_fingerprint: z.string().max(160).optional(),
      media: z.array(z.string().min(4).max(80)).max(10).optional(),
      media_url: z.string().url().optional(),
    },
    HINTS.read,
    async (args) => eng.scoreDraftPost(args),
    "posts:read",
  );

  add(
    "request_approval",
    "Return a signed approval_url for the owner. Assistants cannot approve.",
    { post_id: z.string().min(8) },
    HINTS.read,
    async (args) => eng.requestApproval(args),
    "posts:read",
  );

  add(
    "schedule_post",
    "Schedule a draft. Review mode still needs owner approval.",
    { post_id: z.string().min(8), scheduled_at: z.string(), confirm_private: z.boolean().optional(), allow_duplicate: z.boolean().optional(), allow_cadence_override: z.boolean().optional().describe("Keep the requested time even if it breaks this brand's daily cap or minimum gap.") },
    HINTS.write,
    async (args) => {
      const post = eng.store.getPost(args.post_id);
      if (!post) throw mcpError("not_found", "Post not found.", 404);
      eng.assertApprovedForAssistant(post);
      return eng.schedulePost(args);
    },
    PUBLISH_SCOPES,
  );

  add(
    "cancel_scheduled_post",
    "Cancel a scheduled post.",
    { post_id: z.string().min(8) },
    HINTS.destroy,
    async (args) => eng.cancelScheduledPost(args),
    PUBLISH_SCOPES,
  );

  add(
    "publish_post",
    "Publish now. Review drafts still need owner approval. Assistants cannot self-approve.",
    { post_id: z.string().min(8), force: z.boolean().optional(), allow_duplicate: z.boolean().optional(), allow_cadence_override: z.boolean().optional().describe("Publish even if this would break the brand's cadence.") },
    HINTS.publish,
    async (args) => {
      const post = eng.store.getPost(args.post_id);
      if (!post) throw mcpError("not_found", "Post not found.", 404);
      eng.assertApprovedForAssistant(post);
      return eng.publishPost(args);
    },
    PUBLISH_SCOPES,
  );

  add(
    "publish_due",
    "Publish scheduled posts that are due.",
    { profile_id: z.string().min(2).max(64).optional(), limit: z.number().int().min(1).max(20).optional() },
    HINTS.publish,
    async (args) => eng.publishDue(args),
    PUBLISH_SCOPES,
  );

  add(
    "list_posts",
    "List drafts and posts. Omit profile_id to list every brand.",
    {
      profile_id: z.string().min(2).max(64).optional(),
      status: z.enum(["draft", "scheduled", "publishing", "published", "handed_off", "failed", "on_hold", "delivery_uncertain", "rejected", "needs_revision"]).optional(),
    },
    HINTS.read,
    async (args) => eng.listPosts(args),
    "posts:read",
  );

  add(
    "get_ai_credits",
    "Show this workspace's hosted AI credits, reset date, recent usage, and which BYOK providers are configured. Keys are never returned. Free workspaces can still generate with BYOK or by drafting in the connected AI.",
    {},
    HINTS.read,
    async () => eng.getAiCredits(),
    "posts:read",
  );

  add(
    "generate_post_copy",
    "Draft a platform-tuned caption, title, and hashtags from Brand Memory. Uses the workspace BYOK key when one is saved (0 credits). Otherwise spends 1 hosted credit. Does not create or approve a post.",
    {
      profile_id: z.string().min(2).max(64).optional().describe("Brand id from status. Omit when the workspace has one brand."),
      platform: z.string().min(2).max(32).optional(),
      topic: z.string().min(1).max(400).optional(),
      goal: z.string().min(1).max(200).optional(),
      provider: z.enum(["openai", "anthropic", "xai", "google", "openrouter", "ollama"]).optional(),
    },
    HINTS.write,
    async (args) => eng.generatePostCopy(args),
    "drafts:write",
  );

  add(
    "generate_post_image",
    "Generate an image from Brand Memory and a prompt, then save it as a PostPath media asset that can attach to a draft. Uses BYOK when configured (0 credits). Otherwise spends 5 hosted credits. Does not publish.",
    {
      profile_id: z.string().min(2).max(64).optional(),
      prompt: z.string().min(3).max(800),
      aspect_ratio: z.enum(["1:1", "16:9", "9:16", "4:5"]).optional(),
      provider: z.enum(["openai", "xai", "google", "openrouter"]).optional(),
    },
    HINTS.write,
    async (args) => eng.generatePostImage(args),
    "drafts:write",
  );

  add(
    "get_cadence_status",
    "Show each brand's weekly posting cadence, gaps, and the next recommended peak slot. Optional brand_id limits the report to one brand.",
    { brand_id: z.string().min(2).max(64).optional().describe("Brand id from status. Omit to see every brand.") },
    HINTS.read,
    async (args) => eng.cadenceStatus({ brand_id: args.brand_id || "" }),
    "posts:read",
  );

  add(
    "get_weekly_goals",
    "Show this week's posting goals for each brand and connected platform: how many posts are already published or scheduled, and how many are still missing. Optional profile_id limits the report to one brand. Draft only what is still short.",
    { profile_id: z.string().min(2).max(64).optional().describe("Brand id from status. Omit to see every brand.") },
    HINTS.read,
    async (args) => eng.weeklyGoals({ profile_id: args.profile_id || "" }),
    "posts:read",
  );

  add(
    "get_brand_cadence",
    "Show each brand's daily post caps and minimum hours between posts. Defaults are already set. Optional profile_id limits the report to one brand.",
    { profile_id: z.string().min(2).max(64).optional().describe("Brand id from status. Omit to see every brand.") },
    HINTS.read,
    async (args) => eng.getBrandCadence({ profile_id: args.profile_id || "" }),
    "posts:read",
  );

  add(
    "update_brand_cadence",
    "Change one brand's posting cadence. Pass only the platforms you want to edit, each with max_per_day and min_gap_hours.",
    {
      profile_id: z.string().min(2).max(64),
      timezone: z.string().min(2).max(80).optional(),
      cadence: z
        .record(
          z.string(),
          z.object({
            max_per_day: z.number().int().min(1).max(24).optional(),
            min_gap_hours: z.number().int().min(1).max(72).optional(),
            weekdays_preferred: z.boolean().optional(),
          }),
        )
        .optional(),
    },
    HINTS.write,
    async (args) => eng.updateBrandCadence(args),
    "drafts:write",
  );

  add(
    "respace_queue",
    "Re-space one brand's scheduled queue so each platform follows its daily cap and minimum gap. Use this when status reports a queue_cadence_conflict.",
    { profile_id: z.string().min(2).max(64).describe("Brand id from status.") },
    HINTS.write,
    async (args) => eng.respaceQueue(args),
    "drafts:write",
  );

  add(
    "save_evergreen",
    "Save a post or draft into the Evergreen Vault so it can be recycled later with zero AI calls. Optional evergreen_hooks holds 2–3 alternate openings. Set evergreen to false to remove it from the vault.",
    {
      post_id: z.string().min(8).optional(),
      profile_id: z.string().min(2).max(64).optional(),
      platform: z.string().min(2).max(40).optional(),
      caption: z.string().max(5000).optional(),
      title: z.string().max(100).optional(),
      description: z.string().max(5000).optional(),
      evergreen_hooks: z.array(z.string().max(280)).max(3).optional(),
      evergreen_cooldown_days: z.number().int().min(1).max(365).optional(),
      evergreen: z.boolean().optional(),
    },
    HINTS.write,
    async (args) => eng.saveEvergreen({ ...args, mcp: true }),
    "drafts:write",
  );

  add(
    "list_evergreen",
    "List Evergreen Vault items for this workspace. Optional profile_id and platform narrow the list.",
    {
      profile_id: z.string().min(2).max(64).optional(),
      platform: z.string().min(2).max(40).optional(),
    },
    HINTS.read,
    async (args) => eng.listEvergreen({ ...args, mcp: true }),
    "posts:read",
  );

  add(
    "recycle_evergreen",
    "Recycle one Evergreen item into a Review draft, or omit evergreen_id to fill cadence gaps from the vault. Never double-recycles inside the cooldown. Auto-post happens only when that brand has Auto-post on and the quality score is 90 or higher.",
    {
      evergreen_id: z.string().min(8).optional(),
      brand_id: z.string().min(2).max(64).optional(),
      profile_id: z.string().min(2).max(64).optional(),
    },
    HINTS.write,
    async (args) => eng.recycleEvergreen({ ...args, mcp: true, allowSchedule: (auth?.role || "owner") === "owner" }),
    "drafts:write",
  );

  add(
    "refresh_metrics",
    "Read the latest views, likes, and comments for published Facebook and Instagram posts, and return each brand's best posts and averages. YouTube statistics stay in the PostPath workspace. Stats also refresh in the background, so call this only when the user asks for current numbers. It never publishes or changes a post. Compare posts within one network, not across networks.",
    { profile_id: z.string().min(2).max(64).optional().describe("Refresh one brand, using its id from status. Omit it for every brand.") },
    HINTS.refresh,
    async (args) => eng.refreshMetricsReport(args),
    "posts:read",
  );

  add(
    "list_autolists",
    "List auto-lists. Omit profile_id to list every brand. Facebook and Instagram stay Public.",
    { profile_id: z.string().min(2).max(64).optional() },
    HINTS.read,
    async (args) => eng.listAutolists(args),
    "posts:read",
  );

  add(
    "list_live_destinations",
    "List Live Studio RTMP destinations for a brand, excluding YouTube. YouTube Live is browser-only: a signed-in person must click Go Live. Stream keys are masked to the last four characters and never returned in full.",
    { brand_id: z.string().min(2).max(64).optional().describe("Brand id from status. Omit to list every non-YouTube destination in the workspace.") },
    HINTS.read,
    async (args) => {
      if (!liveStudioEnabled(env)) throw mcpError("live_studio_disabled", LIVE_STUDIO_COMING_SOON, 503);
      return { destinations: eng.liveStudio.listDestinationsForMcp({ brand_id: args.brand_id || undefined }) };
    },
    "posts:read",
  );

  add(
    "get_live_broadcast_status",
    "Show one Live Studio broadcast, including health and non-YouTube destinations. YouTube Live details stay in the signed-in browser studio. This tool cannot create, start, modify, or end a broadcast. Read-only.",
    { broadcast_id: z.string().min(8).describe("Broadcast id from Live Studio.") },
    HINTS.read,
    async (args) => {
      if (!liveStudioEnabled(env)) throw mcpError("live_studio_disabled", LIVE_STUDIO_COMING_SOON, 503);
      const broadcast = eng.liveStudio.getBroadcastForMcp(args.broadcast_id);
      if (!broadcast) throw mcpError("not_found", "That broadcast was not found.", 404);
      return { broadcast, health: eng.liveStudio.healthOfForMcp(args.broadcast_id) };
    },
    "posts:read",
  );

  add(
    "create_live_broadcast_clips",
    "Create Review drafts from an ended Live Studio broadcast for non-YouTube destinations. This tool never creates, schedules, or publishes a YouTube clip. Drafts wait in Approvals and never publish on their own.",
    { broadcast_id: z.string().min(8) },
    HINTS.write,
    async (args) => {
      if (!liveStudioEnabled(env)) throw mcpError("live_studio_disabled", LIVE_STUDIO_COMING_SOON, 503);
      return eng.liveStudio.queueClipsForMcp(args.broadcast_id);
    },
    "drafts:write",
  );

  add(
    "get_post_status",
    "Get one post by id, including approval_url.",
    { post_id: z.string().min(8) },
    HINTS.read,
    async (args) => eng.getPostStatus(args.post_id),
    "posts:read",
  );

  return { server, engine: eng };
}
