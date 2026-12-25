const PAGE_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "base-uri 'none'",
  "object-src 'none'",
  "frame-ancestors 'none'",
];

/**
 * Chrome checks form-action on every redirect after a form is sent, not only on the form itself. Choosing a plan
 * and then signing in ends on Stripe, so its two billing hosts are listed.
 */
const FORM_ACTION = "form-action 'self' https://checkout.stripe.com https://billing.stripe.com";

export const SECURITY_HEADERS = {
  "x-frame-options": "DENY",
  "x-content-type-options": "nosniff",
  // same-origin keeps Referer/Origin on PostPath form POSTs; no-referrer made Chrome send Origin: null.
  "referrer-policy": "same-origin",
  "content-security-policy": [...PAGE_CSP, FORM_ACTION].join("; "),
};

/**
 * For the page that connects an AI app. Its form returns to that app, which may redirect again to hosts PostPath
 * cannot know, so form-action is left out here. The return address is checked against the app's registration.
 */
export const CONSENT_HEADERS = { ...SECURITY_HEADERS, "content-security-policy": PAGE_CSP.join("; ") };
