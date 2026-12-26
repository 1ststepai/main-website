# PostPath brand

PostPath has its **own product logo and system**. It does not replace the locked 1stStep.ai logo.

## Source of truth

| File | Use |
| --- | --- |
| `public/assets/postpath/postpath-mark.svg` | Primary mark. Use it everywhere from 24px up |
| `public/assets/postpath/postpath-favicon.svg` | Simplified mark for 16 to 24px (browser tabs) |
| `public/assets/postpath/postpath-favicon-32.png` | PNG favicon fallback |
| `public/assets/postpath/postpath-touch-180.png` | Apple touch icon |
| `public/assets/postpath/postpath-mark-on-dark.svg`, `postpath-mark-512.png` | App icon tile |
| `public/assets/postpath/postpath-lockup.svg` | Mark and wordmark with outlined text, for dark backgrounds |
| `public/assets/postpath/postpath-brand-board.png`, `postpath-hero-banner.png`, `postpath-mark-3d.png` | Earlier kit, kept for reference. The mark in these files is retired |

The SVG files are the masters. After editing one, run
`node tools/visual-renders/render-postpath-brand.mjs` to rebuild the PNG and ICO files and copy the mark into `packages/social-mcp`. A test fails if the two copies differ.

The marketing site at `/postpath/` copies the kit: Midnight canvas, Electric/Violet/Sunrise glass, Sora + Inter, neon rings + light trails, laptop Connected Accounts hero, capability icons, keyword pills, glowing social tiles, and tagline **Connect once. Any AI can post.**

## Mark

A folded ribbon **P** with a play arrow in the bowl. The gradient runs cyan `#22D3EE`, cobalt `#3B82F6`, violet `#8B5CF6`, then coral `#FB7185` to `#F97316`.

## Wordmark

- **Post** — cloud white (`#F8FAFC`)
- **Path** — cyan `#22D3EE` to violet `#8B5CF6` gradient
- Inter, weight 800, tracking `-0.03em`
- Marketing header and footer lockup — **PostPath** only. Evan approved removing the `by 1stStep.ai` byline from postpath.dev marketing pages.
- Signed-in workspace header, sign-in, compose/review, client pages, and footer — **PostPath** only. Email, MCP product-title, and launcher strings stay `PostPath by 1stStep.ai`.

## Tagline

`CONNECT ONCE. ANY AI CAN POST.` — with **ANY AI** in cyan.

## Palette

| Token | Hex | Role |
| --- | --- | --- |
| Midnight | `#0B1020` | Background |
| Charcoal | `#1F2937` | Panels |
| Electric Blue | `#3B82F6` | Primary action / tech |
| Violet | `#8B5CF6` | AI / creativity |
| Sunrise | `#FF6B6B` | Energy accent |
| Cloud | `#F8FAFC` | Text |

## Type

- Wordmark, workspace, body, and UI: **Inter**
- Marketing headlines: **Sora**

## Hierarchy with 1stStep

1. PostPath mark + wordmark = product identity on postpath.dev  
2. Footer keeps `Pancis Financial Consulting LLC d/b/a PostPath`  
3. Never redraw the locked 1stStep logo artwork (`public/assets/firststep-logo-transparent-cleaned.png`)
