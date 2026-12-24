---
phase: 01-homeserver-sessions
plan: 05
subsystem: api
tags: [matrix, messenger, fastify, revocation, policy, logging, redaction]

requires:
  - phase: 01-01
    provides: "MessengerConfig, memory and Postgres stores"
  - phase: 01-02
    provides: "deploy/synapse/contract/policy-requests.json"
  - phase: 01-03
    provides: "Matrix client, revocation worker, messenger service"
provides:
  - "GET /v1/messenger/status, POST and DELETE /v1/messenger/session"
  - "POST /v1/internal/messenger/policy, which always denies in Phase 1"
  - "ctx.messenger?.endSessions on every path that ends a DayFlow session"
  - "createMessengerHarness: the whole relay with memory stores and a fake Synapse"
affects: [01-06]

tech-stack:
  added: []
  patterns:
    - "Hidden routes answer 404 in onRequest, before the token and the body"
    - "Messenger routes have their own error handler, which repeats neither body nor database error"

key-files:
  created:
    - services/relay/src/messenger/routes.ts
    - services/relay/src/messenger/policy-route.ts
    - services/relay/src/messenger/http.ts
    - services/relay/src/messenger/test-harness.ts
    - services/relay/src/messenger/routes.test.ts
    - services/relay/src/messenger/policy-route.test.ts
    - services/relay/src/messenger/revocation-paths.test.ts
  modified:
    - services/relay/src/server.ts
    - services/relay/src/index.ts
    - services/relay/src/auth/sessions.ts
    - services/relay/src/admin/auth.ts
    - services/relay/src/admin/routes.ts
    - services/relay/src/routes/devices.ts
    - services/relay/src/routes/account.ts
    - services/relay/src/logger.ts
    - services/relay/src/logger.test.ts
    - services/relay/tsconfig.json
    - services/relay/tsconfig.test.json

key-decisions:
  - "The policy secret is checked before the body is read"
  - "A failed messenger request logs the error's name and code only"

# MSG-151, MSG-152, MSG-153 and MSG-157 hold in unit tests; plan 01-06 checks them live.
requirements-completed: []

completed: 2026-12-24
---

# Phase 1 Plan 05: Relay endpoints and revocation Summary

**Approved devices get a Matrix session from the relay, nine ways of losing DayFlow access end it, and the policy endpoint refuses everything**

## Performance

- **Tasks:** 3 of 3
- **Files:** 18 (7 created, 11 modified)

## Accomplishments

- With the flag off, status says unavailable, the other endpoints answer 404 and Synapse is never called.
- Each of the nine paths ends exactly the right Matrix devices without a timer. With Synapse down or the queue failing, each answers as it does without the messenger.
- A run at trace level through all messenger routes, an outage and an error text that repeats the signed token leaves no key, token or Matrix identifier in the log.

## Task Commits

1. **Task 1: Endpoints and wiring** - `c8f7db8`
2. **Task 2: Revocation paths** - `5ebce70`
3. **Task 3: Log canary and coverage** - `6390adb`

## Verification

| Check | Result |
|-------|--------|
| Task 1 verify command | Exit 0; 314 passed, 50 skipped |
| Task 2 verify command | Exit 0; 350 passed, 50 skipped. The new file was run 4 more times: 36 passed each time |
| Task 3 verify command | Exit 0; 351 passed, 50 skipped; branches 94.33% (250/265) |
| `pnpm test:messenger:integration` | Exit 0; 181 live tests, 22 and 20 Python tests |
| Baseline before the plan | 287 passed, 50 skipped (these need a live database) |

Acceptance criteria are met. The Task 1 check on changed test files prints nothing rather than `config.test.ts`, because plan 01-01 never needed to change that file. In `logger.test.ts` only an import line changed besides the new test.

Some tests were checked by breaking the code for one run each. The files were restored afterwards.

| Change | Tests that failed |
|--------|-------------------|
| Hooks removed from `auth/sessions.ts` / `devices.ts` / `account.ts` / `admin/routes.ts` | 4 / 2 / 3 / 11 |
| Cancelling a deletion also ends sessions | 1 |
| Pending devices allowed | 1 |
| Policy endpoint under the general rate limit | 1 |
| Matrix device ID added to a warning | 1 |
| Synapse's error code logged unchecked | 1 |

## Deviations from Plan

**1. [Rule 2 - Missing critical] Own error handler for messenger routes (`http.ts`)**
- **Issue:** The relay's general handler returns the JSON parser's message, which can quote the body and is also stored as telemetry. It logs database errors whole, and those can quote a row. Both could hold Matrix IDs (D-13).
- **Fix:** Fixed messages; the log gets the error's name and code only.
- **Commit:** `c8f7db8`

**2. [Rule 2 - Missing critical] The secret and the flag are checked before the body is read**
- A caller without the secret gets 401 whatever it sends. With the flag off, a broken body also gets 404.
- **Commit:** `c8f7db8`

**3. [Rule 3 - Blocking] Shared test harness, and two tsconfig files**
- Three test files need the same relay with a fake Synapse. `test-harness.ts` is kept out of the build like `fake-matrix.ts`.
- **Commit:** `c8f7db8`

**4. [Process] No separate RED commits**
- D-20 requires passing tests before every commit. The tests of Tasks 1 and 2 were run and seen to fail first (28 and 20 failures). The Task 3 test passed at once, because the code already logged nothing sensitive; the last two rows above show that it can fail.

## Notes for Later Plans

- A body without a supported content type gets 415, not 400.
- The limit of 10 session requests per minute counts per client address, like the relay's other limits, not per account.
- Signing out with an old refresh cookie ends the Matrix session of that device, even if the device has signed in again since.
- `createMessengerHarness().drainLater()` moves the store's clock one minute ahead and drains the queue.

## Not Proven Here

- The routes have not run with the Postgres store or a real Synapse, and the policy module has not called the relay's own endpoint. Plan 01-06 covers these.
- `index.ts` was type-checked but not started, so the real start-up and shutdown with the messenger on are untested.
- The 50 skipped relay tests need a live database and were not run in this plan. The code they cover did not change.

## Self-Check: PASSED
