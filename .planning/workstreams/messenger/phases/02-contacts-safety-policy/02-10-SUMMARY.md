---
phase: 02-contacts-safety-policy
plan: 10
subsystem: testing
tags: [messenger, safety, flag-off, coverage, records]

requires:
  - phase: 02-09
    provides: "Live proof with the shipped relay"
provides:
  - "flag-off.test.ts: the relay without the messenger, checked for every route and setting of Phase 2"
  - "Checklist, requirements, validation and state after the full run"
affects: [phase-3, phase-4, phase-6, phase-7, phase-8]

tech-stack:
  added: []
  patterns:
    - "Stores that note every use and fail, passed through BuildServerOptions"

key-files:
  created:
    - services/relay/src/messenger/flag-off.test.ts
  modified:
    - services/relay/src/messenger/postgres-store.ts
    - services/relay/src/messenger/safety-store.pg.test.ts
    - docs/DayFlow-Messenger-Plan.md
    - .planning/workstreams/messenger/STATE.md
    - .planning/workstreams/messenger/REQUIREMENTS.md
    - .planning/workstreams/messenger/phases/02-contacts-safety-policy/02-VALIDATION.md

key-decisions:
  - "MSG-155, 156, 158 and 159 stay unticked: the server part is shown, and each names what is open"
  - "Ending the Matrix sessions of an account always takes the account lock first, which extends D-52"

requirements-completed: []

completed: 2026-12-24
---

# Phase 2 Plan 10: Flag-off test, full run and records Summary

**With the messenger off, the relay hides all 20 routes of Phase 2 and touches no store, timer or Synapse; the repeated live runs found one deadlock, which is fixed; the records name what is still open**

The flag-off test passed at the first run, so the wiring needed no fix. One product file changed, because of the deadlock below.

## Commits

1. **Task 1: Flag-off test** - `334a844`
2. **Task 2: Records** - `b6b5419`
3. **Fix found by the live runs: account lock** - `9f505c2`

## Verification

| Check | Result |
|---|---|
| `lint`, `typecheck`, `boundaries`, `test:relay` before each commit | Exit 0; 1041 passed; 236 skipped at the end (these need a database and run live) |
| Unit coverage of `src/messenger` | Exit 0; branches 91.39% (1062/1162), statements 96.04%, on the final code |
| `pnpm test:messenger:integration` in full, before the fix | Exit 0; 617 live tests in 27 files, none skipped; 22 and 120 Python tests |
| The same with coverage, before the fix | All 617 passed, but **exit 1** on the coverage limit, because I had added `report-store.ts`, which also holds the memory store |
| Only the Postgres tests, with coverage, before the fix | **Exit 1**; 1 of 211 failed with a deadlock, see below |
| In full with coverage as planned, on the final code | Exit 0; 618 live tests in 27 files, none skipped; 22 and 120 Python tests; branches 85.71% (30/35) |
| `pnpm --filter @dayflow/relay build` | Exit 0 |
| Task 2 verify command | Exit 0 |
| No deletions in older relay tests outside the messenger, since `42333ab` | **One line**, see deviation 2 |
| Containers, volumes and networks left | None; the three production containers kept running |

The parts of the Task 1 verify command ran as separate commands. All live runs ran one after the other.

**Was the flag-off test able to fail?** Seven changes were made one at a time, in a copy outside the repository: a route not hidden, a lost header, a lost entry in the list, stores built anyway, a store used at the start, a timer, and settings read anyway. Each made it fail.

## The deadlock

"does not deadlock with sign-outs, expiry, closing and other relays" in `safety-store.pg.test.ts` failed once. It is older than this plan and had passed in every full run of this plan.

- **Cause, from the Postgres log:** `endSessions` and `messenger_end_disallowed_sessions` deleted the same rows of `matrix_devices` in a different order. The other paths that delete several of these rows lock the account first, or skip rows that are locked. `endSessions` did neither.
- **Effect:** Postgres stops one of the two. Either a sign-out could not end the Matrix session at once (the database triggers still queue it, and `DELETE /v1/messenger/session` answers 500), or the relay could not start. No session or message was let through.
- **Fix:** `endSessions` takes the account lock first, as D-52 asks of everything that ends DayFlow sessions.
- **Proof:** with 1,500 rounds instead of 30, the old code failed in both of two runs, and the new code passed. A new case, "endSessions waits for a session being opened, and ends it", also failed on the old code.

