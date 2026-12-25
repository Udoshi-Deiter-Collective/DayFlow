---
phase: 04-chat-and-files
plan: 03
provides:
  - "conversations: waiting messages, groups, names, drafts, hide, nothingToAnswer"
  - "list: ordered by who waits for me, stored for the next start"
affects: [04-04, 04-05, 04-06, 04-10]
completed: 2026-12-25
---

# Phase 4 Plan 03: Waiting Messages, Groups and the List Summary

**What was written goes out by itself, once and in order, through outages, reloads and a new Matrix device**

## Evidence, live
- 12 messages in two chats through two outages and a reload arrive once and in order. Once also after a lost answer and after a closed page.
- Written before the other person joined: goes out at the join. After a mismatch it moves to the new device with the draft and is sent there once.
- Group of three: the name reaches somebody who joined while the inviter was away; all see all names; a reply waits only for its target; the creator leaves and the others go on; only the creator removes. The group's name is not in Synapse's database.
- After a revocation only the note is left, so the chat database is deleted too.

## Deviations
1. `names` and `rememberNames` were added to the contract, so that the app can pass on contacts' names.
2. **The last two of a group must be contacts (D-56).** Otherwise the server refuses what they write and it shows as `not_sent`. The live test connects them first.

## Problem
- `30 messages in a row are accepted` (group-names.itest.ts, first live run) fails: the 30th gets 429. The other three pass. The client waits and sends again, so nothing is lost. Not changed.

## Bookmarked
- On a new device a group's name is null if it is not among the 30 newest events.
- A fast clock at creation can hide a later rename (04-10).
- After a reload the inviter may send the name once more; nobody sees a line.
- Records of chats left while DayFlow was closed stay, encrypted, until the store is deleted.

## Self-Check: PASSED
