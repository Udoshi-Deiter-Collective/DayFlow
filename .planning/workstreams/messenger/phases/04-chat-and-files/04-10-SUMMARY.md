---
phase: 04-chat-and-files
plan: 10
provides:
  - "voice notes: createVoiceRecorder, a state machine that releases the microphone in every end"
  - "client.renameGroup: another name for a group, as a message that only its people read"
  - "InviteQr: the link of an invite as a QR code, made on the device"
affects: []
requirements-completed: []
completed: 2026-12-25
---

# Phase 4 Plan 10: Voice Notes, Renaming Groups, QR Code Summary

**Every [L] of the design is built and shown in the built app; the one full run of Part B is still to do**

Commits: `0c31317` (voice notes), `d975ba9` (rename), `9af0b4d` (QR code), live test in `42a8156`, corrected in `96fca36`.

## Evidence
- Live, slot 2, at `96fca36`: `browser-app-voice.itest.ts` 2 passed. With Chromium's false microphone a note is recorded, heard, sent and played on the other side; no track is live after stopping or after leaving the chat; the server has a locked file without a name or a kind. Ben renames a group of three, Dan joins later and never sees the old name, the line shows once, and neither name is in Synapse's database or the relay's log. The QR code, read from a picture of the screen, is exactly the link and invites Dan.
- `messenger-voice.a11y.spec.ts`: axe in both themes at 1280px and 320px, refused and missing microphone, no button without `MediaRecorder`, no sound before a press.
- Unit tests of web, messenger and relay: 3,203 passed, 265 skipped. Lint, typecheck, boundaries, build, `test:perf` and `test:bundle` exit 0.
- Package JS 377,566 of 400,000 bytes; messenger page 40,168 of 61,440; first load +991 of 1,024.

## The failure of the last run, and its cause
- "a new name reaches everybody…" timed out on `pressIn(a, 'New group')`. The test pressed "New group" in the contacts dialog, and that button stands only on the "New chat" screen. The trace names line 175; in the committed file the press is on line 177, behind the two steps that go there.
- Those two steps were committed without a run. Ann has contacts and no chat at that point, so the list offers "New chat" twice, and Playwright refuses a press on two elements. The test now takes the first. Product code is unchanged.

## Deviations
1. No change to `contract.ts` or `files.ts` for voice notes: a note is a file whose content begins like WebM, Ogg or MP4 (04-08 had that already).
2. The recorder is `Voice note.webm`, or `.m4a` where a browser records only MP4. It ends by itself after 15 minutes.
3. Of two names of the same moment the later one in the room counts, on every device (`join-up.ts`).
4. Under the Privacy Curtain the QR code is not drawn at all; a sentence says how to show it.
5. `jsqr` 1.4.0 is a development dependency of the repository, for reading the code in tests only.

## Left for the coordinator
- The full run of Task 3 (`pnpm run check`, all a11y files, `test:relay:database`, the whole live suite) was not run in this lane.
- REQUIREMENTS, ROADMAP, STATE and BOOKMARKS are untouched. Evidence is here for MSG-164, MSG-165 and the QR part of MSG-155.

## Bookmarked
- With contacts and no chat, the list has two buttons with the name "New chat".
- The name of a voice note is English inside the encrypted message.
- The new page that a test opens in a person's browser logs a `localStorage` error of the test's own script.

## Self-Check: PASSED
