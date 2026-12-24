---
phase: 02-contacts-safety-policy
plan: 06
subsystem: testing
tags: [messenger, safety, synapse, policy, attacks, to-device, proxy, redaction]

requires:
  - phase: 02-05
    provides: "Module callbacks, to-device guard, stub modes deny_send and deny_to_device"
provides:
  - "Live attacks on room creation, rooms, memberships, redactions, to-device messages, profiles, keys and reports"
  - "lookups.py: profiles cannot be set; keys and devices only for people in a room together"
  - "private_api.py: checks at the start that Synapse's private methods are as expected"
  - "Redactions are limited to one's own messages"
  - "Apache rule against Synapse's own report paths (D-34)"
  - "rooms.ts: room actions for live tests; withoutModule: Synapse for a moment without the policy"
affects: [02-08, 02-09, 02-10]

tech-stack:
  added: []
  patterns:
    - "expectNoEffect: an attack must be refused and leave every event and all state as they were"
    - "Every private method of Synapse goes through checked_method"

key-files:
  created:
    - deploy/synapse/dayflow_policy/lookups.py
    - deploy/synapse/dayflow_policy/private_api.py
    - deploy/synapse/dayflow_policy/tests/test_lookups.py
    - services/relay/integration/create-room.itest.ts
    - services/relay/integration/room-attacks.itest.ts
    - services/relay/integration/strangers.itest.ts
    - services/relay/integration/to-device-guard.itest.ts
    - services/relay/integration/rooms.ts
    - services/relay/integration/without-module.ts
  modified:
    - deploy/apache/matrix.dayflow.my.conf.example
    - deploy/synapse/dayflow_policy/__init__.py
    - deploy/synapse/dayflow_policy/to_device.py
    - deploy/synapse/dayflow_policy/README.md
    - deploy/synapse/dayflow_policy/tests/test_events.py
    - deploy/synapse/dayflow_policy/tests/test_policy.py
    - services/relay/integration/support.ts
    - services/relay/integration/policy.itest.ts
    - services/relay/integration/closed-server.itest.ts
    - services/relay/integration/proxy.itest.ts

key-decisions:
  - "Nobody can redact what someone else wrote, not even the creator of the room"
  - "Keys and devices need a shared room; an open invitation is not enough, as for to-device messages"
  - "Synapse's own limit on key queries (MSC4263) is not used: its cache does not notice when someone leaves"

requirements-completed: []

completed: 2026-12-24
---

# Phase 2 Plan 06: Attacks on the live server Summary

**Direct API calls to the real Synapse found five gaps in the policy; all five are closed, each with a live test that failed before**

MSG-155 and MSG-156 are not marked complete: the same rules with the real relay, minors and strangers are plan 02-09.

## Commits

1. **Module fixes** - `eab0c59`
2. **Task 1, rooms and their creation** - `28c109c`
3. **Task 2, to-device canary, strangers, proxy rule** - `41998b0`
4. **Report rule in a plainer form** - `3a90532`

## Attacks that got through

| Attack | Before | Closed by |
|---|---|---|
| The creator of a room redacts someone else's message, in a direct room or a group | 200, and the redaction took its place in the room. Matrix gives creators every right | Module: a redaction must name the sender's own encrypted message in the same room |
| The creator redacts state that is no longer in force, or an "event" whose ID is readable text | 200. The text did not appear among the room's messages | The same rule |
| A person sets a profile field of their own, such as `m.tz` or `my.dayflow.note` | 200, readable by everyone in a room with them. Synapse's settings cover only name and picture | Module: no profile field can be set |
| A stranger who knows a Matrix ID, such as a former contact, asks for the person's devices and keys, or claims a one-time key | 200 with the devices. For the one-time key, no run shows the state before the fix on its own | Module: only people in a room together. The answer is the same as for someone who does not exist |
| A device name reaches others through the key query | 200, with any text in it | Module: names are left out for everybody else |

Synapse's report paths were also reachable through the proxy, as the plan expected. The new rule closes them (D-34).

**A sixth, found while closing the fourth.** Synapse's own check for "in a room together or invited" remembers its answers and does not notice when someone leaves. A person who had left still got the keys. The module uses the other check, which counts joined members only.

## Verification

