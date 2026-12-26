# PostPath Stripe checkout readiness

Status: self-serve Checkout and Billing Portal are wired. Live charges stay off until `POSTPATH_STRIPE_LIVE=true`.

This package drafts Checkout payloads by default. When `POSTPATH_STRIPE_LIVE=true` and `STRIPE_SECRET_KEY` plus the matching `STRIPE_PRICE_*` values are set, `/billing/checkout` creates a Stripe Checkout Session and `/billing/portal` creates a Billing Portal Session. Do not enable live charges in this change set.

## Tiers

Locked public prices stay `$0` / `$29` / `$89` / `$199`. Brand Command Center is included on the `$89` and `$199` plans and is an optional `+$29/mo` add-on on the `$29` plan. Launch-audit names (Starter / Growth / Agency) map onto those same prices. The Done-For-You Founding Spot is a `$250` one-time payment.

| Plan | Price | Brand limit | Price ID env |
| --- | --- | --- | --- |
| Free | $0/mo | 1 | none |
| Starter / Pro | $29/mo | 3 | `STRIPE_PRICE_STARTER` |
| Brand Command Center add-on | +$29/mo | unchanged | `STRIPE_PRICE_BRAND_COMMAND_CENTER` |
| Growth | $89/mo | 15 | `STRIPE_PRICE_GROWTH` |
| Agency / Scale | $199/mo | 50 | `STRIPE_PRICE_AGENCY` |
| Founding Spot | $250 one-time | unchanged | `STRIPE_PRICE_FOUNDING` |

Set `POSTPATH_TIER` / `POSTPATH_PLAN` to the active plan. Brand-count enforcement runs when `POSTPATH_LICENSE_ENFORCE=true` or `POSTPATH_STRIPE_LIVE=true`.

## Required env (when checkout is approved)

```text
STRIPE_SECRET_KEY=
STRIPE_WEBHOOK_SECRET=
STRIPE_PRICE_STARTER=
STRIPE_PRICE_GROWTH=
STRIPE_PRICE_AGENCY=
STRIPE_PRICE_BRAND_COMMAND_CENTER=
STRIPE_PRICE_FOUNDING=
POSTPATH_STRIPE_CREDIT_PACK_PRICE_ID=
POSTPATH_TIER=free
POSTPATH_STRIPE_LIVE=false
```

## Hooks

- `getBillingState(env)` — current tier, brand limit, Price IDs
- `assertBrandLimit(profileCount, env)` — blocks extra brands when enforcement is on
- `createCheckoutSessionDraft(...)` — returns a dry-run Checkout payload
- `createCheckoutSession(...)` — dry-run unless `POSTPATH_STRIPE_LIVE=true`, then POSTs `https://api.stripe.com/v1/checkout/sessions`
- `createPortalSession(...)` — dry-run unless live, then POSTs `https://api.stripe.com/v1/billing_portal/sessions`
- `verifyStripeWebhookSignature(...)` — HMAC check for every `v1=` value in `Stripe-Signature`
- `applyStripeEvent(...)` — maps `checkout.session.completed`, `customer.subscription.updated`, and `customer.subscription.deleted` onto tenant billing state
- `checkoutReadiness(env)` — lists missing Price ID env vars

## Subscription rules

- **Retries:** an event id is remembered only after the workspace update (and any add-on cancel) succeeded, so a failed webhook runs again when Stripe resends it.
- **Which subscription counts:** `subscription_id` is the one paying for the plan and `bcc_subscription_id` is the add-on. A replaced id moves to `superseded_subscription_ids`, and later events for it are ignored. Workspaces that paid before this field existed get it on their next paid event.
- **Ended:** `unpaid`, `paused`, `canceled`, and `incomplete_expired` move the workspace to Free. A separately paid add-on is kept.
- **Past due:** `past_due_grace_ends_at` is 7 days after the first failure. After that, hosted publishing pauses, due posts go on hold, and every workspace tab shows **Update payment**. Held posts wait for the owner to publish or reschedule them, so nothing goes out late by surprise.
- **Add-on:** a workspace that already has Command Center is sent to the Billing Portal instead of a second checkout. Moving to Growth or Agency cancels a separate add-on subscription and credits its unused time to the customer's Stripe balance.
- **Portal setup:** the public terms say a canceled plan runs to the end of the paid month. Keep the Billing Portal set to cancel at the end of the billing period.

## Trial and upgrade path

New hosted tenants start on a 30-day Starter trial (`plan=trial`, 3 brands, no card). After expiry they become Free unless a webhook marks `trial_conversion_status=converted`.

Public CTAs land on `https://mcp.postpath.dev/workspace` or `/workspace?plan=<tier>`. After Google or email sign-in, paid plans continue to `/billing/checkout?tier=...`.

Endpoints:

- `GET/POST /billing/checkout` — dry-run JSON unless live; live browser requests 303 to `session.url`, JSON clients get `{ url }`
- `GET/POST /billing/portal` — same dry-run / live redirect behavior
- `POST /billing/webhook` — handles `checkout.session.completed`, `customer.subscription.created/updated/deleted`, `invoice.payment_failed`. A paid Checkout Session with `metadata.postpath_credit_pack=1` grants bonus AI credits and does not change the plan.
- `POST /api/ai/credits/topup` — creates a `$15 / 250` credit-pack Checkout Session when `POSTPATH_STRIPE_CREDIT_PACK_PRICE_ID` is set.

Checkout Sessions stamp `client_reference_id` and `metadata.tenant_id` so the webhook can activate the tenant.

## Plan and add-on come from Price IDs

`applyStripeEvent` reads `plan` and `bcc_enabled` from the subscription's item Price IDs. Checkout metadata is only a fallback for events without a known Price ID, so every `STRIPE_PRICE_*` value must match the live Prices.

- Starter with the add-on Price keeps `plan=pro` and sets `bcc_enabled=true`. Removing the add-on item sets it back to `false`.
- The add-on bought later is its own Stripe subscription (`bcc_subscription_id`). Canceling it, or a failed payment on it, turns off the add-on and leaves the plan alone.
- Command Center access is decided only by `canUseCommandCenter(policy, tenantId)`.

Stripe's Billing Portal can cancel a subscription with multiple products but cannot update it ([limitations](https://docs.stripe.com/customer-management.md)). A customer who bought Starter and the add-on together therefore cannot drop only the add-on, or switch plans, in the portal. Change those subscriptions in the Stripe Dashboard. The webhook then applies the result.

## Do not do yet

- Do not enable `POSTPATH_STRIPE_LIVE` without Evan's approval
- Do not treat waitlist signup as a paid subscription
