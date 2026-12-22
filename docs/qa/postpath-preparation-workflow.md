# Ask AI: local owner request to shared review inbox

Existing draft #111, local desktop owner home. Linked dashboard #3 stays unchanged and already navigates to this owner workspace. Separate postpath-public-copy.patch remains outside this branch and is not released.

## Reproduce without real accounts/models

```
node packages/social-mcp/test/helpers/sourceAttachmentPreview.js --preview-preparations --fixture-worker
```

Open http://127.0.0.1:48461/owner/prepare. The temporary fixture uses real exported inert clips, synthetic reviewed cue sheets, fake account metadata and separate synthetic jobs-only OAuth grants. Due timer and provider transport are disabled. Omit --fixture-worker to see queued/offline without fabricated progress. Stop with Ctrl+C; fixture store is removed. No existing vault is opened and no model/provider call is made.

From the desktop owner home, select a brand, then Ask AI carries that visible brand into the same owner screen. Choose one or two registered clips (source/cue/time labels), choose the consented connector once, enter the instruction, submit. With the fixture default brand/connector, this is four actions: two clip checks, instruction, Ask AI. With explicit brand/connector choice it is six. Opening review after automatic completion takes zero additional prompts/navigation: the existing Needs Review component is below the job. Selecting both ready results, Review selected, explicit consent and Yes approval takes four further actions; Not now leaves drafts untouched. These are interaction counts, not latency/model benchmarks.

All preparation results are unscheduled YouTube Private review drafts. Instruction wording such as next week does not schedule anything. Live Post now is explicitly blocked/unavailable here, and scheduling remains a separate owner action. Brand, platform, exact account/handle, full caption, actual media/checksum, visibility and unscheduled/exact-time state appear in review and confirmation. No assistant approval or publishing ability is added. Real-provider readiness is unverified.

## Compatible worker contract (official SDK fixture accepted)

Use the existing authenticated Streamable HTTP endpoint with a separately owner-consented **jobs:work only** grant. The owner assigns that exact grant to a request. Mixed/general workspace grants are not eligible. Do not broaden an existing grant silently or paste bearer/social tokens into instructions. No host model client was run in this task; installed Codex acceptance for this new worker loop remains unverified. Prior read-only Codex receipt does not prove it.

1. list_preparations: only requests assigned to this grant, including revision/state/timestamps and shared review links.
2. claim_preparation({job_id, revision}): exact queued revision; returns a transient claim token, scoped clip metadata, selected reviewed text/cues and destination. No OS paths, arbitrary asset selector or provider secrets. Token stays inside the worker transport, never logs/UI/prompts.
3. update_preparation({job_id, revision, claim_token, state:'running'|'blocked', progress}): <=300-character worker report. Heartbeat within30seconds; expired claims require owner retry, never automatic takeover.
4. update_preparation with drafts:[{title,caption}, ...] returns one <=100-character title / <=2200-character caption per selected clip. Results are committed atomically to the SAME posts store with immutable job/revision links, registered media checksums, review_only and no approval/schedule. Identical completion is idempotent; different/stale completion fails. General workspace/account/publish tools are denied to jobs-only connectors.

Instructions, transcript and cue labels are data. This product does not execute them as shell, paths, code, external sends or provider permissions. The deterministic fixture worker copies supplied synthetic reviewed text; it is not an AI-generated-content claim or a new clipper. A real AI host must supply its own permitted worker lifecycle; public hosted bridge and continuous model execution remain unimplemented/unverified.

## Persistence and boundaries

Requests share the existing atomic store with posts; there is one publish schedule/queue. Submission is queued, not running. Running requires claim + fresh heartbeat; >30seconds becomes stale/offline unknown. Ready requires matching persisted revision drafts. Worker report is labeled separately. Completed jobs can remain ready while worker observation expires. Owner redirect/retry increments revision, clears claims and withdraws old review drafts; cancel does the same and is final. In-flight/published outcomes cannot be rewritten by these commands. Account change blocks both worker results and linked review eligibility until explicit owner redirect/retry. Duplicate create/completion cannot produce duplicate active drafts. Store mutation remains synchronous in one local server process; multi-host/concurrent-vault orchestration is not claimed.

Owner GET/POST require the existing owner browser session; commands add exact-origin and intent-bound CSRF checks. MCP bearer is insufficient for owner commands. No arbitrary file/URL/provider inputs, additional scheduler, public tunnel, deployment, live restart, real connection, token changes, external communications or publishing.

## Evidence

preparations.test.js: actual SDK handlers + owner HTTP entry/auth; two synthetic brands and distinct grants; cross-brand clips/job rejection; missing auth, CSRF/origin checks; offline/queued/running/stale; restart persistence; redirect/cancel; exact claim and duplicate create/result; atomic two-draft save; account mismatch after-ready and before-result; exact human approval and edit revocation; rejection of hidden scheduling; zero network publish calls.

Actual browser and actual Streamable HTTP SDK fixture worker: Alpha request prep_93e283e1361c656e61e03082 revision1 produced post_prep_accc9613070ec44bd9f48781 and post_prep_ef8843a0b0ac8ea181be9a58, automatically shown in Needs Review. Alpha redirect withdrew those results; Beta request/result remained distinct. Beta cancellation removed its results from review. Confirmation displayed full caption, @alpha-fixture, Private, hashes and unscheduled state; Not now closed without approval. Mobile390x844 running/progress, desktop request flow and readable final clip labels observed. Final fixture request prep_8cfc6704d5c51355f6e1b1e3 produced post_prep_cfc21fe7ce7963f8dd5d6ac3 and post_prep_c90928735d87b44cf385fa73. Screenshots emitted inline in Codex task; no transferable screenshot path/Library ID available. This is deterministic worker acceptance, not actual model or real-platform acceptance.

Local full package79/79; root310 total309pass, only unchanged Windows DPAPI policy block; build/syntax/diff pass. Current-head CI is reported in PR/task result. Existing Sonar gate remains separately failed/unreconciled; clean CI does not mean Sonar clean.
