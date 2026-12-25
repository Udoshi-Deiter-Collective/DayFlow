---
phase: 03-encrypted-client-core
plan: 13
subsystem: security
tags: [messenger, relay, wait, email, step-up, postgres]
provides: ["migration 012 (messenger_reset_waits)", "waitState, startsOf (reset-wait.ts)", "planFor (reset-wait-plan.ts)", "routes /v1/messenger/reset-waits*", "purpose messenger.start_wait", "Mailer.sendTimedNotice", "startAgainWait in the refresh answer"]
affects: [03-14, 03-15, 03-16, 03-18, 03-20, 03-29]
key-files:
  created: [services/relay/src/db/migrations/012_messenger_reset_waits.sql, services/relay/src/messenger/reset-wait.ts, reset-wait-plan.ts, reset-wait-email.ts, reset-wait-routes.ts, reset-wait-cases.ts]
  modified: [services/relay/src/messenger/reset-store.ts, memory-reset-store.ts, postgres-reset-store.ts, identity-check-routes.ts, device-routes.ts, http.ts, services/relay/src/auth/step-up.ts, services/relay/src/mail/mailer.ts, services/relay/src/server.ts]
requirements-completed: []
completed: 2026-12-25
---

# Phase 3 Plan 13: The Wait of 24 Hours

**A weaker proof counts only after a wait that begins with an email the mail server has taken, that
any approved device or the link of that email can stop, and that ends by itself when a factor or
the account changes. All times and the limit of 3 starts in 30 days come from Postgres.**

## Store (migration 012, mirrored in memory; 22 shared cases on both)
- `createWait` makes a row `announcing`; only `beginWait` sets the times, under the account lock,
  after reading the facts again. Older than 30 s it never begins. `dropWait` leaves no trace.
- Settled at every reading: `factor_changed`, `account`, `expired`, `stopped`, `stronger_used`,
  `continued`. The first of two steps weighs 2, its second step 0, so the limit never blocks it.
- 012 runs on a database that already has 013 (`upgrade.pg.test.ts`), and replaces the two
  permission functions by forms with `way`/`wait` and `recoverySetup` (old signatures dropped).

## Routes (all unrecorded, `no-store`, 404 while the messenger is off)
| Route | Answer |
|---|---|
| `GET /v1/messenger/identity-check` | adds `starts {left, oneFrom, twoFrom}`, `wait`, `firstSetupRefused` |
| `POST /v1/messenger/reset-waits/check {lost}` | `{checkId, methods, expiresInSeconds}`, or `{wait}`, or 409 `WAY_NOT_OPEN`, or 409 `WAIT_NOT_STARTED` (`limit`) |
| `POST /v1/messenger/reset-waits {lost, stepUpProof}` | `{wait}`; 403 `STEP_UP_REQUIRED`; 409 `WAIT_NOT_STARTED` |
| `DELETE /v1/messenger/reset-waits/:id` | `{result: 'stopped' or 'nothing', used, starts}`; any approved device, also where messages are not allowed |
| `PUT /v1/messenger/reset-waits/:id/shown` | `{shown}` |
| `POST /v1/messenger/reset-waits/stop {token}` | `{result: 'stopped', used}` or exactly `{"result":"nothing"}` |

- `WAIT_NOT_STARTED` carries `details: {reason: 'email' | 'limit' | 'refused', possibleAt}` beside
  `error`, where the web client reads it. Times in answers are ISO text; `wait: {state: 'starting'}`
  while the email is on its way.
- Two lost factors: first wait `method: 'totp'`, started by a code by email, `step 1 of 2`; when it
  is ready, the same `lost` list opens the second (`method: 'email'`, `step 2 of 2`).
- The link is `{webOrigin}/stop-start-again.html#{token}`: 32 random bytes, stored as an HMAC.
- `messenger.start_wait` is opened by the relay only and is the one purpose with
  `emailDespiteAuthenticator`; it counts in `openStepUp` and in `stillHolds`. A test over all
  purposes fails if a further one has it.
- `sendTimedNotice` rejects after 10 s or if the server refuses the address. The announcement
  texts are UI-SPEC M1 word for word (`reset-wait-email.ts`).
- The refresh answer adds `startAgainWait {id, endsAt, state, used}` for a wait that runs or is
  ready and was started by another device (plan 20).

**Open:**
- No permission can rest on a wait yet (`used` is always false): plan 15. Attacks and the live run:
  plan 14. The page behind the link is plan 29; the relay has no GET that changes or tells anything.
- The web app has no `AUDIT_LABELS` for `messenger.wait_started`, `_stopped`, `_ended` (screens lane).
- The second step is started with a code by email only, as the table of steps says.

**Checks:** `pnpm lint`, `pnpm typecheck`, `pnpm boundaries`: exit 0. `pnpm test:relay`: exit 0, 69
files, 1881 passed. Slot 1, `reset-store.pg.test.ts` + `upgrade.pg.test.ts`: exit 0, 103 passed; with
the three races of the wait: 99 passed in the first file. Commits `5cb7415` (store), `b8356ed` (routes).
