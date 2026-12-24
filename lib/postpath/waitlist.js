import { randomUUID } from "node:crypto";
import { fetchWithTimeout } from "../http/fetchWithTimeout.js";

const AI_CLIENTS = new Set(["ChatGPT", "Claude", "Grok", "Gemini", "Cursor", "Other"]);
const USE_CASES = new Set(["Solo creator", "Small business", "Agency managing multiple brands"]);
const MAX_TEXT = 180;
const WAITLIST_PREFIX = "postpath:waitlist:";
const HONEYPOT_FIELDS = ["company_website", "website", "hp", "honeypot"];
const KV_CREDENTIAL_PAIRS = [
  ["KV_REST_API_URL", "KV_REST_API_TOKEN"],
  ["UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN"],
];

function cleanText(value, max = MAX_TEXT) {
  return String(value || "").trim().slice(0, max);
}

function readSecret(value) {
  return String(value || "").trim();
}

function isEmail(value) {
  const email = String(value || "");
  const at = email.indexOf("@");
  if (at < 1 || at !== email.lastIndexOf("@") || email.includes(" ")) return false;
  const domain = email.slice(at + 1);
  const dot = domain.indexOf(".");
  return dot > 0 && dot < domain.length - 1;
}

function unavailableError(message = "Waitlist storage is not configured") {
  const error = new Error(message);
  error.statusCode = 503;
  error.code = "waitlist_unavailable";
  return error;
}

function saveFailedError() {
  const error = new Error("Waitlist could not be saved");
  error.statusCode = 502;
  error.code = "waitlist_unavailable";
  return error;
}

export function waitlistLeadKey(id) {
  return `${WAITLIST_PREFIX}lead:${id}`;
}

export function waitlistEmailKey(brand, email) {
  return `${WAITLIST_PREFIX}email:${brand}:${String(email || "").toLowerCase()}`;
}

export function waitlistIndexKey(brand) {
  return `${WAITLIST_PREFIX}index:${brand}`;
}

export function isWaitlistHoneypotTriggered(body = {}) {
  return HONEYPOT_FIELDS.some((field) => cleanText(body[field], 200));
}

function pairFromEnv(env, urlName, tokenName) {
  const kvUrl = readSecret(env[urlName]).replace(/\/$/, "");
  const kvToken = readSecret(env[tokenName]);
  if (!kvUrl || !kvToken) return null;
  return { kvUrl, kvToken, kvUrlName: urlName, kvTokenName: tokenName };
}

function readPrefixedKvCredentials(env) {
  const keys = Object.keys(env || {});
  for (const [urlSuffix, tokenSuffix] of KV_CREDENTIAL_PAIRS) {
    for (const key of keys) {
      if (key === urlSuffix || !key.endsWith(`_${urlSuffix}`)) continue;
      if (/READ_ONLY/i.test(key)) continue;
      const prefix = key.slice(0, -urlSuffix.length);
      const pair = pairFromEnv(env, key, `${prefix}${tokenSuffix}`);
      if (pair) return pair;
    }
  }
  return null;
}

export function readKvCredentials(env = process.env) {
  for (const [urlName, tokenName] of KV_CREDENTIAL_PAIRS) {
    const pair = pairFromEnv(env, urlName, tokenName);
    if (pair) return pair;
  }
  return readPrefixedKvCredentials(env);
}

