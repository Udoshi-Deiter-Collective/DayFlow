---
phase: 02-contacts-safety-policy
plan: 12
subsystem: security
tags: [messenger, safety, matrix, to-device, ci, postgres, gap-closure]

requires:
  - phase: 02-11
    provides: "Phase 2 after its code review, and the goal verification (02-VERIFICATION.md)"
provides:
  - "A group of two whose contact has ended takes in nobody, whether or not the room job has run"
  - "Device messages to other people hold only what matrix-js-sdk 45.4.0 sends"
  - "pnpm test:relay:database: all relay tests on a throwaway Postgres 17, also in CI"
affects: [phase-3, phase-6]

tech-stack:
  added: []
  patterns:
    - "device_messages.py: one rule per type, with an exact set of keys and a form for each value"

key-files:
  created:
    - deploy/synapse/dayflow_policy/device_messages.py
    - deploy/synapse/dayflow_policy/tests/device_samples.py
    - deploy/synapse/dayflow_policy/tests/test_device_messages.py
    - scripts/test-relay-database.mjs
  modified:
    - services/relay/src/messenger/policy.ts
    - deploy/synapse/dayflow_policy/to_device.py
    - services/relay/integration/rooms.ts
    - services/relay/vitest.config.ts
    - .github/workflows/ci.yml
    - scripts/ci-local.mjs

key-decisions:
  - "D-60 and D-61, in 02-CONTEXT.md"
  - "Comparing emoji between two people is allowed, because Phase 3 plan 03-19 needs it; QR codes are not"

requirements-completed: []

completed: 2026-12-24
---

# Phase 2 Plan 12: Closing the warnings of the goal verification Summary

**Two people who parted cannot reopen their "group" of two with a second account, a modified client can no longer send readable text in device messages, and CI runs the 253 database tests it used to skip**

## Commits

1. **Plan and verification report** - `a5105b8`
2. **Task 1: Groups of two (W-1)** - `4674e9c`
3. **Task 2: Device messages (W-2)** - `3266f98`
4. **Task 3: Reliable database tests** - `8b14a3f`
5. **Task 4: Database tests in CI (W-3)** - `ba2c740`
6. **Task 5: Records (W-4, W-5)** - `057a2e4`

## What changed

**Task 1.** `hasEnded()` in `policy.ts`: if exactly two living people have joined a group and are no longer in contact, `member_invite` and `member_join` are refused. Whoever is only invited does not count. Groups of three or more, deleted accounts, and a person alone in a room work as before. The live test holds the job back and gets the same answers after a removal and after a block; Ben's refused invitation looks like his refused message.

**Task 2.** The types and forms come from the source of matrix-js-sdk 45.4.0 and its Rust part (matrix-sdk-crypto-wasm 19.3.1, matrix-sdk-crypto 0.21.0, ruma-events 0.36.0). Allowed to other people: `m.room.encrypted` (Olm), `m.room_key.withheld`, and `m.key.verification.*` for comparing emoji. Requests for keys and secrets go only to one's own devices, so they are not allowed to others. The check is per device, comes before the relay is asked, and never causes an error. The log gets one line without names or types.

**Task 3.** There were two separate causes:

- `pool.end()` returns while its connections are still closing, and `WITH (FORCE)` then ended them (57P01). Postgres now waits for them.
- A second failure appeared in the runs before the fix: a test timed out after 60 seconds. It adds 20,000 rows, and if Postgres had last counted a nearly empty table, its plan compared every row with every other (200 million comparisons, 12 seconds a round, seen with `auto_explain`). The test now runs `ANALYZE` first.

With a database configured, vitest runs the relay's files one after another.

**Task 4.** `pnpm test:relay:database` starts the pinned image, creates the roles with `01-roles.sh`, runs all relay tests, fails if any was skipped, and removes the container. The CI job `relay-database` and `pnpm run ci` call the same script, and `ci-ok` needs the job.

**Task 5.** STATE.md asks the product owner about D-30 and D-56 beside D-45. Outdated lines and the H-6 row are corrected.

## Evidence

