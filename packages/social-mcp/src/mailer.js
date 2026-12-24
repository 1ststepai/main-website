/**
 * Resend-ready mailer. Dry-run/log fallback when RESEND_API_KEY is missing.
 * Never sends live mail unless POSTPATH_MAIL_LIVE=true and a key is present.
 */

export function trialReminderTemplate({ day, tenant, upgradeUrl }) {
  const remaining = day === 7 ? 23 : day === 23 ? 7 : 2;
  const subject =
    day === 28
      ? "Your PostPath Pro trial ends in 2 days"
      : `Your PostPath Pro trial: ${remaining} days left`;
  const text = [
    `Hi${tenant?.name ? ` ${tenant.name}` : ""},`,
    "",
    day === 7
      ? "You are one week into the 30-day PostPath Pro trial. You can keep up to 3 brands and scheduling with no card required."
      : day === 23
        ? "Your PostPath Pro trial ends in one week. Upgrade to keep more than 1 brand writable."
        : "Your PostPath Pro trial ends in 2 days. After that the workspace moves to Free (1 brand). Extra brands stay saved as read-only.",
    "",
    `Upgrade: ${upgradeUrl || "/billing/checkout"}`,
    "",
    "— PostPath by 1stStep.ai",
  ].join("\n");
  return { subject, text, day };
}

export function createMailer({ env = process.env, fetchImpl = fetch, log = console } = {}) {
  const sent = [];

  async function send({ to, subject, text, idempotencyKey }) {
    const record = {
      to: to || tenantFallback(env),
      subject,
      text,
      idempotencyKey: idempotencyKey || null,
      dry_run: true,
      provider: "log",
    };
    const live = String(env.POSTPATH_MAIL_LIVE || "").toLowerCase() === "true";
    const key = String(env.RESEND_API_KEY || "").trim();
    if (!live || !key) {
      log.info?.(`[postpath mail dry-run] ${subject}`);
      sent.push(record);
      return record;
    }
    const response = await fetchImpl("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        authorization: `Bearer ${key}`,
        "content-type": "application/json",
        ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
      },
      body: JSON.stringify({
        from: env.POSTPATH_MAIL_FROM || "PostPath <evan@1ststep.ai>",
        to: [record.to],
        subject,
        text,
      }),
    });
    const payload = await response.json().catch(() => ({}));
    const result = { ...record, dry_run: false, provider: "resend", ok: response.ok, id: payload.id || null };
    sent.push(result);
    return result;
  }

  return { send, sent };
}

function tenantFallback(env) {
  return String(env.POSTPATH_TRIAL_REMINDER_TO || env.POSTPATH_OWNER_EMAIL || "evan@1ststep.ai");
}
