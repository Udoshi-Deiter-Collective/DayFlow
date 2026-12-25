---
phase: 02-contacts-safety-policy
plan: 13
subsystem: security
affects: [phase-3, phase-4, phase-6]
key-decisions:
  - "D-62, in 02-CONTEXT.md. It replaces D-30, D-45 and parts of D-38 and D-56"

requirements-completed: []
completed: 2026-12-24
---

# Phase 2 Plan 13: The end of shared groups after a block Summary

**Whoever blocks someone leaves every group they share, and until then the blocked person gets the same answers as on any other day**

## Commits
`984f8d0` plan, `9b38694` policy, `3061c36` room job and module, `8c7aa70` live tests, `f260f16` documents, `fdeee5b` one test corrected (final code commit)

## What the blocked person sees
| | After a block | After a removal, two adults or two minors | After a removal, adult and minor |
|---|---|---|---|
| Direct room, group of two | Refused at once; the other leaves | Same | Same |
| Larger group, before the job has run | Same answers as before | Same | Same |
| Larger group, afterwards | The other left, without a reason; the group goes on | The other stays | The other left |
| Room keys to the other | 200, not delivered | Delivered in a shared group | 200, not delivered |
| Inviting the other again | 403 | 403 | 403 |
| A third person invites the other | 403 | Works | 403 |

## Evidence
| Check | Result |
|---|---|
| New policy and store cases on the old code | 28 failed |
| `lint`, `typecheck`, `boundaries` | Exit 0 |
| `pnpm test:relay` | 1402 passed, 263 skipped (they need a database) |
| `pnpm test:relay:database`, on `8c7aa70` | Exit 0; 1665 passed, none skipped |
| Python tests | 22 and 154 passed |
| Mutations | 37 of 37 caught (12 policy, 11 cleanup, 8 module, 4 SQL, 2 others) |
| `pnpm test:messenger:integration` in full, on `fdeee5b` | Exit 0; 683 tests in 29 files, no containers left |

15 answers to Ben, with the job held back, are equal without a block, after a block and after a removal, for all four mixes of ages (`shared-rooms.itest.ts`). Afterwards his view equals that of a removal and an ordinary leave, in five rounds (`contacts.itest.ts`).

Earlier live runs failed. All causes were in the tests: random IDs in the comparison, a rate limit, a group left with two people who are not contacts, and expectations of the old rules.

## Changed older assertions
- Policy tables: a blocked person may write in a larger group; two adults with a block between them can no longer be put into one group; device messages after a block are dropped both ways.
- `room-cleanup.itest.ts`: Ann leaves the group of three; invitations from ignored people are now declined.
- `contacts.itest.ts`: the view after a block is compared with a removal **and an ordinary leave**, because after a removal alone she stays.
- `minors-and-groups.itest.ts`: three cases of the old rules removed; `shared-rooms.itest.ts` replaces them.
- Removed with the code: the tests of the room list from `/sync`.

## Deviations
1. **No Phase 3 document changed.** The D-30, D-45 and D-56 cited there are that phase's own numbers. None states the old rules.
2. **ADR-0015 did not state the old rule.** It gained one clause about the list of shared rooms.
3. **A new endpoint in the policy module** (`/_synapse/dayflow/shared_rooms`, policy secret, closed in the proxy), because no Matrix API tells an invited person who is in a room.
4. **Each room job runs twice**, 10 seconds apart, to catch a join that was on its way.
5. **Rule 7:** a group whose creator left goes on, but nobody can remove others. No right is handed over. STATE.md tells the owner.

## Bookmarked
- Before the job has run, the blocker can still read new group messages with a room key they already have. Seconds as a rule, up to an hour between attempts if leaving keeps failing. After a removal between an adult and a minor no ignore list hides them. `room-cleanup.ts`. Medium, for minors above all.
- A third person, or a blocked person with an open invitation, can guess a block from a refusal. `policy.ts`. Low, accepted by the brief.
- Leaving all shared groups at once is noticeable. Low, inherent.
- A group joined within about ten seconds after an unblock may be left too. `room-cleanup.ts`. Low.
- If the blocked person deletes their account before the job has run, the blocker stays in larger groups with an account that nobody can use. Low.
- Relay and module must be updated together, module first. `deploy/synapse/README.md`. Low, Phase 8.
- A group of three becomes a group of two when the blocker leaves. If the remaining two are not contacts, neither can write (D-56). `policy.ts`. Medium for usability.
- If both block each other, the second may stay in a larger group that the first has left. They share no room. Low.

## For Phase 3 and 4
- **Phase 3:** the relay can leave a room for the person. The client treats it as an ordinary leave and closes what it has open for that room.
- **Phase 4:** before a block, list the groups the person will leave: every room both have joined, and invitations to rooms that hold the other. For an adult and a minor the same before a removal. Do not offer removing people in a group whose creator has left.

## Self-Check: PASSED
