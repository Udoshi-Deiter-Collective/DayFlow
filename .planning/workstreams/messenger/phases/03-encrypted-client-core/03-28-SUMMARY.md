---
phase: 03-encrypted-client-core
plan: 28
status: done; of the live test in plan 29, three courses run
completed: 2026-12-25
---
# Phase 3 Plan 28: The Wait and Its Notice Summary
W1 shows where a wait stands and stops it with one press, and every other signed-in browser of the person shows a notice above its board that can stop it too.

## Commits
`096b380` W1, `866caa3` Escape right after the key appears, `099434e` the notice and its lazy part.

## W1 (`waitView.ts`, `screens/WaitScreen.tsx`)
- One pure table from the relay's answer to heading, text and buttons: waiting, step 1 of 2 done, ready, ready and already used, over with its reason, and "we don't know yet if the wait has begun".
- "Stop waiting" is one press, no question. The next screen says once what was stopped, and "Nothing was changed" only where the relay says the wait was not used.
- The stand-in of plan 27 is gone. Routing opens W1 from the relay's `wait`; the modules behind it load only when a wait is there.

## The notice (`notices.ts`, `WaitNotice.tsx`, `MessengerNotices.tsx`, `MessengerParts.tsx`)
- The refresh answer's `startAgainWait` (or `startedAgain`, plan 30) goes into one observable. `WorkspaceApp` mounts one lazy part only if that is set, a sign-out is running, or this browser has used the messenger. The start of the messenger and the sign-out guard moved into that part.
- "Stop it" sends `DELETE /v1/messenger/reset-waits/:id`. Stopped and not used, stopped but maybe too late, nothing to stop, and not known each have their own text. After "nothing to stop" it asks for a mark, because starting again may have happened.
- It is the first child of `main`, so it is above the board and read first.

## Checks
- `waitView.test.ts`, `notices.test.ts` (39), `waitFlow.test.ts`, `startAgainSession.test.ts`; `messenger-wait.a11y.spec.ts` and `messenger-wait-notice.a11y.spec.ts` (16): axe at 1280 and 320px in both themes, keyboard only.
- Live, slot 4, `browser-app-wait.itest.ts` 3 of 3: W0 with a code by email, W1, the notice in the other browser and "Stop it", W1 ready a day later and on to K4.
- Sizes after this plan and plans 29 and 30: main 93,845 B, workspace chunk 64,755 B, first load +951 of 1,024 B, messenger JS 379,362 of 400,000 B, messenger page 33,398 of 61,440 B.

## Deviations and words that UI-SPEC does not have
- "We don't know yet if the wait has begun" with "Check again"; the statuses "Stopping…" and "Checking…".
- "Enter my key" on W1 opens the restore directly. After a stop, L1 does not name the date from which a start is free again.
- The plan's `waitNotice.ts` became `notices.ts`, shared with plan 30.
- "Later" and a closed result are kept in memory until the page is loaded again.
- The note of the sign-in is not cleared at sign-out; the notices need a live session to show.
- A keyless device with no answer to the identity check gets U1; one more GET at each opening.

## Not built or not live
- Two waits (48 hours), "Use my passkey after all", a mail server that is off, a lost answer to the start, and "started on another device": in the states page only.
- The pre-existing test "stopping before the key is confirmed" failed 3 of 4 times before `866caa3` and passes since (6 of 6).