| Check | Result |
|---|---|
| D-60 unit cases on the old policy | 108 failed |
| Live tests for D-60 and D-61 on the old code | 17 of 20 failed; the other 3 check what must get through |
| The same on the new code | 20 of 20 passed |
| Messages made by two real clients of the SDK, three rounds of 110 | All allowed |
| `pg.test` with the two flags, before the fix | 5 of 12 runs failed: 2 with 57P01, 3 with the timeout |
| The same after the fix | 8 of 8 passed, 229 tests each, no 57P01 |
| Without the flags | Passed; no two files overlapped. With the new setting removed, they overlapped and the run failed |
| `pnpm test:relay:database` | Exit 0; 1553 of 1553 passed, none skipped |
| The same with a filter that leaves tests out | Exit 1, "Only 1 of 7 tests ran" |
| `lint`, `typecheck`, `boundaries`, `security:workflows` | Exit 0 |
| `pnpm test:relay` | 1300 passed (1156 before), 253 skipped |
| Python tests | 22 and 144 passed (22 and 120 before) |
| `pnpm test:messenger:integration` in full, on `057a2e4` | Exit 0; 663 live tests in 27 files, none skipped (643 in 27 before) |

The CI job has not run on GitHub. Its commands ran locally.

## Mutations

- **Policy (7):** all caught.
- **Device messages (28):** 26 caught at once. Two in the MAC object were not (more than two entries, and any name for a key). A test was added, and both are now caught.

## Changed older assertions

| Where | Old | New |
|---|---|---|
| `policy.test.ts`, `member_invite` "group: a contact" and "group: beside an adult who blocked them"; `member_join` "group: an adult beside a minor contact", "group: beside an adult they blocked" and "group: invited by a contact" | Allowed, with two people in the room who are not contacts | Allowed, and those two are contacts. The old situation is now refused (D-60) |
| Same tables, neighbouring refused cases | The same two people | Also contacts, so that they are refused for the reason they name |
| `test_to_device.py`, `test_policy.py` | Any content, sender without a device | Content in the form of an Olm message, sender with a device |
| `rooms.ts`, `toDeviceBody` | `{ from: userId }` | An Olm-shaped message |

## Deviations

1. **Synthetic samples.** The plan wanted the real clients' messages as test samples. The secret scan in CI could take their keys for secrets, so the tests build made-up values in the same forms. The real ones were checked once, as shown above.
2. **A second cause of failing database tests** was found and fixed (Task 3). It may also explain the timeouts noted in 02-11.
3. **BRANCH_PROTECTION.md keeps its eleven required names.** `relay-database` is required through `ci-ok`, as `integration` already is, so no setting on GitHub has to change.
4. **The first live run failed in one place** (109 of 110 passed). The test compared two refusals that Synapse words differently, because one falls before it looks at the room. The test now compares with Ben's refused message.
5. **D-60 and D-61 were recorded in the commit of Task 2.**

## For plan 03-01 and later

- `toDeviceBody` no longer takes the sender, and `olmMessage()` makes valid content. A test that sends anything else to another person will find that it does not arrive.
- 03-01 changes `dayflow_policy/README.md`, `to-device.itest.ts` and `to-device-guard.itest.ts`, which this plan changed too. `lookups.py` is unchanged.
- Its live test with the real SDK ("both exchange keys") is the first automatic check that `device_messages.py` fits the SDK. **An SDK upgrade needs a check of that file first**, because a mismatch is dropped without an error. Synapse then logs "A device message has a form that is not allowed".
- 03-19 can compare emoji between two people (`m.sas.v1`). A start by QR code is dropped.
- Calls (Phase 6) send device messages of their own and must be added.

## Still open

- **Product owner:** D-45, and D-30 with D-56.
- **What can still carry hidden data** in device messages: ciphertext, keys, IDs, a time, and the choice of fixed names. The list is in `deploy/synapse/README.md`.
- **Two people who never were contacts** and are the last in a larger group cannot add anyone. The facts do not tell them apart from two who parted.
- **The live suite is not in CI.** 02-VALIDATION.md makes a run by hand a condition for merging.
- **ROADMAP.md** and the counters in STATE.md are left to the orchestrator.

## Self-Check: PASSED
