---
phase: 01-homeserver-sessions
plan: 07
subsystem: api
tags: [matrix, messenger, sessions, revocation, expiry, postgres, docker-compose, apache, logging]

requires:
  - phase: 01-05
    provides: "Messenger routes, service and revocation hooks"
  - phase: 01-06
    provides: "Live test stack, including the built relay"
provides:
  - "DayFlow access tokens carry their refresh family (claim fid); principals expose familyId, null for older tokens"
  - "MessengerStore.openDevice takes the family; new isSignedIn and endExpired"
  - "MessengerService.startSession takes the family; new endOwnSession, which can reject"
  - "messenger_end_expired(limit) and matrix_devices.expiry_check_at in migration 007"
affects: [02-contacts-safety-policy, 03-encrypted-client-core, 08-launch-readiness]

tech-stack:
  added: []
  patterns:
    - "A look for expired rows stores when each row is due next, so it stays bounded and indexed"
    - "The test overlay must not set what docker-compose.yml should set"

key-files:
  created:
    - services/relay/src/crypto/tokens.test.ts
    - services/relay/src/auth/sessions.test.ts
    - services/relay/src/messenger/upgrade.pg.test.ts
    - services/relay/integration/compose.itest.ts
  modified:
    - services/relay/src/crypto/tokens.ts
    - services/relay/src/auth/sessions.ts
    - services/relay/src/db/migrations/007_messenger.sql
    - services/relay/src/messenger/store.ts
    - services/relay/src/messenger/postgres-store.ts
    - services/relay/src/messenger/memory-store.ts
    - services/relay/src/messenger/service.ts
    - services/relay/src/messenger/routes.ts
    - services/relay/src/messenger/revocation-worker.ts
    - deploy/docker/docker-compose.yml
    - deploy/docker/docker-compose.messenger-test.yml
    - deploy/apache/matrix.dayflow.my.conf.example

key-decisions:
  - "One revoked session ends its refresh family for messaging, even if a concurrent refresh added another"
  - "The expiry look takes the device lock with SKIP LOCKED: it waits for nobody, and no sign-in can fall between check and deletion"
  - "The example Matrix proxy logs no client address"
  - "The Compose relay joins the messenger network and Synapse leaves the internal one"

requirements-completed: []

completed: 2026-12-24
---

# Phase 1 Plan 07: Gap closure Summary

**A Matrix session now belongs to one DayFlow sign-in: it needs that sign-in's refresh family to be live, and ends when the device's last sign-in expires**

There was no PLAN file. The work came from `01-REVIEW.md`, `01-VERIFICATION.md` and decisions D-28 to D-30.

## Commits

| Finding | Commit |
|---|---|
| WR-01, D-28 | `cb8eaeb` |
| WR-03, D-30 | `86a6b05` |
| WR-02, D-29 | `380a63a` |
| IN-01, and 007 on existing data | `33cf656` |
| WR-04 | `8bb685d` |
| WR-05 | `67f5a20` |
| IN-02 | `1b6c54f` |

## What changed, and how each test was seen to fail

"Before" means the new test ran against the old code. "Broken" means one line of the fix was changed for one run and then restored.

**WR-01.** Tokens are signed in two places, `issueSessionForDevice` (email, passkey, OAuth) and the refresh. Both set `fid`, and the type of `signAccessToken` requires it. There is no password sign-in, and TOTP and device approval issue no token: the pending device keeps its own. The store checks the family under its locks, and the service checks it again after the Matrix login. A token without the claim gets `MESSENGER_SESSION_ENDED`.
- Before: 9 tests failed, among them "signed in twice, signed out" with 200 instead of 401.
- Broken: ignoring the family failed 4 Postgres tests and 3 unit tests. Leaving out the recheck failed 1.

