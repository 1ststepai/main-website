/**
 * Founding Spots are a fixed number of one-time sales. A spot is held while its payment page is open, so two people
 * can never pay for the last one.
 */
import { planFromStripeTier } from "./billing.js";

export const FOUNDING_SPOTS = 10;

/** Stripe refuses a payment page that closes in under 30 minutes. */
const PAGE_OPEN_MS = 31 * 60 * 1000;
/** Time for Stripe to report a payment made just before the page closed. */
const REPORT_GRACE_MS = 5 * 60 * 1000;
/** A bank payment can take days to clear after the page says it is done. */
const CLEARING_MS = 14 * 24 * 60 * 60 * 1000;

export function isFoundingCheckout(event) {
  const session = event?.data?.object || {};
  return String(event?.type || "").startsWith("checkout.session.") && planFromStripeTier(session.metadata?.postpath_tier).founding === true;
}

export function createFoundingSpots({ tenants, now = () => Date.now() }) {
  const opening = new Map();

  function book(registry) {
    registry.founding ||= { sales: {}, holds: {} };
    const { holds } = registry.founding;
    for (const [tenantId, hold] of Object.entries(holds)) if (hold.until <= now()) delete holds[tenantId];
    return registry.founding;
  }

  /** Includes spots sold before sales were recorded here, which only left a mark on the workspace. */
  function sold(registry, buyerId = "") {
    const { sales } = book(registry);
    const recorded = new Set([buyerId, ...Object.values(sales).map((sale) => sale.tenant_id)]);
    const earlier = Object.values(registry.tenants).filter((tenant) => tenant.founding_spot && !recorded.has(tenant.id));
    return Object.keys(sales).length + earlier.length;
  }

  function hold(tenantId) {
    return tenants.withRegistry((registry) => {
      if (registry.tenants[tenantId]?.founding_spot) return { state: "owned" };
      const { holds } = book(registry);
      if (holds[tenantId]?.url) return { state: "open", url: holds[tenantId].url };
      if (holds[tenantId]?.session_id) return { state: "paying" };
      const others = Object.keys(holds).filter((id) => id !== tenantId).length;
      const left = FOUNDING_SPOTS - sold(registry);
      if (left <= others) return { state: "sold_out", mayReopen: left > 0 };
      const closesAt = now() + PAGE_OPEN_MS;
      holds[tenantId] = { until: closesAt + REPORT_GRACE_MS };
      return { state: "held", closesAt };
    });
  }

  function release(tenantId, sessionId = "") {
    tenants.withRegistry((registry) => {
      const { holds } = book(registry);
      if (holds[tenantId] && (!sessionId || holds[tenantId].session_id === sessionId)) delete holds[tenantId];
    });
  }

  async function openOnce(tenantId, createSession) {
    const held = hold(tenantId);
    if (held.state !== "held") return held;
    let session = null;
    try {
      session = await createSession(held.closesAt);
    } finally {
      if (!session?.url) release(tenantId);
    }
    if (!session.url) return { state: "unavailable", session };
    tenants.withRegistry((registry) => {
      Object.assign(book(registry).holds[tenantId], { session_id: session.id, url: session.url });
    });
    return { state: "open", url: session.url };
  }

  /** One payment page per workspace at a time, so a double click cannot buy two spots. */
  function open(tenantId, createSession) {
    if (!opening.has(tenantId)) {
      opening.set(tenantId, openOnce(tenantId, createSession).finally(() => opening.delete(tenantId)));
    }
    return opening.get(tenantId);
  }

  /** Stripe can send one event several times. A sale is counted once, by its Checkout Session. */
  function recordSale(session, tenantId) {
    return tenants.withRegistry((registry) => {
      const { sales, holds } = book(registry);
      if (!sales[session.id]) {
        sales[session.id] = {
          tenant_id: tenantId || "",
          // The buyer's workspace is already marked by now, so it is left out of the earlier sales.
          number: sold(registry, tenantId) + 1,
          email: String(session.customer_details?.email || session.customer_email || ""),
          at: new Date(now()).toISOString(),
        };
        delete holds[tenantId];
      }
      return { ...sales[session.id] };
    });
  }

  function keepWhileClearing(tenantId, sessionId) {
    tenants.withRegistry((registry) => {
      if (registry.tenants[tenantId]) book(registry).holds[tenantId] = { session_id: sessionId, until: now() + CLEARING_MS };
    });
  }

  function markOwnerTold(sessionId) {
    tenants.withRegistry((registry) => {
      book(registry).sales[sessionId].owner_told = true;
    });
  }

  return { open, release, recordSale, keepWhileClearing, markOwnerTold };
}

export function foundingSaleEmail({ sale, workspace }) {
  const oversold = sale.number > FOUNDING_SPOTS;
  const text = [
    `Someone bought a Done-For-You Founding Spot ($250). It is number ${sale.number} of ${FOUNDING_SPOTS}.`,
    "",
    `Buyer: ${sale.email || "no email on the payment"}`,
    `Workspace: ${workspace ? `${workspace.name} (${workspace.id})` : "not matched. Find the payment in Stripe to see who it was."}`,
    "",
    ...(oversold ? [`This is more than the ${FOUNDING_SPOTS} spots offered. Refund it in Stripe, or agree with the buyer to honor it.`, ""] : []),
    "Next: connect up to 3 of their brands with them, then write their Founder Brief.",
    "",
    "PostPath by 1stStep.ai",
  ].join("\n");
  return {
    subject: oversold ? `Founding Spot oversold: sale ${sale.number} of ${FOUNDING_SPOTS}` : `Founding Spot sold: ${sale.number} of ${FOUNDING_SPOTS}`,
    text,
    cta: { label: "Open Stripe payments", url: "https://dashboard.stripe.com/payments" },
  };
}