export function readWaitlistConfig(env = process.env) {
  const supabaseUrl = readSecret(env.POSTPATH_SUPABASE_URL).replace(/\/$/, "");
  const supabaseKey = readSecret(env.POSTPATH_SUPABASE_SERVICE_ROLE_KEY);
  const kv = readKvCredentials(env);
  const supabaseConfigured = Boolean(supabaseUrl && supabaseKey);
  const kvConfigured = Boolean(kv);
  let backend = null;
  if (kvConfigured) {
    backend = "kv";
  } else if (supabaseConfigured) {
    backend = "supabase";
  }

  return {
    url: supabaseUrl,
    key: supabaseKey,
    kvUrl: kv?.kvUrl || "",
    kvToken: kv?.kvToken || "",
    kvUrlName: kv?.kvUrlName || "",
    kvTokenName: kv?.kvTokenName || "",
    supabaseConfigured,
    kvConfigured,
    backend,
    configured: kvConfigured || supabaseConfigured,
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
  if (primaryAiClient && !AI_CLIENTS.has(primaryAiClient)) {
    const error = new Error("Choose a primary AI client");
    error.statusCode = 400;
    error.code = "invalid_ai_client";
    throw error;
  }
  if (useCase && !USE_CASES.has(useCase)) {
    const error = new Error("Choose a use case");
    error.statusCode = 400;
    error.code = "invalid_use_case";
    throw error;
  }

  return {
    brand,
    email,
    primary_ai_client: primaryAiClient || null,
    use_case: useCase || null,
    referrer: cleanText(body.referrer, 500) || null,
    source: cleanText(body.source, 80) || null,
    utm_source: cleanText(body.utm_source) || null,
    utm_medium: cleanText(body.utm_medium) || null,
    utm_campaign: cleanText(body.utm_campaign) || null,
    utm_content: cleanText(body.utm_content) || null,
  };
}

function kvEndpoint(config, env) {
  let parsed;
  try {
    parsed = new URL(config.kvUrl);
  } catch {
    throw unavailableError("Waitlist KV URL must be a valid URL");
  }
  const localDevelopment = env.NODE_ENV !== "production" && ["localhost", "127.0.0.1"].includes(parsed.hostname);
  if (parsed.protocol !== "https:" && !localDevelopment) {
    throw unavailableError("Waitlist KV URL must use HTTPS");
  }
  return parsed.toString().replace(/\/$/, "");
}

async function kvCommand(parts, options, config, env) {
  const fetchImpl = options.fetchImpl;
  const request = {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.kvToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(parts),
  };
  const url = kvEndpoint(config, env);
  const response = fetchImpl
    ? await fetchImpl(url, request)
    : await fetchWithTimeout(url, request, 5000);

  if (!response.ok) {
    throw saveFailedError();
  }

  let payload = {};
  try {
    payload = await response.json();
  } catch {
    payload = {};
  }
  if (payload?.error) {
    throw saveFailedError();
  }
  return payload?.result;
}

async function insertSupabaseLead(lead, options, config, fetchImpl) {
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
    throw saveFailedError();
  }

  return { duplicate: false };
}

async function insertKvLead(lead, options, config, env) {
  const id = randomUUID();
  const createdAt = new Date().toISOString();
  const record = {
    id,
    brand: lead.brand,
    email: lead.email,
    primary_ai_client: lead.primary_ai_client,
    use_case: lead.use_case,
    referrer: lead.referrer,
    source: lead.source,
    utm_source: lead.utm_source,
    utm_medium: lead.utm_medium,
    utm_campaign: lead.utm_campaign,
    utm_content: lead.utm_content,
    created_at: createdAt,
  };
  const emailKey = waitlistEmailKey(lead.brand, lead.email);
  const claimed = await kvCommand(["SET", emailKey, id, "NX"], options, config, env);
  if (claimed !== "OK") {
    return { duplicate: true };
  }

  try {
    await kvCommand(["SET", waitlistLeadKey(id), JSON.stringify(record)], options, config, env);
    await kvCommand(["ZADD", waitlistIndexKey(lead.brand), String(Date.parse(createdAt)), id], options, config, env);
  } catch (error) {
    try {
      await kvCommand(["DEL", emailKey], options, config, env);
      await kvCommand(["DEL", waitlistLeadKey(id)], options, config, env);
    } catch {
      // Keep the original save failure if cleanup also fails.
    }
    throw error;
  }

  return { duplicate: false, id, created_at: createdAt };
}

export async function insertWaitlistLead(lead, options = {}) {
  const env = options.env || process.env;
  const fetchImpl = options.fetchImpl || fetch;
  const config = readWaitlistConfig(env);

  if (config.kvConfigured) {
    return insertKvLead(lead, options, config, env);
  }
  if (config.supabaseConfigured) {
    return insertSupabaseLead(lead, options, config, fetchImpl);
  }
  throw unavailableError();
}

export async function countWaitlistLeads(brand = "postpath", options = {}) {
  const env = options.env || process.env;
  const config = readWaitlistConfig(env);
  if (!config.kvConfigured) {
    throw unavailableError();
  }
  const count = await kvCommand(["ZCARD", waitlistIndexKey(brand)], options, config, env);
  return Number(count) || 0;
}

export async function listWaitlistLeads(brand = "postpath", options = {}) {
  const env = options.env || process.env;
  const config = readWaitlistConfig(env);
  if (!config.kvConfigured) {
    throw unavailableError();
  }
  const ids = await kvCommand(["ZREVRANGE", waitlistIndexKey(brand), "0", "-1"], options, config, env);
  const leadIds = Array.isArray(ids) ? ids : [];
  const leads = [];
  for (const id of leadIds) {
    const raw = await kvCommand(["GET", waitlistLeadKey(id)], options, config, env);
    if (!raw) continue;
    try {
      leads.push(JSON.parse(raw));
    } catch {
      // Skip a corrupt record rather than failing the whole list.
    }
  }
  return leads;
}