**WR-02.** Each mapping stores the earliest time at which its sign-ins can all have expired. Once a minute the worker takes due mappings, 100 at a time, moves those with a live sign-in to their next date and deletes the others. The existing trigger queues the logout. Locked rows are left for the next minute.
- Broken: without the device lock, 3 race tests failed. Without `SKIP LOCKED`, the function waited for other transactions and 6 failed. Without the live check, 5 failed. Without the call in the worker, 5 unit tests failed.
- A live test ends a session on the real Synapse after its sign-in expired. Its limit is 75 seconds, not 60, because the look comes once a minute.

**WR-03.** The route uses `endOwnSession`, which rejects. Before: 200 instead of 500. The nine revocation paths still pass their "queue fails" tests.

**WR-04.** The access log holds time, method, status, bytes and duration. The log lines are inside the tested block. `LogLevel crit` is needed too: below it, Apache writes the path and address of refused requests.
- Before: with the `combined` fields the test failed. With the new format but no `LogLevel crit`, it still found 5 of 7 forbidden values.

**WR-05.** `docker-compose.yml` sets `http://synapse:8008` for its relay. The test overlay no longer does. Before: the built relay did not start. A new test reads the shipped file with only the two database passwords set.

**IN-01.** Done: `SET LOCAL lock_timeout = '5s'` in 007. The runner wraps each file in a transaction, so the setting ends with it and a failure leaves nothing behind. Broken: without it, the migration hung and 5 tests failed.

**IN-02.** Done. Before: Synapse could connect to Postgres. Now it can connect to neither Postgres nor Redis, by name or by address.
- **This touches the default stack slightly.** Without the profile, `docker compose config` differs in two points, both on `relay`: the address above and the extra network `messenger`, which is otherwise empty. Postgres and Redis are unchanged.

**007 on existing data.** A new database gets 001 to 006, an account, five devices, and live, expired and revoked sign-ins. 007 then changes no existing row, judges each old sign-in correctly, and ends sessions when one expires or is revoked.

## Verification

| Check | Result |
|---|---|
| `lint`, `typecheck`, `boundaries`, `test:relay` before every code commit | Exit 0; at the end 384 passed, 68 skipped (these need a database) |
| `pnpm test:messenger:integration` on `1b6c54f` | Exit 0; 228 live tests in 11 files, including the 68; 22 and 20 Python tests |
| Containers, volumes and networks left | None |

## Deviations

**1. Existing tests changed.** `openDevice` and `startSession` have a new argument, so their calls in three test files pass it.
- In two Postgres tests ("refuses a missing, suspended or leaving account" and "refuses a device after sign-out ...") the call after a new sign-in now names that sign-in. They used the old one, which was the defect.
- `migration.test.ts` lists the new function.
- `built-relay.itest.ts` signs its token with the family.
- No expected value changed. No existing test matched token claims exactly.

**2. [Rule 2] A sign-out that overlaps a refresh.** The review noted that the session added by the refresh stays live. For messaging this is closed: one revoked session ends the family. The DayFlow sign-in itself still has this older race, because D-28 excludes changes there. **It needs its own fix.**

**3. No separate RED commits**, because every commit must pass the gates.

## Notes for Later Plans

- Plan 02-03 changes `startSession` and `recheck`. `recheck` now also reads `isSignedIn`, and ends the mapping only if it is still its own.
- `createMessengerHarness().drainLater()` also looks for expired sign-ins.
- `signIn(email, { cookie: who.deviceCookie })` signs in again on the same device.
- An operator who shortens `expires_at` by hand must also set `matrix_devices.expiry_check_at`.

## Not Proven Here

- **One unexplained test failure.** In one full run before the last commit, `policy.itest.ts` got 403 instead of 200 for a new room while the stub should have allowed it. The cause was not found, because Synapse's log was not kept. It did not come back in 16 repeats of that file, 276 further rooms, or the two later full runs. It refused, so it failed closed.
- Passkey and OAuth sign-ins were not run with the claim end to end. A test covers the function they both call.
- The expiry look ran with 30 due sessions and 6 callers, not with thousands.
- The proxy file is still an example. TLS and the production host were not involved.
- Synapse still cannot reach a relay on the host (D-27, Phase 8).

## Self-Check: PASSED
