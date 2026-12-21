# 05-FIX: A reload must not leave the board on simple ordering

**Type:** Deviation fix (Rule 1, bug). The orchestrator sanctioned it during Phase 05 execution. It is not a numbered plan.
**Scope:** `apps/web/src/store-host/opfs-open.ts` (new), `opfs-open.test.ts` (new), `db-worker.ts`, and the new e2e gate `apps/web/e2e/workspace-reload-store.a11y.spec.ts`. No changes to `workspace/engine/*`, the shell, or any file owned by 05-17/05-18.
**Commits:** `c663f01` (fix + unit tests), `f84b049` (e2e gate)

## Symptom

`workspace-overrides.a11y.spec.ts:109` ("a mute survives a reload and stays shelved as muted") failed intermittently. After `page.reload()` the engine chip never reached live/follower. It showed:

```
data-engine-status="failed"
title="Simple ordering: Failed to execute 'createSyncAccessHandle' on 'FileSystemFileHandle': Access Handles cannot be created if there is another open Access Handle or Writable stream associated with the same file."
```

This is a real user bug, not only a flaky test. Any reload or fast navigation could leave the board on simple ordering for the rest of the session.

## Root cause

On reload, the new document gets the `dayflow-store` Web Lock as soon as the old document unloads. The old document's DB worker is torn down later, and it keeps its opfs-sahpool sync access handles until then. The new leader's DB worker calls `installOpfsSAHPoolVfs` while those exclusive handles are still held. Chromium throws `NoModificationAllowedError`, the worker's boot promise rejects, and `liveEngine` calls `fail()`. The stub then serves the board until the next reload.

### Evidence

All evidence comes from temporary diagnostic specs. They were deleted before the commits.

1. **Hold-time probe.** An init script started a blob worker in every new document. It looped on `createSyncAccessHandle()` for the store's DB file (the only pool file over 8 KB), closed the handle immediately, and recorded how long the first success took after document start. Results on the pre-fix build, 30 reloads with 6 parallel browsers:
   - 18 runs: the handle was free at once (1 attempt, 2–14 ms).
   - 12 runs: the handle was still held for 577–1428 ms (202–491 failed attempts).
   - Every run that ended `failed` (9 of 30) was one of the long holds (858–1428 ms). Short holds always ended live.
   - Long holds occurred with and without a preceding mute, so they are not specific to that test.
2. **Worker trace.** `Worker` was wrapped to log creation and `terminate()`. In the failing pages, the page had exactly one DB worker. It was created and then terminated about 300 ms later by `fail()` → `teardown()`. The previous page's DB worker was never terminated by the app. It died with its document. So the competing handle holder is the previous document's worker, not a second worker in the same page.
3. **Pool intact, next reload fine.** After a failure, the OPFS pool directory still had all 6 files, including the 315 392-byte DB. The next reload came back `live`. The contention is transient.
4. **No-write reload loop.** 120 reloads without a preceding write: 0 failures. With a mute and a 750 ms settle: 7 of 30 failed. The hold is longest when the old worker is busy at unload. The 750 ms settle lines up with post-write ingest and locale work. This is a correlation, not a proven mechanism.

### A latent data-loss hazard

This was found while reading sqlite-wasm 3.55.0's `installOpfsSAHPoolVfs`. With the default `preserveOnInitFailure: false`, a failed init calls `removeVfs()`. That runs `removeEntry('.opaque', { recursive: true })` on the pool directory.

In the failures we observed, the old worker still held the DB handle, so the delete was refused and the store survived (evidence item 3). But suppose the old worker releases its handles between the failed acquire and the `removeVfs()` call. Then the delete succeeds and the user's whole store is wiped without any notice. Holds that end at an arbitrary moment within ~1.4 s make that window real, even if it is rare.

## Fix

`store-host/opfs-open.ts`:

