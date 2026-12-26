import { liveStudioPage } from "../liveStudioPage.js";
import { mcpError } from "../errors.js";
import { acceptWebsocket, isWebsocketUpgrade } from "../liveWs.js";
import { roleCan } from "../team.js";

const LIVE_RECORDING_MAX = 500 * 1024 * 1024;

async function readBuffer(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw mcpError("payload_too_large", "That recording is too large to save.", 413);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function json(sendJson, res, payload) {
  sendJson(res, 200, { ok: true, ...payload });
}

export async function handleLiveHttp({ req, res, url, engine, viewer, sendJson, sendText, readJson }) {
  const studio = engine.liveStudio;
  if (!studio) return false;
  const path = url.pathname;
  if (path === "/workspace/live" && req.method === "GET") {
    if (!roleCan(viewer.role, "edit") && viewer.role !== "owner") {
      throw mcpError("role_forbidden", "Your role cannot open Live Studio.", 403);
    }
    const brands = engine.store.listProfiles();
    const brandId = url.searchParams.get("brand") || brands[0]?.id || "";
    const brand = brandId ? engine.store.getProfile(brandId) : null;
    const state = brand ? studio.studioState(brand.id) : { brand: null, ffmpeg: studio.ffmpegStatus() };
    sendText(res, 200, liveStudioPage({ brand, brands, theme: res.postpathTheme, ffmpeg: studio.ffmpegStatus(), state }), "text/html; charset=utf-8");
    return true;
  }
  if (!path.startsWith("/api/live/")) return false;
  if (!roleCan(viewer.role, "edit") && viewer.role !== "owner") {
    throw mcpError("role_forbidden", "Your role cannot control Live Studio.", 403);
  }

  if (req.method === "GET" && path === "/api/live/studio") {
    const brandId = url.searchParams.get("brand_id") || engine.store.listProfiles()[0]?.id;
    json(sendJson, res, { studio: studio.studioState(brandId) });
    return true;
  }
  if (req.method === "GET" && path === "/api/live/destinations") {
    json(sendJson, res, { destinations: studio.listDestinations({ brand_id: url.searchParams.get("brand_id") || undefined }) });
    return true;
  }
  if (req.method === "POST" && path === "/api/live/destinations") {
    json(sendJson, res, { destination: studio.upsertDestination(await readJson(req)) });
    return true;
  }
  if (req.method === "DELETE" && path === "/api/live/destinations") {
    const body = req.headers["content-length"] && req.headers["content-length"] !== "0" ? await readJson(req) : {};
    json(sendJson, res, studio.deleteDestination(url.searchParams.get("id") || body.id));
    return true;
  }
  if (req.method === "GET" && path === "/api/live/overlays") {
    json(sendJson, res, { overlays: studio.listOverlays({ brand_id: url.searchParams.get("brand_id") }) });
    return true;
  }
  if (req.method === "POST" && path === "/api/live/overlays") {
    json(sendJson, res, { overlay: studio.upsertOverlay(await readJson(req)) });
    return true;
  }
  if (req.method === "DELETE" && path === "/api/live/overlays") {
    const body = req.headers["content-length"] && req.headers["content-length"] !== "0" ? await readJson(req) : {};
    json(sendJson, res, studio.deleteOverlay(url.searchParams.get("id") || body.id));
    return true;
  }
  if (req.method === "GET" && path === "/api/live/presets") {
    json(sendJson, res, { presets: studio.listPresets({ brand_id: url.searchParams.get("brand_id") }) });
    return true;
  }
  if (req.method === "POST" && path === "/api/live/presets") {
    json(sendJson, res, { preset: studio.upsertPreset(await readJson(req)) });
    return true;
  }
  if (req.method === "DELETE" && path === "/api/live/presets") {
    const body = req.headers["content-length"] && req.headers["content-length"] !== "0" ? await readJson(req) : {};
    json(sendJson, res, studio.deletePreset(url.searchParams.get("id") || body.id));
    return true;
  }
  if (req.method === "GET" && path === "/api/live/broadcasts") {
    json(sendJson, res, { broadcasts: studio.listBroadcasts({ brand_id: url.searchParams.get("brand_id") || undefined }) });
    return true;
  }
  if (req.method === "POST" && path === "/api/live/broadcasts") {
    json(sendJson, res, { broadcast: studio.createBroadcast(await readJson(req)) });
    return true;
  }

  const start = /^\/api\/live\/broadcasts\/([^/]+)\/start$/.exec(path);
  if (req.method === "POST" && start) {
    json(sendJson, res, { broadcast: studio.startBroadcast(decodeURIComponent(start[1]), { ...(await readJson(req)), human_initiated: true }) });
    return true;
  }
  const end = /^\/api\/live\/broadcasts\/([^/]+)\/end$/.exec(path);
  if (req.method === "POST" && end) {
    const type = String(req.headers["content-type"] || "");
    const id = decodeURIComponent(end[1]);
    if (type.includes("application/json") || !type || type.includes("text/plain")) {
      const body = type.includes("application/json") ? await readJson(req, LIVE_RECORDING_MAX) : {};
      json(sendJson, res, await studio.endBroadcast(id, body));
      return true;
    }
    const bytes = await readBuffer(req, LIVE_RECORDING_MAX);
    json(sendJson, res, await studio.endBroadcast(id, { recording_bytes: bytes, recording_mime: type.split(";")[0] }));
    return true;
  }
  const health = /^\/api\/live\/broadcasts\/([^/]+)\/health$/.exec(path);
  if (req.method === "GET" && health) {
    json(sendJson, res, studio.healthOf(decodeURIComponent(health[1])));
    return true;
  }
  const chat = /^\/api\/live\/broadcasts\/([^/]+)\/chat$/.exec(path);
  if (chat && req.method === "GET") {
    json(sendJson, res, await studio.listChat(decodeURIComponent(chat[1])));
    return true;
  }
  if (chat && req.method === "POST") {
    json(sendJson, res, { comment: studio.addSimulatedComment(decodeURIComponent(chat[1]), await readJson(req)) });
    return true;
  }
  const clips = /^\/api\/live\/broadcasts\/([^/]+)\/queue-clips$/.exec(path);
  if (req.method === "POST" && clips) {
    json(sendJson, res, await studio.queueClips(decodeURIComponent(clips[1]), await readJson(req)));
    return true;
  }
  throw mcpError("not_found", "That Live Studio route was not found.", 404);
}

export function handleLiveUpgrade({ req, socket, head, engine }) {
  if (!isWebsocketUpgrade(req)) return false;
  const url = new URL(req.url || "/", "http://127.0.0.1");
  const match = /^\/api\/live\/broadcasts\/([^/]+)\/(ingest|health)$/.exec(url.pathname);
  if (!match) return false;
  const studio = engine?.liveStudio;
  if (!studio) {
    socket.destroy();
    return true;
  }
  const broadcastId = decodeURIComponent(match[1]);
  const kind = match[2];
  const session = acceptWebsocket(req, socket, head, {
    onBinary: (chunk) => {
      if (kind === "ingest") studio.writeChunk(broadcastId, chunk);
    },
    onText: (text) => {
      if (kind === "ingest" && text === "ping") session.sendText(JSON.stringify({ type: "pong" }));
    },
    onClose: () => studio.detachSocket(broadcastId, session),
  });
  studio.attachSocket(broadcastId, session);
  session.sendText(JSON.stringify({ type: "ready", broadcast_id: broadcastId, kind }));
  return true;
}
