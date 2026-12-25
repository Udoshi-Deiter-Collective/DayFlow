---
phase: 03-encrypted-client-core
plan: 18
status: partial
provides:
  - "keys.run({ kind: 'new_key', reason })"
  - "keys.newKeyConditions()"
  - "local state: unopenable, setUnopenable"
affects: [03-25, 03-30, 03-32]
completed: 2026-12-25
---

# Phase 3 Plan 18: A New Recovery Key Summary (partial)

**"I lost my key" stores the keys under a new recovery key and keeps the backup; "someone may have seen it" also replaces the backup, and only where nothing can be lost by that**

Commits: `b1fc676` (contract), `3166798` (paths, conditions), `646e513` (fix), `16d5523` (live tests).

**Not built: Task 3, other devices after messages were started again** (`browser-other-devices.itest.ts`). It needs Synapse's part of starting again, so `Result for A1, A2 and R1` is open.

## Evidence, live (browser-new-key.itest.ts, 6 passed, slot 3)
- Partly restored device (restore cut off before the message keys): conditions `{ lost: null, seen: 'not_restored' }`. "Seen" answers `conditions_changed / not_restored / halfDone: false` and changes nothing. "Lost": done, steps 1 2 3, same backup version and count; a third browser reads all three messages with the new key, and the old key is `wrong_key`.
- Forced past the check with the SDK's own `resetKeyBackup`: the third browser reads nothing. This is why the check exists.
- "Seen" on a complete device: one new backup version, all keys in it within a minute, none left under the old version; the old key is `wrong_key`, the new one opens everything. Ann's other working device goes on reading and sending, uploads nothing to the deleted version, and its backup state was `running` afterwards (the SDK sends the new backup key to confirmed devices).
- Page closed between the deletion of the old backup and the creation of the new one: `resume()` says `new_key / seen / finish`; `finish` with a newly prepared key ends `done`, the keys of this device go into the new backup, and a third browser reads everything.
- Backup not finished: "seen" is refused with `backup_unfinished`, "lost" works.
- A device without the keys of the identity: both paths answer `conditions_changed`, nothing changes.

## Found by the live test, and fixed
The SDK notes per message key that it is "in the backup", whichever backup that was, and drops the notes only when it sees its own active backup go. After a closed page the new backup stayed **empty** and would have looked complete. Now no key counts as backed up before a new backup is made (`forgetBackedUp` in `setup.ts`, through the SDK's `backupManager.disableKeyBackup`, which has no public name; without it the path ends `uncertain` and makes no backup).

## Rules that the screens can rely on
- `newKeyConditions()`: `offline` comes before every other obstacle; without a backup, "seen" has the conditions of "lost" and `hasBackup` is false.
- "Everything restored" means: not restoring, and the keys here plus the entries that the right key could not open are at least as many as the server counts.
- `conditions_changed` with `halfDone: false` leaves no record; the old key works as before.

## Deviations
1. Not tested live: the generated table of interruptions for both paths (three ways at every request), and the lost answer to the creation of the backup. Both are covered by unit tests of the rule (`new-key.test.ts`, 35) only.
2. Branch coverage of `new-key-conditions.ts` and `judge` was not measured: the root coverage config reports nothing for this package.

## Bookmarked
- A device that was closed while another one replaced the backup, and that later enters the new key, does not upload its keys again. They are in the new backup only as far as the replacing device had them, which the conditions of "seen" require.

## Self-Check: PASSED for Tasks 1 and 2
