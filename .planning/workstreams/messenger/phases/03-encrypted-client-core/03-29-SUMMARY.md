---
phase: 03-encrypted-client-core
plan: 29
status: task 1 done; task 2 live for six courses; task 3 live for five cases (lane together)
completed: 2026-12-25
---
# Phase 3 Plan 29: The Page Behind the Link Summary
The link of the announcement opens a page with one button, outside the app and without a sign-in, that asks the relay only after a press.

## Commits
`100c7ab` the page, `ea18187` the web server test, `97bf646` and `9c23d0b` the live test.

## The page (`apps/web/public/stop-start-again.html`, `.js`, `.css`)
- The token is behind `#`. The script takes it out of the address and the history at once and accepts only `[A-Za-z0-9._~-]{16,512}`. Without a token, after a reload, or without scripts there is no button, and the page says how to stop it in DayFlow.
- One `POST /v1/messenger/reset-waits/stop` with `{token}`, without cookies and without a referrer, and only after the press. The button comes back only after "We couldn't reach DayFlow".
- "It was stopped" with "Nothing was changed" needs `used: false`. With `true` or without the field it says "maybe too late". An unknown, an old and a used token all give "There is nothing to stop". Nothing else of the answer is shown.
- No app bundle, no font, no foreign source. The few colours are copies; `stop-page.test.ts` compares them with `packages/tokens/generated/themes.css`.
- `turbo.json`: the build's inputs now include `public/**`. Before, a change there was not built.

## Checks
- `stop-page.test.ts` (6), `server.test.ts` (the page is served as itself, `no-cache`, `Referrer-Policy: no-referrer`), `messenger-stop-page.a11y.spec.ts` (13): every state, no request at the first, second or tenth opening, axe in both themes, 320px, keyboard only.
- `main` and the workspace chunk have the same size as before the page.
- Live, slot 4, `browser-app-wait.itest.ts` (3 of 3; the first run had 2 of 3, because the test read the wait's row where the relay settles the state only at a reading):
  - An account with only an email address, a new browser without key: L1, L2, W0, the code from the mail, W1; one wait in the database, the identity unchanged.
  - The announcement: the words of M1, UTC, exactly one link to `/stop-start-again.html#…`.
  - The link in a browser that is signed in nowhere: no request at opening, the token in no address and no header, one POST after the press, "It was stopped"; the same link again: "There is nothing to stop". W1 in the waiting browser then says that someone stopped it.
  - The other browser's notice, "Stop it", and the wait is over in the database.
  - A day later (times moved in the database): W1 ready, K1, K2, P1 with a new code by email, K3, K4, and the other person's next message arrives.

## Deviations
- 400 is shown as "This link is not complete"; 429 and everything unclear as "We couldn't reach DayFlow" with "Try again".
- The page is English only, like the messenger.

## Added on `messenger/together`
- `f15d292`: routing row 12 had no answer about other devices and always opened U1, which says that nothing was deleted, also after a used wait; I1 could not open in the app at all. `useMessenger.ts` now asks the devices list (`hasDeviceToAsk`): unknown without a fresh answer of relay and package.
- `768b89e`, `f5d5231`: `browser-app-waiting.ts` (shared steps), `browser-app-wait-used.itest.ts` (4 of 4 live, slot 0): I1 with only an email address goes K1, K2, P1 "Confirm and set up again", K4 without a wait row; a used wait that was cut off opens "You can finish starting again" with the sentence that it was already tried, without "Enter my key", and finishes without a second wait; the link then says "maybe too late"; the other browser gets the question of A1 and no "Nothing was changed".
- `898fb68`, `38bfe42`, `browser-app-wait.itest.ts` (5 of 5 live, slot 0): the answer to "Start the wait" and to the question after it are lost: the screen says "We don't know yet if the wait has begun", "Check again" shows W1, and there is one wait and one announcement. A third browser without a key reaches W1 in the place of L2 with "This was not started in this sign-in", its "Stop it" ends the wait, the next screen says "The wait was stopped. Nothing was changed.", and the browser that waited shows "The wait has ended". With the mail server stopped (6 of 6 live), W0 says "We couldn't send the email, so the wait has not begun" and no wait row exists; with mail back, the next press sends a new code and never the used one, and that code begins the wait.
- `78344bd`: the copied colours of the page carry `palette-allow`, so `validate:palette` passes.

## Not built or not live
- Task 2, the rest: two waits in the app, "I can't use this any more" and the passkey after all. At the level of the test page, `browser-start-again-wait.itest.ts` (plan 17) covers two waits and the passkey after all.
- Task 3, the rest: I1 with a passkey in the app, a false claim that leads to W0, the unknown result with "Enter my key", finished on another device, after "No, protect my account".
- After a used wait was stopped, the browser that waited opens I1 ("Setup didn't finish") and not W1 with "The wait was stopped. Starting again was already tried": the record of the cut-off try decides first (row 8). Nothing untrue is said; the stop itself is not mentioned.
- Whether Apache on the live host serves the page as itself, with these headers, was not looked at.
- `index.html` and `vite.config.ts` are still not inputs of the build in `turbo.json`.
