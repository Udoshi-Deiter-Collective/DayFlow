---
phase: 02-contacts-safety-policy
plan: 11
subsystem: security
tags: [messenger, safety, age-band, matrix, reports, logging, gap-closure]

requires:
  - phase: 02-10
    provides: "Phase 2 as built, and its review (02-REVIEW.md)"
provides:
  - "Age bands that only an admin can change once an admin has set them; review of every change to or from 18+"
  - "One rule for two people, in the policy and in cleanup, whatever the kind of room"
  - "A room worker with one job per person, and long waits only for jobs that fail by themselves"
  - "Reports that no reported text can prevent, up to 2.5 MB, with a code of their own beyond that"
  - "No contact, invite, block, profile or report path in the relay's request logs"
affects: [phase-3, phase-4, phase-8]

tech-stack:
  added: []
  patterns:
    - "onlyOther() in policy.ts decides what a room of two is, for messages and for cleanup"
    - "A pool that claims again when a job ends, naming the people who are busy"

key-files:
  created: []
  modified:
    - services/relay/src/db/migrations/008_messenger_contacts.sql
    - services/relay/src/messenger/policy.ts
    - services/relay/src/messenger/room-cleanup.ts
    - services/relay/src/messenger/room-worker.ts
    - services/relay/src/messenger/reports.ts
    - services/relay/src/messenger/report-routes.ts
    - services/relay/src/messenger/contact-routes.ts
    - services/relay/src/messenger/http.ts
    - services/relay/src/admin/telemetry.ts
    - services/relay/src/server.ts
    - deploy/synapse/README.md
    - deploy/synapse/dayflow_policy/README.md

key-decisions:
  - "D-54 to D-59, in 02-CONTEXT.md"
  - "Once two people have joined, an open invitation to a third does not make the room a larger group"
  - "While Synapse does not answer, a job still waits 30 seconds at most; only a job's own failures wait up to an hour"

requirements-completed: []

completed: 2026-12-24
---

# Phase 2 Plan 11: Closing the review findings Summary

**An admin's age band now holds, two people who parted cannot go on in a "group" of two, no message can make itself unreportable, the logs no longer show who contacted or blocked whom, and one person's failing jobs no longer hold up everyone's cleanup**

## Commits

1. **Task 1: Age bands (CR-01)** - `c18e555`
2. **Task 2: Rooms of two and the worker (WR-01, WR-04)** - `fe1150d`
3. **Task 3: Reports and logs (WR-02, WR-03, IN-01)** - `c3bf680`
4. **A marker in older live tests that could appear by chance** - `76490a0`

## Findings

"Failed before" means that the new test was run on the old code and failed there.

| Finding | Fix | Test | Failed before |
|---|---|---|---|
| CR-01 | `band_locked` in 008, set by `messenger_admin_set_age_band`. A change to or from 18+ needs a review | `safety-store-cases.ts`: "set by an admin, is locked for the person (D-54)" (7 cases), "turns messaging off when %s becomes 18+" (4) | Yes, 13 cases in memory and the same 13 on Postgres |
| WR-01 | `onlyOther()`, used by `maySend` and `planCleanup` | `policy.test.ts`: "send in a group that holds only two people (D-56)". `room-cleanup.test.ts`: "leaves a group of these two" | Yes, 59 cases |
| WR-02 | No rule on what a reported text says; `isShortened` | `reports.test.ts`: "takes a message that says %s (D-57)", "keeps the mark of a shortened message" | Yes for links, empty text and the mark |
| WR-03 | `logLevel` and `isUnrecorded` on all contact routes, and a rule by path for requests without a route | `contact-routes.test.ts`: "hold none of these paths, whatever the request and the answer" | Yes |
| WR-04 | Pool instead of batches; one claim per person in SQL; `failures` column | `room-worker.test.ts`: "is fair between people and between jobs (D-59)". `safety-store-cases.ts`: "are taken one for each person" and two more | Yes, 4 worker cases and 3 store cases. See below for the exceptions |
| IN-01 | Body limit computed from the form; `MESSENGER_REPORT_TOO_LARGE` | `report-routes.test.ts`: "takes and shows 50 of the longest messages, in characters of %s", "says when the whole report is too large" | Yes |

Three worker cases passed on the old code too, because they protect what already worked: one job per person at a time, a new block at once after old failures, and the pause while Synapse is down. The second was made harder afterwards (the old jobs now take 15 seconds each), and that form was not run on the old code. For each of the three, a mutation below makes it fail. The live tests were written after the fix and were **not** run on the old code.

Every path that writes `age_band`, `review_since` or `self_changed_at` was checked: `messenger_set_profile`, `messenger_require_review` and `messenger_admin_set_age_band`. There is no other. An answer under 13 still turns messaging off for a locked account, and leaves band and lock as they are.

## Mutations

Each rule was weakened once, on its own, and restored.

- **Caught, age bands (7):** lock not checked (SQL, memory), admin does not lock, review only from 18+ (SQL, memory), review without ending sessions, under 13 ignored when locked.
- **Caught, rooms of two (6):** no rule for two, an open invitation makes a group larger, deleted accounts count (policy, cleanup), groups of two stay, every shared group is left.
- **Caught, worker (11):** busy people not named, own failures capped at 30 seconds, every failure treated as its own, no new claim when a job ends, no pause in an outage, twenty people at once, old failures first (SQL, memory), busy list ignored in SQL, failures kept when queued again, no second check on the locked row.
- **Caught, reports and logs (10):** links refused, no mark, 3 bytes per character, no code of its own, no telemetry flag on the routes, no log level on the routes, path rule off (telemetry, log), blocks missing from the path rule, quiet with the messenger off too.
- **Not caught, and why:** (1) An answer under 13 that also opens the lock. During a review every change is refused anyway, and ending the review sets the lock again, so nobody can see a difference. (2) No check for a free place before a claim. The claim then asks for 0 jobs, which gives the same result. (3) At first, no telemetry flag on the routes, because the path rule covered it. A request with an encoded path was added to the test, and it is now caught.

