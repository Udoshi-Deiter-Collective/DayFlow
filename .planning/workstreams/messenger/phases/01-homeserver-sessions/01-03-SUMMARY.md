---
phase: 01-homeserver-sessions
plan: 03
subsystem: api
tags: [matrix, synapse, messenger, jwt, revocation, retry, concurrency]

requires:
  - phase: 01-01
    provides: "MessengerConfig, MessengerStore with versioned revocation queue, newMatrixIdentifiers"
provides:
  - "createMatrixClient: login and logout against Synapse, with failures that carry no secrets"
  - "createRevocationWorker: retries a revocation until Synapse confirms the logout"
  - "createMessengerService: startSession and endSessions with the ordering rules"
  - "createFakeMatrix: a fake Synapse for tests, kept out of the build"
affects: [01-04, 01-05, 01-06]

tech-stack:
  added: []
  patterns:
    - "Account, device and mapping are checked again after every login attempt"
    - "Worst-case sum of the worker's constants is written beside them"

key-files:
  created:
    - services/relay/src/messenger/matrix-client.ts
    - services/relay/src/messenger/fake-matrix.ts
    - services/relay/src/messenger/revocation-worker.ts
    - services/relay/src/messenger/service.ts
  modified:
    - services/relay/tsconfig.json
    - services/relay/tsconfig.test.json

key-decisions:
  - "The backoff is capped at 30 seconds whatever the attempt count; retry_after_ms is honoured up to 10 minutes"
  - "A drain stops when a whole batch fails, for any reason"
  - "The check after the login also runs when the login failed"

# MSG-151, MSG-152 and MSG-153 are advanced here but need the routes and the live suite.
requirements-completed: []

duration: 7min
completed: 2026-12-24
---

# Phase 1 Plan 03: Session broker Summary

**Matrix login and logout over injected fetch, a revocation worker whose worst case is 55 seconds after Synapse returns, and a session service that checks again after each login**

## Performance

- **Tasks:** 3 of 3
- **Files:** 9 (7 created, 2 modified)

## Accomplishments

- The signed token lives 60 seconds, goes only to the internal URL and is never returned. Failures carry a reason, a status, a checked error code and a delay.
- A re-queued revocation keeps its old attempt count, so it can start at the longest backoff. The 30-second cap keeps it within the limit.
- A revocation that overtakes a login is queued again, and the session is not handed out.

## Task Commits

1. **Task 1: Matrix client** - `49b7603`
2. **Task 2: Revocation worker** - `0ec15c1`
3. **Task 3: Session service** - `b0b6dbd`

## Verification

| Check | Result |
|-------|--------|
| Task 1 verify command | Exit 0; 197 passed, 50 skipped |
| Task 2 verify command | Exit 0; 261 passed, 50 skipped |
| Task 3 gate | Exit 0; 287 passed, 50 skipped |
| Task 3 coverage command | Exit 0; branches 95.52% (192/201) |
| All acceptance criteria | Met |
| Baseline before the plan | 163 passed, 50 skipped (these need a live database) |

The 60-second test has 50 waiting rows and an outage of 10 minutes plus 0 to 40 seconds, one case per second. Further tests cover a row queued again after 2,000 attempts, and a row claimed by a relay that crashed.

Some tests were checked by breaking the code for one run each. The file was restored afterwards.

| Change | Tests that failed |
|--------|-------------------|
| Backoff cap raised to 60 seconds | 39 |
| Kick during a drain ignored | 1 |
| No check after the login | 8 |
| Check, but no new queue entry | 4 |
| Same Matrix device ID reused | 5 |

## Deviations from Plan

**1. [Rule 2 - Missing critical] The check after the login also runs when the login failed**
- **Issue:** The plan returns `unavailable` at once on failure. If a revocation overtook a login whose answer was lost, the mapping is gone and nothing would queue that device again. It would stay open on Synapse, although nobody holds its tokens.
- **Fix:** Step 4 runs after every login attempt. If the device is still current, the mapping stays as planned.
- **Commit:** `b0b6dbd`

**2. [Rule 2 - Missing critical] Upper limit of 10 minutes on `retry_after_ms`**
- A larger value does not fit the 32-bit database column, and an absurd one would hold a revocation back for days. The delay of about 333 seconds seen in research is still honoured in full.
- **Commit:** `0ec15c1`

**3. [Rule 1 - Bug] A drain stops when no row of a batch succeeded, not at the first sign of an outage**
- With the plan's wording, one user for whom Synapse always answers 500 would stop every drain it is part of. If an outage starts in the middle of a batch, the drain now tries one more batch.
- **Commit:** `0ec15c1`

**4. [Process] One commit per task instead of separate RED and GREEN commits**
- D-20 requires passing tests before every commit. Each test file was run and seen to fail first, on a missing module rather than a failed assertion.

## Notes for Later Plans

- `startSession` rejects if the database fails, also after a login. The route must turn that into a 500 without details.
- A sign-out during a login gives `replaced`, because the device itself is still approved.
- The worker does not drain on `start()`. Rows left by an earlier run wait for the first tick, at most 5 seconds.
- After `stop()`, `kick()` does nothing until `start()` is called again.
- `createFakeMatrix` also takes `now`, for tests with their own clock. `beforeNextLogin` runs its hook once.

## Not Proven Here

- Nothing has run against a real Synapse, and the service has not run with the Postgres store. Plan 01-04 and later cover both.
- The 5-second timeout was tested by checking the signal passed to `fetch`, not by waiting.
- The 60 seconds are shown for 50 waiting rows and fast answers. Thousands of rows would also meet the login limit in Synapse, and a `retry_after_ms` above about 45 seconds breaks the target by design. The planned `rc_login` values should never produce one.
- If Synapse handles a login only after the relay gave up on it, and a revocation finished in between, that Matrix device can stay open. The relay never received its tokens, so nobody can use it.

## Self-Check: PASSED
