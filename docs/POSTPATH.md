# PostPath marketing site

- **Product URL:** https://postpath.dev/
- **Also:** https://postpath.1ststep.ai/
- **Also:** https://www.1ststep.ai/postpath/
- **Source:** `postpath/index.html`
- **About:** `postpath/about/index.html` (`/about` on `postpath.dev`, `/postpath/about/` on `1ststep.ai/postpath/`)
- **Pricing:** `postpath/pricing/index.html` (`/pricing` on `postpath.dev`, `/postpath/pricing/` on `1ststep.ai/postpath/`)
- **Help:** `postpath/help/index.html` (`/help` on `postpath.dev`, `/postpath/help/` on `1ststep.ai/postpath/`). Articles live in `postpath/help-articles.json`.
- **Developer specs:** `postpath/developers/index.html` (`/developers` on `postpath.dev`, `/postpath/developers/` on `1ststep.ai/postpath/`)
- **Canonical links:** PostPath HTML uses the clean `postpath.dev` paths. Nested `/postpath/.../` URLs remain valid on `1ststep.ai` and 308 to the clean path on PostPath hosts.
- **Brand board:** `public/assets/postpath/postpath-brand-board.png` (visual source of truth)

## Domain

Target: **https://postpath.1ststep.ai/** on Vercel project `main-website-repo` (team `1ststep`).

Host rewrites in `vercel.json` (this PR / after merge) map `postpath.1ststep.ai` → `/postpath/*`. Also available at `https://www.1ststep.ai/postpath/`.

### Setup checklist

1. **Merge** the PostPath PR into `main` so production has `/postpath/` + host rewrites.
2. **Vercel → Project → Domains:** add `postpath.1ststep.ai` (no redirect).
3. **Cloudflare DNS** for `1ststep.ai` (nameservers are Cloudflare — not Vercel DNS):

| Type | Name | Target | Proxy |
| --- | --- | --- | --- |
| CNAME | `postpath` | `0366bb615042ced3.vercel-dns-016.com` | DNS only (or Proxied if you already proxy `www` the same way) |

Use the same CNAME target as `www.1ststep.ai` (currently `0366bb615042ced3.vercel-dns-016.com`). If Vercel shows a different recommended value after the domain is added, use that.

4. Wait for TLS / DNS, then verify:
   - `https://postpath.1ststep.ai/` loads the PostPath marketing page
   - `https://www.1ststep.ai/postpath/` still works

## Conversion

Every call to action opens the hosted workspace at `https://mcp.postpath.dev/workspace`, where people sign up and pay. The old early access form and its `/api/postpath-waitlist` endpoint are gone. Signups it collected stay where they were stored: Vercel KV / Upstash Redis under `postpath:waitlist:`, or the `waitlist_leads` table in Supabase.

## Related

- Local product: `packages/social-mcp` (desk + MCP)
- Decision log: PostPath marketing site entry
