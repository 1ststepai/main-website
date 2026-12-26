/**
 * Hosted and BYOK model calls for PostPath. Uses Node fetch only.
 * Keys stay in memory for the request and are never written to logs.
 */
import { lookup as dnsLookup } from "node:dns/promises";
import { mcpError } from "./errors.js";
import { assertPublicHttpsUrl, assertPublicResolvedHost, privateIp } from "./mediaAssets.js";

export const AI_PROVIDERS = Object.freeze(["openai", "anthropic", "xai", "google", "openrouter", "ollama"]);

export const TEXT_CREDIT_COST = 1;
export const IMAGE_CREDIT_COST = 5;
export const CREDIT_PACK_CREDITS = 250;
export const CREDIT_PACK_USD = 15;

const DEFAULT_TEXT_MODELS = Object.freeze({
  openai: "gpt-4o-mini",
  anthropic: "claude-3-5-haiku-latest",
  xai: "grok-3-mini",
  google: "gemini-2.5-flash",
  openrouter: "openai/gpt-4o-mini",
  ollama: "llama3.2",
});

const DEFAULT_IMAGE_MODELS = Object.freeze({
  openai: "gpt-image-1-mini",
  google: "gemini-2.0-flash-preview-image-generation",
  openrouter: "black-forest-labs/flux-schnell",
  xai: "grok-2-image",
});

const PROVIDER_BASE = Object.freeze({
  openai: "https://api.openai.com/v1",
  anthropic: "https://api.anthropic.com/v1",
  xai: "https://api.x.ai/v1",
  google: "https://generativelanguage.googleapis.com/v1beta",
  openrouter: "https://openrouter.ai/api/v1",
  ollama: "http://127.0.0.1:11434",
});

export function normalizeProvider(value) {
  const id = String(value || "").trim().toLowerCase();
  return AI_PROVIDERS.includes(id) ? id : "";
}

export function defaultTextModel(provider) {
  return DEFAULT_TEXT_MODELS[provider] || DEFAULT_TEXT_MODELS.openai;
}

export function defaultImageModel(provider) {
  return DEFAULT_IMAGE_MODELS[provider] || "";
}

export function hostedTextConfig(env = process.env) {
  const explicit = String(env.POSTPATH_AI_TEXT_API_KEY || "").trim();
  const openai = String(env.OPENAI_API_KEY || "").trim();
  const gemini = String(env.GEMINI_API_KEY || env.GOOGLE_API_KEY || "").trim();
  const wanted = normalizeProvider(env.POSTPATH_AI_TEXT_PROVIDER);
  if (wanted === "google" && (explicit || gemini)) {
    return { provider: "google", apiKey: explicit || gemini, model: String(env.POSTPATH_AI_TEXT_MODEL || defaultTextModel("google")) };
  }
  if (explicit || openai) {
    const provider = wanted && wanted !== "ollama" ? wanted : "openai";
    return { provider, apiKey: explicit || openai, model: String(env.POSTPATH_AI_TEXT_MODEL || defaultTextModel(provider)) };
  }
  if (gemini) {
    return { provider: "google", apiKey: gemini, model: String(env.POSTPATH_AI_TEXT_MODEL || defaultTextModel("google")) };
  }
  return null;
}

export function hostedImageConfig(env = process.env) {
  const explicit = String(env.POSTPATH_AI_IMAGE_API_KEY || "").trim();
  const openai = String(env.OPENAI_API_KEY || "").trim();
  const gemini = String(env.GEMINI_API_KEY || env.GOOGLE_API_KEY || "").trim();
  const wanted = normalizeProvider(env.POSTPATH_AI_IMAGE_PROVIDER);
  if (wanted === "google" && (explicit || gemini)) {
    return { provider: "google", apiKey: explicit || gemini, model: String(env.POSTPATH_AI_IMAGE_MODEL || defaultImageModel("google")) };
  }
  if (explicit || openai) {
    const provider = wanted && wanted !== "ollama" && wanted !== "anthropic" ? wanted : "openai";
    return { provider, apiKey: explicit || openai, model: String(env.POSTPATH_AI_IMAGE_MODEL || defaultImageModel(provider) || defaultImageModel("openai")) };
  }
  if (gemini) {
    return { provider: "google", apiKey: gemini, model: String(env.POSTPATH_AI_IMAGE_MODEL || defaultImageModel("google")) };
  }
  return null;
}

export function localOllamaAllowed(env = process.env) {
  return String(env.POSTPATH_ALLOW_LOCAL_OLLAMA || "").toLowerCase() === "true";
}

function isLoopbackHost(host) {
  const value = String(host || "").toLowerCase().replace(/^\[|\]$/g, "");
  return value === "localhost" || value === "127.0.0.1" || value === "::1";
}

