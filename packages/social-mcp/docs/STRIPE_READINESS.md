# PostPath Stripe checkout readiness

Status: scaffolded, **not submitted**. Live charges stay off.

This package does not create Stripe Checkout Sessions or accept webhooks in production until Evan approves Price IDs and sets `POSTPATH_STRIPE_LIVE=true`. `src/billing.js` only drafts payloads, verifies webhook signatures, and enforces brand-count hooks.

## Tiers

The launch request asked for this catalog. Public marketing copy currently uses Free / Pro / Agency / Scale; aliases in `POSTPATH_TIERS` map those names onto the same brand limits.

| Plan | Price | Brand limit | Seats | Price ID env |
| --- | --- | --- | --- | --- |
| Free | $0/mo | 1 | 1 | none |
| Starter (marketing: Pro) | $29/mo | 3 | 2 | `STRIPE_PRICE_STARTER` |
| Brand Command Center add-on | +$29/mo | unchanged | unchanged | `STRIPE_PRICE_BRAND_COMMAND_CENTER` |
| Growth (marketing: Agency) | $89/mo | 15 | 10 | `STRIPE_PRICE_GROWTH` |
| Agency (marketing: Scale) | $199/mo | 50 | unlimited | `STRIPE_PRICE_AGENCY` |

Set `POSTPATH_TIER` / `POSTPATH_PLAN` to the active plan. Brand-count enforcement runs when `POSTPATH_LICENSE_ENFORCE=true` or `POSTPATH_STRIPE_LIVE=true`.

## Required env (when checkout is approved)

```text
STRIPE_SECRET_KEY=
STRIPE_WEBHOOK_SECRET=
STRIPE_PRICE_STARTER=
STRIPE_PRICE_GROWTH=
STRIPE_PRICE_AGENCY=
STRIPE_PRICE_BRAND_COMMAND_CENTER=
POSTPATH_TIER=free
POSTPATH_STRIPE_LIVE=false
```

## Hooks

- `getBillingState(env)` — current tier, brand limit, Price IDs
- `assertBrandLimit(profileCount, env)` — blocks extra brands when enforcement is on
- `createCheckoutSessionDraft(...)` — returns a dry-run Checkout payload; refuses live submit
- `verifyStripeWebhookSignature(...)` — HMAC check for `Stripe-Signature`
- `applyStripeEvent(...)` — maps `checkout.session.completed`, `customer.subscription.updated`, and `customer.subscription.deleted` onto tenant billing state
- `checkoutReadiness(env)` — lists missing Price ID env vars

## Do not do yet

- Do not submit Checkout Sessions
- Do not enable `POSTPATH_STRIPE_LIVE`
- Do not treat waitlist signup as a paid subscription
