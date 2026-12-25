---
phase: 03-encrypted-client-core
plan: 19
status: partial
provides:
  - "trust: person, sendWithoutChecking"
  - "blockedBy: check_contact"
affects: [04-04, 04-05]
completed: 2026-12-25
---

# Phase 3 Plan 19: Trust in People Summary (partial)

**Keys go only to devices that their owner confirmed, and a compared contact with a new identity stops sending until the person decides**

Commits: `f287fd1` (people), and the commit of 04-03 (connected to sending, live tests).

**Not built: the comparison of emoji.** Until then nobody can be compared in the app, so `check_contact` cannot occur there.

## Evidence, live (browser-trust.itest.ts)
- `an unconfirmed device is visible to the other person`; it gets no keys, and what it sends is not shown as readable. After its recovery key it reads new messages. Counter-test: with the SDK's other isolation mode it does read, so the mode is what keeps keys away.
- New identity, never compared: only `changedAt` is set, sending goes on.
- New identity after a comparison: `check_contact`, nothing leaves, also after a reload. `sendWithoutChecking` ends it.

The comparison is replaced by a direct signature, and the new identity by deleting the old one in Synapse's test database.

## Bookmarked
- After `sendWithoutChecking` the person counts as never compared, so a further change is only shown.

## Self-Check: PASSED for the part that was built
