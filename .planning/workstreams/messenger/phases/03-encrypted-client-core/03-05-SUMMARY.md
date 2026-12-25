---
phase: 03-encrypted-client-core
plan: 05
subsystem: messenger
tags: [messenger, playwright, rooms, timeline]
provides:
  - "conversations: list, timeline, createDirect, join, send, retry, discard"
  - "useBrowsers and interruptAt: live tests in real Chromium, signed in by mail code"
affects: [03-06, 03-07, 03-21, 03-22, 03-23]
requirements-completed: []
completed: 2026-12-24
---

# Phase 3 Plan 05: Two Browsers, One Message Summary

**Two people in two Chromium contexts exchange encrypted messages through the relay as shipped and the Matrix proxy**

Commits: `bd2ce6f` (rooms, sending), `af0eca0` (browsers in the live tests), and the retry tests with this summary.

## Evidence (browser-message.itest.ts, 8 tests)
- Create, wait for the other person, join, message, answer. Synapse holds two `m.room.encrypted` events and none of the text. No answer of the proxy was a 403.
- Reload: same device, earlier messages readable. A second tab gets `other_tab` and takes over.
- A direct unencrypted event is refused with 403; one slipped into `/sync` shows as `unprotected`, without its text.
- A message whose answer was lost is sent once. One that never left becomes `not_sent` and goes out on `retry`.
- At most 5 `keys/query` in 20 seconds while an invitation is open, and after the other person has left.
- `interruptAt`: before 0, lost 2 (with one repeat), close 1 request at the server.

## Matrix paths used (all through 28081)
`versions`; v3: `capabilities`, `pushrules/`, `sync`, `refresh`, `createRoom`, `join/{id}`, `user/{id}/filter`, `user/{id}/account_data/…` (key storage and its secrets), `keys/{upload,query,claim}`, `keys/device_signing/upload`, `keys/signatures/upload`, `room_keys/version`, `room_keys/keys`, `sendToDevice/m.room.encrypted`, `rooms/{id}/send/m.room.encrypted`. The leave-the-room test calls `rooms/{id}/leave` itself.

## Decisions and deviations
1. The network function refuses every room event except `m.room.encrypted`, whatever the SDK thinks of the room.
2. The message tests turn messages on with the real recovery key of plan 06. The test page has no shortcut to an identity.
3. `Conversation` has a new field `isInvitation`. `join` is refused until this device is ready.
4. Page addresses come from the test page's own `/v1` calls, not from a Playwright route, which would hide CORS mistakes.
5. With files named, the script skips the Python tests: `pnpm test:messenger:integration integration/x.itest.ts [-t name]`.

## Self-Check: PASSED
