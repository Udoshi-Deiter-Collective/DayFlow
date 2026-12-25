---
phase: 03-encrypted-client-core
plan: 14
subsystem: security
tags: [messenger, relay, wait, attacks, live-test]
provides: ["reset-wait-attacks.test.ts (one describe per attack)", "reset-wait-harness.ts (waitActorsOf)", "integration/reset-wait.itest.ts", "integration/wait-steps.ts", "races of a ready wait in reset-store.pg.test.ts"]
affects: [03-15, 03-16, 03-18, 03-29]
key-files:
  created: [services/relay/src/messenger/reset-wait-attacks.test.ts, reset-wait-harness.ts, services/relay/integration/reset-wait.itest.ts, wait-steps.ts]
  modified: [services/relay/src/messenger/reset-store.pg.test.ts]
requirements-completed: []
completed: 2026-12-25
---

# Phase 3 Plan 14: The Wait, Attacked

**Every attack of the plan is a `describe` of its own in `reset-wait-attacks.test.ts`, through HTTP;
all hold. No product code had to change. The parallel cases also run 20 times each on Postgres, and
the wait runs live with the shipped relay and a real mail server.**

## Attacks (test name = `describe`; 36 tests, all passed)
| Attack | Result |
|---|---|
| a session alone, also one minute after its sign-in | no wait, no email, no permission in three orders of 12 requests; a running wait is not shortened |
| someone in the mailbox deletes the email | the other device gets `startAgainWait` and stops it |
| passkey and authenticator lost | email gives nothing after the first wait; the first wait is used up when the second begins; 48 h in all |
| someone in the mailbox claims that both are lost | two emails, two links; the link of either stops it and the starts left do not allow a new first step; the owner's passkey ends it (`stronger_used`) |
| many waits in a row | 3 starts across devices and stops, an email each; the fourth is `limit`; no email, no wait, no start counted |
| a factor is added, or a stronger one used, while the wait runs | `factor_changed`; `stronger_used` |
| a factor change that is undone | stays over 24 h later |
| two sessions | same rules; of two permissions one is tied and used |
| the wait is over, and no new proof is given | 403 by every way, also for the proof from the start |
| someone else's token, a guessed one, an old one | `{"result":"nothing"}`; 429 after 10 tries a minute from one address |
| suspended, or deletion scheduled and then cancelled | over (`account`), also 1 and 7 days later |
| an attacker with a session stops the rightful person's wait | possible and accepted (T-03-96); he gains no wait and no permission |
| the attacker times a factor change | between proof and start: 403; between request and email: `refused`, no wait |
| many starts at once from several sessions | one wait, one email, one start counted |

## Races on Postgres (slot 1, each 20 times)
Two proofs on one wait leave one open permission and at most one yes. A stop and an upload together:
the stop prevented it or says `used: true`. A link and a device stop once. Of 20 questions about a
claimed first setup only `never` can win. From plan 13: two starts, and a factor change at the start.

## Live (`integration/reset-wait.itest.ts`, 8 tests, slot 1: exit 0)
- Email-only account: the announcement is in the mail sink, has no code and one link; `endsAt` is
  the database's, 24 h after `started_at`.
- A scanner's GET, HEAD and OPTIONS on the link and on six guessed addresses with the token: still
  waiting. The token by POST stops it once; the same token again: `{"result":"nothing"}`.
- Mail server stopped, and paused (takes the connection, never answers): 409 `email` within 13 s,
  no wait, no start counted. With the server back, a wait begins.
- Relay killed while the email was being sent: no wait 31 s and a day later; the row never began.
- Both lost: two waits, two emails, nothing before the end of each; then email is asked for.

**Deviations and open points:**
- An ended wait is shown only on the device that started it; other devices see none (live test).
- The two-step live case seeds its factors here. Joined branch: both steps to the upload with a real
  authenticator code are live in `browser-start-again-wait.itest.ts`, the link's page in `browser-app-wait`.

**Checks:** `pnpm lint`, `typecheck`, `boundaries`, `pnpm test:relay` (1959 passed): exit 0. Slot 1
database files: exit 0, 125 passed. Live file: exit 0 at the third run (test faults). `dbf2732`, `8025e48`.
