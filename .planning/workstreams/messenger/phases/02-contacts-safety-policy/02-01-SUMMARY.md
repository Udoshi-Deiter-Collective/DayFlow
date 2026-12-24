---
phase: 02-contacts-safety-policy
plan: 01
subsystem: api
tags: [messenger, safety, age-bands, policy, configuration]

requires:
  - phase: 01-07
    provides: "Messenger configuration and services after the gap closure"
provides:
  - "pair-rules.ts: AGE_BANDS, PAIR_RULES, ruleTable(minorsEnabled), isMinorBand"
  - "policy.ts: decide(request, facts, rules), deviceTargets(user, targets, facts, rules), GROUP_LIMIT"
  - "MessengerConfig.safety, seven DAYFLOW_MESSENGER_ settings, DEFAULT_SAFETY"
affects: [02-02, 02-03, 02-05, 02-06, 02-09]

tech-stack:
  added: []
  patterns:
    - "Safety rules are data plus pure functions; expected values in tests are literals"

key-files:
  created:
    - services/relay/src/messenger/pair-rules.ts
    - services/relay/src/messenger/pair-rules.test.ts
    - services/relay/src/messenger/policy.ts
    - services/relay/src/messenger/policy.test.ts
  modified:
    - services/relay/src/messenger/config.ts
    - services/relay/src/messenger/config.test.ts
    - services/relay/src/messenger/matrix-client.test.ts
    - services/relay/src/messenger/service.test.ts
    - services/relay/src/config.ts
    - .env.example

key-decisions:
  - "A known person without a band counts as a possible minor and as a possible adult, so nobody may write beside them"
  - "decide refuses a block between creator and invitee itself, and does not rely on the block having ended the contact"

requirements-completed: []

completed: 2026-12-24
---

# Phase 2 Plan 01: Safety rules Summary

**Age-band pair rules in one table, safety limits as settings, and one pure function that answers every relationship question with yes or no**

Nothing calls these rules yet, so the relay behaves as before. MSG-155, MSG-156 and MSG-158 are therefore not marked complete: later plans enforce them.

## Task Commits

1. **Task 1: Settings and the pair table** - `bdae008`
2. **Task 2: The decision function** - `03b8c0f`

## Verification

| Check | Result |
|---|---|
| Task 1 verify command | Exit 0; 85 tests |
| Task 2 verify command | Exit 0; 175 tests in `policy.test.ts`; `policy.ts` 94 of 94 branches |
| `lint`, `typecheck`, `boundaries`, `test:relay` before both commits | Exit 0; at the end 608 passed, 68 skipped (these need a database) |
| `.env.example`: 8 `DAYFLOW_MESSENGER_` names, minors `0` | As required |
| `'16-17'` outside tests | Only in `pair-rules.ts` |
| Clock, randomness, console or await in `policy.ts` | None |
| Nothing calls `decide` yet | True, see deviation 5 |

Both test files failed before the code existed. In addition, about 30 single conditions of `policy.ts` were broken one at a time:
- One survivor showed a missing test (a minor beside a member without a band). It was added.
- One survivor remains: `isKnown(target)` in `deviceTargets`. It is redundant, because an unknown target already fails as a person without a band. It stays as an explicit statement of the rule.

## Deviations

All of them refuse more than the plan's wording, or change no rule.

1. **A block between creator and invitee refuses `create_room`.** The plan lists only "active and connected" there. The same applies to an adult who blocked a minor in a shared group: refused even if the contact row were still accepted.
2. **A known member without a band** was not covered. Their age is unknown, so sends, invitations and joins beside them are refused. This cannot freeze a group in normal use, because nobody without a band can enter one. Deleted accounts are absent from the facts and are ignored, as planned.
3. **Malformed input is refused:** a member listed twice, an unknown room kind or action, and a direct-room sender who has not joined.
4. **A blank setting means its default**, as for other optional values. `DEFAULT_SAFETY` is exported for later tests. Two existing tests gained the new `safety` field.
5. **An acceptance grep is too wide.** `grep "policy.js'"` prints two older lines that import `assistant/policy.js`. No file imports `messenger/policy.js` except its test.
6. **No separate RED commits**, because every commit must pass the gates.

The gap closure 01-07 needed no adaptation here: this plan touches none of the interfaces it changed.

## Notes for Later Plans

- Facts must cover every localpart in the request. A member missing from the facts is treated as a deleted account and **ignored** in groups, so a query that loses people would loosen the rule. Plan 02-05 should test that all localparts are asked for.
- `deviceTargets` returns the sender too, if asked. Their own devices are allowed.
- `ruleTable()` survives JSON unchanged, so it can go to SQL as jsonb.

## Not Proven Here

- No live run: neither the module nor an endpoint uses these rules yet.
- The pair rules and limits are defaults. Counsel (H-5) has not confirmed them.

## Self-Check: PASSED
