---
phase: 03-encrypted-client-core
plan: 10
subsystem: security
tags: [messenger, relay, postgres, policy, email]
provides: ["migration 011", "policy actions replace_identity and identity_outcome", "ResetStore: usePermission, reportOutcome, readMark, answerMark, claimNotices, finishNotice", "security-notice-worker.ts"]
affects: [03-13, 03-15, 03-16, 03-20]
key-files:
  created: [services/relay/src/db/migrations/011_messenger_restart_marks.sql, security-notice-worker.ts, security-notice-worker.test.ts, policy-identity-route.test.ts (services/relay/src/messenger)]
  modified: [reset-store.ts, memory-reset-store.ts, postgres-reset-store.ts, reset-store-cases.ts, reset-store.pg.test.ts, reset-migration.test.ts, upgrade.pg.test.ts, policy-route.ts, policy-route.test.ts, queue-loop.ts, revocation-worker.ts, routes.test.ts, server.ts, deploy/synapse/contract/policy-requests.json, policy-answers.json, services/relay/integration/policy.itest.ts]
requirements-completed: []
completed: 2026-12-25
---

# Phase 3 Plan 10: Using the Permission, the Mark and the Emails

**The yes to Synapse is stored with its audit entry, its mark and the job for its email before it is given, and a refusal that Synapse reports ends the permission whichever of the two arrives first**

## What Synapse asks (POST /v1/internal/messenger/policy, strict, unrecorded)

| Request | Answer |
|---|---|
| `{ action: "replace_identity", userId, masterKey }` | `{ allow }`: true once, for the newest permission of that person that is tied to that key, `granted`, not expired, on an approved device of an account that may act |
| `{ action: "identity_outcome", userId, masterKey, outcome: "replaced" \| "refused" }` | `{ recorded }`: false only if no permission of that person is tied to that key |

A name of another server, an unknown key and a used permission get the same no. A database error
gives 500 without `allow` or `recorded`. `masterKey` is 43 unpadded base64 characters.

**States** (migration 011, one transaction each, account locked first):
- `granted` → yes → `used`, with audit `messenger.restarted {method}`, a mark and an email job due in 60 s.
- `used` + `replaced` → `replaced`; the email is due now and says "were started again".
- `granted` or `used` + `refused` → `voided`, the mark is deleted, audit `messenger.restart_refused`,
  the email is due now and says that nothing was changed. A later question gets no.
- No report within 60 s: the email says "We can't say yet". One email per permission, ever.
- Emails: retried after 1, 2, 4 ... minutes, at most hourly, for 7 days; no mail inside a request.

## For plan 20 (not routed yet)
`readMark(accountId, deviceId)` → `{ markId, at, deviceId, byThisDevice, approvedBefore, answer } | null`
for the newest mark; `answerMark(accountId, { deviceId, markId, answer: 'me' | 'not_me' })` → boolean.
Only a device approved before the mark, other than the one that did it, may answer; `not_me` stays.

## Upgrade
010 and 011 sort before 013. `upgrade.pg.test.ts` applies both on a database that already has 013
and compares the result with a fresh one: 9 passed. `reset-store.pg.test.ts`: 63 passed, among them
yes against refusal (30 rounds), a yes held open for 3 s while the refusal waits, 20 parallel
questions (one yes), and a second pool that finds mark, audit entry and job after the yes.

## Changed outside the plan's files
- `queue-loop.ts`: `createQueueLoop<Row, Failure = MatrixFailure>` with a required `report`; the
  revocation worker passes `logWaiting` as before. `messages.waiting` is gone.
- `policy-route.test.ts` keeps its 8 requests; the two new ones have `policy-identity-route.test.ts`.
  `routes.test.ts`: four timers instead of three when the workers run.

**Open:**
- `identity_outcome` answers `recorded: true` also when the report changes nothing (a late
  `refused` after `replaced`). Plan 16 must not read it as "the outcome is now this".
- No route reads the mark yet (plan 20). `identity.py` and `test_identity.py` are plan 16.

**Checks:** `pnpm lint`, `pnpm typecheck`, `pnpm boundaries`: exit 0. `pnpm test:relay`: 1758
passed, 330 skipped for lack of a database. Slot 1: the two database files, 72 passed; live
`policy.itest.ts` and `identity-check.itest.ts`, 27 passed. Python module tests in the pinned
image: 24 and 162 passed. Commits `489d06d` (store) and the one that holds this file.
