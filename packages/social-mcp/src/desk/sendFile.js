import { createReadStream, statSync } from "node:fs";
import { assertMime } from "../mediaAssets.js";

/** Sends a stored file, honoring one byte range. Safari will not play a video without it. */
export function sendFile(req, res, asset, headers) {
  const { size } = statSync(asset.media_path);
  const base = { ...headers, "content-type": assertMime(asset.mime), "accept-ranges": "bytes" };
  const [, from, to] = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || "")) || [];
  let start = 0;
  let end = size - 1;
  const ranged = Boolean(from || to);
  if (ranged) {
    start = from ? Number(from) : Math.max(0, size - Number(to));
    end = from && to ? Math.min(Number(to), size - 1) : size - 1;
    if (start > end) {
      res.writeHead(416, { ...base, "content-range": `bytes */${size}` });
      res.end();
      return;
    }
  }
  res.writeHead(ranged ? 206 : 200, { ...base, "content-length": end - start + 1, ...(ranged ? { "content-range": `bytes ${start}-${end}/${size}` } : {}) });
  createReadStream(asset.media_path, { start, end })
    .on("error", () => res.destroy())
    .pipe(res);
}
