const AI_CLIENTS = new Set(["ChatGPT", "Claude", "Grok", "Gemini", "Cursor", "Other"]);
const USE_CASES = new Set(["Solo creator", "Small business", "Agency managing multiple brands"]);
const MAX_TEXT = 180;

function cleanText(value, max = MAX_TEXT) {
  return String(value || "").trim().slice(0, max);
}

function isEmail(value) {
  const email = String(value || "");
  const at = email.indexOf("@");
  if (at < 1 || at !== email.lastIndexOf("@") || email.includes(" ")) return false;
  const domain = email.slice(at + 1);
  const dot = domain.indexOf(".");
  return dot > 0 && dot < domain.length - 1;
}

export function readWaitlistConfig(env = process.env) {
  const url = cleanText(env.POSTPATH_SUPABASE_URL || env.SUPABASE_URL, 300);
  const key = cleanText(env.POSTPATH_SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_SERVICE_ROLE_KEY, 500);
  return {
    url: url.replace(/\/$/, ""),
    key,
    configured: Boolean(url && key),
  };
}

export function normalizeWaitlistLead(body = {}) {
  const email = cleanText(body.email, 254).toLowerCase();
  const primaryAiClient = cleanText(body.primary_ai_client, 40);
  const useCase = cleanText(body.use_case, 80);
  const brand = cleanText(body.brand || "postpath", 40).toLowerCase();

  if (brand !== "postpath") {
    const error = new Error("Unsupported brand");
    error.statusCode = 400;
    error.code = "invalid_brand";
    throw error;
  }
  if (!isEmail(email)) {
    const error = new Error("Enter a valid email address");
    error.statusCode = 400;
    error.code = "invalid_email";
    throw error;
  }
  if (!AI_CLIENTS.has(primaryAiClient)) {
    const error = new Error("Choose a primary AI client");
    error.statusCode = 400;
    error.code = "invalid_ai_client";
    throw error;
  }
  if (!USE_CASES.has(useCase)) {
    const error = new Error("Choose a use case");
    error.statusCode = 400;
    error.code = "invalid_use_case";
    throw error;
  }

  return {
    brand,
    email,
    primary_ai_client: primaryAiClient,
    use_case: useCase,
    referrer: cleanText(body.referrer, 500) || null,
    utm_source: cleanText(body.utm_source) || null,
    utm_medium: cleanText(body.utm_medium) || null,
    utm_campaign: cleanText(body.utm_campaign) || null,
    utm_content: cleanText(body.utm_content) || null,
  };
}

export async function insertWaitlistLead(lead, options = {}) {
  const env = options.env || process.env;
  const fetchImpl = options.fetchImpl || fetch;
  const config = readWaitlistConfig(env);

  if (!config.configured) {
    const error = new Error("Waitlist storage is not configured");
    error.statusCode = 503;
    error.code = "waitlist_unavailable";
    throw error;
  }

  const response = await fetchImpl(`${config.url}/rest/v1/waitlist_leads`, {
    method: "POST",
    headers: {
      apikey: config.key,
      Authorization: `Bearer ${config.key}`,
      "Content-Type": "application/json",
      Prefer: "return=minimal",
    },
    body: JSON.stringify(lead),
  });

  if (response.status === 409 || response.status === 23505) {
    return { duplicate: true };
  }

  if (!response.ok) {
    let detail = "";
    try {
      const payload = await response.json();
      detail = String(payload?.code || payload?.message || "");
    } catch {
      detail = "";
    }
    if (response.status === 409 || /duplicate|23505|unique/i.test(detail)) {
      return { duplicate: true };
    }
    const error = new Error("Waitlist could not be saved");
    error.statusCode = 502;
    error.code = "waitlist_unavailable";
    throw error;
  }

  return { duplicate: false };
}
