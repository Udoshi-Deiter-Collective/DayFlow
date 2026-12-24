---
phase: 02-contacts-safety-policy
plan: 03
subsystem: api
tags: [messenger, safety, contacts, invites, blocks, age-bands, sessions, admin]

requires:
  - phase: 01-07
    provides: "Sessions tied to a refresh family, and the check after the Matrix login"
  - phase: 02-02
    provides: "SafetyStore for Postgres and memory"
provides:
  - "13 routes for profile, invites, contacts and blocks (contact-routes.ts, CONTACT_ROUTES)"
  - "2 admin routes for the review of age bands (admin-routes.ts, MESSENGER_ADMIN_ROUTES)"
  - "No Matrix session without an allowed band: before the login, after it, and at the start of the relay"
  - "BuildServerOptions.safetyStore, given together with messengerStore or not at all"
  - "MessengerService.kick()"
  - "Route setting isUnrecorded: no entry in http_request_logs or the live admin feed"
affects: [02-04, 02-05, 02-07, 02-09, 02-10]

tech-stack:
  added: []
  patterns:
    - "Each route file exports the list of its paths; the list hides them when the flag is off, and tests walk it"
    - "Harness people are adults with a messaging name unless a test says otherwise"

key-files:
  created:
    - services/relay/src/messenger/contact-routes.ts
    - services/relay/src/messenger/contact-routes.test.ts
    - services/relay/src/messenger/invite-tokens.ts
    - services/relay/src/messenger/invite-tokens.test.ts
    - services/relay/src/messenger/admin-routes.ts
    - services/relay/src/messenger/admin-routes.test.ts
    - services/relay/src/messenger/session-gate.test.ts
    - services/relay/integration/age-gate.itest.ts
    - services/relay/integration/contacts.itest.ts
  modified:
    - services/relay/src/messenger/service.ts
    - services/relay/src/messenger/service.test.ts
    - services/relay/src/messenger/routes.ts
    - services/relay/src/messenger/http.ts
    - services/relay/src/messenger/test-harness.ts
    - services/relay/src/admin/telemetry.ts
    - services/relay/src/server.ts
    - services/relay/src/index.ts
    - services/relay/integration/relay-harness.ts

key-decisions:
  - "Changes of the messaging profile are recorded in no request log, whatever their result: the entry would show who answered under 13"
  - "messengerStore and safetyStore are given together or not at all"

requirements-completed: []

completed: 2026-12-24
---

# Phase 2 Plan 03: Contact API and the age gate Summary

**Two people can agree to be in contact by link or by 5-minute code, and nobody gets a Matrix session without an allowed age band**

The policy endpoint still refuses everything, so contacts cannot write to each other yet (plan 02-05). MSG-155, MSG-156 and MSG-158 are therefore not marked complete.

## Commits

1. **Task 1: Session gate and wiring** - `d0167b2`
2. **Task 2: Profile, invites, contacts and blocks** - `060f2ca`
3. **Task 3: Band review for administrators** - `5718ffa`

## Verification

| Check | Result |
|---|---|
| `lint`, `typecheck`, `boundaries`, `test:relay` before every commit | Exit 0; at the end 865 passed, 208 skipped (these need a database) |
| Live run of three files before the Task 1 commit (age gate, built relay, session lifecycle) | Exit 0; 27 tests |
| `pnpm test:messenger:integration` in full | Exit 0; 378 live tests in 15 files, none skipped; 22 and 20 Python tests |
| Acceptance greps of all tasks | As required; 13 route registrations; `admin/routes.ts` and the two Phase 1 route tests unchanged |
| Containers, volumes and networks left | None |

The full run was made just before the Task 3 commit. After it, only one unit test was added (nothing secret reaches the log).

**D-49.** The band is withdrawn during the login in unit tests (three causes), and in a live test after the real Synapse has opened the session. The caller gets 403 and the new token stops working. One more unit test puts the change between the first check and `openDevice`.

**Same answer.** One test compares 29 refused redemptions: status, body, type, length and cache header.

### Were the tests able to fail?

The tests were written beside the code, not before it. So single lines were changed for one run each:
- **Session gate:** 4 of 4 changes made a test fail.
- **Contact routes:** 11 changes.
  - 8 made a test fail.
  - One showed a weak test: a block by a name of another server. The test now checks the misses before the hits, and fails with that change.
  - Two make no difference to the store: another unreadable marker, and the unreadable token itself.
- **Admin routes:** 2 of 2.

One new test depended on the order of two blocks made in the same millisecond. It no longer does.

## Deviations

1. **[Rule 2] The answer under 13 would have been visible in the request log.** The relay stores each request with account, status, error code and size in `http_request_logs`, and shows it to admins. A 403 at the time of a review would have said why, against D-44. `PUT /v1/messenger/profile` is now recorded neither there nor in the log, whatever its result. Errors are still logged. This changed `admin/telemetry.ts`, which the plan does not list.
2. **[Rule 1] IDs with characters that Postgres rejects**, such as a null character, would have given 500 instead of 404, or instead of the usual answer to a block. The routes treat them as unknown.
3. **The two stores go together.** The plan refuses `messengerStore` alone. `safetyStore` alone is refused too, because a review would then end no session. `index.ts` passes both only when the messenger is on.
4. **Names, stricter than the plan:** one that would leave no mark on the screen is refused, as is half a character.
5. **A missing name** gives `MESSENGER_NAME_INVALID`, not `INVALID_REQUEST`.
6. **Order of checks:** a token without a refresh family (01-07) is answered as an ended session before the band is read.
7. **Two extra live test files**, because the memory store cannot show what Postgres does.
8. **No separate RED commits**, because every commit must pass the gates.

`built-relay.itest.ts` needed no change. No expected value of an older test changed.

## Notes for Later Plans

- **02-04:** `contact-routes.ts` receives only `kick()` of the service. The room worker needs its own kick after block, removal and unblock.
- **02-07:** `admin-routes.ts` is ready for the report paths. Add them to `MESSENGER_ADMIN_ROUTES`. A report route may need `isUnrecorded` too.
- **Harness:** `signIn(email, { ageBand, messagingName })`, `restart(env)`, `letTimePass(ms)`. Live: `createLiveRelay(env)` and `duringNextLogin(hook)`.

## Limits a person should know

- **An admin can guess an answer under 13.** A review whose band did not change can have no other cause. The list shows `previousBand` as null for such an account if it never changed its band. D-44 stores the review state, so this follows from it.
- **The proxy in front of the relay** may log address, path, status and size of each request, also for the profile. This was not checked.
- **A blocked person who gets a new invite from the blocker is refused**, while a removed person is not. Research calls this partly unavoidable.
- **Blocking a Matrix name** always answers the same, but the caller's own block list then shows whether the name exists. The names are random, 128 bits long, and known only from a shared room.
- **If the admin audit cannot be written**, the change of band stays and the request answers 500. The band history already names the admin.

## Not Proven Here

- Nothing was measured under load. The limits per address were tested for redemption only.
- The pair rules, limits and retries after an answer under 13 still wait for counsel (H-5).

## Self-Check: PASSED
