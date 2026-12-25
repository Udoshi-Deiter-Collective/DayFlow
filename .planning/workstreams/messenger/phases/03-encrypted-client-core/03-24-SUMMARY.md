---
phase: 03-encrypted-client-core
plan: 24
status: task 1 done; tasks 2 and 3 only for the restore
completed: 2026-12-25
---
# Phase 3 Plan 24: Bring messages back with the recovery key Summary

R1 to R3 and L1 follow a pure state table (`restoreFlow.ts`); `restoreSession.ts` holds the key and runs the work, also while the dialog is closed.

## Commits
- `8f8f704` nothing leaves the browser after the client has closed (a real request could: the SDK sent without a token)
- `2327860` a failing messenger screen shows U1 and no longer takes DayFlow with it; a ready device shows "Messages are on"
- `02563d4`, `c410e28` the restore; `7990010` its live test

## How it behaves
- A restore that was begun and has not ended is noted in the browser (`isRestoring`). The device is confirmed early, so without the note a half-finished restore would look done.
- An old store that was kept after an unclear end also counts as unfinished, until its messages are in the backup.
- The key is in memory only. The live test looks for it in storage, requests and the console.

## Checks
Unit tests, browser tests with axe at 1280 and 320px in both themes, and live in the built app (5 of 5):
new device; page closed in the middle; lost answer to the sign-in, with a message that was never backed up; the next person sees nothing; account deletion cancelled.

## Not built, by decision
L2, P1 and P2 (starting again). `StartAgainLater` stands in their place.

## Fixed in the live test tools
- Chromium blocks requests to this machine from a page that a route has answered. The tests now give that permission.
- `DAYFLOW_MESSENGER_ENABLED` was fixed to 1 in the test Compose file, so "off" could not be tested.

## Bookmarked
- L1 names "Devices and recovery key", which comes with D1 (plan 25). So do its list of other devices and the button on R3.
- After a cleared store, reopening shows the text for a new device.
- A restore that goes on after a closed page asks for the recovery key again if the backup key is missing.
- D1 with the reason `unsigned` shows U1 until plan 25.
