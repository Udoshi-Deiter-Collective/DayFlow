---
phase: 03-encrypted-client-core
plan: 27
status: done; W1 itself belongs to plan 28 and has a stand-in
completed: 2026-12-25
---
# Phase 3 Plan 27: What may be said Summary
One module decides what a screen may say about earlier messages, so P1, P2, X1, W0 and the wait cannot contradict each other or the server.

## Commits
`0e16b68` the rules and the tables, `1783ec2` W0 with the screens of plan 24, `d0d2bf1` the browser tests, `4ce4d56` the wait's own sentence moved beside the rules.

## The rules (`consequences.ts`, no React, no network)
- From what is known (was a wait used, where the person came from, what the server really has, an old store here, a refusal after I1) it gives: what to say of the time before, of this try, and of the step ahead; whether a key may be offered; whether no key works.
- The words are three small tables (`SO_FAR`, `THIS_TRY`, `AFTER_THIS`). A screen only looks a word up.
- "Nothing has been deleted" is said only where it is certain. Once a wait was used, or where that is unknown, the screens say that earlier messages may be gone, or nothing.
- From I1 a complete setup counts as the person's own: nothing can be lost, so the gentle wording is used. This is a decision of this plan.

## W0, before a wait (`screens/BeforeWaitScreen.tsx`, `waitFlow.ts`)
One wait, two waits and the second of two; the versions without a start left (with the time from which one is free); every problem of the code. The field is emptied after a failed email code, because a new code is on its way.
A wait begins only with "Start the wait" after the text was shown; the relay is told that it was shown.

## Checks
- 37 unit tests for the rules, 20 for the wait's table; `messenger-wait.a11y.spec.ts` with axe at 1280 and 320px in both themes.
- No file under `screens/` has a condition on `used` or on the origin: `grep -rnE "\.used\b|\bused ===|origin ===|origin !==" apps/web/src/workspace/messenger/screens/` finds nothing.
- Branch coverage of `consequences.ts` was not measured: the root coverage setup counts `packages/core` only. Each branch has a test.

## Not built
- W1 (plan 28). `WaitStandIn` says truthfully where a wait stands and lets a ready one go on. It cannot stop a wait, and for one that was not started in this sign-in it points to the link in the email. That sentence is not in UI-SPEC.
- Routing never opens W1 yet: the facts `wait`, `mark` and `hasRecord` are still fixed in `useMessenger.ts`.
- The relay has no wait routes yet (plans 13 and 15). The app sends `POST /v1/messenger/reset-waits/check`, `POST /v1/messenger/reset-waits` and `PUT /v1/messenger/reset-waits/:id/shown`, and reads `wait`, `starts` and `firstSetupRefused` from `GET /v1/messenger/identity-check`.
