---
phase: 02-contacts-safety-policy
plan: 07
subsystem: api
tags: [messenger, safety, reports, audit, legal-hold, retention, encryption, migration]

requires:
  - phase: 02-02
    provides: "messenger_me, messenger_lock_account and the privilege pattern of migration 008"
  - phase: 02-03
    provides: "Admin route file, hidden routes, isUnrecorded"
provides:
  - "Migration 009: messenger_reports, messenger_report_access and five functions for the relay role"
  - "POST /v1/messenger/reports: stores the submitted bytes unchanged, encrypted"
  - "Admin routes: list without content, read, close, hold and release"
  - "Purge at the start and every hour, 180 days after closing, never under a hold"
  - "BuildServerOptions.reportStore, given together with the other two stores or not at all"
affects: [02-08, 02-09, 02-10, phase-4, phase-8]

tech-stack:
  added: []
  patterns:
    - "One database function writes the access record and returns the ciphertext"
    - "A content type parser inside one plugin, for a route that needs the raw bytes"

key-files:
  created:
    - services/relay/src/db/migrations/009_messenger_reports.sql
    - services/relay/src/messenger/reports.ts
    - services/relay/src/messenger/reports.test.ts
    - services/relay/src/messenger/report-store.ts
    - services/relay/src/messenger/report-store-cases.ts
    - services/relay/src/messenger/reports.pg.test.ts
    - services/relay/src/messenger/report-routes.ts
    - services/relay/src/messenger/report-routes.test.ts
    - services/relay/src/messenger/report-purge.ts
    - services/relay/src/messenger/report-purge.test.ts
    - services/relay/integration/reports.itest.ts
  modified:
    - services/relay/src/messenger/admin-routes.ts
    - services/relay/src/messenger/admin-routes.test.ts
    - services/relay/src/messenger/routes.test.ts
    - services/relay/src/messenger/session-gate.test.ts
    - services/relay/src/messenger/test-harness.ts
    - services/relay/src/messenger/upgrade.pg.test.ts
    - services/relay/src/server.ts
    - services/relay/src/index.ts
    - services/relay/integration/relay-harness.ts
    - services/relay/integration/real-policy.ts

key-decisions:
  - "Sending a report leaves no entry in the request log: every admin and the everyday database role can read that log"
  - "The access record keeps the end of a hold, so that shortening a hold is visible"
  - "The database refuses a hold that has already ended"

requirements-completed: []

completed: 2026-12-24
---

# Phase 2 Plan 07: Reports Summary

**A person can report someone with the messages they choose. The report is stored encrypted, no admin can open it without leaving a record, and it is deleted 180 days after closing unless a legal hold applies**

MSG-159 is not marked complete: it asks that the report equals the preview on the screen, and that screen is Phase 4.

## Commits

1. **Task 1: Store and take reports** - `a509809`
2. **Task 2: Read, close, hold and purge** - `2dd5ac1`

## Verification

| Check | Result |
|---|---|
| Task 1 verify command | Exit 0; run as separate commands |
| `lint`, `typecheck`, `boundaries`, `test:relay` before every commit | Exit 0; at the end 1028 passed, 235 skipped (these need a database) |
| `reports.pg.test.ts` and `upgrade.pg.test.ts` on Postgres, before the Task 1 commit | Exit 0; 33 passed |
| The report tests and the built relay, live, before the Task 2 commit | Exit 0; 37 passed |
| Final `pnpm test:messenger:integration`, in full, on `2dd5ac1` | Exit 0; 565 live tests in 22 files, none skipped; 22 and 120 Python tests |
| Acceptance greps of both tasks | As required |
| Migration number 009 | Free on this branch, on main and in the production folder |
| Containers and volumes left | None |

### What the tests show

