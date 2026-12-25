---
phase: 04-chat-and-files
plan: 02
subsystem: messenger
tags: [relay, synapse, privacy, trial]
provides:
  - "POST /v1/messenger/names { roomId } -> { people: [{ userId, displayName }] }"
  - "DAYFLOW_MESSENGER_ACCOUNTS: only listed accounts see the messenger"
affects: [04-04, 04-06, 04-07]
key-files:
  created: [name-routes.ts, group_people.py, group-people.json, 013_messenger_names.sql, group-names.itest.ts]
requirements-completed: []
completed: 2026-12-24
---

# Phase 4 Plan 02: Names in Groups Summary

**People who have joined a group get each other's names from one relay route; a trial can be limited to listed accounts**

Commits: `f657e2b` (module, limits), `59bb7a6` (route, list), `aeb772d` (live test, not run).

## Evidence
- Module and entrypoint tests pass in the pinned Synapse image (23 and 162). `pnpm test:relay:database`: 1688 passed, both stores included.
- On the fake Synapse, the answers before and after a block, a suspension and a review are equal as text. Eleven reasons for a refusal give one 404.
- **`group-names.itest.ts` has not run**, only type-checked. The behaviour with a real Synapse, the block with a held-back job and the 30 messages in a row are unproven until it does.

## Deviations
1. **A migration was needed** (`013_messenger_names.sql`, one function, no table): the relay role may not read profiles. 010 to 012 are reserved by plans 03-08, 03-10, 03-13 and 03-15; the migrator accepts them later.
2. The path was added to `isUnrecordedPath` in `http.ts`, so that preflights and wrong methods leave no record either.
3. An answer "under 13" from an account outside the list still turns messages off if the account has a profile.
4. An empty entry in the list, such as a trailing comma, stops the start.
5. Changed later: with the messenger on, an empty or missing list stops the start too; only `everyone` opens it to all.

## Bookmarked
- Taking an account off the list ends no open session, and with a saved profile its contact routes still work. Revoke its sessions in the admin pages.
- `proxy.itest.ts` checks that the proxy refuses `shared_rooms`; the same line for `group_people` is missing.

## Self-Check: PASSED (except the live test, see above)
