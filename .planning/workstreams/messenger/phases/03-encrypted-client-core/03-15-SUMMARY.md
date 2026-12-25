---
phase: 03-encrypted-client-core
plan: 15
subsystem: security
tags: [messenger, relay, wait, first-setup, step-up, permission]
provides: ["ways now / after_wait / first_setup at identity-check and reset-permissions", "purposes messenger.start_again_after_wait and messenger.first_setup", "recoverySetup at the policy route", "first-setup-attacks.test.ts"]
affects: [03-16, 03-18, 03-20, 03-29]
key-files:
  created: [services/relay/src/messenger/first-setup-attacks.test.ts, reset-wait-harness.ts]
  modified: [services/relay/src/messenger/identity-check.ts, identity-check-routes.ts, policy-route.ts, reset-wait-cases.ts, factors.test.ts, identity-check-attacks.test.ts, services/relay/src/auth/step-up.ts, step-up.test.ts]
requirements-completed: []
completed: 2026-12-25
---

# Phase 3 Plan 15: What a Finished Wait Opens, and a First Setup That Was Interrupted

**The identity check and the permission name one of three ways. Each has its own purpose, so a
proof opens its own way and no other. A permission after a wait needs a new proof by the factor the
wait was for; one for a first setup counts only where Synapse says that there never was a setup.**

## Contract (browser side)
```
POST /v1/messenger/identity-check      { way: 'now' }
                                     | { way: 'after_wait', waitId }
                                     | { way: 'first_setup', lost: ('passkey' | 'totp')[] }
  -> { checkId, methods, expiresInSeconds }   or 409 WAY_NOT_OPEN
POST /v1/messenger/reset-permissions   the same body plus stepUpProof
  -> { permissionId, expiresAt }               or 403 STEP_UP_REQUIRED
```
- The way is compared with fresh facts both times; no way stands in for another. A wrong, foreign,
  old or still running `waitId`, and a `lost` list that leaves out a stronger factor, names one that
  is not there or has another order: 409 without an email (malformed: 400).
- `lost` must be the same at the check and at the permission; a weaker proof never stands for a
  stronger factor that is not reported lost. A proof shown for the wrong loss is used up.
- The answer does not repeat the way; the browser keeps what it asked for.

## Rules that the tests hold
- `after_wait`: refused 1 ms before the end; the proof from the start is refused; a stronger
  settled factor counts at once and ends the wait (`stronger_used`); a wait that ended between proof
  and upload refuses the upload (stopped, suspended, factor added, address verified anew).
- After a certain refusal the wait is `ready` and unused again. After any other use `used` is true
  (GET, both stops, `startAgainWait`) and it stays usable for 24 h, never beyond its 7 days.
- `first_setup`: the strongest factor that is there and not reported lost, whatever its age; scope
  `first_setup_only`. Synapse's `never` allows it. `exists`, `unknown` or no field: refused, void,
  one email, no mark, `firstSetupRefused: true` for that device alone until it starts a wait or
  messages were started again; afterwards only what `methodFor` says is open.
- `recoverySetup` is ignored for `now` and `after_wait`. Other values are a malformed question (400).
- Only `messenger.start_wait`, `messenger.start_again_after_wait` and `messenger.first_setup` let
  email count beside an authenticator; all three are opened by the relay alone.

## What was already there
Migration 012 of the cut-off lane (`5cb7415`) already held `grant` with way, wait and scope, and `use`
with `recoverySetup`. No new migration here: routes, purposes, the policy field, and the tests.

**Deviations and open points:**
- A suspended account's wait row is settled at the next reading, not by the refused upload itself.
- The web app has no labels for the audit events `messenger.wait_*` (screens lane).

**Checks:** `pnpm lint`, `typecheck`, `boundaries`: exit 0. `pnpm test:relay`: exit 0, 1959 passed. Slot 1
database files: run 1 failed 1 of 121 (wrong expectation), run 2 did not parse, last run 125 passed. `9ec249f`.
