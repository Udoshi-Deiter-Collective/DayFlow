---
phase: 03-encrypted-client-core
plan: 24
status: tasks 1 and 2 done; task 3 (live) for the restore and for starting again with an authenticator app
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

## Starting again (lane `messenger/screens`, `cc1ee4b`, `1783ec2`, `4754897`, `d0d2bf1`)
- `identityCheck.ts` asks the relay which way is open and proves it with the account's own check (passkey, authenticator, email code). `startAgainFlow.ts` is the table of where each answer leads.
- `startAgainSession.ts` leads the course and outlives the dialog: L1, L2, K1 and K2 (a hidden key session), P1, then the permission and the work. A refusal after P1 comes back to L2 with "nothing was changed".
- L1 puts another device first where one is certain. From routing row 12 it offers no key at all.
- P1: the safe button comes first, the step is not a form, and Enter in the code field confirms nothing. After I1 the gentle wording is used, because nothing can be lost any more.
- Stopping on P1 closes the dialog; the next screen says once "Nothing was changed. Throw away the new key you just saved."
- Checks: 144 unit tests for the three modules; `messenger-start-again.a11y.spec.ts` (24) with axe at 1280 and 320px in both themes.

## Not built or not live
- Live now (`browser-app-start-again.itest.ts`, `browser-app-wait.itest.ts`): L1, L2, K1, K2, P1 with an authenticator app or after a wait, K3, K4. The I1 way is live since `browser-app-wait-used.itest.ts` (lane together). Not live: a passkey on P1, a closed page during P1 or K3 from L2, a relay that stops at P1.
- L1 lists the devices that the identity signed and the relay knows (`266b405`); live in `browser-app-other-device.itest.ts`. With several, "Use one of these devices" takes the first.
- The audit labels of the new events are not in `authApi.ts`: the first load has fewer than 30 bytes left.
- P1 says "We sent you a new code." after "Send a new code". These words are not in UI-SPEC.

## Fixed in the live test tools
- Chromium blocks requests to this machine from a page that a route has answered. The tests now give that permission.
- `DAYFLOW_MESSENGER_ENABLED` was fixed to 1 in the test Compose file, so "off" could not be tested.

## Bookmarked
- After a cleared store, reopening shows the text for a new device.
- A restore that goes on after a closed page asks for the recovery key again if the backup key is missing.