## Verification

| Check | Result |
|---|---|
| `lint`, `typecheck`, `boundaries`, `test:relay` before each code commit | Exit 0; 1156 passed, 253 skipped on `76490a0` (these need a database and run live) |
| Postgres tests on a database of their own, on `76490a0` | 229 of 229 passed |
| `pnpm test:messenger:integration` in full, on the final code `76490a0` | Exit 0; 643 live tests in 27 files, none skipped; 22 and 120 Python tests |
| The same in full, one commit earlier | **Exit 1**; 642 of 643 passed, see below |
| Four changed live files, during Task 2 | **Exit 1**; 58 of 63 passed. All five failures were in the tests, see below |
| Containers, volumes and networks left | None; the three production containers kept running |

**The failure in the full run** was in `room-attacks.itest.ts`, which this plan had not changed. The test looks for the readable text `HEY`, and a random event ID contained those letters (`$TCcVHEYm...`). The marker is now `HEY!`, which no such ID can hold.

**The five failures during Task 2:** three expected 403 for a group that was offered to one person only. The inviter now leaves that group, so Synapse answers 404. One ran into Synapse's limit for new rooms, and one did not count a contact that the test itself had added.

On an earlier, busier run, four Postgres tests timed out. They then passed three times in a row, and in every later run. The cause was not looked into further.

## Changed older assertions

| Where | Old | New |
|---|---|---|
| `safety-store-cases.ts`, "allows one change in 365 days" | The last change, to 18+, is `set` | `review` (D-55) |
| Same file, "stops a contact made by link, until a code renews it" and "makes a waiting request by link impossible to accept" | 16-17 to 18+ takes effect at once | An admin confirms or sets it first; the rest is unchanged |
| Same file, room jobs | A job without `failures`; reschedule with 3 arguments | With `failures: 0`; reschedule says whether the job itself failed |
| `policy.test.ts`, "with a deleted account in it" | Two adults who are not contacts, and a deleted account: allowed | With a third adult: allowed. The old room is now refused (D-56) |
| Same file, 12 more group cases | Rooms with two members | The same questions and answers with a third member |
| `room-cleanup.test.ts` | A group with only the other person stays | It is left; groups of three stay |
| `room-worker.test.ts` | One claim for 10 jobs, also of one person; stop waits for 10 jobs | One job per person; stop waits for the one that runs (1 done, 11 left) |
| `reports.test.ts` | Empty text and `mxc://` in text or reason refused | Taken |
| `report-routes.test.ts` | 262,144 bytes taken, one more gives 413 `INVALID_REQUEST` | The limit computed from the form; one more gives 413 `MESSENGER_REPORT_TOO_LARGE` |
| `contact-routes.test.ts`, `contact-api.itest.ts` | GET of profile and contacts, and redeeming, appear in the logs | None appears; `/v1/messenger/status` is the positive control |
| `minors-and-groups.itest.ts` | 16-17 to 18+ takes effect at once; two adults go on in a group after a block | Waits for an admin; three adults go on |
| `room-cleanup.itest.ts`, `contacts.itest.ts`, `to-device.itest.ts` | Groups of two stand for a shared group | With a third person. Groups of two have their own checks |

## Deviations

1. **Stricter than the review's snippet:** an open invitation does not count once two people have joined. Otherwise an invitation that nobody accepts would keep the line open.
2. **D-59 needed a distinction.** An hour of waiting for every failure would break "done within 60 seconds after an outage" (D-14). So only a job that fails although Synapse answers, or whose sign-in is refused, waits longer than 30 seconds.
3. **D-57 corrects D-31** ("Text only: no files, keys or media links"), which had been built as a refusal. 02-CONTEXT.md says so.
4. **Logs beyond the contact routes.** A browser's preflight, a wrong method or an unknown path below these routes would still have been logged with the contact ID. A rule by path covers them, in `http.ts`, `telemetry.ts` and `server.ts`, which the plan does not list. It is off while the messenger is off.
5. **Unrecorded requests do not update an account's last activity.** That was already so for reports and changes of profile, and now holds for all contact routes.
6. **The new rate of retries is not logged as a count of old jobs,** which the review suggested in passing. Failures are still counted by reason.
7. **Two commit messages first named the wrong finding** (WR-03 and WR-04 swapped). They were corrected before anything was pushed; the content is the same.

## Still open

- **An offer to two is withdrawn.** If Ann invited only Ben to a group and then removes him, her side leaves, and the invitation is dead even if they become contacts again.
- **Room keys after a removal:** between two adults they can pass until the job has left the room, because the question does not say which room it is for. Messages stop at once.
- **A third account** of someone in a room of two makes it a larger group. This limit of D-30 is in the README.
- **Ten people with hanging jobs** can still hold up the others until those attempts end.
- **A report body of up to 2.5 MB** is read before the sign-in is checked. The route allows five requests a minute per address.
- **Before launch (Phase 8):** the Apache log paths, and an exception for reports in ModSecurity, which is active on the host.
- **H-6:** a deputy, a contact address, a response target and a role for reading reports. Without the address, people with a locked band have nobody to ask.

## Self-Check: PASSED
