/**
 * Resend-ready mailer. Dry-run/log fallback when RESEND_API_KEY is missing.
 * Never sends live mail unless POSTPATH_MAIL_LIVE=true and a key is present.
 */
import { esc } from "./pages.js";

const LOGO_URL = "https://postpath.dev/assets/postpath/postpath-mark-512.png";
const SETTINGS_URL = "https://mcp.postpath.dev/?tab=settings";
const FONT = "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;";

/** The HTML footer carries the signature and settings link, so the text versions are left out of the card. */
const TEXT_FOOTER = /^(?:— )?PostPath by 1stStep\.ai$|^Choose which emails you get: /;

function webUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
}

/**
 * Email-client-safe HTML version of a plain-text message. Everything from the message is
 * escaped, and the only link built from it is the caller's `cta`, never text in the body.
 */
export function renderEmailHtml({ subject, text, cta }) {
  const paragraphs = String(text ?? "")
    .split("\n")
    .filter((line) => !TEXT_FOOTER.test(line))
    .join("\n")
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => `<p style="margin:0 0 16px;">${esc(block).replaceAll("\n", "<br>")}</p>`)
    .join("\n");
  const href = webUrl(cta?.url);
  const button = href
    ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 4px;"><tr><td bgcolor="#2563eb" style="border-radius:8px;"><a href="${esc(href)}" style="display:inline-block;padding:13px 22px;${FONT}font-size:15px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:8px;">${esc(cta.label)}</a></td></tr></table>`
    : "";
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#eef1f6;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#eef1f6">
<tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;">
<tr><td bgcolor="#060913" style="background-color:#060913;border-radius:12px 12px 0 0;padding:18px 24px;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td style="padding-right:10px;"><img src="${LOGO_URL}" width="32" height="32" alt="" style="display:block;border:0;border-radius:8px;"></td>
<td style="${FONT}font-size:20px;font-weight:700;color:#ffffff;">PostPath</td>
</tr></table>
</td></tr>
<tr><td bgcolor="#ffffff" style="background-color:#ffffff;border-radius:0 0 12px 12px;padding:28px 24px;${FONT}font-size:15px;line-height:1.6;color:#1e293b;word-break:break-word;">
${paragraphs}
${button}
</td></tr>
<tr><td align="center" style="padding:18px 24px;${FONT}font-size:12px;line-height:1.6;color:#526077;">
PostPath by 1stStep.ai<br>
<a href="${SETTINGS_URL}" style="color:#526077;text-decoration:underline;">Email alert settings</a>
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;
}

export function trialReminderTemplate({ day, tenant, upgradeUrl, settingsUrl = SETTINGS_URL }) {
  const subject = day === 28 ? "Your PostPath Starter trial ends in 2 days" : `Your PostPath Starter trial: ${day === 7 ? 23 : 7} days left`;
  const text = [
    `Hi${tenant?.name ? ` ${tenant.name}` : ""},`,
    "",
    day === 7
      ? "You are one week into the 30-day PostPath Starter trial. You can keep up to 3 brands and scheduling with no card required."
      : day === 23
        ? "Your PostPath Starter trial ends in one week. Upgrade to keep posting to more than 1 brand."
        : "Your PostPath Starter trial ends in 2 days. After that the workspace moves to Free (1 brand). Extra brands stay saved as read-only.",
    "",
    `Upgrade: ${upgradeUrl || "/billing/checkout"}`,
    "",
    "— PostPath by 1stStep.ai",
    `Choose which emails you get: ${settingsUrl}`,
  ].join("\n");
  return { subject, text, day, cta: { label: "Upgrade PostPath", url: upgradeUrl } };
}

export function createMailer({ env = process.env, fetchImpl = fetch, log = console } = {}) {
  const sent = [];

  async function send({ to, subject, text, cta, idempotencyKey }) {
    const record = {
      to: to || tenantFallback(env),
      subject,
      text,
      html: renderEmailHtml({ subject, text, cta }),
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
        html: record.html,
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
