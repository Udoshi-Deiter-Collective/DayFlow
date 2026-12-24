---
phase: 01-homeserver-sessions
plan: 01
subsystem: database
tags: [matrix, messenger, postgres, triggers, rls, ed25519, config]

requires: []
provides:
  - "RelayConfig.messenger: checked settings, null while the flag is off"
  - "MessengerStore contract with a memory and a Postgres version"
  - "Migration 007: identities, devices, revocation queue and the triggers that fill it"
  - "scripts/messenger-keys.mjs: keys and secrets for relay and Synapse"
  - "docker-compose.messenger-test.yml: throwaway Postgres on 127.0.0.1:28432"
affects: [01-02, 01-03, 01-04, 01-05, 01-06]

tech-stack:
  added: []
  patterns:
    - "Revocation is captured by database triggers, not by application code"
    - "Lock order: account, device, refresh sessions, mapping"
    - "Queue rows carry a version; complete and reschedule act only on the version they claimed"

key-files:
  created:
    - services/relay/src/messenger/config.ts
    - services/relay/src/messenger/identifiers.ts
    - services/relay/src/messenger/store.ts
    - services/relay/src/messenger/memory-store.ts
    - services/relay/src/messenger/postgres-store.ts
    - services/relay/src/db/migrations/007_messenger.sql
    - scripts/messenger-keys.mjs
    - deploy/docker/docker-compose.messenger-test.yml
  modified:
    - services/relay/src/config.ts
    - services/relay/src/test-helpers.ts
    - .env.example

key-decisions:
  - "Device and account triggers lock the live refresh sessions before deleting mappings, so a concurrent sign-out cannot deadlock"
  - "localhost is refused as server name beside an https public URL, with or without a port"

# MSG-151, MSG-152 and MSG-153 are advanced here but need plans 03 to 06 before they are met.
requirements-completed: []

duration: 10min
completed: 2026-12-24
---

# Phase 1 Plan 01: Relay foundation Summary

**Messenger settings that refuse to boot half configured, random Matrix identifiers, and Postgres triggers that queue a Matrix revocation on all nine paths that end a DayFlow session**

## Performance

- **Started:** 2026-12-24T11:18:28Z
- **Tasks:** 3 of 3
- **Files:** 15 (12 created, 3 modified). `config.test.ts` was listed in the plan but needed no change; the new cases are in `messenger/config.test.ts`

## Accomplishments

- With the flag off, the relay's configuration is unchanged apart from `messenger: null`. With it on, every missing or malformed value is named, and no message contains a value.
- A revocation is queued in the same transaction as the change that caused it, including an account purge. A rollback queues nothing.
- `openDevice` and revocations take row locks in a fixed order. No race in the tests leaves a mapping behind.

## Task Commits

1. **Task 1: Settings, key script and identifiers** - `9d42b33`
2. **Task 2: Store contract and memory store** - `934cce7`
3. **Task 3: Migration 007 and the Postgres store** - `2cccf0e`

## Verification

| Check | Result |
|-------|--------|
| Task 1 verify command | Exit 0; 135 passed, 9 skipped; the key script prints 9 lines |
| Task 2 verify command | Exit 0; 158 passed, 9 skipped |
| Task 3 verify command, without a database | 163 passed, 50 skipped |
| Task 3 verify command, live Postgres 17 | Exit 0; 213 passed, 0 skipped |
| Live suite repeated 8 times | 213 passed each time |
| Branch coverage of `src/messenger/` with the live database | 98.1% (D-19 asks for 80%) |
| Baseline before the plan | 99 passed, 9 skipped |

The race tests were checked by removing locks for one run each. Without the refresh session lock in the triggers, 2 tests fail with a deadlock; without the device lock, 1 fails; without the share locks, 4 fail. The files were restored afterwards.

No existing test file changed. No `dayflow-messenger-test` container or volume remains.

## Deviations from Plan

**1. [Rule 1 - Bug] Deadlock between sign-out and revocation**
- **Found during:** Task 3
- **Issue:** The plan says revocation paths lock in the order account, device, refresh sessions, mapping. With the triggers as specified they did not: a device revocation or suspension locked the mapping before the refresh sessions, while a sign-out locks them the other way round. Postgres would then abort one of the two, possibly the revocation.
- **Fix:** `messenger_on_device_revoked` and `messenger_on_account_closed` lock the live refresh sessions first. Two live tests cover it.
- **Commit:** `2cccf0e`

**2. [Rule 3 - Blocking] `store.ts` started in Task 1**
- `identifiers.ts` returns `MatrixDevice`, which the plan places in a Task 2 file. Task 1 created `store.ts` with that type only.
- **Commit:** `9d42b33`

**3. [Process] One commit per task instead of separate RED and GREEN commits**
- D-20 requires passing tests before every commit, so a failing test cannot be committed. Each test file was run and seen to fail before its implementation; the failure was a missing module, not a failed assertion.

## Notes for Later Plans

- `enqueueRevocation` on a queued row raises the version and makes it due now, but keeps `attempts`. A backoff based on `attempts` therefore continues from the old count.
- `claimDue` and `reschedule` take milliseconds as a 32-bit integer in Postgres (about 24 days at most).
- The memory store has no triggers; callers must use `endSessions`.
- The trigger functions pass the forced RLS on `matrix_devices` because the owner role is a superuser, as the existing `admin_*` functions do.

## Not Proven Here

- Nothing has run against Synapse; ending a real Matrix session is covered by later plans.
- Migration 007 has not been applied to a database with existing data. Its number must be checked again after a rebase onto main.

## Self-Check: PASSED
