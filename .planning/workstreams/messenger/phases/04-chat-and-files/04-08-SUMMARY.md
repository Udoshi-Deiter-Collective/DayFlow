---
phase: 04-chat-and-files
plan: 08
provides:
  - "client.sendFile and client.openFile: a file is locked on the device, uploaded without name or type, checked before it is unlocked"
  - "files.ts: what is shown as a picture or sound, what only downloads, and until when"
  - "Synapse: files go 90 days after they were last asked for, messages after 365 days"
affects: [04-09, 04-10]
requirements-completed: []
completed: 2026-12-25
---

# Phase 4 Plan 08: Encrypted Files Summary

**100 MB go from one browser to another, and the server holds bytes without a name, a type or a readable beginning**

Commits: `f33a6ff` (package), `3445d95` (Synapse, README, PRD §13.8), `42a8156` (live tests, upload as a blob).

## Evidence
- Live, slot 2, at `96fca36`: `browser-files.itest.ts` 5 passed. Exactly 104,857,600 bytes arrive with an equal hash and one byte more is refused; the media storage and the database hold neither the first bytes nor the name nor the type, and do hold a file of that size; one changed byte gives `damaged`; an outsider reads nothing; break, stop and a renewed token; a file waits for someone who has not opened the chat.
- Synapse configuration tests in the pinned image, without a network: 25 passed.
- Package JS 377,566 of 400,000 bytes. `matrix-encrypt-attachment` 1.0.3 is pinned; `security:deps` and `security:licenses` exit 0.

## For 04-09 and later
- `OutgoingFile` is `{ file: Blob, name, text, replyTo? }`; `TimelineBody` has `{ kind: 'file', name, size, shows, mayRun, until, text }`.
- `sendFile(roomId, file, onProgress(step, percent), stop)` answers the key of the message, or rejects with `file_too_large`, `stopped` or `not_sent`.
- `openFile(roomId, eventId, onProgress(percent), stop)` answers a `Blob`, or rejects with `expired`, `damaged`, `no_answer` or `stopped`.
- `shows` follows the stated type until the file is opened; `openFile` corrects it from the content. The name and the stated type never make a picture.
- A download always has the type `application/octet-stream`.

## Deviations
1. The locked file is uploaded as a blob, not as text or an array: the browser hands it on in pieces, and the tools that watch a page do not get 100 MB.
2. `docs/DayFlow-PRD.md` §13.8 was changed in this plan, as D-13 says: 90 days after the last opening, 180 days at most.
3. The test page (`packages/messenger/live`) makes the large file from a fixed seed, so no large file lies in the repository.

## For the product owner
- The server deletes a file 90 days after it was last asked for. Our client asks for nothing older than 90 days, so 180 days is the longest; a changed client could keep a file it can open on the server for longer.
- Deleting a message removes the key at once and the locked bytes only when the 90 days are over.
- The server learns the size of a file, who uploaded it and when, and who asked for it and when.

## Bookmarked
- A broken upload starts again from the beginning.
- Synapse keeps the last event of every room, whatever its age.

## Self-Check: PASSED
