import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  MEDIA_SIGNATURE_PREFIX_BYTES,
  assertMediaSignatureFile,
  readMediaSignaturePrefix,
} from "../src/mediaAssets.js";
import { createEngine } from "../src/engine.js";
import { createDeskServer } from "../src/desk/server.js";

const PNG_HEADER = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

test("magic-byte validation reads only a 64-byte file prefix", () => {
  const dir = mkdtempSync(join(tmpdir(), "postpath-sig-"));
  const path = join(dir, "large.png");
  try {
    const body = Buffer.concat([PNG_HEADER, Buffer.alloc(256 * 1024, 7)]);
    writeFileSync(path, body);
    const prefix = readMediaSignaturePrefix(path);
    assert.equal(MEDIA_SIGNATURE_PREFIX_BYTES, 64);
    assert.equal(prefix.length, 64);
    assert.equal(prefix.length < body.length, true);
    assert.equal(assertMediaSignatureFile(path, "image/png"), "image/png");
    writeFileSync(path, Buffer.concat([Buffer.from("<html>nope</html>"), Buffer.alloc(1024, 1)]));
    assert.throws(() => assertMediaSignatureFile(path, "image/png"), /signature|do not match/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("completeUpload validates a streamed file without loading the whole video into the signature check", async () => {
  const home = mkdtempSync(join(tmpdir(), "postpath-upload-sig-"));
  const env = { POSTPATH_NO_BROWSER: "1", SOCIAL_MCP_DESK_PORT: "49331", SOCIAL_MCP_OAUTH_PORT: "49332" };
  const engine = createEngine({ home, env });
  const desk = createDeskServer({ engine, env, port: 49331 });
  const payload = Buffer.concat([PNG_HEADER, Buffer.alloc(128 * 1024, 3)]);
  try {
    await desk.start({ open: false });
    const upload = await engine.createUploadUrl({ filename: "large.png", mime: "image/png", size: payload.length });
    const put = await fetch(upload.upload_url, {
      method: "PUT",
      headers: { "content-type": "image/png" },
      body: payload,
    });
    assert.equal(put.status, 200);
    const body = await put.json();
    assert.equal(body.asset.size, payload.length);
    const stored = engine.store.getAsset(body.asset.id);
    assert.equal(readFileSync(stored.media_path).length, payload.length);
    assert.equal(readMediaSignaturePrefix(stored.media_path).length, 64);
  } finally {
    await desk.stop();
    rmSync(home, { recursive: true, force: true });
  }
});
