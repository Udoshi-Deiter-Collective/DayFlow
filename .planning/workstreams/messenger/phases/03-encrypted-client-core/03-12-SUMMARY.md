---
phase: 03-encrypted-client-core
plan: 12
provides:
  - "keys.run({ kind: 'start_again', permissionId })"
  - "keys.resume(): what became of an interrupted change"
  - "the identity gate: an upload of an identity leaves only inside a first setup or a start again"
  - "a store that cannot be opened is kept, and a new device opens beside it"
affects: [03-13, 03-18, 03-24, 03-25, 03-30]
completed: 2026-12-25
---

# Phase 3 Plan 12: Start Again, with Interruptions Summary

**The client replaces an identity only with a permission that the relay tied to exactly that key, Synapse takes it only with the relay's yes, and after an interruption at any of its 18 changes the person gets to a setup that a further browser can open**

Commits: `b1fc676` (contract), `fec7486` (damaged store), `3166798` (start again, resume, gate), `29e381b`, `7d173fc`, `73a5cdf` (live tests), `06eef1d` (step 3 once). Synapse's guard is plan 11 (`95469ce`, merged).

## Evidence, live (slot 3)
`browser-start-again.itest.ts`, 2 passed:
- A real permission: authenticator older than a day, new sign-in, identity check, proof, permission.
- The browser ties the permission to the new public key **before** the upload; Synapse then has exactly that key, the relay's row holds it and ends as `replaced`. Steps 1, 2, 3; `done`; the device is `ready`; the contact sees the change; messages go on. On a further browser the old recovery key is `wrong_key` and the new one restores.
- An unknown permission: `refused`, step 1, no upload leaves the browser. A modified client with a valid token and no permission: Synapse says no, the identity stays. The real permission works once; a second try with it is `refused` and nothing leaves.

`browser-start-again-interrupted.itest.ts`, 19 passed in 146 s (budget 20 minutes): the list of changes is compared with a real run, then each of the 18 is cut in five ways (`before` and `lost` with the page open; `before`, `lost` and `close` with the page closed), one new person per case, 90 cases. Every case ends `complete, ready`, and a further browser restores with the key named below.

| Change | Page open | Page closed: `resume()` and the way on |
|---|---|---|
| 1 `PUT reset-permissions/*/key` (relay) | completes itself | `unchanged`; the old key works |
| 2 `POST keys/device_signing/upload` | completes itself | `before`: `unchanged`, the old key works. `lost`, `close`: `needs_reset`; a second start again with a new identity check is `done` |
| 3 to 11: signature, `DELETE room_keys/version/*`, four emptied secrets, emptied storage key and default key, `POST room_keys/version` | completes itself | `finish` with a newly confirmed key: `done` |
| 12 to 17: signature, new storage key, default key, three identity secrets | completes itself | `finish` with a newly confirmed key: `done` |
| 18 `PUT account_data/m.megolm_backup.v1` | completes itself | `before`: `finish`. `lost`, `close`: `done` already; the key that was shown works |

## What the screens get
- `run` reports step 1 at the start, 2 when the server accepted the identity, 3 once when saving under the new recovery key begins. Results: `done`, `refused` (only from a fresh answer with all three marks unchanged), `uncertain`.
- `resume()` → `null` or `{ path, reason, kind }`: `done` with the variant, `unchanged`, `finish` (call `run({ kind: 'finish' })` with a newly prepared key), `needs_reset` (a new identity check and a second start again), `obsolete`, `no_answer`. The package deletes the record only for `obsolete` and at `done` of a path; otherwise the app does.
- A record that cannot be read gives `{ path: 'start_again', kind: 'no_answer' }` and stays until a wipe.

## The gate (T-03-39)
`createMatrixFetch` takes the gate as a fourth argument. Outside a first setup or a start again, `POST …/keys/device_signing/upload` is refused in the browser. Inside a start again the relay is asked once per key, a second time if it gave no yes, and then never again in that try; an unclear answer is a no (D-35); the identical body is sent again without a new question (D-36).

## Deviations
1. Starting again is refused only when the server has no keys at all (that is a setup).
2. The record is deleted at `done`, before the rescue; UI-SPEC says when K4 is left.
3. With the page open nothing ended `uncertain`, so "finish with the key in memory" was not reached live for a start again; unit tests have it.
4. Not in the live test: an interruption during the rescue, and the bodies of a repeated upload compared at the proxy (the setup's live test compares them in the browser). The mark and the email after the relay's yes are live since the join, from the real app: `browser-app-start-again.itest.ts` (2 of 2).

## Bookmarked
- The old chat database of a store whose key cannot be read stays until its store goes.
- `uncertain` before the record is written (no connection at the very start) leaves `resume() === null`.
- A second permission needs an authenticator code of a later 30 seconds than the first.

## Self-Check: PASSED
