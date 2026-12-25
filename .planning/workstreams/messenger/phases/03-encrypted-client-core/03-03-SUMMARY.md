---
phase: 03-encrypted-client-core
plan: 03
subsystem: build
tags: [messenger, licences, budgets]
provides:
  - "security:licenses, in CI, ci-local and check"
  - "Budgets for the SDK, the wasm and the growth of the initial chunks"
affects: [03-05, 03-21, 03-22]
requirements-completed: []
completed: 2026-12-24
---

# Phase 3 Plan 03: Licences and Size Budgets Summary

**The SDK is lazy, measured and AGPL-free, and the build fails if the two initial chunks grow by more than 1,024 bytes together**

Commits: `5916f90` (licence gate), `5d9f56f` (lazy chunk and budgets).

| gzip bytes | Base `95beb3c` | After 03-03 | After 03-04 | Limit |
|---|---|---|---|---|
| `main` | 93,582 | 93,664 | 93,661 | |
| `WorkspaceApp` | 64,067 | 64,066 | 64,078 | |
| Growth of both | | 81 | 90 | 1,024 |
| SDK and crypto loader | | 347,765 | 352,323 | 368,640 |
| Crypto wasm | | 1,809,089 | 1,809,089 | 1,992,294 |

## Each gate was seen failing (all reverted)
- About 1.3 KB of random text in `main` alone, in `WorkspaceApp` alone, and about 0.7 KB in each: growth breach three times
- `WorkspaceApp` chunk missing; a second wasm file: failed
- Ceilings of 300,000 and 1,800,000: both breached
- Static import in `WorkspaceApp.tsx`: growth breach, SDK marker found in `WorkspaceApp`
- Licence gate: AGPL package three levels deep, no readable licence, no packages, no `matrix-js-sdk`: exit 1 (in the test)

## Deviations
1. SDK markers may appear in no file but the two SDK chunks, not only not in the three named ones.
2. No automated test that today's dialog downloads nothing: the web app has no component tests. `available={false}` is fixed in `WorkspaceApp.tsx`. Bookmarked for 03-22.

## Self-Check: PASSED
