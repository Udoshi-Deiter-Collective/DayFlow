# Glance in DayFlow Messenger

Reference implementation in `apps/web/src/workspace/glance`. This list is the burndown for the first slice: the animated figure and chat, on Linux. A box is checked only when the behavior was observed, as in `PARITY.md`.

## Setup

- [x] Worktree `work_folder/messenger-glance` on `feature/messenger-glance` from `origin/main`.
- [x] Baseline release build and tests pass before any change: 13 passed. The build needs `CXX=clang++-21` and the ALSA development files.

## Figure

- [x] Cut the portrait into feet, body, arms and head (`cut-glance.py` → `assets/glance.png`). Cuts checked by eye.
- [x] Paint the parts into one picture a frame, at the display's own pixel size, mirrored by direction. Unit test at 1×, 1.5× and 2×; seen at 1× under Xvfb.
- [x] Motion with an injected clock and random source: idle breathing and blinking, pacing across the header and back, a dance now and then. He first paces ten seconds after the window opens, then every 45 to 120 seconds, and dances every four to ten minutes.
- [x] Thinking pose while a reply streams, a cheer when it completes, a badge when a reply lands with the panel closed. The cheer was seen under Xvfb. The thinking pose and the badge are covered by unit tests only: the demo answers at once.
- [x] Holds still when the window is not in use, when his panel is open (idle loops only) and under reduced motion. Unit tests; `DAYFLOW_REDUCED_MOTION=1` seen to stop his redraws. GNOME's setting is read with `gsettings` and was not exercised.
- [x] In the header above the orbit. A click on him opens the panel, and the appearance button under his layer still takes a press (`test-glance.sh`).
- [ ] Drag the window by the title bar and double-click it with Glance above. `test-window.sh` needs Openbox, which this machine lacks.
- [x] Unit tests: motion, freeze rules, the painted picture.

## Chat panel

- [x] Relay client: status, streamed chat, stop, approve and cancel a proposal, each as a task of its own so that messaging goes on while a reply streams. Run against a stand-in relay on this computer (`glance_over_a_relay`): a reply in pieces, a busy relay, Stop, status, a refused approval and a lost connection. Not yet run against a DayFlow relay.
- [x] Event-stream reader ported from `glanceApi.ts`. Actions and proposals are dropped when the stream ends before `done`. Unit tests in pieces of 1 to all bytes.
- [x] Panel on the right of the inbox: composer (Enter sends, Shift+Enter breaks the line), Stop, follow-up chips, sources as links. Seen under Xvfb with the demo reply, wide and narrow, dark and light.
- [ ] A reply seen growing in the panel as it streams, and Stop, against a DayFlow relay.
- [x] Proposal cards with Approve and Cancel, and the web's wording when the outcome is unknown. Unit test of the state only.
- [ ] A proposal approved and cancelled against a relay with a connected mail or calendar account.
- [x] Unread Gmail headers and the next seven days of Google Calendar go with each question, in the block the web app writes (`buildGlanceContextPacket`), read through the relay at most once a minute. A source that fails is named as unavailable. Unit test and the stand-in relay. Added after the first desktop run, where Glance said he had no mail here.
- [ ] Glance answers about new mail and coming events from a signed-in session. Outlook, IMAP, Slack, Teams, GitHub and coursework are web-only.
- [x] A message draft from Glance can be put into the open conversation's composer. Unit test.
- [x] "Share this conversation" switch, off by default. Nothing from a conversation is sent while it is off; locked messages and other conversations never are. Unit test.
- [x] Says why chat is unavailable when the relay has the assistant off. Canned replies in `--demo`. Production reports the assistant enabled (`GET /v1/assistant/status`, 2026-12-28).
- [x] `G` opens the panel outside a text field; Escape closes it (`test-glance.sh`). Typed into his own field, G is a letter.
- [x] Unit tests: stream reader, request body with sharing off and on, panel state.

## Verification on Linux

- [x] `cargo test --release --locked`: 27 passed. `cargo clippy --release --locked --no-deps -- -D warnings` and `cargo fmt --check` clean.
- [x] `./test-glance.sh`: Xvfb run in `--demo` with pictures of idle, panel open, reply, light, mid-walk and a narrow window.
- [ ] Run on the desktop against a signed-in session: a streamed reply from the production relay.
- [x] Processor load in software rendering under Xvfb, 40 seconds each: 15% of one core before Glance; 15 to 16% with him standing; 24% over a stretch that is mostly walking, at twenty pictures a second. With a graphics card the orbit already draws thirty a second, and that was not measured.
- [ ] Windows and macOS: the code has nothing of Linux alone but the `gsettings` call. Not built or run there.

## Later slices

Voice and dictation, Tools, Memory, Threads, Wearable, attachments to Glance, editing a proposal, the Windows and macOS builds.
