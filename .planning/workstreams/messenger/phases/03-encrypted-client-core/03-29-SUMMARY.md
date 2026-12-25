---
phase: 03-encrypted-client-core
plan: 29
status: task 1 done; task 2 live for three courses; task 3 not begun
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

## Not built or not live
- Task 2, the rest: two waits, passkey and authenticator both lost, "I can't use this any more" and the passkey after all, the mail sink off, the lost answer (`interruptAt`), and the start from another browser.
- Task 3 (`browser-app-wait-used.itest.ts`): a wait that was used, and the interrupted first setup. The relay's part came with plans 15 and 16 at the end of this lane.
- Whether Apache on the live host serves the page as itself, with these headers, was not looked at: that configuration is outside this lane.
- `index.html` and `vite.config.ts` are still not inputs of the build in `turbo.json`.
