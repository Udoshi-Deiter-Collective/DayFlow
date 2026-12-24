---
phase: 02-contacts-safety-policy
plan: 04
subsystem: api
tags: [messenger, safety, matrix, synapse, blocks, rooms, ignore-list, worker]

requires:
  - phase: 01-05
    provides: "Matrix client and revocation worker"
  - phase: 02-02
    provides: "Room jobs in the safety store, queued with the block, removal or unblock"
  - phase: 02-03
    provides: "Contact and block routes"
provides:
  - "MatrixClient.withSession: act on Synapse as one person, and always sign out"
  - "planCleanup and runCleanup (room-cleanup.ts)"
  - "createRoomWorker (room-worker.ts), started with the revocation worker"
  - "createQueueLoop (queue-loop.ts), shared by both workers"
  - "createRoomBody(kind, invitees) and encryptedEvent() for live tests"
affects: [02-05, 02-06, 02-09, 02-10]

tech-stack:
  added: []
  patterns:
    - "Events written by other people are read tolerantly; the frame that Synapse writes is read strictly"
    - "Interfaces for part of the Matrix client: MatrixSessions for whoever only opens and ends sessions"

key-files:
  created:
    - services/relay/src/messenger/room-cleanup.ts
    - services/relay/src/messenger/room-cleanup.test.ts
    - services/relay/src/messenger/room-worker.ts
    - services/relay/src/messenger/room-worker.test.ts
    - services/relay/src/messenger/queue-loop.ts
    - services/relay/src/messenger/memory-safety-driver.ts
    - services/relay/integration/room-cleanup.itest.ts
  modified:
    - services/relay/src/messenger/matrix-client.ts
    - services/relay/src/messenger/matrix-client.test.ts
    - services/relay/src/messenger/fake-matrix.ts
    - services/relay/src/messenger/revocation-worker.ts
    - services/relay/src/messenger/service.ts
    - services/relay/src/messenger/contact-routes.ts
    - services/relay/src/messenger/contact-routes.test.ts
    - services/relay/src/messenger/routes.test.ts
    - services/relay/src/server.ts
    - services/relay/integration/support.ts
    - services/relay/integration/relay-harness.ts
    - services/relay/integration/policy.itest.ts
    - services/relay/integration/closed-server.itest.ts
    - services/relay/integration/proxy.itest.ts
    - services/relay/integration/built-relay.itest.ts

key-decisions:
  - "While a room could not be left, the ignore list is not written, because it would hide invitations that are still open"
  - "An invitation from the other person is rejected even if its room does not say what kind it is"

requirements-completed: []

completed: 2026-12-24
---

# Phase 2 Plan 04: Rooms after a block or a removal Summary

**A block or a removal now ends the shared direct room on Synapse, and a block hides the person in shared groups, also after an outage or a crash**

The policy endpoint still refuses everything (plan 02-05), so MSG-156 is not marked complete.

## Commits

1. **Task 1: Matrix client and the cleanup** - `bd571c6`
2. **Task 2: Worker, wiring and live proof** - `e20777c`

## Verification

| Check | Result |
|---|---|
| Task 2 verify command, in full, on the final code | Exit 0 |
| Task 1 verify command | Exit 0; 71 tests in the two files |
| `lint`, `typecheck`, `boundaries`, `test:relay` before both commits | Exit 0; at the end 919 passed, 208 skipped (these need a database) |
| `pnpm test:messenger:integration` in full, on the final code | Exit 0; 385 live tests in 16 files, none skipped; 22 and 20 Python tests. An earlier full run, before one more assertion in `proxy.itest.ts`, also passed all 385 |
| Acceptance greps of both tasks | As required; `revocation-worker.test.ts` unchanged |
| Containers, volumes and networks left | None |

**Live, on the real Synapse:** 7 cases in `room-cleanup.itest.ts`.
- After an outage, the job was done 2.3 seconds after Synapse's first healthy answer. The limit is 60. The outage was short, so the longest pause of 30 seconds was not reached; a unit test covers an outage of an hour.
- The ignore list works as meant: the blocker gets 404 for a new group message of the blocked person, and 200 after the unblock.
- A direct room with 120 messages is found and left. If the create event were missed there, the job would end without leaving the room.
- For the crash, the job was claimed and its Matrix device left signed in. The next relay left the room and removed the device.

