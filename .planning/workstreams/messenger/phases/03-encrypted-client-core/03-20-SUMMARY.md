---
phase: 03-encrypted-client-core
plan: 20
subsystem: security
tags: [messenger, relay, devices, restart-mark, refresh]
provides: ["GET /v1/messenger/devices", "GET /v1/messenger/restart-mark", "PUT /v1/messenger/restart-mark/:id/answer", "startedAgain and startAgainWait in the refresh answer", "integration/browser-devices.itest.ts"]
affects: [03-18, 03-21, 03-29]
key-files:
  created: [services/relay/src/messenger/device-routes.ts, device-routes.test.ts, refresh-warnings.test.ts, services/relay/integration/browser-devices.itest.ts]
  modified: [services/relay/src/db/migrations/011_messenger_restart_marks.sql, services/relay/src/messenger/reset-store.ts, memory-reset-store.ts, postgres-reset-store.ts, service.ts, http.ts, flag-off.test.ts, services/relay/src/auth/sessions.ts, services/relay/src/server.ts]
requirements-completed: []
completed: 2026-12-25
---

# Phase 3 Plan 20 (relay side): Devices, the Mark, and Warnings at the Refresh

**The relay tells an account which DayFlow device has which messaging device, tells every other
device that messages were started again and takes its answer, and adds both warnings to the
answer of the sign-in refresh, so that no new request is needed at the start of the app.**

## Contract
| Route | Answer |
|---|---|
| `GET /v1/messenger/devices` | `{ devices: [{ deviceId, label, matrixDeviceId, isThisDevice, lastSeenAt, approvedAt }] }`; approved devices that have a messaging session, oldest first; 403 `MESSENGER_NOT_AVAILABLE` where messages are not allowed |
| `GET /v1/messenger/restart-mark` | `{ mark: null }` or `{ mark: { id, at, byThisDevice, answer, mustAnswer } }` |
| `PUT /v1/messenger/restart-mark/:id/answer` `{ answer: 'me' or 'not_me' }` | `{ mark }`; 404 if there is none; 409 `NOT_ASKED` or `MARK_CHANGED` |
| `POST /v1/auth/refresh` | adds `startedAgain: { id, at }` only while `mustAnswer`, and `startAgainWait: { id, endsAt, state, used }` only for a wait that is `waiting` or `ready` and was started by another device |

- `mustAnswer`: another device did it, this device was approved before the mark, and it has not
  answered. Times and the comparison are the database's.
- The mark and its answer are also served where messages are not allowed, as the stop of a wait is:
  they are about the safety of the account. The device list is not.
- All three routes are unrecorded, `no-store`, and 404 while the messenger is off. With the flag
  off the refresh answer is byte for byte as before and the store is not called.
- Each warning is looked up outside the refresh transaction and fails by itself: a failure is
  logged without the account, and the refresh succeeds without that field.

## Decisions taken here
- An answer can change both ways (`not_me` to `me` and back). Plan 10 allowed one answer; plan 20
  and UI-SPEC A2 ("It was me after all") win. The last answer is what is stored.
- Migration 011 was edited in place (answer as an upsert; the audit row of a refusal uses
  `clock_timestamp()`). Its first form is only in the lane branches, not in `main` or
  `feature/messenger`, so no database outside the tests has applied it. Migrations are checksummed.

## Live (`integration/browser-devices.itest.ts`, slot 1: exit 0, 2 passed)
Two browsers, the second signed in at the shipped relay with the code from a mail and approved.
- A wait begun in one: the other's refresh carries `startAgainWait` (`waiting`, then `ready` a day
  later in the database); the starter's does not; after the other stops it, the field is gone.
- Messages started again in one (real Synapse and module): the other's refresh carries
  `startedAgain` with the permission's id; it answers `me`, and the field is gone. The starter's
  mark says `byThisDevice`. The device list shows one row, and two once the other browser has a
  messaging session, each with its Matrix device ID.

**Deviations and open points:**
- No real browser and no screen: the test speaks HTTP as the app does (cookie in, cookie out). The
  Devices screen and the banners are the screens lane's (plans 21 and 29).
- The first two live runs failed on the test itself: a refresh cookie of the in-process relay does
  not work at the container, and the list has only devices with a messaging session, as planned.

**Checks:** `pnpm lint`, `typecheck`, `boundaries`: exit 0. `pnpm test:relay`: exit 0, 1959 passed.
Slot 1 database files: exit 0, 125 passed. Commits `3a642f9`, `4ca09e7`, `a08ccfb`.
