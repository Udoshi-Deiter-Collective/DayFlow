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
