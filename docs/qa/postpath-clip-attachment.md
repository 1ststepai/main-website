# Scoped local clip attachment evidence

Continues existing draft #111 after c1b7e71; no production action. Local-only scope: the web/desktop owner UI and MCP use the same existing store, asset records, post IDs and content hash. No cloud transfer, live connector or second queue.

## Runnable owner path

1. Import selected transcript/reference/cues into an existing brand via Import and review or `import_source`.
2. Explicitly run the local `export-source-clip.js` command documented in postpath-recording-workflow.md. It now registers the verified export as an immutable source/brand asset and returns its safe asset ID and SHA-256. Rerun reuses matching output/ID. It does not attach automatically.
3. In `/owner/sources`, choose an available local clip on that source's YouTube review draft and click Attach selected clip. The picker contains only this brand/source's registered clips. The existing YouTube adapter is the supported local-file operation for this slice; X/LinkedIn video attachment is not claimed.
4. Review the exact ID/checksum and decoded video on the same draft or its existing owner approval page. Attach/replacement uses existing updateDraft and revokes approval. `media_checksums` participates in content hash, so a different clip is a different review revision. Removing media clears its old path. Raw paths/URLs are rejected for imported draft media updates.

MCP: `list_source_clips({profile_id,source_id})`, then `attach_source_clip({profile_id,post_id,asset_id,sha256})`. Standard posts:read/drafts:write scopes apply. Both tools use actual existing engine/store; no arbitrary path registration tool exists. `get_post_status` and owner HTTP return the same attachment/revision.

## Integrity and access

Registration is local exporter-only. Selected generated file must remain within canonical `media/source-exports/BRAND/SOURCE/`, with no symlink/junction path ancestors. Registration, attachment, preview and dispatch verify expected bytes/checksum. Missing/changed files become unavailable and cannot dispatch; no automatic retry or implied success. Scoped clips cannot be borrowed by another brand/source or by an unrelated draft. Asset DTOs expose ID/checksum/relative owner-preview URL, not a path input.

Scoped `/media/assets/:id` now requires the existing owner boundary and no-store, then integrity checks the file before returning video. Existing unscoped media behavior is preserved. Owner approval page includes checksum and video preview but the video bytes remain owner-protected.

## Exact fixture evidence

- 76 package tests passed, zero skipped/failed locally. New sourceAttachment.test.js uses real FFmpeg fixture exports, official SDK client and actual owner HTTP routes. It checks anonymous preview/attach401, scoped list isolation, shared attachment IDs/checksums and exact content hash, successful authenticated video bytes/no-store, rendered approval `<video>` and checksum, replacement revokes approval, cross-brand rejection, raw path rejection, tampered preview409, missing asset unavailable and dispatch blocked with zero provider calls. Existing symlink, recording, approval/cancel/restart and receipt tests retained.
- Actual browser `/owner/sources` in disposable fixture: chose registered clip and attached through the UI. Video decoded with readyState4, duration1s, 1280x720 and null video error. Displayed asset `clip_87f7971f6d29f8f76c2ba993dd6e6450`, SHA-256 `cac10ad80a2b5a5e8991d09cfb47f4ba5c0931c3b532ac2662900b4ce2e97da1`, matching the local exporter receipt. Fixture-only screenshot emitted inline. Document width/scroll width both1011; no horizontal overflow. Fixture stopped afterward.
- Reproduce rendered preview: `node packages/social-mcp/test/helpers/sourceAttachmentPreview.js --preview-source-attachment`. It uses only the committed inert three-second test clip, temporary storage, blocked publisher network and stopped due loop. Stop with Ctrl+C. No browser permission change needed.

## Separate frontend boundary

This attaches and previews on the same local worker instance. A separately hosted web frontend cannot read a PC's media directory or treat a local preview URL as an accessible cloud asset. It needs a separately designed authenticated transfer/relay and worker availability contract; none was introduced or deployed here. Real owner channel confirmation, provider proof, worker recovery, release and external media transfer remain outside this fixture-only task.
