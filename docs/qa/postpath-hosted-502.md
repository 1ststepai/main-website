# Hosted PostPath 502: read-only diagnosis

Date: 2026-12-21. Existing owner-pilot workstream #111; no production mutation authorized or performed.

## Confirmed immediate cause

1. Cloudflare ingress metadata in `C:/postpath-mcp/cloudflared/config.yml` maps `postpath-mcp.1ststep.ai` to `http://127.0.0.1:47830`. Only hostname/service routing fields were inspected; tunnel credential files and secrets were not opened or exported.
2. A direct loopback request to `http://127.0.0.1:47830/api/status` is actively refused. No matching listening socket was observed in the permitted listener query.
3. `C:/postpath-mcp/logs/cloudflared.log` records origin-dial refusals for 127.0.0.1:47830, including the `/api/status` request at 2026-12-21T19:01:54Z. Two cloudflared processes were visible, but the origin was unavailable. No unrelated process command lines or secrets were inspected.
4. The public `/api/status` request returns HTTP 502. This agrees with the tunnel-to-origin refusal and occurs before a PostPath/OAuth response. Do not diagnose it as an invalid social token, an account permission failure or proof that any brand is connected.

## Not established

The permitted startup-error signature search did not establish a crash reason, and no PostPath-named scheduled task was returned by the available read-only query. Those observations do not prove why the service stopped or how it was intended to be supervised. Existing Node processes were not attributed to projects by reading potentially sensitive command lines. No tunnel credential, vault, owner PIN, cookie or social token was read. No Vercel configuration change is indicated by this local-tunnel evidence.

## Exact approval boundary

The immediate blocker is restoring an approved origin listener on 127.0.0.1:47830, then verifying local and hosted health before any owner OAuth/account review. Starting/restarting that existing service or changing supervision/environment is a production action and remains pending separate authorization. Nothing was restarted, stopped, deployed, merged or reconfigured by this diagnosis. The original checkout remains preserved; its branch has not been replaced by the draft.

After a separately approved recovery, read only safe account metadata and obtain exact owner confirmation before the private YouTube acceptance test in `postpath-owner-pilot.md`. No real publish is authorized here.
