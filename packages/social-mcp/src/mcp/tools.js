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
  write: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  connect: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  publish: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  destroy: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
};

function tool(handler, { auth, scope } = {}) {
  return async (args) => {
    try {
      if(auth?.scopes?.includes("jobs:work")&&scope!=="jobs:work")throw mcpError("insufficient_scope","Preparation connectors can only work assigned requests; no general workspace, account, approval or publish tools.",403);
      if (scope) assertTokenScope(auth, scope);
      return formatToolResult(await handler(args), {compact:auth?.scopes?.includes("jobs:work")});
    } catch (error) {
      return formatToolError(error);
    }
  };
}

export function createSocialMcpServer({ engine, env = process.env, auth } = {}) {
  if (!engine) loadOAuthEnvFile(paths(), env);
  const eng = engine || createEngine({ env });
  const jobsOnly = auth?.scopes?.includes("jobs:work");
  const server = new McpServer(
    { name: "postpath", version: "0.1.0" },
    { instructions: jobsOnly ? "Assigned preparation only. Use list_preparations compact=true to find an exact job/revision, claim_preparation compact=true once, then update_preparation once with review-only title/caption. Stop on context_complete=false, stale, cancelled or revoked access. No owner approval, accounts, scheduling, publishing, shell or files. Status polling needs no model. Never log claim_token." : postpathInstructionsForPinState(env) },
  );

  function add(name, description, schema, hints, handler, scope) {
    if (jobsOnly && scope !== "jobs:work") return;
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

  add("list_preparations", "Read assigned requests only. Prefer compact=true and exact job_id to omit repeated instructions/history. No other brands or approval.", {compact:z.boolean().optional(),job_id:z.string().optional(),offset:z.number().int().nonnegative().optional()}, HINTS.read,a=>eng.preparations.workerPacket(a,auth),"jobs:work");
  add("claim_preparation", "Claim one exact queued revision. Prefer compact=true for bounded deduplicated context; partial context blocks results. No automatic retry.", {job_id:z.string(),revision:z.number().int(),compact:z.boolean().optional()},HINTS.write,a=>eng.preparations.claim(a,auth),"jobs:work");
  add("update_preparation", "Heartbeat bounded progress or atomically save review-only drafts for the claimed assets. Never approve or publish.",{job_id:z.string(),revision:z.number().int(),claim_token:z.string(),state:z.enum(['running','blocked']).optional(),progress:z.string().max(300).optional(),drafts:z.array(z.object({title:z.string().max(100),caption:z.string().max(2200)})).max(2).optional()},HINTS.write,a=>eng.preparations.update(a,auth),"jobs:work");
  add("get_facebook_feed_preflight","Read local exact-brand Feed approval/grant eligibility; never provider authorization or delivery proof.",{profile_id:z.string(),post_id:z.string()},HINTS.read,a=>eng.getFacebookFeedPreflight(a),'posts:read');
  add("create_facebook_feed_draft","Prepare public Page Feed text/link for exact owner review; no dispatch. Requires separately verified worker grant before publishing.",{profile_id:z.string(),idempotency_key:z.string().min(8).max(100),expected_page_id:z.string().regex(/^\d+$/),caption:z.string().min(1).max(2200),link_url:z.string().optional()},HINTS.write,a=>eng.createDraft({...a,platform:'facebook',operation:'facebook_feed',privacy_status:'public'}),'drafts:write');
  add("get_review_inbox", "List the same human Needs Review inbox with blockers and exact targets. Human approval only at /owner; AI cannot approve or confirm.", {}, HINTS.read,()=>eng.getReviewInbox(),"posts:read");
  add("get_review_queue", "Read one brand shared review queue, exact revision/approval and safe clip metadata without local paths. Worker response is time-limited evidence, not always-on or verified publication.", {profile_id:z.string().min(2).max(64)}, HINTS.read,args=>eng.getReviewQueue(args),"posts:read");
  add("list_source_clips", "List checksum-bound local clip IDs for one brand/source. No file paths accepted; unavailable media is not ready.", {profile_id:z.string().min(2).max(64),source_id:z.string().optional()}, HINTS.read, args=>eng.listSourceClips(args), "posts:read");
  add("attach_source_clip", "Attach or replace one registered local clip on a brand-scoped YouTube review draft by exact asset ID/checksum; invalidates approval. No dispatch, paths or URLs.", {profile_id:z.string().min(2).max(64),post_id:z.string(),asset_id:z.string(),sha256:z.string().regex(/^[a-f0-9]{64}$/)}, HINTS.write, args=>eng.attachSourceClip(args), "drafts:write");
  add("import_source", "Import explicitly supplied transcript/notes text into one existing brand. No file paths, directory scanning or execution. Deterministic excerpts only; creates review-only drafts in the shared owner queue, never approves or dispatches. Email remains export-only.", {
    profile_id: z.string().min(2).max(64), name: z.string().max(120), text: z.string().max(24000), channels: z.array(z.enum(["x", "linkedin", "youtube"])).min(1).max(3),
    recording: z.object({name:z.string().max(125),sha256:z.string().regex(/^[a-f0-9]{64}$/),bytes:z.number().int().positive(),last_modified:z.string(),duration_seconds:z.number().positive()}).strict().optional(),
    cues: z.array(z.object({start_seconds:z.number().nonnegative(),end_seconds:z.number().positive(),label:z.string().max(120)}).strict()).max(20).optional()
  }, HINTS.write, args => eng.importSource(args), "drafts:write");
  add("list_sources", "Read immutable source provenance and email export for one brand; same store as owner UI.", { profile_id: z.string().min(2).max(64) }, HINTS.read, args => eng.listSources(args), "posts:read");

  add("status", "Show PostPath home path, profiles, connections, public MCP URL, OAuth redirect URI, and pin_required.", {}, HINTS.read, async () => eng.publicStatus(), "posts:read");

  add(
    "get_posting_permissions",
    "Show pin_required, owner hint, and each brand trust mode. Auto-post brands can be published with a standard drafts:write token. Never claims an owner PIN is required when pin_required is false.",
    { profile_id: z.string().min(2).max(64).optional() },
    HINTS.read,
    async (args) => eng.getPostingPermissions(args.profile_id),
    "posts:read",
  );

  add(
    "upsert_profile",
    "Create or update a brand/user profile. Any AI can use multiple profiles on one machine.",
    {
      id: z.string().min(2).max(64).describe("Stable profile id, e.g. swingtradepros or acme"),
      name: z.string().min(1).max(120).optional().describe("Display name"),
    },
    HINTS.write,
    async (args) => eng.upsertProfile(args),
    "accounts:write",
  );

  add(
    "list_accounts",
    "List profiles and connected social accounts. Optionally filter by profile_id.",
    { profile_id: z.string().min(2).max(64).optional() },
    HINTS.read,
    async (args) => eng.listAccounts(args.profile_id),
    "accounts:read",
  );

  add(
    "connect_socials",
    "Return a clickable connect_url for one-click multi-brand social onboarding. The owner signs in on that page and maps discovered Meta Pages, Instagram accounts, or YouTube channels to brands.",
    {
      profile_id: z.string().min(2).max(64).optional(),
      network: z.enum(["facebook", "meta", "youtube"]).optional(),
    },
    HINTS.connect,
    async (args) => eng.connectSocials(args),
    "accounts:write",
  );

  add(
    "connect_accounts",
    "Start the OAuth connect chain. Always returns authorize_url. browser_opened is true only when a browser actually launched.",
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
    "Connect Bluesky with a handle and app password (not browser OAuth).",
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
    "stage_media",
    "Save a local base64 file into the PostPath media folder. Maximum 8 MB. Prefer create_upload_url or import_media for larger files.",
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
    "Create a short-lived upload URL for a media file. PUT the bytes to upload_url. Returns asset_id.",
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
    "Import media from a public https URL or an existing PostPath asset id.",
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
    media: z.array(z.string().min(4).max(80)).max(10).optional().describe("Ordered asset ids for a carousel."),
  };

  add(
    "create_draft",
    "Create a draft. Returns approval_url bound to the draft content hash. Attach media_path, media_url, or media asset ids.",
    draftFields,
    HINTS.write,
    async (args) => eng.createDraft(args),
    "drafts:write",
  );

  add(
    "update_draft",
    "Update copy or media on a draft. Any edit voids a previous approval.",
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
    "Return a signed, short-lived approval_url for the owner. Assistants cannot approve.",
    { post_id: z.string().min(8) },
    HINTS.read,
    async (args) => eng.requestApproval(args),
    "posts:read",
  );

  add(
    "schedule_post",
    "Schedule a draft. Auto-post brands can be scheduled with a standard drafts:write token. Review mode still needs owner approval via approval_url.",
    { post_id: z.string().min(8), scheduled_at: z.string() },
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
    "Cancel a scheduled post: sets status back to draft and clears scheduled_at.",
    { post_id: z.string().min(8) },
    HINTS.destroy,
    async (args) => eng.cancelScheduledPost(args),
    PUBLISH_SCOPES,
  );

  add(
    "publish_post",
    "Publish now. Auto-post brands can be published with a standard drafts:write token after the owner turns Auto-post on. Review drafts still need owner approval. Assistants cannot self-approve. Destructive and open-world.",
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
    "Publish scheduled posts whose scheduled_at is due. Auto-post brands do not need a separate queue:approve grant. Review posts still need a valid owner approval.",
    { profile_id: z.string().min(2).max(64).optional(), limit: z.number().int().min(1).max(20).optional() },
    HINTS.publish,
    async (args) => eng.publishDue(args),
    PUBLISH_SCOPES,
  );

  add(
    "list_posts",
    "List local drafts and posts.",
    {
      profile_id: z.string().min(2).max(64).optional(),
      status: z.enum(["draft", "scheduled", "publishing", "published", "handed_off", "failed"]).optional(),
    },
    HINTS.read,
    async (args) => eng.listPosts(args),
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
