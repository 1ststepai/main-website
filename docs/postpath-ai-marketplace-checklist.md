# PostPath AI marketplace checklist

Ready-to-submit metadata for directories. This file is an internal checklist. The public PostPath site does not claim that any marketplace has featured or approved PostPath.

## Shared listing copy

- Name: PostPath
- Publisher: 1stStep.ai
- Website: https://postpath.dev/
- Also: https://postpath.1ststep.ai/
- Short description: MCP social publishing with owner-only approvals and official APIs.
- Long description: PostPath is an MCP server for social publishing. Connect a compatible AI client, sign in with OAuth 2.1, link brands, draft posts, and publish through official APIs. Default mode is Review, so the owner approves before publish. The owner can turn on per-brand Auto-post. Assistants cannot self-approve or raise trust mode.
- MCP URL: https://mcp.postpath.dev/mcp
- Transport: Streamable HTTP
- Auth: OAuth 2.1, dynamic client registration, PKCE S256
- Docs: https://postpath.dev/llms.txt
- Privacy Policy: https://postpath.dev/privacy
- Terms of Service: https://postpath.dev/terms
- Server card: https://postpath.dev/.well-known/mcp/server-card.json
- Registry manifest: https://postpath.dev/server.json
- Default MCP surface: 14 tools, including upsert_profile and upload_media. Advanced tools stay behind POSTPATH_MCP_TOOLS=full.
- Contact: evan@1ststep.ai
- Keywords: PostPath, MCP, social publishing, owner approval, official APIs, OAuth 2.1, Instagram, Facebook, YouTube, Cursor, Claude, ChatGPT, Grok
- Do not claim: user counts, rankings, official partner status, live inbox automation, or MCP analytics before `refresh_metrics` is deployed

## Official MCP Registry

- Registry: https://registry.modelcontextprotocol.io
- Manifest: https://postpath.dev/server.json
- Schema: https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json
- Suggested name: `ai.1ststep/postpath`
- Remote: `streamable-http` at `https://mcp.postpath.dev/mcp`
- Before submit: confirm namespace ownership for `1ststep.ai` and that the remote URL still requires OAuth

## Cursor Marketplace / Plugins

- Product URL: https://postpath.dev/
- Install hint: add remote MCP server `https://mcp.postpath.dev/mcp`
- Local alternative: run the PostPath package and add the `postpath` stdio server
- Status to record after submit: not submitted from this checklist

## Claude Connectors

- Connector name: PostPath
- Remote MCP URL: https://mcp.postpath.dev/mcp
- Auth note: OAuth 2.1 with PKCE; owner approval stays outside the assistant
- Docs URL: https://postpath.dev/llms.txt

## ChatGPT MCP / Apps

- App or connector name: PostPath
- MCP URL: https://mcp.postpath.dev/mcp
- Discovery files: `/postpath/llms.txt`, `/.well-known/mcp/server-card.json`
- Do not describe ChatGPT as an official PostPath partner

## Smithery

- Listing name: PostPath
- Homepage: https://postpath.dev/
- Remote URL: https://mcp.postpath.dev/mcp
- Manifest: https://postpath.dev/server.json

## Glama

- Listing name: PostPath
- Homepage: https://postpath.dev/
- MCP endpoint: https://mcp.postpath.dev/mcp
- Server card: https://postpath.dev/.well-known/mcp/server-card.json

## After any submission

Record the directory, date, submitted URL, and review status in the architecture decision log. Do not add a “featured on” badge to the public site unless the listing is live and Evan approves the claim.
