---
phase: 03-encrypted-client-core
plan: 17
subsystem: testing
tags: [messenger, live, wait, first-setup, passkey, authenticator]
provides: ["browser-start-again-wait.itest.ts", "browser-first-setup-again.itest.ts", "integration/ways.ts (real passkey, authenticator and email proofs against the relay's container)"]
affects: [03-29, 03-24]
key-files:
  created: [services/relay/integration/browser-start-again-wait.itest.ts, services/relay/integration/browser-first-setup-again.itest.ts, services/relay/integration/ways.ts]
  modified: []
requirements-completed: []
completed: 2026-12-25
---

# Phase 3 Plan 17: Both Ways, Walked With the Package in Real Browsers

**Starting again after the wait of 24 hours, and after an interrupted first setup, from the first
request to the next message: the package on the test page, the relay as shipped, Synapse with its
module, a real mail server. No product code had to change.**

## Starting again after a wait (`browser-start-again-wait.itest.ts`, 9 cases)
- Email only, every device lost: a new browser starts the wait and closes; a day later (times moved
  in the database) another new browser confirms a new key, proves a code by email, starts again in
  steps 1, 2, 3; the other person reads the next message and a further browser restores with the key.
- Passkey reported lost, authenticator there: the authenticator starts the wait and ends it; one
  minute before the end the way is still closed (409).
- Passkey and authenticator lost: first wait (step 1 of 2); after it a real authenticator code is
  accepted as proof; second wait (step 2 of 2), two announcements, then a code by email and the upload.
- A real passkey (software authenticator through the relay's own routes) found during the wait: way
  `now` works at once; the wait's row ends as `stronger_used`.
- The page closes right after the upload: the next opening says `needs_reset`, the wait is `ready`
  and `used`, and a second start works without another day.
- After such a use, the link of the email and another browser both answer `stopped, used: true`,
  the keys in Matrix are in fact changed, and the way is closed afterwards.
- Stopped before a use, by the link and by another browser: `used: false`, the waiting browser sees
  `over, stopped`, a day later nothing is open and nothing was changed.

## Interrupted first setup (`browser-first-setup-again.itest.ts`, 6 cases)
- Interrupted with `interruptAt(..., 'close')` at the identity upload. Then way `first_setup`: by
  email; by a passkey added a minute ago (email is not offered); by email with the passkey reported
  lost. Each ends the same day, with no wait, no announcement and `firstSetupRefused: false`.
- Interrupted a second time right after the new upload: the third try works by the same way.
- A false claim as a changed browser would send it, on an account with a full setup: the relay
  gives the permission, Synapse refuses the upload (`refused`), the old key stays, the device stays
  ready, `firstSetupRefused` is true. With a new passkey the choice is then `settling`; with only an
  email address it is `after_wait`, and a wait can be begun.

## Deviations
- `packages/messenger/live/main.ts` did not change: the test asks for the permission with the way
  in its body, as the app does, and the page only ties and uploads.
- After starting again by the stronger factor, `GET identity-check` shows no wait any more (not
  `over, stronger_used` as I first expected); the test reads the reason from the wait's row.
- The lost passkey is a row without a usable key (as in `reset-wait.itest.ts`); the found one is real.
- The full live suite was not run at the end of this plan: the lane may only run single files.

**Checks:** slot 0, both files: run 1 exit 1 (14 of 15; my expectation above), the corrected case
alone exit 0. `pnpm lint`, `typecheck`, the integration typecheck: exit 0. Commit `3c725fe`.