- `isAccessHandleContention(err)` returns true when the error name is `NoModificationAllowedError`, or when the message matches "Access Handles cannot be created" / "another open Access Handle". Any other error is not contention.
- `retryOnContention(attempt, { now, sleep, policy })` retries only on contention. Waits start at 50 ms and double up to a 1 s cap. It gives up when the elapsed time plus the next wait would exceed 5 s. The time spent inside attempts counts toward that budget. On giving up, it rethrows the last error unchanged. Any other error fails at once. The clock and sleep are injected.
- `openSahPool(install, name, deps)` installs with two options:
  - `preserveOnInitFailure: true`: a failed attempt only unregisters the VFS and releases its own handles. It never deletes the pool. This closes the hazard above.
  - `forceReinitIfPreviouslyFailed: true`: sqlite-wasm caches a failed init per VFS name. Without this option, every retry in the same worker would return the cached rejection.

In `db-worker.ts`, `boot()` now opens the pool through `openSahPool` with real time (`performance.now`, `setTimeout`).

Nothing changes in the engine. While the worker retries, the first DB request is pending, so `bootLeader` stays in `seedDefaultSources`. The chip therefore stays on "Starting…" and the stub serves `rank()`. The retry is bounded at 5 s plus the time of the last attempt, so the boot can never hang. The 05-10 engine-client timeouts are untouched. If the budget runs out, the error reaches `fail()` exactly as before and the board falls back to simple ordering.

### Considered and rejected: releasing the store on `pagehide`

The worker got a `shutdown` message (close the DB, then `pauseVfs()`, reopen on the next request). The client posted it on `pagehide`. Measured with the open-wait instrumentation, 30 reloads per variant:

| Variant | Reloads that needed at least one retry |
| --- | --- |
| With the pagehide release | 10 of 30 |
| Without it | 4 of 30 (under higher machine load) |

There was no measurable benefit. The dying worker often never runs the message. It also adds a hazard: a request that arrives after the shutdown reopens the pool inside the dying worker. It was removed to keep the fix minimal. The bounded retry alone is enough.

## Tests

- `opfs-open.test.ts`: 13 deterministic tests (fake clock and sleep).
  - Contention is detected by name or by message, and nothing else matches.
  - The wait sequence is `50, 100, 200, 400`.
  - The 1 s cap and 5 s budget give exactly `50…800, 1000×3` waits, totalling 4550 ms ≤ 5000.
  - Slow attempts count toward the budget.
  - A non-contention error fails at once, including after an earlier retry.
  - An injected policy is honoured.
  - `openSahPool` passes `preserveOnInitFailure` and `forceReinitIfPreviouslyFailed`, retries the install, and surfaces other failures unchanged.
- `workspace-reload-store.a11y.spec.ts` (new e2e gate): mute, then three reloads, each after a 750 ms settle. Every reload must come back live with "1 muted".

## Verification

Repeat runs use a scratch Playwright config on port 4398 with `--workers=6`.

| Run | Before (32027f8) | After |
| --- | --- | --- |
| `workspace-overrides` test :109, `--repeat-each=20` | **2 / 20 failed** (load avg ~5–9) | **0 / 20** (load avg ~27) |
| `workspace-overrides` whole spec, `--repeat-each=20` (100 tests) | **5 / 100 failed**, all :109 | **0 / 100** (load avg ~29–41) |
| `workspace-reload-store` (new), `--repeat-each=20` | **4 / 20 failed** (`"failed"`) | **0 / 20** |

The "after" runs ran under noticeably higher machine load than the "before" runs, so the result is conservative.

Checks run before the commits:

| Check | Result |
| --- | --- |
| `pnpm typecheck` | exit 0 |
| `pnpm test` | 1401 passed, 1 skipped (baseline 1388 + 13 new) |
| `pnpm check:actions` | clean |
| `pnpm test:core:coverage` | 457 passed |
| `pnpm boundaries` | no violations |
| `pnpm boundaries:core-purity` | OK |
| `pnpm build` (dist deleted first) | OK |
| `pnpm test:perf` | passed |
| `pnpm test:bundle` | clean |
| `biome check . --diagnostic-level=error` | only the 2 existing errors (`public/alpha/orbit.js`, `public/alpha/world-atlas.js`) |
| Playwright a11y project | 81 / 81 passed (80 existing + the new gate) |
