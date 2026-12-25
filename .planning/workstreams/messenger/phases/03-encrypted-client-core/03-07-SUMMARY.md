---
phase: 03-encrypted-client-core
plan: 07
subsystem: messenger
tags: [messenger, key-backup, rescue, sign-out]
provides:
  - "backup: state of the backup"
  - "keys: rescue, settleKeptStores, hasKeptStore"
  - "relay: DEVICE_REVOKED at refresh while the messenger is on"
affects: [03-18, 03-22, 03-26, 03-32]
requirements-completed: []
completed: 2026-12-24
---

# Phase 3 Plan 07: Backup and Rescue Summary

**A browser that gets a new Matrix device keeps messages that were never backed up; only a certain end deletes anything**

Commits: `96b542c` (backup state, rescue), `2b88d7a` (relay), `cdc44bf` (live tests), and a fix for both.

## Evidence, live
- **The rescue works as the plan hoped.** The old store opens with its own device ID and a network function that always fails; its keys go to the new device in memory. Same states and result for replaced mapping, cancelled deletion, ended age review and own change of the age group. A further device then reads the message from the backup.
- With the rescue disabled on purpose, the test fails: the message never appears.
- Cut off by closing the page: completed at the next opening. Two mismatches in a row: both rescued. Damaged store: `some_lost`, kept until `settleKeptStores()`.
- `complete` is said once, after a key that waited on the server was uploaded. A 503 gives `paused`, then `complete` without a reload.
- Revoked while open or closed: every store is gone, only the note stays. Lost refresh answer: stores stay, the same person gets the message back; for somebody else they are gone before anything opens; after 7 days they are gone.
- Of the relay's codes, only `DEVICE_REVOKED` deletes.

## How long a sign-in lasts
30 days since DayFlow was last opened, without an upper limit (renewed 26 times over two years in the test). How many people stay away longer is unknown: there is no usage data.

## Limits
- An account that was deleted for good can't be told from an unknown token, so there the 7 days apply.
- If the backup does not become complete, `restore` answers `paused`; `rescue()` rejects with `no_answer`. Both can be repeated.

## Deviations
1. After a certain end the package writes the note again, so that the app can show G4.
2. Not tested live: a deletion scheduled while a session is starting (bookmarked).

## Self-Check: PASSED
