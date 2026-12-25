---
phase: 03-encrypted-client-core
plan: 23
status: live test not run
completed: 2026-12-24
---
# Phase 3 Plan 23: Recovery key screens Summary

K1 to K6, X1 and I1 follow a pure state table (`keyFlow.ts`); `keySession.ts` holds the key and runs the work. Nothing starts before the last two groups are typed correctly.

## Commit
`ed068a2`, shared with 03-22.

## How it behaves
- The key is in memory only, never in an event, in storage or in telemetry; the Privacy Curtain hides it.
- After an uncertain end the real state decides: done, finish with the same key, a new key with a notice, I1, or "unclear".
- Closing K1 or K2 asks first, also if the browser closes the dialog by itself (`ui/Dialog.tsx` opens it again).
- Closing during K3 lets the work go on; the browser asks before the page is left.
- Whatever leads to starting again shows "Starting again isn't possible yet".

## Checks
Unit tests for the state table, the session and the key texts. Browser tests: keyboard only, every way to close, 200% zoom, forced colours, axe in both themes at 1280 and 320px. They use a pretended package.

## Not run: Task 3, the live test in the built app
It needs files of 03-07, which this branch lacks, so it lies beside this file as `03-23-live-test.patch`. After merging `feature/messenger`:

    git apply .planning/workstreams/messenger/phases/03-encrypted-client-core/03-23-live-test.patch
    pnpm test:messenger:integration integration/browser-app-setup.itest.ts

It was type-checked and linted against both branches combined, which have no conflicts. Its helpers ran against a pretended relay, from the topbar to the opened package. No real key was made in the app yet.

## Deviations
- D1 with the reason `no_recovery_key` starts K1 with "setup didn't finish", until plan 25 builds D1.
- L1, L2 and P1 share one stand-in screen; "Devices and recovery key" on K4 is hidden until D1 exists.

## Bookmarked
- A1, A2, D1, N1, R1 and W1 throw until their plans: once messages are on, opening the dialog again fails before 03-29.
- With 03-07 the package's JS is about 361,100 of 368,640 B, so 03-24 to 03-30 have about 7.5 KB.
- K4 does not yet show the state of the backup for `seen` and `no_backup`.
