---
phase: 03-encrypted-client-core
plan: 12
status: partial
provides:
  - "keys.run({ kind: 'start_again', permissionId })"
  - "keys.resume(): what became of an interrupted change"
  - "the identity gate: an upload of an identity leaves only inside a first setup or a start again"
  - "a store that cannot be opened is kept, and a new device opens beside it"
affects: [03-13, 03-18, 03-24, 03-25, 03-30]
completed: 2026-12-25
---

# Phase 3 Plan 12: Start Again, with Interruptions Summary (partial)

**The client replaces an identity only with a permission that the relay tied to exactly that key, and after any interruption it can say from a fresh answer what became of the change**

Commits: `b1fc676` (contract), `fec7486` (damaged store), `3166798` (start again, resume, gate), `5526298` (merge of the relay's plans 08 to 10), and the commit of `browser-start-again.itest.ts`.

**Not proven live: a start again that goes through.** Synapse's guard is another plan. Without it Synapse answers every new identity with a question (UIA) that nobody here can answer; its allowance of ten minutes counts only with delegated sign-in (read in the source of 1.167.1). The interrupted cases (`browser-start-again-interrupted.itest.ts`) wait for the same.

## Evidence, live (browser-start-again.itest.ts, slot 3)
- A real permission: authenticator older than a day, new sign-in, identity check, proof, permission.
- The browser ties the permission to the new public key (`PUT /v1/messenger/reset-permissions/:id/key`) **before** the upload; the upload that follows carries that key; the relay's row holds it.
- Synapse's no: `refused`, step 1 only, the identity on the server is the old one, no record is left, the device is `ready`, the contact sees no change, and messages go on.
- An unknown permission: `refused`, and no upload leaves the browser.
- The same permission for a second, different key: the relay refuses, nothing leaves.
- Regression, live: setup, restore, rescue and backup (23 passed) after the paths were rebuilt.

## What the screens get
- `run` reports step 1 at the start, 2 when the server accepted the identity, 3 while the keys are saved under the new recovery key. Results as before: `done`, `refused` (only from a fresh answer with all three marks unchanged), `uncertain`.
- `resume()` → `null` (nothing was interrupted) or `{ path, reason, kind }`: `done` with the variant, `unchanged`, `finish` (call `run({ kind: 'finish' })` with a newly prepared key), `needs_reset`, `obsolete`, `no_answer`. The package deletes the record only for `obsolete` and at `done` of a path; otherwise the app does (`setRecord(scope, null)` of the local state).
- A record that cannot be read gives `{ path: 'start_again', kind: 'no_answer' }` and stays until a wipe.
- `finish` uses the backup rule of the path that was interrupted.

## The gate (T-03-39)
`createMatrixFetch` takes the gate as a fourth argument. Outside a first setup or a start again, `POST …/keys/device_signing/upload` is refused in the browser. Inside a start again the relay is asked once per key, a second time if it gave no yes, and then never again in that try; an unclear answer is a no (D-35); the identical body is sent again without a new question (D-36).

## Deviations
1. Starting again is refused only when the server has no keys at all (that is a setup). The device needs nothing else: it is the way for somebody who lost everything.
2. The record is deleted at `done`, before the rescue; UI-SPEC says when K4 is left. A rescue that fails afterwards is in the result, not in `resume()`.
3. The lab's relay port asks the real route; `apps/web` still has `bindIdentityReset: async () => false` (`messengerApi.ts`), so the app refuses every start again until it is wired.

## Bookmarked
- The old chat database of a store whose key cannot be read stays until its store goes.
- `uncertain` before the record is written (no connection at the very start) leaves `resume() === null`.

## Self-Check: PASSED for what does not need Synapse's guard
