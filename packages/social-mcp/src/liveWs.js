/**
 * Minimal RFC 6455 WebSocket helper for Live Studio ingest and health heartbeats.
 * Uses Node's HTTP upgrade path so PostPath does not need an extra dependency.
 */
import { createHash } from "node:crypto";

const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const MAX_FRAME = 8 * 1024 * 1024;

export function websocketAccept(key) {
  // RFC 6455 requires SHA-1 for the handshake accept value. This is not used to protect secrets.
  return createHash("sha1").update(String(key || "") + GUID).digest("base64"); // NOSONAR
}

export function isWebsocketUpgrade(req) {
  return String(req.headers.upgrade || "").toLowerCase() === "websocket" && Boolean(req.headers["sec-websocket-key"]);
}

function encodeFrame(opcode, payload) {
  const data = Buffer.isBuffer(payload) ? payload : Buffer.from(payload || "");
  const length = data.length;
  let header;
  if (length < 126) {
    header = Buffer.alloc(2);
    header[1] = length;
  } else if (length < 65536) {
    header = Buffer.alloc(4);
    header[1] = 126;
    header.writeUInt16BE(length, 2);
  } else {
    header = Buffer.alloc(10);
    header[1] = 127;
    header.writeUInt32BE(0, 2);
    header.writeUInt32BE(length, 6);
  }
  header[0] = 0x80 | opcode;
  return Buffer.concat([header, data]);
}

export function createWebsocketSession(socket, { onBinary, onText, onClose } = {}) {
  let buffer = Buffer.alloc(0);
  let closed = false;

  function send(opcode, payload) {
    if (closed || socket.destroyed) return;
    socket.write(encodeFrame(opcode, payload));
  }

  function close() {
    if (closed) return;
    closed = true;
    try {
      send(0x8, Buffer.alloc(0));
    } catch {
      // The peer may already have gone away.
    }
    socket.end();
    onClose?.();
  }

  function consume() {
    while (buffer.length >= 2) {
      const first = buffer[0];
      const second = buffer[1];
      const opcode = first & 0x0f;
      const masked = Boolean(second & 0x80);
      let length = second & 0x7f;
      let offset = 2;
      if (length === 126) {
        if (buffer.length < 4) return;
        length = buffer.readUInt16BE(2);
        offset = 4;
      } else if (length === 127) {
        if (buffer.length < 10) return;
        const high = buffer.readUInt32BE(2);
        length = buffer.readUInt32BE(6);
        if (high !== 0) {
          close();
          return;
        }
        offset = 10;
      }
      if (length > MAX_FRAME) {
        close();
        return;
      }
      const maskOffset = masked ? 4 : 0;
      if (buffer.length < offset + maskOffset + length) return;
      let payload = buffer.subarray(offset + maskOffset, offset + maskOffset + length);
      if (masked) {
        const mask = buffer.subarray(offset, offset + 4);
        payload = Buffer.from(payload);
        for (let i = 0; i < payload.length; i += 1) payload[i] ^= mask[i % 4];
      }
      buffer = buffer.subarray(offset + maskOffset + length);
      if (opcode === 0x8) {
        close();
        return;
      }
      if (opcode === 0x9) {
        send(0xa, payload);
        continue;
      }
      if (opcode === 0x1) onText?.(payload.toString("utf8"));
      if (opcode === 0x2) onBinary?.(payload);
    }
  }

  socket.on("data", (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    consume();
  });
  socket.on("close", () => {
    if (!closed) {
      closed = true;
      onClose?.();
    }
  });
  socket.on("error", () => {
    if (!closed) {
      closed = true;
      onClose?.();
    }
  });

  return {
    sendText: (text) => send(0x1, text),
    sendBinary: (data) => send(0x2, data),
    close,
  };
}

export function acceptWebsocket(req, socket, head, handlers) {
  const key = req.headers["sec-websocket-key"];
  socket.write(
    [
      "HTTP/1.1 101 Switching Protocols",
      "Upgrade: websocket",
      "Connection: Upgrade",
      `Sec-WebSocket-Accept: ${websocketAccept(key)}`,
      "\r\n",
    ].join("\r\n"),
  );
  if (head?.length) socket.unshift(head);
  return createWebsocketSession(socket, handlers);
}
