# Bookmarks

Rule of the product owner, 2026-12-24: move with speed. Fix at once only what blocks progress, loses data, or is a real security or safety hole. Everything else gets one line here.
**Before launch** means: must be decided or fixed before the messenger opens to anyone but test accounts.

## Before launch
- Start again and the 24-hour wait: plans 03-08 to 03-17, the second half of 03-18 and 03-24, the mark in 03-20, 03-27 to 03-30.
- 02-13: until the room job has run, the blocker can still read new group messages with a key they already have; usually seconds, up to an hour between attempts if leaving keeps failing. No ignore list after a plain removal between an adult and a minor. Matters most for minors.
- 02-13: the Synapse module must be updated before the relay. Belongs in the deployment steps.
- 01: one unexplained 403 in Phase 1; load never tested.
- 02: no way to ask for a change of a locked age band until a contact address exists.
- Live site, not messenger: device approval and device recovery need a stronger check.
- 03-04: a local store that can no longer be opened (damaged or wrong key) keeps the messenger "unavailable" on that browser. It should become a kept store with a new device. Nothing is deleted.
- Emoji comparison (rest of 03-19 and 03-25) and "make a new recovery key" (03-18, N1): after the trial.
- 04-01, 04-03: no length check before sending; a group name older than 30 events is missing on a new device.
- Setup: one lost answer at the identity upload with the page closed needs start again.
- 04-07: no admin page for reports and age reviews. The trial uses calls from the browser's console (step 10 of TRIAL.md). Without a review, that account can't write.
- 04-07: the messenger's network reaches the whole relay through the policy socket, as 127.0.0.1. A listener of its own for `/v1/internal/messenger/policy` would close that.

## Later
- 02-13: a group of three that shrinks to two people who are not contacts can't write.
- 02-13: when a group's creator leaves, nobody there can remove others.
- 02-13: a refused invitation can let someone guess a block; leaving many groups at once is noticeable.
- 02-13: a group joined within ten seconds after an unblock may be left; mutual blocks and a deleted account can leave one side in a larger group.
- 02: ten people with hanging room jobs slow the others down; report bodies are read before sign-in.
- 03-03: the SDK budget has 8.4 KB gzip left (after 03-07) for all other client code of Phases 3 and 4. Import less of the SDK, or ask for a higher limit.
- 03-03: no automated test that the dialog downloads nothing while the messenger is unavailable; add it in 03-22.
- 03-04: closing a client before its first sync leaves one unhandled `AbortError` of the SDK in the console; it holds no ID.
- Live site: `POST /v1/telemetry/events` is refused with 400 once a minute.
- 03-05: Chromium itself writes failed requests to the console, with addresses that hold room and user IDs. Our code writes nothing.
- 03-06: `other_identity` is only known until the page is reloaded; afterwards the state is `lacks_keys`. Both lead to R1.
- 03-06: that a restore ended as `partly` is not remembered after a reload; 03-18.
- 03-07: the note "messages were on here" is missing between a sign-in and the next successful opening, for example after a 503. If the sign-in ends in that time, today's text shows instead of G4.
- 03-07: the backup state notices a backup that another device replaced only at the next upload or failure; O1 should ask again before it says "complete" (03-26).
- 03-07, not tested live: a deletion that is scheduled while a session is starting. The answer itself (`MESSENGER_SESSION_ENDED`) is tested.
- 03-07: the full live run takes 33 minutes; 15 before the browser tests.
- `packages/core/src/tuning/codec.test.ts`: a test with random values failed once in a full run (2026-12-25), not messenger.
- 04-06: leaving a chat drops messages still waiting there without saying so; the name for messages can't be changed in settings.
- 04-07: whoever blocks also leaves the other person's contact list, within about 30 seconds; after an ordinary leave they stay in it. Removing a contact looks the same as a block, so it proves nothing, but it can be noticed. Needs a decision, not code.
- 04-07: a blocked person who was never a contact is "Someone" in the list of blocked people, because the relay keeps no name for them.
- 04-07: the live site sends no Content-Security-Policy (planned for Phase 8). It must then allow `connect-src https://matrix.dayflow.my`, `'wasm-unsafe-eval'` and the workers; try it in report-only mode first.
- 04-07: `apps/web/dist` on the server keeps the files of every older build. Clean it up now and then, by age.
- 04-07: after a sync that is only half caught up, a message can still be encrypted without a key for someone who joined in that moment. The two-minute case is fixed in Synapse's settings.
- Live site, not messenger: if the very first request of a page fails (a change of network), the page shows a signed-out person until it is reloaded.
- 04-07: the message settings have no list of devices yet (`onDevices` is null).
- Live site, not messenger: from 6 to 12 in the morning the Glance bubble "Good morning — want your 30-second brief?" covers buttons at the bottom right of the Hub. Two a11y tests (`workspace-tasks`, `workspace-notebook-items`) therefore fail whenever they run between 06:00 and 12:00 UTC.
- 04-07: the relay waits 5 seconds for Synapse's sign-in and then answers 503, which shows as "unavailable". On the server this can happen after 02:00, when the nightly jobs of another app keep the disk 90% busy. Trying again helps.
- 04-07: first load has 2 bytes left of the 1,024 the messenger may add. The next change there needs savings or a decision.
- 04-07: with localStorage blocked but messages in IndexedDB (a rare browser setting), the sign-out is asked about but refuses, because its mark can't be written.
- Live site, not messenger: one address has 30 sign-in refreshes in 15 minutes, and each page load takes one. Several people behind one connection can use them up; the page then shows them as signed out.
- Tests: `pnpm test:a11y` fails here and there while live tests run beside it, because Chromium aborts requests when Docker networks change. Run it alone.
- Live site, not messenger: if the network changes while the page loads, the ordering of the board stays "failed" (simple ordering) until a reload.