export async function assertSafeAiBaseUrl(raw, { provider, env = process.env, lookupImpl = dnsLookup } = {}) {
  const text = String(raw || "").trim();
  if (!text) return "";
  let url;
  try {
    url = new URL(text);
  } catch {
    throw mcpError("invalid_ai_url", "Enter a full https URL for a custom AI endpoint.");
  }
  if (url.username || url.password) throw mcpError("invalid_ai_url", "The AI URL cannot include a username or password.");
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (provider === "ollama" && localOllamaAllowed(env) && isLoopbackHost(host)) {
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      throw mcpError("invalid_ai_url", "Local Ollama URLs must use http or https.");
    }
    return url.origin;
  }
  if (url.protocol !== "https:") throw mcpError("invalid_ai_url", "Custom AI endpoints must use https.");
  try {
    assertPublicHttpsUrl(url.toString());
    await assertPublicResolvedHost(host, lookupImpl);
  } catch {
    throw mcpError("invalid_ai_url", "Custom AI endpoints cannot point at a private or local network address.");
  }
  return url.origin;
}

export async function assertSafeImageDownloadUrl(raw, { lookupImpl = dnsLookup } = {}) {
  let url;
  try {
    url = assertPublicHttpsUrl(String(raw || ""));
  } catch {
    throw mcpError("ai_provider_failed", "The generated image URL is not a public https address.", 502);
  }
  try {
    await assertPublicResolvedHost(url.hostname, lookupImpl);
  } catch {
    throw mcpError("ai_provider_failed", "The generated image URL resolved to a private address.", 502);
  }
  if (privateIp(url.hostname)) {
    throw mcpError("ai_provider_failed", "The generated image URL resolved to a private address.", 502);
  }
  return url.toString();
}

function endpoint(provider, baseUrl) {
  if (baseUrl) return String(baseUrl).replace(/\/$/, "");
  return PROVIDER_BASE[provider];
}

function redactSecrets(value) {
  return String(value || "")
    .replace(/\b(sk|rk|xai|ghp|AIza)[-_A-Za-z0-9*]{8,}\b/g, "[redacted]")
    .replace(/\bBearer\s+\S+/gi, "Bearer [redacted]");
}

async function readJson(response) {
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = payload?.error?.message || payload?.error || payload?.message || `The AI provider returned ${response.status}.`;
    throw mcpError("ai_provider_failed", redactSecrets(message).slice(0, 280), 502);
  }
  return payload;
}

function textFromOpenAi(payload) {
  return String(payload?.choices?.[0]?.message?.content || payload?.choices?.[0]?.text || "").trim();
}

function textFromAnthropic(payload) {
  const blocks = Array.isArray(payload?.content) ? payload.content : [];
  return blocks.map((block) => block?.text || "").join("").trim();
}

function textFromGemini(payload) {
  const parts = payload?.candidates?.[0]?.content?.parts || [];
  return parts.map((part) => part?.text || "").join("").trim();
}

export async function generateProviderText({
  provider,
  apiKey,
  model,
  baseUrl,
  system,
  prompt,
  fetchImpl = fetch,
  env = process.env,
  lookupImpl = dnsLookup,
} = {}) {
  const id = normalizeProvider(provider);
  if (!id) throw mcpError("invalid_ai_provider", "Choose OpenAI, Anthropic, xAI, Google, OpenRouter, or Ollama.");
  const chosen = String(model || defaultTextModel(id));
  if (baseUrl) await assertSafeAiBaseUrl(baseUrl, { provider: id, env, lookupImpl });
  const root = endpoint(id, baseUrl);
  if (id === "anthropic") {
    const response = await fetchImpl(`${root}/messages`, {
      method: "POST",
      redirect: "error",
      headers: {
        "content-type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: chosen,
        max_tokens: 800,
        system,
        messages: [{ role: "user", content: prompt }],
      }),
    });
    const text = textFromAnthropic(await readJson(response));
    if (!text) throw mcpError("ai_provider_failed", "The AI provider returned an empty caption.", 502);
    return { text, provider: id, model: chosen };
  }
  if (id === "google") {
    const response = await fetchImpl(`${root}/models/${encodeURIComponent(chosen)}:generateContent`, {
      method: "POST",
      redirect: "error",
      headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: "user", parts: [{ text: prompt }] }],
      }),
    });
    const text = textFromGemini(await readJson(response));
    if (!text) throw mcpError("ai_provider_failed", "The AI provider returned an empty caption.", 502);
    return { text, provider: id, model: chosen };
  }
  const headers = { "content-type": "application/json" };
  if (apiKey) headers.authorization = `Bearer ${apiKey}`;
  if (id === "openrouter") {
    headers["HTTP-Referer"] = "https://postpath.dev";
    headers["X-Title"] = "PostPath";
  }
  const chatRoot = id === "ollama" && !root.endsWith("/v1") ? `${root}/v1` : root;
  const response = await fetchImpl(`${chatRoot}/chat/completions`, {
    method: "POST",
    redirect: "error",
    headers,
    body: JSON.stringify({
      model: chosen,
      temperature: 0.7,
      messages: [
        { role: "system", content: system },
        { role: "user", content: prompt },
      ],
    }),
  });
  const text = textFromOpenAi(await readJson(response));
  if (!text) throw mcpError("ai_provider_failed", "The AI provider returned an empty caption.", 502);
  return { text, provider: id, model: chosen };
}

