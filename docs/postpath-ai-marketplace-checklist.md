# PostPath AI marketplace checklist

Ready-to-submit metadata for directories. This file is an internal checklist. The public PostPath site does not claim that any marketplace has featured or approved PostPath.

## Shared listing copy

- Name: PostPath
- Publisher: 1stStep.ai
- Website: https://postpath.1ststep.ai/
- Short description: MCP social publishing with owner-only approvals and official APIs.
- Long description: PostPath is an MCP server for social publishing. Connect a compatible AI client, sign in with OAuth 2.1, link brands, draft posts, and publish through official APIs only after the owner approves. Default mode is review. Assistants cannot self-approve.
- MCP URL: https://postpath-mcp.1ststep.ai/mcp
- Transport: Streamable HTTP
- Auth: OAuth 2.1, dynamic client registration, PKCE S256
- Docs: https://www.1ststep.ai/postpath/llms.txt
- Server card: https://www.1ststep.ai/.well-known/mcp/server-card.json
- Registry manifest: https://www.1ststep.ai/postpath/server.json
- Contact: evan@1ststep.ai
- Keywords: PostPath, MCP, social publishing, owner approval, official APIs, OAuth 2.1, Instagram, Facebook, YouTube, Cursor, Claude, ChatGPT, Grok
- Do not claim: user counts, rankings, official partner status, live inbox automation, or live MCP analytics

## Official MCP Registry

- Registry: https://registry.modelcontextprotocol.io
- Manifest: https://www.1ststep.ai/postpath/server.json
- Schema: https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json
- Suggested name: `ai.1ststep/postpath`
- Remote: `streamable-http` at `https://postpath-mcp.1ststep.ai/mcp`
- Before submit: confirm namespace ownership for `1ststep.ai` and that the remote URL still requires OAuth

## Cursor Marketplace / Plugins

- Product URL: https://postpath.1ststep.ai/
- Install hint: add remote MCP server `https://postpath-mcp.1ststep.ai/mcp`
- Local alternative: run the PostPath package and add the `postpath` stdio server
- Status to record after submit: not submitted from this checklist

## Claude Connectors

- Connector name: PostPath
- Remote MCP URL: https://postpath-mcp.1ststep.ai/mcp
- Auth note: OAuth 2.1 with PKCE; owner approval stays outside the assistant
- Docs URL: https://www.1ststep.ai/postpath/llms.txt

## ChatGPT MCP / Apps

- App or connector name: PostPath
- MCP URL: https://postpath-mcp.1ststep.ai/mcp
- Discovery files: `/postpath/llms.txt`, `/.well-known/mcp/server-card.json`
- Do not describe ChatGPT as an official PostPath partner

## Smithery

- Listing name: PostPath
- Homepage: https://postpath.1ststep.ai/
- Remote URL: https://postpath-mcp.1ststep.ai/mcp
- Manifest: https://www.1ststep.ai/postpath/server.json

## Glama

- Listing name: PostPath
- Homepage: https://postpath.1ststep.ai/
- MCP endpoint: https://postpath-mcp.1ststep.ai/mcp
- Server card: https://www.1ststep.ai/.well-known/mcp/server-card.json

## After any submission

Record the directory, date, submitted URL, and review status in the architecture decision log. Do not add a “featured on” badge to the public site unless the listing is live and Evan approves the claim.
