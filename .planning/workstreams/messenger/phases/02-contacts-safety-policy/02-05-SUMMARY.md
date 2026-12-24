---
phase: 02-contacts-safety-policy
plan: 05
subsystem: api
tags: [messenger, safety, synapse, policy, to-device, contract, enforcement]

requires:
  - phase: 02-01
    provides: "decide, deviceTargets, ruleTable"
  - phase: 02-02
    provides: "SafetyStore.policyFacts with deleted accounts (D-48)"
  - phase: 02-04
    provides: "Room cleanup, createRoomBody and encryptedEvent"
provides:
  - "dayflow_policy checks every room event (check_event_allowed) and every to-device message"
  - "structure.py: rules about the form of rooms and events, without Synapse imports"
  - "registerMessengerPolicyRoute(app, { policySecret, serverName, store, rules } | null)"
  - "Contract: eight requests in policy-requests.json, two answers in policy-answers.json"
  - "localpartOf and matrixUserId in identifiers.ts"
  - "useRealPolicy, startPolicy, stopPolicy (integration/real-policy.ts): Synapse asks the relay image"
  - "Stub modes deny_send and deny_to_device"
affects: [02-06, 02-08, 02-09]

tech-stack:
  added: []
  patterns:
    - "classify() returns yes, no, or the question for the relay; one method turns an answer into a yes"
    - "Python tests of events use real events of the pinned Synapse"

key-files:
  created:
    - deploy/synapse/contract/policy-answers.json
    - deploy/synapse/dayflow_policy/structure.py
    - deploy/synapse/dayflow_policy/to_device.py
    - deploy/synapse/dayflow_policy/tests/test_structure.py
    - deploy/synapse/dayflow_policy/tests/test_to_device.py
    - deploy/synapse/dayflow_policy/tests/test_events.py
    - services/relay/integration/real-policy.ts
  modified:
    - deploy/synapse/contract/policy-requests.json
    - deploy/synapse/dayflow_policy/__init__.py
    - deploy/synapse/dayflow_policy/README.md
    - deploy/synapse/dayflow_policy/tests/test_policy.py
    - deploy/synapse/entrypoint.py
    - deploy/synapse/tests/test_render.py
    - deploy/synapse/testing/policy_stub.py
    - services/relay/src/messenger/policy-route.ts
    - services/relay/src/messenger/policy-route.test.ts
    - services/relay/src/messenger/identifiers.ts
    - services/relay/src/messenger/contact-routes.ts
    - services/relay/src/server.ts
    - services/relay/integration/policy.itest.ts
    - services/relay/integration/closed-server.itest.ts
    - services/relay/integration/room-cleanup.itest.ts
    - services/relay/integration/built-relay.itest.ts

key-decisions:
  - "Facts that leave someone out are a fault (500), not a no: the module then refuses, and a room key is retried instead of lost"
  - "Policy questions are not written to the administrators' request log"
  - "The to-device guard checks the arguments of the private methods at start, not only that they exist"

requirements-completed: []

completed: 2026-12-24
---

# Phase 2 Plan 05: Synapse enforces the contact rules Summary

**Synapse now accepts a room, invitation, join, message or room key only if the module's own rules or the relay's contact state say yes at that moment**

MSG-155, MSG-156 and MSG-158 are not marked complete. The wider live attacks (02-06) and the live matrix of ages and strangers (02-09) are still open.

## Commits

1. **Task 1, structural rules** - `d62568c`
2. **Task 2, to-device guard and profile settings** - `8d3d368`
3. **Tasks 1 and 2, contract, endpoint and callbacks** - `56330dd`
4. **Task 3, stub and live tests** - `83c435f`

## Verification

| Check | Result |
|---|---|
| Final `pnpm test:messenger:integration`, in full, on the final code | Exit 0, first full run; 391 live tests in 16 files, none skipped; 111 and 22 Python tests |
| `lint`, `typecheck`, `boundaries`, `test:relay` | Exit 0; 956 passed, 208 skipped (these need a database) |
| Task 1 and Task 2 verify commands (Python) | Exit 0 |
| Acceptance greps | As required |
| Containers, volumes and networks left | None, also after an interrupt while the policy relay ran |

One earlier partial live run failed (3 of 51 tests). All three were faults of the new tests: Synapse answers a repeated `/sync` without `since` from its cache, and an empty invitee list has no element type.

**D-53, live, with the relay's own image as the policy.** Ann already ignores Ben and has two open invitations from him. After a block and after a removal the job cannot see them, and they stay open. Joining is 403 through `/join` and through room state, also after an unblock. Ben cannot accept an older group invitation from Ann either. While they are contacts, the same join gives 200. All tests of `room-cleanup.itest.ts` now run against that policy.

