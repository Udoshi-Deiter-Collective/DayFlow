---
phase: 03-encrypted-client-core
plan: 04
subsystem: messenger
tags: [messenger, tokens, indexeddb, web-locks]
provides:
  - "createMessengerClient opens a real SDK client"
  - "@dayflow/messenger/local: what this browser knows, without the SDK (3.3 KB gzip)"
affects: [03-05, 03-06, 03-07, 03-22, 03-26]
tech-stack:
  added: ["loglevel 1.9.2 (the SDK's own logger, already installed)", "fake-indexeddb 6.2.9 (dev)"]
requirements-completed: []
completed: 2026-12-24
---

# Phase 3 Plan 04: Local Records and Tokens Summary

**Only `DEVICE_REVOKED` deletes messages; tokens stay in memory; one tab owns the client**

Commits: `e43d74d` (local records), `a762e2e` (session parts), `a3489a5` (client).

## Evidence
- 98 tests in the package, 93% branch coverage. `client.test.ts` runs the real SDK, wasm and encryption store against a fake homeserver.
- After such a run no value in IndexedDB or `localStorage` holds a token; the same scan finds the device ID. The console stays empty in every client test.
- One table covers every row of both tables. Another test reads the 401 codes from the relay's source, and one compares our path list with the Apache example.

## Decisions and deviations
1. **If a token can't be renewed, the SDK sees a lost connection, not a 401.** On `M_UNKNOWN_TOKEN` it would stop syncing for good, although the next renewal may work.
2. **`INVALID_TOKEN` and `UNAUTHORIZED` count as "no answer"** in `readSessionAnswer`. The app must refresh its sign-in once and ask again (plan 22).
3. `MessengerClient` has a new member `closed`: resolves with the reason once the client has stopped and local data is settled.
4. A device whose databases the browser deleted is not used again: the server knows its old keys.
5. If the deletion after a certain end fails, the store is marked as 7 days old, so the next `expire` deletes it.
6. The coverage command needs `--coverage.include='src/**'`; with the plan's path it measures 0/0.

## Not covered
Nothing ran in a real browser yet: Web Locks and IndexedDB are fakes here. That is plan 03-05.

## Self-Check: PASSED
