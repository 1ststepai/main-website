# Recording + reviewed transcript/cue workflow

Continues draft #111 from d734f94; that baseline CI passed run 50918985809. No hosted restart, account connection, provider call, model call, payment or publishing.

## Shared import

Owner home -> Import and review now accepts either an explicitly selected text file or pasted owner-supplied transcript/reviewed export. The paste entry requires no browser file-URL permission. Optional recording reference JSON accepts only basename, SHA-256, byte count, original timestamp and duration. A cue sheet is an array of owner-chosen `start_seconds`, `end_seconds`, `label`; up to 20 ranges, validated within declared duration. Recording bytes are not silently read/uploaded. Paths and unknown recording fields are rejected.

Example recording reference (synthetic repo fixture):

```json
{"name":"fixture.mp4","sha256":"d74fb2927a66372d6aa9e3c68c2db14f0aa76683836965b292ae076f82f518d1","bytes":11244,"last_modified":"2026-12-21T00:00:00Z","duration_seconds":3}
```

Cue example: `[{"start_seconds":0.5,"end_seconds":1.5,"label":"Owner reviewed excerpt"}]`.

The same `import_source` MCP tool accepts optional `recording` and `cues` fields. Brand, text, channel selection, recording checksum and cue ranges determine stable source identity. Renames do not duplicate or overwrite edits; another brand produces a separate source. Original owner-supplied timestamp and exact cue seconds persist. Reference state is explicitly OWNER_SUPPLIED_REFERENCE_NOT_STAGED, not a generated clip or live-ready media.

## Explicit local clip export

Existing FFmpeg and ffprobe were available on this Windows PC; nothing installed. The owner-only CLI (not a remote path-reading tool):

```text
node packages/social-mcp/bin/export-source-clip.js --home EXISTING_TEST_WORKSPACE --brand alpha --source RETURNED_SOURCE_ID --recording EXPLICIT_SELECTED_RECORDING --cue 0
```

It selects the source only within that brand/workspace, validates the selected file's checksum/size, rejects symlink/junction ancestors, copies verified bytes to a temporary isolated input, probes actual duration, then exports the exact cue to `media/source-exports/BRAND/SOURCE/`. Outputs are stable and never overwrite different existing artifacts. No network protocols, shell interpolation, model service, folder scan or scheduler. One FFmpeg thread; local source limit 256 MB, clip range at most 60 seconds; video input required for MP4 export. Audio-only references are retained but this video export is not claimed for them. Missing FFmpeg means no clip, not fake success.

The receipt includes source/brand ID, original checksum, owner-supplied source timestamp separately from observed selected-file timestamp, exact cue, output checksum, probed duration and LOCAL_CLIP_EXPORTED_NOT_PUBLISHED. An exported local clip is not automatically attached, approved, uploaded or dispatched. The next owner step is to inspect/play it and explicitly stage/select it for the existing review draft; changing media invalidates approval. A polished recording picker, large-file transfer and one-click media attachment remain future work.

## Exact evidence

- `recording.test.js`: stable recording IDs and timestamps, two brands, rename dedupe, malformed reference/path/range rejection. Actual local FFmpeg export from the existing three-second inert fixture produced an approximately one-second .5-1.5s MP4; ffprobe checked duration. Original SHA-256 and mtime unchanged. Matching re-export reused output. Checksum mismatch rejected; junction output rejected where OS permits link creation. Actual CLI entry executed in isolated test workspace and returned LOCAL_CLIP_EXPORTED_NOT_PUBLISHED. Temporary outputs removed after verification.
- `sources.test.js`: actual official SDK client now imports recording metadata/cues through the real tool schema; same owner HTTP queue/edit/approval/cancel/restart/offline assertions retained.
- Full package suite: 75 passed, zero failed/skipped locally. Script syntax and diff checks passed.
- Actual browser manual-compatible entry: pasted synthetic transcript, recording reference and .5-1.5s cue; import created X/LinkedIn review drafts. Edited X in the UI, reimported, received 'Existing import reused; edits and approvals preserved'; source ID and revised caption remained. Switching to Beta showed no imported sources; switching back restored Alpha only. No approval/publish action performed. Full fixture-only screenshot emitted inline; durable screenshot export limitation unchanged. File chooser permission was never enabled or bypassed. Fixture server stopped after review.

This is an actual local recording-reference/clip-export slice, not proof of private social upload, automatic clip selection/transcription, public client discovery or always-on availability. Previous real-account/release gates remain open.