- **No record, no content.** The record was made to fail in Postgres in two ways: at the insert, and only at the commit, when the ciphertext has already left the database. Neither returned a report. A failed entry in the admin audit also stops the answer.
- **Hold against purge.** A purge waits for a hold that is being set, and then spares the report. If the purge comes first, the hold answers 404 and is not confirmed. 60 more rounds started both at once.
- **No text in logs.** A unique text was searched for in the relay's log at its most detailed level, the logs of Postgres and Synapse, and every table of the database. Unit tests cover nine outcomes of sending, from 202 to 500.
- **Upgrade.** 009 was applied to a database in use, while another connection was changing an account. No existing row changed.

### Were the tests able to fail?

24 protections were removed or weakened one at a time: 11 in TypeScript and 13 in the SQL, each of those on a fresh database. 23 made a test fail. The last one, `row_security = off` on sending, passes on Postgres, because the owner there bypasses RLS. The static test of the migration checks that line.

## Changed older assertions

| File | Old | New | Why |
|---|---|---|---|
| `admin-routes.test.ts` | 2 admin routes | 6 | Four new routes, all hidden while the flag is off |
| `routes.test.ts` | `setInterval` called 2 times | 3 | The purge has its own timer, also stopped on close |

Two older tests also changed without a new expected value:
- `session-gate.test.ts`: "only one of the two stores" is now "only some of the three stores", with two more cases.
- `upgrade.pg.test.ts`: the test for 008 now stops at 008, and one new test applies 009.

## Deviations

### Changes to the plan's SQL

1. **[Rule 2] Every function sets `row_security = off`**, and the file has the lock timeout and the privilege block of 008.
2. **[Rule 2] A missing daily limit means no reports.** In the plan's SQL it would have meant no limit.
3. **[Rule 2] A hold must end in the future**, also in the database. Otherwise an admin could believe in a hold that protects nothing.
4. **[Rule 2] The access record has a column `hold_until`.** Cutting a hold down to a minute has the effect of a release, but would have looked like any other hold.
5. **`message_count` is limited to 1 to 50.**

### Other changes

6. **[Rule 2] `POST /v1/messenger/reports` is not recorded in `http_request_logs` or the relay's log.** Otherwise the everyday database role could see who sent a report, and when. Errors are still logged, without their message.
7. **[Rule 2] Event IDs and times have a strict form**, because either could carry other text. Event IDs must have the form that Synapse's current rooms use.
8. **The bytes are compared, not only the text**, so broken UTF-8 is refused too.
9. **The list takes an `offset`**, because a page holds 100 reports.
10. **More files than planned:** `report-purge.ts`, one set of cases for both stores, and `reports.itest.ts` for the live run. `real-policy.ts` needed the third store.
11. **No separate RED commits**, because every commit must pass the gates.

## Notes for Later Plans

- **02-08:** The exception is as D-31 describes it. For the limits, see below.
- **02-10, Phase 8:** With the messenger off, nothing is purged (D-40). The log line "Old messenger reports deleted" with its count shows each run.
- **Phase 4:** The client must send exactly what `JSON.stringify` gives, with times as `toISOString()` writes them. More than 256 KB gives 413, which 50 very long messages can reach.
- **H-6:** `canReadReports` in `admin-routes.ts` is the one place for the new role. It covers the list, reading, closing and holds.

## Limits a person should know

- **The record is reliable for the admin pages only (D-39).** Someone with the password of the relay's database role could read a report and undo the record.
- **Open reports are never deleted.** The 180 days start when an admin closes a report. A queue without an owner keeps everything (H-6).
- **The access record has no end date.** It holds the report ID, the admin's name and session, and the time. How long to keep it is open (H-7).
- **A hold can be shortened or released by any admin**, today without a second person.
- **Some text cannot be judged.** The relay refuses extra fields and links to files, but a key pasted into a message is text like any other.
- **The proxy in front of the relay** may log the address, time and size of a report. The profile route has the same open point for Phase 8.

## Not Proven Here

- The answer 403 for an admin without the right to reports: no such admin exists yet.
- That deleted reports are gone from database backups. This depends on how long backups are kept (Phase 8).
- A change of the master key. Existing reports could then not be opened, and nothing re-encrypts them.
- Nothing was measured under load.

## Self-Check: PASSED