| Check | Result |
|---|---|
| Final `pnpm test:messenger:integration`, in full, on the final code | Exit 0; 531 live tests in 20 files, none skipped; 22 and 120 Python tests. An earlier full run was stopped on purpose to change the report rule |
| `lint`, `typecheck`, `boundaries`, `test:relay` before each commit | See deviation 6; at the end exit 0; 956 passed, 208 skipped (these need a database) |
| Python tests | 22 and 120 passed |
| Acceptance greps | As required |
| Containers, volumes and networks left | None |

**Were the tests able to fail?** The live tests were first run against the unchanged module: 19 failed. Some of those showed the gaps above; the others were wrong expectations of mine about a status code, a method or a request body. After the fixes, one more run had every rule of the module say yes, no guards and no report rule: 110 tests failed. All 33 refused forms of `createRoom` were among them. What still passed is refused by Synapse or its settings: delayed events, knocking on or joining a room without an invitation, reading or writing as a stranger, presence, receipts for someone else.

## What the live tests cover

- **createRoom:** 33 refused forms (the plan's 23 and 10 more) and three older API versions.
- **Members:** readable text in leaves, removals, invitations and joins; redactions; 16 kinds of state; 9 kinds of events; `/upgrade`, `/knock`, `/ban`, `/unban`; client-chosen `state_key`; delayed events; other unstable paths.
- **Policy service:** slow, broken, malformed, truthy and stopped. Only leaving works. With `deny_send` alone, nothing can be sent, joined or invited.
- **To-device:** all three API versions that Synapse offers, wildcard devices, 503 and one delivery after a retry.
- **Strangers, invited and removed people:** state, messages, members, summaries, search, both kinds of sync, profiles, presence, receipts, typing, keys and devices.
- **A room without a kind:** our rules let nobody make one, so the test starts Synapse without the module for a moment. Its members can only leave.

## Changed older assertions

None was changed or removed. In `policy.itest.ts`, helper functions moved to `rooms.ts`, and the test with the stopped service got two more steps. The Python stand-ins got the new private methods, and a redaction now finds the sender's own message unless a test says otherwise.

## Deviations

1. **[Rule 1] The fixes above.** They only refuse more.
2. **More private methods of Synapse.** The module now replaces three more (`dispatch_set_profile_field`, `query_devices`, `claim_one_time_keys`) and calls `get_event`. Each is checked at the start, and `strangers.itest.ts` is their canary.
3. **More files than planned:** `room-attacks.itest.ts` and `strangers.itest.ts` instead of longer versions of the older files.
4. **The report rule is wider than in the plan.** Apache joins double slashes before it compares but forwards them, so `rooms//report/…` would have missed the planned pattern.
5. **"Synapse's log shows no such request" could not be tested:** Synapse does not log requests. The test counts the reports in Synapse's database instead, and shows that a direct report raises the count.
6. **Commits:** the gates ran once on the combined work before the first three commits, not between them. The proof that tests failed first is in the runs, not in separate commits.
7. **Status codes:** Synapse refuses some requests by itself with 400, 403 `M_BAD_STATE` or, for a member event through `/send`, 500. The tests name these.

## Limits a person should know

- **Receipts and typing are not checked with the relay.** Whoever is still in a room can send them, also someone who was blocked. They carry no text.
- **In a shared group, a blocked person still sees the other's devices and keys.** They need them to write to the group.
- **Some fields cannot be judged.** Ciphertext, public keys and `m.relates_to` could hold readable text from a modified client.
- **Synapse logs a full request path when a request fails inside it.** A client can cause that, for example with an object as the event ID in `/read_markers`. The log then holds the room ID and what the client sent. Consider this for Phase 8.

## Not Proven Here

- The policy service was the stub throughout this plan's new tests. The real relay: 02-09.
- Push addresses that a client registers (`/pushers`) were not examined.
- Nothing was measured under load. The module now asks the database once more per redaction and per key query.

## Notes for Later Plans

- **Phase 3:** a client gets no keys of someone who is only invited. It must ask again when they join.
- **Phase 4:** the creator of a group cannot delete the messages of others.
- **Upgrades of Synapse:** `to-device-guard.itest.ts` and `strangers.itest.ts` must pass first.

## Self-Check: PASSED
