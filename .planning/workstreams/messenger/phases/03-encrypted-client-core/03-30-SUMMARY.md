---
phase: 03-encrypted-client-core
plan: 30
status: tasks 1 and 2 done; task 3 done without the focus check (lane together)
completed: 2026-12-25
---
# Phase 3 Plan 30: Started Again Elsewhere Summary
After messages were started again, every other browser of the person asks "Was that you?", and the answer "No" leads to the steps that protect the account.

## Commits
`2e1968c` the notice, A1, A2 and the answers; `15bc986` a lint fix; `801804c`, `cff4e55` the live test.

## What was built
- The notice above the board (`StartedAgainNotice.tsx`) from the refresh answer's `startedAgain`; it names the relay's time. "Check now" opens the messenger.
- A1 and A2 (`startedAgain.ts`, `screens/StartedAgainScreens.tsx`), routed by the relay's mark: `GET /v1/messenger/restart-mark` at each opening of the dialog and once on a ready device's messages page.
- "Yes, it was me" and "No, protect my account" go to `PUT /v1/messenger/restart-mark/:id/answer`. The screen changes only after the relay has kept the answer; otherwise it says that nothing was saved.
- A2 returns at each opening while the answer is "No". Its "Start again" leads to L2 without the offer of a key.
- A browser that still holds keys of the earlier setup says so on A1 and A2. Nothing of it is deleted.
- R1 after "Yes" shows "Stay signed in here".
- The seven labels of the security log (`auth/messengerAuditLabels.ts`), loaded with the dialog, not with the first load.

## Checks
- `startedAgain.test.ts`, `messengerAuditLabels.test.ts`, `notices.test.ts`; `messenger-started-again.a11y.spec.ts` (16): axe at 1280 and 320px in both themes, keyboard only.
- Live, slot 4, `browser-app-start-again.itest.ts` 1 of 1 (the first run failed: the test pressed "Start again" while P1 was still asking the relay):
  - A new browser without key, an authenticator app older than a day: R1, L1, L2, K1, K2, P1, K3, K4; the identity on Synapse is new.
  - The browser that did it is not asked. The other one gets the mark, one email, and the notice with the day the mark names.
  - A1 says that this browser still has its copy; Escape answers nothing.
  - "No": A2, kept by the relay, again after a reload; the store of the earlier setup is still there.
  - From A2 "Start again" to K4 with a third key; now the first browser is the one that is asked, and a second email went out.
- All messenger browser specs together: 275 passed. Web unit tests: 1,734 passed.

## Deviations and words that UI-SPEC does not have
- "Saving…" and "We couldn't save your answer. Nothing was changed. Try again."
- A ready device with a mark that must be answered, or answered "No", shows the dialog in place of the chats.
- No answer to the mark's question counts as no mark; the notice and the email do not depend on it.
- "It was me" is also kept in this browser (`dayflow-start-again-mine`), so that the notice does not come back before the next refresh.
- R1 shows "Stay signed in here" for every reason `set_up_again`.
- A2's "Start again" on a device where the package cannot open shows the screen that it is unavailable.

## Added on `messenger/together`
- `7e8fde5`: `messenger-all-screens.a11y.spec.ts` (17 tests). Every ID of UI-SPEC sections 5 and 6 (T1 to O1, U1, G1 to G6) must have a state; every such state is opened in both themes at 320 px, has no serious axe finding, does not scroll sideways, and uses none of the words that section 7 replaces. New states K2, C1 and C2; the states page names its states in `globalThis.messengerStates`.
- Words: "sync recovery code", "its recovery codes" (authenticator) and "passed the identity check" (M1's own text) are allowed.

## Not built or not live
- Task 3: the spec does not check that a heading has the focus (the files per screen do); S1 and the emails M1 are not states of this page.
- `b45f2fb` (lane together, 2 of 2 live): "Yes, that was me" opens R1 with "Stay signed in here", the relay keeps the answer `me`, the new key gives "Your messages are back", the identity in Matrix stays the new one, and this browser still reads the message from before and sends the next one. The email names the mark's minute in UTC and the notice the same minute in local time.
