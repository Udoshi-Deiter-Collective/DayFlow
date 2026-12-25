# Phase 4: Context

## Decisions of the product owner (2026-12-24, all as recommended on the design page)
- **D-01** A chat is "waiting for you": between two people when the other wrote last; in a group only when someone replied to you and you haven't written since. "Nothing to answer" clears it until the next message.
- **D-02** Members of a group see the names of all others, also of people they don't know. This is said before anyone makes or joins a group. Needs a relay route.
- **D-03** Chats disappear from one's own list after a block and after leaving. Before a block, "Report first" is offered.
- **D-04** Read marks are on at the start, with a switch that works both ways.
- **D-05** The first trial (adult test accounts) starts without files. Files and pictures follow directly, then voice notes. Phase 4 isn't finished until files work.
- **D-06** The screens and wording of 04-UI-SPEC.md were shown and accepted; it is the design contract.
- **D-07** Speed: only what blocks progress, loses data, or is a real security or safety hole is fixed at once. Everything else goes to BOOKMARKS.md.
- **D-08** Who blocks someone leaves every shared room (Phase 2, 02-13). Before confirming, the client lists them.
- **D-09** Order: Phase 3 basics, then the chat for test accounts, then start again and the wait. Nothing goes live without the product owner's word.
- **D-10** The first trial runs on the live site `www.dayflow.my`, which the product owner treats as a pre-production server, and not on a separate address (the recommendation was `trial.dayflow.my`). This replaces "production is not touched before Phase 8" for this trial. Only accounts on the list `DAYFLOW_MESSENGER_ACCOUNTS` see the messenger. Merge, migrations and switching on each still need the product owner's word.
- **D-11** Server name `dayflow.my`, address `matrix.dayflow.my` (H-2), as follows from D-10. It cannot change once accounts with data that must stay exist.
- **D-12** The trial starts without the emoji comparison. It is built before the messenger opens to everyone.
- **D-13** Files are deleted 90 days after they were last opened, 180 days at most. The PRD text (§13.8) follows with 04-08.
