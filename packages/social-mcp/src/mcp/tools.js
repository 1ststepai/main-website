import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { createEngine } from "../engine.js";
import { formatToolError, formatToolResult, mcpError } from "../errors.js";
import { paths, PLATFORMS } from "../home.js";
import { loadOAuthEnvFile } from "../envFile.js";
import { postpathInstructionsForPinState } from "./instructions.js";
import { PUBLISH_SCOPES, assertTokenScope } from "./scopes.js";

const HINTS = {
  read: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  write: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  connect: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  publish: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  destroy: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
};

export const DEFAULT_MCP_TOOLS = [
  "status",
  "upsert_profile",
  "list_accounts",
  "connect_socials",
  "upload_media",
  "create_draft",
  "update_draft",
  "request_approval",
  "schedule_post",
  "publish_post",
  "list_posts",
  "get_posting_permissions",
];

function tool(handler, { auth, scope } = {}) {
  return async (args) => {
    try {
      if (scope) assertTokenScope(auth, scope);
      return formatToolResult(await handler(args));
    } catch (error) {
      return formatToolError(error);
    }
  };
}

export function mcpToolMode(env = process.env) {
  return String(env.POSTPATH_MCP_TOOLS || "").trim().toLowerCase() === "full" ? "full" : "default";
}

export function createSocialMcpServer({ engine, env = process.env, auth } = {}) {
  if (!engine) loadOAuthEnvFile(paths(), env);
  const eng = engine || createEngine({ env });
  const mode = mcpToolMode(env);
  const server = new McpServer(
    { name: "postpath", version: "0.1.0" },
    { instructions: postpathInstructionsForPinState(env) },
  );

  function add(name, description, schema, hints, handler, scope) {
    if (mode !== "full" && !DEFAULT_MCP_TOOLS.includes(name)) return;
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
      tool(handler, { auth, scope }),
    );
  }

  add("status", "Show brands, connections, live post activity, alerts, and the PostPath address.", {}, HINTS.read, async () => eng.publicStatus(), "posts:read");

  add(
    "get_posting_permissions",
    "Show pin_required, owner hint, and each brand trust mode.",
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
    async (args) => eng.upsertProfile(args),
    "drafts:write",
  );

  add(
    "list_accounts",
    "List brands and connected accounts. If a login expired, status is needs_reconnect and reconnect_url is a clickable sign-in link. Omit profile_id to list every brand.",
    { profile_id: z.string().min(2).max(64).optional() },
    HINTS.read,
    async (args) => eng.listAccounts(args.profile_id),
    "accounts:read",
  );

  add(
    "check_account_health",
    "Check Meta and YouTube logins. Expired logins become needs_reconnect.",
    { profile_id: z.string().min(2).max(64).optional() },
    HINTS.read,
    async (args) => eng.checkAccountHealth(args),
    "accounts:read",
  );

  add(
    "connect_socials",
    "Return a clickable connect_url. The owner signs in once and maps every discovered account.",
    {
      profile_id: z.string().min(2).max(64).optional(),
      network: z.enum(["meta", "youtube"]).optional(),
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
        .array(z.enum(["youtube", "meta", "tiktok", "instagram", "facebook", "linkedin", "x", "threads", "pinterest", "google_business", "reddit", "snapchat"]))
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

  const draftFields = {
    profile_id: z.string().min(2).max(64),
    platform: z.enum(PLATFORMS),
    title: z.string().max(100).optional(),
    description: z.string().max(5000).optional(),
    caption: z.string().max(2200).optional(),
    tags: z.array(z.string().max(40)).max(30).optional(),
    privacy_status: z.enum(["private", "unlisted", "public"]).optional(),
    media_path: z.string().optional(),
    media_url: z.string().url().optional(),
    media_content_type: z.string().optional(),
    media: z.array(z.string().min(4).max(80)).max(10).optional(),
    idempotency_key: z.string().min(4).max(120).optional(),
  };

  add(
    "create_draft",
    "Create a draft. Facebook and Instagram are always Public. Retrying the same brand and content returns the existing draft.",
    draftFields,
    HINTS.write,
    async (args) => eng.createDraft(args),
    "drafts:write",
  );

  add(
    "update_draft",
    "Update a draft. Any edit removes a previous approval.",
    {
      post_id: z.string().min(8),
      title: z.string().max(100).optional(),
      description: z.string().max(5000).optional(),
      caption: z.string().max(2200).optional(),
      tags: z.array(z.string().max(40)).max(30).optional(),
      privacy_status: z.enum(["private", "unlisted", "public"]).optional(),
      media_path: z.string().optional(),
      media_url: z.string().url().optional(),
      media_content_type: z.string().optional(),
      media: z.array(z.string().min(4).max(80)).max(10).optional(),
    },
    HINTS.write,
    async (args) => eng.updateDraft(args),
    "drafts:write",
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
    { post_id: z.string().min(8), scheduled_at: z.string(), confirm_private: z.boolean().optional() },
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
    { post_id: z.string().min(8), force: z.boolean().optional() },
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
      status: z.enum(["draft", "scheduled", "publishing", "published", "handed_off", "failed", "on_hold", "delivery_uncertain"]).optional(),
    },
    HINTS.read,
    async (args) => eng.listPosts(args),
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
    "get_post_status",
    "Get one post by id, including approval_url.",
    { post_id: z.string().min(8) },
    HINTS.read,
    async (args) => eng.getPostStatus(args.post_id),
    "posts:read",
  );

  return { server, engine: eng };
}
