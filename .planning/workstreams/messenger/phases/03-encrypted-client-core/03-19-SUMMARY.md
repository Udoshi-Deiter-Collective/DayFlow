---
phase: 03-encrypted-client-core
plan: 19
provides:
  - "trust: person, sendWithoutChecking"
  - "trust: compareWithPerson, compareWithDevice, comparison, accept, same, different, stop"
  - "trust: ownDevices"
  - "blockedBy: check_contact"
affects: [03-27, 03-28, 04-04, 04-05]
completed: 2026-12-25
---

# Phase 3 Plan 19: Trust in People Summary

**Keys go only to devices that their owner confirmed; two people, or two devices of one person, compare seven emoji; a compared contact with a new identity stops sending until the person decides**

Commits: `f287fd1` (people), the commit of 04-03 (sending), `b1fc676` (contract), `36514f0` and `03c26e6` (emoji), `16d5523` (live tests), `26be9c2` and `7d173fc` (own devices).

## Evidence, live (browser-trust.itest.ts 3 passed, browser-emoji.itest.ts 8 passed, slot 3)
- Unconfirmed device: visible to the other person, gets no keys; counter-test with the SDK's other mode. New identity never compared: only shown. After a comparison: `check_contact`, nothing leaves, also after a reload; `sendWithoutChecking` ends it.
- **Own device:** both browsers show the same seven names in the same order. One "the same" alone confirms nothing. After both: `confirmed` on both, the new device is `ready` within 10 seconds, `continueRestore()` answers `restored` without a recovery key, the earlier message is readable, and it can send. Nothing about the emoji is in the console.
- **Contact:** the same; each sees the other as `confirmed`, also after a reload.
- "Different" on one side: `different` on both, nobody confirmed.
- Stopped by either side: `ended` on both, nothing confirmed, and a new comparison can start.
- Page closed on one side: nothing confirmed; the other side can end it.
- Both ask at the same moment: both end, nobody confirmed.
- No shared chat: `not_possible` in both directions, and no request to devices leaves the browser.

## How it works
- Only `m.sas.v1` is offered and accepted (`verificationMethods` of the client); numbers in place of emoji end the comparison.
- A contact is asked on every device that its owner confirmed, by device messages (never a room event). The first that accepts counts; the others are told that it is over.
- A request shows up only from own devices and from people in a chat that both joined. From anybody else it gets no answer at all. A second one meanwhile is declined with `m.user`.
- 10 minutes without an end: `ended`.
- `confirmed` needs my "the same", the SDK's `done`, and a fresh answer of the server: for a device, the signatures of both devices after a new query of my keys; for a contact, the identity key that the server names now must be the one that was compared.
- After `confirmed` the client looks at its own device again for 20 seconds, because the keys of the identity arrive after the confirmation.

## Own devices (`trust.ownDevices()`, added for D1, L1 and R1)
- Answers `{ matrixDeviceId, isThisDevice, confirmed, signed }[]`, this device first, from a new query of my keys each time; `null` without an answer, never an empty or old list. A device that only the relay knows has no keys and is missing.
- `confirmed`: my identity signed the device **and** this device knows the identity to be mine. `signed`: the identity that the server names signed it. A browser without the keys sees the others as `signed` and nothing as `confirmed`; that is enough to offer `compareWithDevice`, and not to show "Confirmed".
- Live, in the own-device case: before the comparison the new browser lists itself as neither and the first as `signed` only, the first lists the new one as neither; after it both list both as `confirmed`. Unit tests: `own-devices.test.ts`, 7.

## Deviations
1. Unit tests only (`emoji.test.ts`, 34): the 10 minutes, the lost connection, numbers in place of emoji, an identity that changes during the comparison.
2. "Blocked" is not tested apart from "no shared chat": a block ends the shared chat, and the server delivers nothing to a blocked person (`to-device.itest.ts`).
3. The lab's `confirmPerson` and `replaceIdentity` stay for the tests of trust; `replaceIdentity` now goes around the gate, as a modified client would.

## Bookmarked
- After `sendWithoutChecking` the person counts as never compared, so a further change is only shown.
- The app must call `keys.continueRestore()` after an own device was confirmed; the package does not fetch the backup by itself.
- A comparison that ended stays in `comparison` until `stop()` or the next one.

## Self-Check: PASSED
