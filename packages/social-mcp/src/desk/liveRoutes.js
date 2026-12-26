import { createWriteStream, mkdirSync, unlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { liveStudioPage } from "../liveStudioPage.js";
import { mcpError } from "../errors.js";
import { acceptWebsocket, isWebsocketUpgrade } from "../liveWs.js";
import { LIVE_STUDIO_COMING_SOON, liveStudioEnabled } from "../liveStudio.js";
import { htmlShell } from "../pages.js";
import { roleCan } from "../team.js";

export const LIVE_RECORDING_MAX = 500 * 1024 * 1024;

export async function streamUploadToFile(req, destPath, limit = LIVE_RECORDING_MAX) {
  mkdirSync(dirname(destPath), { recursive: true, mode: 0o700 });
  const out = createWriteStream(destPath, { mode: 0o600 });
  let size = 0;
  try {
    for await (const chunk of req) {
      size += chunk.length;
      if (size > limit) {
        req.destroy?.();
        await new Promise((resolve) => {
          out.once("close", resolve);
          out.destroy();
        });
        throw mcpError("payload_too_large", "That recording is too large to save.", 413);
      }
      if (!out.write(chunk)) {
        await new Promise((resolve) => out.once("drain", resolve));
      }
    }
    await new Promise((resolve, reject) => {
      out.end((error) => (error ? reject(error) : resolve()));
    });
    return { path: destPath, size };
  } catch (error) {
    try {
      unlinkSync(destPath);
    } catch {
      // The partial upload may already be gone.
    }
    throw error;
  }
}

function json(sendJson, res, payload) {
  sendJson(res, 200, { ok: true, ...payload });
}

export function rejectLiveUpgrade(socket, status = 401, message = "Unauthorized") {
  const body = String(message || "Unauthorized");
  try {
    socket.write(
      `HTTP/1.1 ${status} ${status === 401 ? "Unauthorized" : "Forbidden"}\r\nConnection: close\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`,
    );
  } catch {
    // The socket may already be gone.
  }
  socket.destroy();
}

function liveStudioPath(path) {
  return path === "/live" || path === "/workspace/live" || path.startsWith("/api/live/");
}

function sendLiveStudioComingSoon({ req, res, url, sendJson, sendText }) {
  const wantsJson = url.pathname.startsWith("/api/live/") || String(req.headers.accept || "").includes("application/json");
  if (wantsJson) {
    sendJson(res, 503, { ok: false, error: "live_studio_disabled", message: LIVE_STUDIO_COMING_SOON });
    return true;
  }
  sendText(
    res,
    503,
    htmlShell("Live Studio · PostPath", `<section class="panel"><h1>Live Studio is coming soon</h1><p>Live Studio is being rebuilt and is not available yet. Approvals, scheduling, and publishing stay available.</p><p><a class="btn yes" href="/owner">Back to Approvals</a></p></section>`),
    "text/html; charset=utf-8",
  );
  return true;
}

export async function handleLiveHttp({ req, res, url, engine, viewer, sendJson, sendText, readJson, env = process.env }) {
  const path = url.pathname;
  if (liveStudioPath(path) && !liveStudioEnabled(env)) {
    return sendLiveStudioComingSoon({ req, res, url, sendJson, sendText });
  }
  const studio = engine.liveStudio;
  if (!studio) return false;
  if ((path === "/workspace/live" || path === "/live") && req.method === "GET") {
    if (!roleCan(viewer.role, "edit") && viewer.role !== "owner") {
      throw mcpError("role_forbidden", "Your role cannot open Live Studio.", 403);
    }
    const brands = engine.store.listProfiles();
    const brandId = url.searchParams.get("brand") || brands[0]?.id || "";
    const brand = brandId ? engine.store.getProfile(brandId) : null;
    const state = brand ? studio.studioState(brand.id) : { brand: null, ffmpeg: studio.ffmpegStatus() };
    sendText(res, 200, liveStudioPage({ brand, brands, theme: res.postpathTheme, ffmpeg: studio.ffmpegStatus(), state, owner: viewer.role === "owner" }), "text/html; charset=utf-8");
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
    json(sendJson, res, { destination: studio.upsertDestination({ ...(await readJson(req)), actor_role: viewer.role }) });
    return true;
  }
  if (req.method === "DELETE" && path === "/api/live/destinations") {
    const body = req.headers["content-length"] && req.headers["content-length"] !== "0" ? await readJson(req) : {};
    json(sendJson, res, studio.deleteDestination(url.searchParams.get("id") || body.id, { actor_role: viewer.role }));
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
    json(sendJson, res, { broadcast: studio.startBroadcast(decodeURIComponent(start[1]), { ...(await readJson(req)), human_initiated: true, actor_role: viewer.role }) });
    return true;
  }
  const end = /^\/api\/live\/broadcasts\/([^/]+)\/end$/.exec(path);
  if (req.method === "POST" && end) {
    const type = String(req.headers["content-type"] || "");
    const id = decodeURIComponent(end[1]);
    if (type.includes("application/json") || !type || type.includes("text/plain")) {
      const body = type.includes("application/json") ? await readJson(req) : {};
      json(sendJson, res, await studio.endBroadcast(id, body));
      return true;
    }
    const ext = type.includes("webm") ? "webm" : "mp4";
    const safeId = id.replace(/[^A-Za-z0-9._-]/g, "");
    if (!safeId) throw mcpError("not_found", "That broadcast was not found.", 404);
    const destPath = join(engine.store.homePaths.mediaDir, "live", `${safeId}-upload.${ext}`);
    const saved = await streamUploadToFile(req, destPath, LIVE_RECORDING_MAX);
    json(sendJson, res, await studio.endBroadcast(id, { recording_path: saved.path, recording_mime: type.split(";")[0] }));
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
  const clearChat = /^\/api\/live\/broadcasts\/([^/]+)\/chat\/clear$/.exec(path);
  if (clearChat && req.method === "POST") {
    json(sendJson, res, studio.clearChat(decodeURIComponent(clearChat[1])));
    return true;
  }
  const clips = /^\/api\/live\/broadcasts\/([^/]+)\/queue-clips$/.exec(path);
  if (req.method === "POST" && clips) {
    json(sendJson, res, await studio.queueClips(decodeURIComponent(clips[1]), await readJson(req)));
    return true;
  }
  throw mcpError("not_found", "That Live Studio route was not found.", 404);
}

export function handleLiveUpgrade({ req, socket, head, engine, env = process.env }) {
  if (!isWebsocketUpgrade(req)) return false;
  const url = new URL(req.url || "/", "http://127.0.0.1");
  const match = /^\/api\/live\/broadcasts\/([^/]+)\/(ingest|health)$/.exec(url.pathname);
  if (!match) return false;
  if (!liveStudioEnabled(env)) {
    rejectLiveUpgrade(socket, 503, LIVE_STUDIO_COMING_SOON);
    return true;
  }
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
    onClose: () => {
      if (kind === "ingest") studio.hostDisconnected(broadcastId);
      studio.detachSocket(broadcastId, session);
    },
  });
  studio.attachSocket(broadcastId, session);
  session.sendText(JSON.stringify({ type: "ready", broadcast_id: broadcastId, kind }));
  return true;
}