## What each tick rests on

`cases` means `safety-store-cases.ts`, which runs in memory (`memory-safety-store.test.ts`) and on Postgres (`safety-store.pg.test.ts`).

| Ticked item | Test |
|---|---|
| Private invites on the server | `contacts.itest.ts`: "write to each other, and the invite works only once", "cannot use an invite that has expired". `cases`: "for an expired link" (72 hours), "for a revoked and for a used one" |
| Minor and adult only by code | `minors-and-groups.itest.ts`: "%s and %s by %s: %s" (12 cases). `cases`: "for an expired code" (5 minutes) |
| Contact states | `cases`: "works by link", "works by code", "lets the inviter decline, and either side ask again later", "give the other person the same answers" (removal and block) |
| Age band, limited and audited | `age-gate.itest.ts`: "gives no session without an allowed band, and leaves no trace", "ends the review, and both records name the admin". `cases`: "allows one change in 365 days", "turns messaging off when an adult becomes younger, until an admin has looked" (with the history) |
| Policy endpoint | `policy-route.test.ts`: "refuses callers without the exact secret, before reading the body". `proxy.itest.ts`, relay proxy: "refuses %s, even with the right secret" |
| Rules in the module | `create-room.itest.ts`: "is refused with %s". `contacts.itest.ts`: "cannot create, invite, join, send or reach a device". `minors-and-groups.itest.ts`: "works on Synapse, and nobody can be the 51st" |
| Block: rooms, messages, invitations | `contacts.itest.ts`: "holds at once, while the rooms are still as they were", "through the API ends the direct room within 60 seconds, without a reason" |
| Report intake | `reports.itest.ts`: "is stored byte for byte and encrypted, about the right account", "is listed without content, and each read leaves one record", "is not shown when the record cannot be written" |
| Abuse limits | `cases`: "allows 10 invites a day, also when they were revoked", "allows 3 invites a day in the first 7 days", "allows 20 waiting requests" (both sides) |
| Policy matrix, direct calls | `policy.test.ts`; `cases`: "%s invites %s by %s, minors %s" (36 cases); `room-attacks.itest.ts`; `strangers.itest.ts`; `to-device.itest.ts` |

## Still open

- **Checklist, Phase 2:** review by counsel (H-5), link and QR code on the screen (Phase 4), calls after a block (Phase 6), the preview of a report (Phase 4).
- **Requirements:** MSG-155 (screens), MSG-156 (calls), MSG-158 (screens, guest links under 18, H-5), MSG-159 (preview).
- **People:** H-1, H-5, H-6, H-7, D-45, and counsel on child-safety reporting. All are in STATE.md.

## Changed older assertions

None. The shared test "%s waits for a session being opened, and ends it" got one more case.

## Deviations

1. **[Rule 1] The deadlock above was fixed,** in a file the plan does not list.
2. **One older test file outside the messenger has a deleted line.** In `auth/email-sessions.test.ts` an import gained `vi`. This came with the sign-out fix from main (`2cdbb8b`). No assertion was removed.
3. **Mixed items in the checklist were split,** as the plan allows: the server part is ticked, and the open part is an item of its own. "Every read audited" now says "through the admin pages" (D-39).
4. **MSG-155 and MSG-158 are not ticked either,** although their checks passed on the server, because screens, guest links and counsel's review are open.
5. **Position and counters were not touched.** The orchestrator keeps them, and ROADMAP.md.
6. **The planned coverage pattern misses the Postgres store for reports,** which is in `report-store.ts`. In the run that included it, only lines of the memory store were uncovered.
7. **STATE.md also names newer findings:** the key query that matrix-js-sdk repeats without end, and that SDK 45.4.0 sends again after a 503 (both from the Phase 3 research).

## Not Proven Here

- `index.ts` with the messenger off. The test covers `buildServer`; that `index.ts` then makes no Postgres stores was checked by reading only.
- Behaviour under load, an event already on its way when a block lands (D-36), and the cause of the 403 in Phase 1.
- That minors, bands and limits are right in law (H-5).

## Self-Check: PASSED