**D-48 and D-50.** The route asks once for everyone a request names, for all eight kinds and for 50 members. Facts that leave out any one of them give 500. Malformed names and names of other servers are refused before the store is asked.

### Were the tests able to fail?

Most tests were written beside the code. So protections were removed one at a time: 16 in the relay route and names, 15 in `structure.py`, 9 in the guard, 25 in the callbacks. Three survived at first: the inviter's name, and `invited` on both sides. Tests were added; the two in the relay were seen to fail with the change, the one in Python was not run against it. Live, with the contact check removed from the relay, both D-53 cases failed because the join gave 200.

## Changed older assertions

| Test | Before | Now |
|---|---|---|
| `policy-route.test.ts`, contract requests | Six requests, each `{ allow: false }` | Eight; no for names the relay cannot have given out, yes for contacts |
| `test_policy.py`, callbacks | Exactly six | Exactly seven, with `check_event_allowed` |
| `test_policy.py`, alias, publishing, email invitation | The relay's yes allowed them | Always refused, never asked |
| `test_policy.py`, contract | Six actions in one test | Three here, `send_event` in `test_events.py`, `send_to_device` in its own test |
| `test_policy.py`, private arguments | Not in the request sent | For these calls no request is sent at all |
| `test_render.py` | Settings as before | Also `enable_set_displayname` and `enable_set_avatar_url`, both false |
| `closed-server.itest.ts`, `visibility: public` | A room was made, but not listed | 403 `M_FORBIDDEN`, and no new room. The check of the listing moved to an accepted room |
| `policy.itest.ts`, shapes | Five shapes, the email invitation left out | All eight |
| `policy.itest.ts`, alias and publishing | Appeared in the stub's record | 403, and nothing in the record |

No live test was removed. In `room-cleanup.itest.ts` only the service that answers changed, and the test that needs no policy stops that relay instead of the stub.

**`built-relay.itest.ts` still expects 3 questions; the number did not change.** The three attempts (invitation, new room, join) each ask one question, and the no ends the attempt before the question about the room event. No question went away or came. The test now also makes two attempts that the module refuses by itself, which add no question, and checks that both people can leave while the relay is stopped.

## Deviations

1. **Commits do not follow the tasks one to one.** Both test suites read the contract file, so changing it without the module would have broken the Python tests in between.
2. **[Rule 2] Policy questions are left out of `http_request_logs` and the live admin feed.** Otherwise each message would add a row that shows when people write. The relay's own log still has its usual request lines, without names.
3. **D-50, logging:** the store cannot tell a deleted account from a name that was never given out. The log says how many such names were asked about, for both, and never which.
4. **Start check, stricter than the plan:** changed arguments, or a method that is no longer asynchronous, also stop Synapse.
5. **Power levels** had no rule for their value. Only the form that Synapse writes is accepted, and it may name nobody.
6. **A request for more than 100 invitees** is refused in the module.
7. **To-device messages that are not an object** get 400.
8. **`real-policy.ts` is new.** It runs the relay image without its workers, which would otherwise compete with those in the test process. Plan 02-09 still has to test the image as shipped.
9. **The name check of `contact-routes.ts` moved to `identifiers.ts`**, so that both routes use one.
10. **The module's README** was rewritten, because it described the old behaviour.
11. **No separate RED commits**, because every commit must pass the gates.

## Notes for Later Plans

- **02-06:** add `deny_send` and `deny_to_device` to `PolicyMode`. Read to-device messages with `since`; `deviceInbox` in `policy.itest.ts` does.
- **02-09:** `useRealPolicy` shows how Synapse is pointed at the relay and back. It runs without workers.
- **Phase 4:** in a direct room the inviter cannot withdraw an invitation. If two people become contacts again, an old invitation that is still open works again.
- **Phase 8:** maintenance mode answers 503 to the policy too, so it stops messaging. Leaving still works.

## Not Proven Here

- The 503 for a lost answer, and a refusal by `deny_to_device`, are tested with stand-ins only. Live: 02-06.
- The start check was tested with stand-ins and the classes of the pinned Synapse, not with another version. A Synapse that sends to-device messages by another path would pass it; the live canary is in 02-06.
- Minors, groups of 50 and strangers against the real relay: unit tests only. Live: 02-09.
- Room upgrades, and most refused `createRoom` forms: unit tests only. Live: 02-06.
- Nothing was measured under load. An event in flight when a block lands may still arrive (D-36).

## Self-Check: PASSED
