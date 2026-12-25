---
phase: 04-chat-and-files
plan: 09
provides:
  - "M3 on the screen: attach, send with progress and stop, show a picture after a press, save everything else"
  - "a report of a file message names the file and holds nothing that opens it"
affects: [04-10]
requirements-completed: []
completed: 2026-12-25
---

# Phase 4 Plan 09: Files and Pictures in the Chat Summary

**A file is sent with the keyboard alone, and nothing that a contact sends is ever shown as a page**

Commits: `c5a2014` (screens), `6850ee6` (browser tests), `74ae8ba` (focus and long names), live test in `42a8156`.

## Evidence
- Live, slot 2, at `96fca36`: `browser-app-files.itest.ts` 1 passed. A picture and a PDF go from Ann to Ben by keyboard, and what Ben saves equals the original; an HTML and an SVG file, one named `photo.png` and stated as `image/png`, only download and their script never runs; stop, break and "Try again"; the admin sees the sentence with the name of a reported file, and no key or address.
- `messenger-files.a11y.spec.ts`: axe in both themes at 1280px and 320px, and 13 cases of behaviour. All chosen messenger files together: 94 passed.
- No `iframe`, `object` or `embed` under `apps/web/src/workspace/messenger` (grep, exit 0).
- Messenger page 40,168 of 61,440 bytes; first load +991 of 1,024 bytes.

## For 04-10
- `useFileDraft` holds the one file of a message and its upload; `useOpenedFile` holds what was opened and releases its address when the chat closes.
- `fileText.ts` has every sentence about a file, and the date from the 90 days of `files.ts`.

## Deviations
1. One file for each message; another file that is chosen takes the place of the first, except while an upload runs.
2. The focus stays on its button when a picture opens, and a long name breaks inside its line (`74ae8ba`).

## Bookmarked
- A picture has no description of its own: it is read as "Picture from {name}, {file name}".
- A file cannot be sent again after the page was closed: it has to be chosen anew.
- Leaving a chat stops its upload; the file has to be sent again.

## Self-Check: PASSED
