---
phase: 02-contacts-safety-policy
plan: 02
subsystem: database
tags: [messenger, safety, postgres, contacts, invites, blocks, age-bands, migration]

requires:
  - phase: 01-07
    provides: "Migration 007 with refresh families and messenger_end_expired"
  - phase: 02-01
    provides: "Pair rules, safety settings and the decision function"
provides:
  - "Migration 008: seven tables, 7 helper functions and 20 functions for the relay role"
  - "SafetyStore with createPostgresSafetyStore(pool, settings) and createMemorySafetyStore({ relay, messenger, settings })"
  - "createMemoryMessengerState(now), shared by both memory stores"
  - "PolicyFacts.deleted: a group member in neither list causes a refusal (D-48)"
  - "describeSafetyStore and createActors, test support for both stores"
affects: [02-03, 02-05, 02-06, 02-07, 02-09, 02-10]

tech-stack:
  added: []
  patterns:
    - "Tables without grants: the relay role calls functions that take the caller from the transaction"
    - "SET row_security = off, so that a function fails instead of silently finding nobody"
    - "One set of cases for the Postgres and the memory store"

key-files:
  created:
    - services/relay/src/db/migrations/008_messenger_contacts.sql
    - services/relay/src/messenger/contacts-migration.test.ts
    - services/relay/src/messenger/safety-store.ts
    - services/relay/src/messenger/postgres-safety-store.ts
    - services/relay/src/messenger/memory-safety-store.ts
    - services/relay/src/messenger/memory-safety-store.test.ts
    - services/relay/src/messenger/safety-store-actors.ts
    - services/relay/src/messenger/safety-store-cases.ts
    - services/relay/src/messenger/safety-store.pg.test.ts
  modified:
    - services/relay/src/messenger/policy.ts
    - services/relay/src/messenger/policy.test.ts
    - services/relay/src/messenger/memory-store.ts
    - services/relay/src/messenger/upgrade.pg.test.ts

key-decisions:
  - "Ending an account's sessions first locks its accounts row, so a session being opened is waited for and ended too"
  - "A room job is claimed in one statement and described in the next, so it cannot miss the block it belongs to"
  - "A name without an account counts as deleted, also one the relay never gave out"

requirements-completed: []

completed: 2026-12-24
---

# Phase 2 Plan 02: Contacts, invites, blocks and age bands Summary

**The database keeps the contact and safety rules itself, also under concurrent requests, and the relay role reaches the new tables through functions only**

No route or policy endpoint uses the store yet, so the relay behaves as before. MSG-155, MSG-156 and MSG-158 are therefore not marked complete.

## Commits

1. **D-48 in the decision function** - `e376b3d`
2. **Task 1: Migration and the Postgres store** - `661b460`
3. **Task 2: One set of cases for both stores** - `3625b76`, isolation fix `d6338d7`

## Verification

| Check | Result |
|---|---|
| Task 1 verify command | Exit 0; 25 tests |
| `lint`, `typecheck`, `boundaries`, `test:relay` before every commit | Exit 0; at the end 735 passed, 193 skipped (these need a database) |
| `pnpm test:messenger:integration`, before the Task 1 commit | Exit 0; 353 live tests in 12 files, none skipped; 22 and 20 Python tests |
| The same on `3625b76` | **Exit 1**; 352 passed, 1 failed, see below |
| The same on `d6338d7` | Exit 0; 353 passed, none skipped |
| `safety-store.pg.test.ts` | 124 tests, 0 skipped |
| Migration number 008 | Free on this branch, on main and in the production folder |
| 007 and the two Phase 1 store tests | Unchanged |

### Were the tests able to fail?

**D-48:** six new policy tests failed on the old `decide`. `deviceTargets` needed no change: it already dropped a target in neither list.

**SQL:** 14 protections were removed one at a time, each on a fresh database.
- 12 made a test fail at once: the account, pair and invite locks, expiry, the check on acceptance, blocks in one and in both directions, review, `deleted`, `row_security`, and deviations 1 and 3.
- The claim of deviation 2 passed at first. A stronger test now fails with the plan's SQL.
- A lock on refresh sessions that I had added passed too. It protected nothing, so it was removed.

With the pair lock removed, accept against block still ends safely, because of the row locks. Two other race tests need the pair lock.

### The failed run

Vitest ran the files in another order. Sessions left by an earlier file were still in the database, and one case counts how many `endDisallowedSessions` ends: 11 instead of 1. Ending them was right, so only the test was wrong. It now starts without them. With one foreign session put in place, the old test fails and the new one passes.

## Deviations

### The plan's SQL had three defects

The first comes from the lock order that `openDevice` uses.

1. **[Rule 1] A session being opened could survive a review.** The functions that end sessions could not see a mapping that was not committed yet. A person whose messaging had just been turned off could have kept that session. A new helper, `messenger_end_account_sessions`, locks the accounts row first. So there are 7 helpers, not 6.
2. **[Rule 1] A room job could lose its block.** `messenger_claim_room_jobs` could return the version of a new block with `is_blocked` false. The worker would then have completed the job without leaving the room or updating the ignore list. The policy would still have refused messages.
3. **[Rule 1] Redeeming could deadlock with the purge of the inviter.** Reproduced. The redemption now locks the inviter's account before the invite.

### Other changes

4. **[Rule 2] Every function has `SET row_security = off`.** `matrix_identities` forces RLS. If the owner of the functions ever stopped bypassing it, `messenger_policy_facts` would have called living people deleted, and the policy would have ignored them. Now it fails.
5. **`endDisallowedSessions` goes account by account in a fixed order**, so that two relays starting together do not deadlock.
6. **D-48:** `messenger_policy_facts` returns `deleted`. The Postgres store refuses an answer that lacks any part.
7. **Same lock timeout as 007**, as instructed.
8. **`upgrade.pg.test.ts` changed.** It expected 007 to be the last migration, so it now stops there. No expected value changed. One new test applies 008 to that database: with a locked table, then normally, then a second time.
9. **One extra file**, `safety-store-actors.ts`, because the cases alone are over 800 lines.
10. **No separate RED commits**, because every commit must pass the gates.

## Notes for Later Plans

- **02-03:** `openDevice` does not check the band. Read the profile again after the Matrix login, as planned. The lock from deviation 1 is safe only together with that check.
- **02-03:** The store rejects a name that is empty, over 40 characters or holds `@`. It accepts blanks and a full-width at sign, so `readMessagingName` must refuse those.
- **02-03:** Give both memory stores one `createMemoryMessengerState(now)`. Otherwise a review ends no session in tests.
- **02-05:** `policyFacts` puts a name that the relay never gave out into `deleted`, because it cannot tell the two apart. In a group such a member is passed over. The route must therefore refuse malformed names and names of other servers itself.
- **02-06:** A job can have `isBlocked` and `isUnignore` both true, after an unblock and a new block. The block must win.

## Not Proven Here

- No live run through Synapse uses these rules yet.
- The inviter's limit of 20 waiting requests can be passed by a few when several people redeem at the same instant. The plan accepts this, and a comment says so.
- A block that hits the purge of the same person can fail with an error instead of the silent answer. It is not tested. Trying again gives the normal answer.
- Nothing was measured with thousands of accounts. The pair rules and limits still wait for counsel (H-5).

## Self-Check: PASSED