### Were the tests able to fail?

The tests were written beside the code, not before it. So single lines were changed for one run each: 12 in Task 1 and 8 in Task 2. Every change made a unit test fail. On the real Synapse, one change was tried: without the logout, five of the six live cases of that time failed on the leftover device. The sixth had stopped earlier, at a message limit of Synapse. It was changed and has passed since.

## Changed older assertions

| Test | Before | Now |
|---|---|---|
| `routes.test.ts`, timers | One timer starts, and it is stopped on close | Two start (revocations and rooms), and each is stopped |
| `proxy.itest.ts`, encoded slash | PUT and GET of the state event `my.dayflow.test` with key `a%2Fb` under `/rooms/`: 200 and the same value | The same on room account data of type `my.dayflow.test%2Fb`, under `/user/` |
| `proxy.itest.ts`, encoded slash (added) | none | `/rooms/…/state/m.room.member/a%2Fb` gives `M_NOT_FOUND`, while the same path with a real slash gives `M_UNRECOGNIZED`. Without this, `/rooms/` would no longer be covered |

Other changes to older tests touch only the request or a type, and no expected result:
- **Rooms made with `createRoomBody('group')` instead of `{}`:** `policy.itest.ts` (all rooms, and the one with an invitation), `closed-server.itest.ts` (two), `proxy.itest.ts` (three), `built-relay.itest.ts` (all).
- **Left as it was:** the room with `visibility: public` in `closed-server.itest.ts`, because it tests creation itself.
- **`service.test.ts`:** one type annotation. **`matrix-client.test.ts`:** a return type on one helper. **`memory-safety-store.test.ts`:** its setup moved to `memory-safety-driver.ts`, and it runs the same cases.
- No older test sent a message, so `encryptedEvent()` is used only in the new file.

## Deviations

1. **Two interfaces instead of one.** `MatrixClient` extends the new `MatrixSessions` (`startSession`, `endSession`). Otherwise `revocation-worker.test.ts` would have needed a change.
2. **The shared loop is a file of its own**, `queue-loop.ts`. The plan allowed this if both tests stay as they are.
3. **`ignoredUsers` and `setIgnoredUsers` carry the whole document**, not only its list of people. Otherwise unknown fields would be lost.
4. **Invitations without a room kind are rejected too.** The plan says both that every invitation of the other person is rejected and that a room without a kind is never left. A room that the person has joined is still never left without a kind.
5. **No ignore entry while a room is stuck.** All rooms are tried, but the list waits for them. A room that can never be left would hold back the entry for shared groups. The job then keeps trying and logs a warning.
6. **[Rule 3] `relay-harness.ts`:** its recording `fetch` could not handle requests without a body. It now also records room IDs, so the log is searched for them.
7. **No separate RED commits**, because every commit must pass the gates.

D-51 (the block wins) has a unit test. D-52 is not touched: this plan takes no lock and ends no DayFlow session.

## Limits a person should know

- **Someone already on the ignore list.** If the person had put the other on their list with their own client, Synapse hides that person's open invitations. The job cannot see or reject them. Joining still needs the policy, which must refuse it (02-05).
- **The ignore list has no compare-and-set in Matrix.** A change by the person's own client between the relay's read and write is lost.
- **One relay process is assumed.** A second one could lose an entry of an ignore list, but no policy decision. This is in the header of `room-worker.ts`.

## Notes for Later Plans

- **02-05:** the leave has the body `{}`, as D-41 needs.
- **02-05:** `my.dayflow.room_kind` is read in `matrix-client.ts` (`ROOM_KIND_KEY`).
- **Harness:** the fake Synapse has `addRoom`, `membershipOf`, `ignoreListOf`, `setIgnoreList` and `openDevices`.

## Not Proven Here

- The live runs used the stub, not the module's later rules. The leave and the ignore list must be run again once 02-05 is in.
- A relay process killed for real. The live test builds the state that a crash leaves behind.
- Nothing was measured with many jobs, or with a person in hundreds of rooms.
- A block in the same instant as an acceptance was not tried on Synapse. The version of the job covers it in unit tests only.

## Self-Check: PASSED
