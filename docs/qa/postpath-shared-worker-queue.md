# Authenticated shared worker queue acceptance

Continues main-website draft #111 and existing linked Brand Command Center draft #3. Prior #111 head3d2ce1783c12f15b2c725c35a6e8122d6b44e646 CI passed run50921615496. No deployment, tunnel, restart, live publish, cloud transfer or credential copying.

## Local supported architecture

The existing Streamable HTTP MCP server exposes `get_review_queue({profile_id})` under posts:read. It projects one persisted brand queue into safe IDs, account identity, content hash, exact owner-approval validity, stored status, receipt verification and clip ID/checksum/availability. It never returns OS media paths, OAuth credentials or source-original text. Owner approval remains in the existing owner desk. The worker observation timestamp expires after30seconds; responding does not mean always-on, due timer active, provider ready or published.

The actual Brand Command Center SDK client uses that tool through its existing authenticated connection. Its owner-protected `/api/postpath/queue?brand=stp` route returns an allowlisted DTO and no-store. The compact read-only section inside existing owner home requires an explicitly selected brand and manual refresh. No polling, copied scheduler or persistent alternate queue. Brand changes clear old evidence and ignore a late response for a previous brand. Evidence ages to stale after30seconds; missing/malformed/future timestamps fail closed. Unconfigured/unavailable/auth failure means unknown queue/dispatch status, never an empty healthy queue or publish success.

No browser-to-localhost fetch bridge is added: browser -> same-origin dashboard API -> existing server-side SDK -> explicitly configured MCP endpoint. The dashboard uses its existing owner gate; PostPath retains separate OAuth and owner approval. No social tokens or owner cookies are copied into the browser/AI context. Media bytes remain protected on the worker; metadata does not make a local URL accessible from a separate hosted frontend.

## Reproducing real entry-point acceptance

From the isolated Brand Command Center checkout, point POSTPATH_TEST_PACKAGE to the isolated main-website packages/social-mcp directory; set POSTPATH_RUNTIME_QUEUE=1 and run `npm test` after `npm run build`. The test creates fresh temporary stores, fake owner passcodes and ephemeral OAuth grants; starts only test-owned loopback servers; blocks all publisher transport; kills its own processes and removes temporary state. Do not point this test at production credentials or restart the hosted origin.

`test/sharedQueue.test.mjs` uses the actual dashboard lib/postpath.ts Client, an independent official MCP SDK Streamable HTTP Client, actual owner HTTP sign-in/approval and actual built Next API route. It proves the same source draft/post ID, approved content hash and clip checksum; second mapped brand empty; SDK edit revokes approval visible from dashboard; no home path/media_path/token in DTO; anonymous Next request401, signed-in request200/no-store, unmapped brand400; invalid backend credential and stopped worker unavailable with no successful publication inference; zero publisher calls. A copied committed inert MP4 is used as registered clip metadata for this integration fixture; actual generated FFmpeg clip acceptance remains in the main clip tests, not falsely claimed by this fixture.

The route test found a real same-origin login regression: Next's internal URL host differed from the actual loopback Host. The dashboard now compares Origin against actual Host plus the request protocol, rejects malformed/cross-origin requests, and does not trust forwarded-host headers. This preserves the gate and permits legitimate same-origin local sign-in. Direct API cookie tests are not a new browser/client-app certification.

Main package:76passed. Dashboard:9passed, no skips, including actual Next route mode. Dashboard lint/build passed. Explicit runtime-access and runtime-fixture tests pass, including the new queue API denied503 without live auth and403 in synthetic fixture mode. Existing dependency release gates in dashboard #3 remain; no package change or audit suppression.

## Exact hosted boundary

This is loopback integration proof on one computer, not a deployed front door. A truly separate hosted frontend still needs an approved reachable worker endpoint/relay, its authentication/consent and workspace trust contract, bounded media transfer, availability/reconciliation semantics and release approval. The known hosted origin502 recovery/overdue queue remains unverified under the no-restart limit. No public tunnel, firewall change, new service or infrastructure was introduced. Live account/channel confirmation and provider delivery verification remain pending.
