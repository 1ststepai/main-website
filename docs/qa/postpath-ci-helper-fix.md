# CI regression: opt-in actual-client helper

Failed baseline: f12320c8226d9c30679f6efde8747a064ca64f82, CI run50924951368, job157202657422. Root npm test uses node --test, which discovers helper files under test directories as well as *.test.js.

Exact failure: packages/social-mcp/test/helpers/codexReadOnlyProbe.js:5 executed its top-level missing-argument check during test discovery and threw `Error: Pass the explicit temporary postpath-fresh-owner-* fixture directory.` Node reported that helper subtest failed with exit1. It was a functional entrypoint regression, not an owner/MCP permission assertion. Reproduced locally with `node --test packages/social-mcp/test/helpers/codexReadOnlyProbe.js` before changing it: exit1,0pass/1fail.

Fix: actual-client execution now requires explicit `--probe-codex` plus the existing canonical temporary fixture argument. Passive import/test discovery performs no token issuance, filesystem lookup, model invocation or subprocess launch. Existing fixture-boundary, read-only scope, trust and owner permission checks stay intact. Copyable onboarding command updated. The new helperEntrypoints.test.js checks discovery exit0/no client startup and explicit probe-without-fixture fails before client startup. No test glob narrowing, assertion removal or failure suppression.

Verification run serially because root and package suites share fixed fixture ports:
- Targeted helper discovery + regression test:2passed.
- Full root Windows suite:308tests,307passed,1failed,0skipped. Only unchanged test/desktopDevice.test.js:74 DPAPI test is blocked by Windows PowerShell execution policy before credential.ps1 can execute. No policy/signing bypass or test change.
- Full package suite:77passed,0failed/skipped.
- Diff check passed. New-head GitHub CI is the Linux full-check evidence; its result is reported in the draft after completion.

The first local combined attempt mistakenly ran both suites at once and had fixed-port EADDRINUSE collisions; those runs were discarded as verification. Both full suites were rerun serially; no port workaround or production process change was used.