function imageSize(aspect) {
  const value = String(aspect || "1:1");
  if (value === "16:9") return "1536x1024";
  if (value === "9:16" || value === "4:5") return "1024x1536";
  return "1024x1024";
}

function decodeImagePayload(payload) {
  const b64 = payload?.data?.[0]?.b64_json || payload?.data?.[0]?.b64 || "";
  if (b64) return { bytes: Buffer.from(b64, "base64"), mime: "image/png" };
  const gemini = payload?.candidates?.[0]?.content?.parts?.find((part) => part?.inlineData?.data || part?.inline_data?.data);
  const inline = gemini?.inlineData || gemini?.inline_data;
  if (inline?.data) {
    return { bytes: Buffer.from(inline.data, "base64"), mime: inline.mimeType || inline.mime_type || "image/png" };
  }
  return null;
}

export async function downloadImage(url, fetchImpl = fetch, { lookupImpl = dnsLookup } = {}) {
  const safeUrl = await assertSafeImageDownloadUrl(url, { lookupImpl });
  const response = await fetchImpl(safeUrl, { redirect: "error" });
  if (!response.ok) throw mcpError("ai_provider_failed", "The generated image could not be downloaded.", 502);
  const bytes = Buffer.from(await response.arrayBuffer());
  const mime = String(response.headers.get("content-type") || "image/png").split(";")[0];
  return { bytes, mime: mime.startsWith("image/") ? mime : "image/png" };
}

export async function generateProviderImage({
  provider,
  apiKey,
  model,
  baseUrl,
  prompt,
  aspectRatio = "1:1",
  fetchImpl = fetch,
  env = process.env,
  lookupImpl = dnsLookup,
} = {}) {
  const id = normalizeProvider(provider);
  if (!id) throw mcpError("invalid_ai_provider", "Choose an image-capable provider.");
  if (id === "anthropic" || id === "ollama") {
    throw mcpError("ai_image_unsupported", `${id === "ollama" ? "Ollama" : "Anthropic"} keys can draft copy. Use OpenAI, Google, xAI, or OpenRouter for images.`, 400);
  }
  const chosen = String(model || defaultImageModel(id) || defaultImageModel("openai"));
  if (baseUrl) await assertSafeAiBaseUrl(baseUrl, { provider: id, env, lookupImpl });
  const root = endpoint(id, baseUrl);
  if (id === "google") {
    const response = await fetchImpl(`${root}/models/${encodeURIComponent(chosen)}:generateContent`, {
      method: "POST",
      redirect: "error",
      headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: { responseModalities: ["TEXT", "IMAGE"] },
      }),
    });
    const decoded = decodeImagePayload(await readJson(response));
    if (!decoded?.bytes?.length) throw mcpError("ai_provider_failed", "The AI provider returned no image.", 502);
    return { ...decoded, provider: id, model: chosen };
  }
  const headers = { "content-type": "application/json", authorization: `Bearer ${apiKey}` };
  if (id === "openrouter") {
    headers["HTTP-Referer"] = "https://postpath.dev";
    headers["X-Title"] = "PostPath";
  }
  const response = await fetchImpl(`${root}/images/generations`, {
    method: "POST",
    redirect: "error",
    headers,
    body: JSON.stringify({
      model: chosen,
      prompt,
      size: imageSize(aspectRatio),
      n: 1,
    }),
  });
  const payload = await readJson(response);
  const decoded = decodeImagePayload(payload);
  if (decoded?.bytes?.length) return { ...decoded, provider: id, model: chosen };
  const url = payload?.data?.[0]?.url;
  if (url) {
    const downloaded = await downloadImage(url, fetchImpl, { lookupImpl });
    return { ...downloaded, provider: id, model: chosen };
  }
  throw mcpError("ai_provider_failed", "The AI provider returned no image.", 502);
}

export function parseCopyPayload(text) {
  const raw = String(text || "").trim();
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : raw;
  try {
    const parsed = JSON.parse(candidate);
    if (parsed && typeof parsed === "object") {
      const hashtags = Array.isArray(parsed.hashtags)
        ? parsed.hashtags.map((tag) => String(tag || "").trim()).filter(Boolean)
        : String(parsed.hashtags || "")
            .split(/[,\s]+/)
            .map((tag) => tag.trim())
            .filter(Boolean);
      return {
        caption: String(parsed.caption || parsed.description || parsed.text || "").trim() || raw,
        title: String(parsed.title || "").trim(),
        hook: String(parsed.hook || "").trim(),
        hashtags: hashtags.map((tag) => (tag.startsWith("#") ? tag : `#${tag.replace(/^#+/, "")}`)),
      };
    }
  } catch {
    // Fall through to the raw caption.
  }
  return { caption: raw, title: "", hook: "", hashtags: [] };
}
