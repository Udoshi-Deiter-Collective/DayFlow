---
phase: 03-encrypted-client-core
plan: 06
subsystem: messenger
tags: [messenger, recovery-key, cross-signing, key-backup]
provides:
  - "keys: inspect, prepare, run (setup, finish), checkText, restore, continueRestore"
  - "decideBackup: the backup rule for every path; passesSuccessTest"
affects: [03-07, 03-18, 03-19, 03-22]
requirements-completed: []
completed: 2026-12-24
---

# Phase 3 Plan 06: Recovery Key Summary

**A setup survives an interruption at each of its 9 requests, except the one case that no client can repair**

Commits: `8f5f649` (keys), `96b542c` (in the client, with plan 07), `5fde6e8` (live tests).

## Interrupted setup, live (45 cases)
| Request | Way | Page | State found | Result |
|---|---|---|---|---|
| device_signing/upload | before, lost | open | - | completes itself |
| device_signing/upload | before | closed | `no_keys` | new setup: done |
| device_signing/upload | lost, close | closed | `no_usable_setup`, no keys here | refused; only a reset helps |
| signatures/upload; the 5 writes of key storage and identity secrets | before, lost | open | - | completes itself |
| the same 6 | before, lost, close | closed | `no_usable_setup`, keys here | `finish` with a new key: done |
| room_keys/version | before, lost | open | `no_usable_setup` | `finish`, key in memory: done |
| room_keys/version | before, lost, close | closed | `no_usable_setup`, keys here | `finish` with a new key: done |
| secret of the backup | before, lost | open | - | completes itself |
| secret of the backup | before | closed | `no_usable_setup`, keys here | `finish` with a new key: done |
| secret of the backup | lost, close | closed | complete, ready | the saved key works |

Finishing never changed the master key. The identity upload repeats the identical body beyond the SDK's own tries. A first test fails if a later SDK sends other requests.

## Also shown live
Nothing changes on the server before the key is confirmed. A second device restores three messages with odd spacing; a lost connection gives `paused`, then `restored`. A wrong key changes nothing. No run of two key groups is in storage, console or addresses.

## Decisions
1. The key storage carries the public identity key as its name (`dayflow:…`). An old storage beside a new identity is recognised by that. **Every later path must write the same mark.**
2. Outside a setup, the SDK's upload callback always throws, so no call can create an identity silently.
3. `finish` on a complete setup is refused unless the given key is the one that works.

## Run time
Whole live command: 33 min (15 before). Restore file 23 s; message, restore, setup and built-relay together 4 min 9 s.

## Self-Check: PASSED
