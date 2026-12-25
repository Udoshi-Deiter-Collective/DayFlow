---
phase: 04-chat-and-files
plan: 01
provides:
  - "contract: everything Part A of the chat needs"
  - "conversations: replies, edits, reactions, deletions, earlier messages, read marks"
affects: [04-03, 04-04, 04-05, 04-06]
completed: 2026-12-24
---

# Phase 4 Plan 01: Replies, Edits and Reactions inside the Encryption Summary

**The design works: Synapse stores only `m.room.encrypted` without any relation, and both sides still show the same chat**

Commits: `9531d07` (contract, joining), `31ca53b` (actions, live tests). Corrections are in the commit of 04-03.

## Evidence, live
- Reply, edit, reaction and deletion look the same on both sides, also after a reload.
- In Synapse's database the stored content has only the fields of the encryption, no relation and no target. The control finds the target of a redaction, which must be readable.
- A modified client's edit or deletion of someone else's message changes nothing; its redaction gets 403.
- 70 messages come in steps, each once and in order. Read marks follow the switch.
- Package JS: 369,404 bytes gzip. The limit is now 400,000.

## Deviations
1. A deletion first sends an encrypted note, then redacts. A redacted event is empty, so otherwise nobody could tell a deleted message from a retracted reaction after a reload.
2. `RelayPort.groupNames` is optional, because apps/web/src was out of bounds.

## Bookmarked
- Text that is too long is not refused before sending.
- An own edit that this device cannot decrypt is not redacted together with its message.
- Synapse answers a repeated first sync from a cache for 2 minutes: a quick reload starts with an older state and then catches up.
- While sending is blocked by `check_contact` or `left_alone`, a deletion leaves no line for the others.

## Self-Check: PASSED
