---
phase: 03-encrypted-client-core
plan: 26
status: done, except the live cases about deleting an account
completed: 2026-12-25
---
# Phase 3 Plan 26: Sign-out Summary
Nobody signs out of a browser with messages without being asked (O1), and messages are deleted only once the sign-in has certainly ended.

## Commits
`2a62b8f` package, `f7a502f` app, `6278a0f` login page; the live test is the commit before this summary.

## The order (`signOutOrder.ts`, no React, no network)
Mark in the browser, stop sending, end the sign-in, make the mark certain, delete, remove the mark.
After a refusal or a lost answer the refresh decides: live means nothing was deleted and sending goes on; any 401 means deletion; no answer keeps both mark and messages, and the next start asks again. `localData.ts` finishes an interrupted sign-out before anything else, also before another person's sign-in goes on.

Another tab that has the messenger open is asked through a `BroadcastChannel` to let go. If it does not within 5 seconds, the person sees "Messages are still here" and "Try again".

## All places that end a sign-in or an account
- Menu "Sign out" (`WorkspaceApp.tsx`)
- Account & devices: "Sign out", "Sign out device" for this device, "Delete account" (`AccountSecurityDialog.tsx`)
- Login page: "Sign out"; "Cancel sign-in" asks nothing, because it deletes no messages (`AuthShowcase.tsx`)
- `signOutCallers.test.ts` fails when a new place appears. "Revoke" of another device needs no question.
Without messages nothing changes: no question, no extra file, no extra request.
"Delete account" stops sending and keeps the messages here, because the person may cancel.

## Checks
Unit tests with a failure after each step, browser tests with axe at 1280 and 320px in both themes, and `browser-app-sign-out.itest.ts` live: 9 of 9 (each place, refused, never arrived, lost answer, closed page, two tabs, a kept old store, a message that came while closed).
Found live: the question was not mounted on the login page, so "Sign out" there did nothing (`6278a0f`).

## Deviations
- `signOutGuardHost.tsx` became `signOutRequest.ts`, small enough for the first load.
- `prepareSignOut` in the contract became `pauseSending`: the backup goes on by itself.

## Bookmarked
- "Make a new recovery key" in the second version comes with N1 (plan 25).
- While another tab has the messenger open, the question says it can't reach the backup. Signing out still works.
- The sentence about other devices always stands before "Delete account", because which devices have messages is not known.
- One live run reported an uncaught page error whose text was lost to a fault in the test tools (fixed). It did not come back.
