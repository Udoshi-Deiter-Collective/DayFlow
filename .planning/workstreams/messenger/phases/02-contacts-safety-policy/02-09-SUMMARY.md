---
phase: 02-contacts-safety-policy
plan: 09
subsystem: testing
tags: [messenger, safety, synapse, policy, minors, groups, blocks, to-device, reports]

requires:
  - phase: 02-05
    provides: "The policy endpoint and module"
  - phase: 02-06
    provides: "rooms.ts, expectNoEffect and the attacks against the stub"
  - phase: 02-07
    provides: "Reports"
provides:
  - "useRealRelay: Synapse asks the shipped relay image, whose own workers do the jobs"
  - "Live proof of contacts, strangers, blocks, age bands, groups of 50, room keys and reports"
  - "keep-logs.ts: a failed live test keeps the logs of Synapse, the relay and the stub"
affects: [02-10, phase-3, phase-4, phase-8]

tech-stack:
  added: []
  patterns:
    - "People use the container's HTTP interface; only sign-in by mail goes through the test process"
    - "Every sync without since needs a new query, or Synapse answers from its cache"

key-files:
  created:
    - services/relay/integration/real-relay.ts
    - services/relay/integration/contacts.itest.ts
    - services/relay/integration/minors-and-groups.itest.ts
    - services/relay/integration/to-device.itest.ts
    - services/relay/integration/safety-canary.itest.ts
    - services/relay/integration/allowed-rooms.itest.ts
    - services/relay/integration/keep-logs.ts
  modified:
    - services/relay/integration/contact-api.itest.ts
    - services/relay/integration/relay-harness.ts
    - services/relay/integration/rooms.ts
    - services/relay/vitest.integration.config.ts
    - deploy/docker/docker-compose.messenger-test.yml

key-decisions:
  - "The messenger calls of these tests go to the container, not to a relay in the test process"

requirements-completed: []

completed: 2026-12-24
---

# Phase 2 Plan 09: Live proof with the shipped relay Summary

**With the relay image as shipped and a real Synapse, no attack got through and no rule failed, so no product code changed**

No requirement is marked complete here; plan 02-10 does the records.

## Commits

1. **Task 1: contact, strangers, blocks, restarts and crashes** - `66faf10`
2. **Task 2: ages, groups, room keys and the canary** - `32af63a`

## Verification

| Check | Result |
|---|---|
| Task 1 verify command, before its commit | Exit 0; 13 tests. Eight earlier runs that included this file, some of them partial, failed on faults of the new tests, see below |
| `lint`, `typecheck`, `boundaries`, `test:relay` before both commits | Exit 0; 1028 passed, 235 skipped (these need a database) |
| `pnpm test:messenger:integration` in full, on the final code | Exit 0 at the first complete attempt; 617 live tests in 27 files, none skipped; 22 and 120 Python tests |
| Acceptance greps | As required |
| Containers and volumes left | None; the three production containers kept running |

## What was shown

- **Contact:** by link and by code. A used or expired invite is refused. A pending request opens nothing.
- **Strangers:** creating, inviting, joining, sending and room keys, each without any effect.
- **Block:** with the job held back, both sides are refused at once. With the job running, the room was left after about 0.3 seconds.
- **Quiet block:** what the other person reads and is answered is the same after a block as after a removal, apart from IDs, times and tokens. Repeated five times in a run.
- **Unblock:** opens nothing until both agree again.
- **Relay stopped:** nothing goes in, leaving works, room keys get 503 and arrive once later.
- **Relay killed (SIGKILL) in the middle of a job,** before the leave and before the ignore list is written. The next relay finished both, and removed the Matrix device left behind.
- **Ages:** all six pairs, by link and code, in both directions. A changed band, an answer under 13 and an admin's review, each while people were in a room.
- **Minors switched off:** their sessions ended within 60 seconds, and adults went on.
- **Groups:** a real group of 50 on Synapse. The 51st is refused, also while one of the 50 is only invited.
- **Canary:** report text is in neither database and no log, as text, hex or base64. Message text is not in the relay's database or log. The account's name does not reach the other person or Synapse. Each search also finds something that must be there.

### The unexplained 403 of Phase 1

It did not come back. `allowed-rooms.itest.ts` creates 370 allowed rooms in each run, 10 of them around restarts of the relay. Three runs gave 1110 rooms and no refusal. The cause stays unknown. If it happens again, `keep-logs.ts` now saves the logs.

### Were the tests able to fail?

Five protections were weakened at once in the relay image: the pair table, the contact check, the block in groups, the group limit and the check of room keys. 16 of 41 tests failed.

One change went unnoticed: the block in groups. For an adult and a minor, the ended contact refuses too. Only between two minors does the block alone decide, and no live test covered that. It was added, and it fails without that rule.

## Rules that failed

None. These failures were faults of the new tests:

| Seen | Cause |
|---|---|
| Room keys seemed to arrive after a block, or not to arrive at all | A second reader began with a sync that Synapse answered from its cache. Now one reader for each device |
| Block and removal seemed to differ | Synapse's unread counter, already different before the block; then random IDs and the time of a receipt |
| 429 instead of 200 | Synapse's limits for each person. The tests wait; no limit was raised |
| 404 instead of 403 for an old invitation | The inviter had left, so the room was empty. The test now uses a room that still has its inviter |

While fixing the second one, the comparison was found to read cached syncs. It now uses new ones and checks that the leave is in them.

## Changed older assertions

None. `contacts.itest.ts` from 02-03 was renamed to `contact-api.itest.ts`, with the same content.

## Deviations

1. **More files than planned:** `allowed-rooms.itest.ts`, `keep-logs.ts` and the renamed file. `support.ts` and the run script did not change.
2. **People call the container over HTTP** and not the relay in the test process, which only does the sign-in by mail.
3. **`DAYFLOW_TRUST_PROXY`** can be set for the test container, with 0 as default. The new files use 1, as behind a proxy, so that each person has an address and limits of their own.
4. **A real group of 50,** beside the planned requests to the endpoint. It takes three and a half minutes, because of Synapse's limits.
5. **No separate RED commits,** because the code under test existed.
6. **Two live runs overlapped once, against the rules.** A stop command came too early, and the second run removed the first one's containers. Only the test project was touched. Both results were thrown away, and everything after that ran one at a time.

## Limits a person should know

- **After a crash, cleanup can take just over a minute.** The claim of the dead relay lasts 60 seconds; 60.2 seconds were measured from the new start. The policy refuses messages during that time.
- **A changed band can silence a group.** If a minor turns 18, minors who know them only by link, or not at all, cannot write there until that person has left. The creator can remove them. Others can only leave.
- **Old invitations** that stayed open work again once the two are contacts again. This was known.

## Not Proven Here

- An event already on its way when a block lands (D-36).
- Load: many people or jobs at once.
- The cause of the 403 in Phase 1.
- The module does not repeat a question whose connection breaks. The relay closes idle connections after about 72 seconds and Synapse keeps them for 120, so in theory a message sent at that moment could be refused. This comes from reading the code and was never seen.

## Self-Check: PASSED
