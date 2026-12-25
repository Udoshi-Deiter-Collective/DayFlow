
---
phase: 03-encrypted-client-core
plan: 08
subsystem: security
tags: [messenger, relay, identity-check, postgres, migration]

provides: ["factors.ts (pure choice of the method)", "migration 010", "ResetStore, memory and Postgres"]
affects: [03-09, 03-10, 03-13, 03-15, 03-20]

key-files:
  created: [factors.ts, reset-store.ts, memory-reset-store.ts, postgres-reset-store.ts, reset-store-cases.ts (all in services/relay/src/messenger), services/relay/src/db/migrations/010_messenger_identity_reset.sql]
  modified: [services/relay/src/db/repository.ts, services/relay/src/messenger/upgrade.pg.test.ts]

requirements-completed: []
completed: 2026-12-25
---

# Phase 3 Plan 08: The Method That Counts, and the Permission

**One pure rule chooses the proof (passkey, then authenticator, never email at once), and the database keeps a permission for one account, one device, one public key and 10 minutes**

## What exists

- `methodFor`, `methodAfterLoss`, `methodForFirstSetup` return `now`, `after_wait`, `settling {until}`,
  `sign_in_again` or `none`. A credential counts if it is at least 24 hours old and older than the
  sign-in. `methodForFirstSetup` has no caller yet; a test holds that.
- `messenger_factor_facts` reads one snapshot. `messenger_grant_reset_permission` voids earlier unused
  permissions and gives none to an unapproved device or a suspended or deletion-scheduled account.
  `messenger_tie_reset_permission` ties once, under a row lock, by the device that passed.
- The table has row security and no grant; the relay role may only call the four functions.

## Where the code differs from the plan

- **Settling goes before "sign in again"**: if no credential counts and one is too new or was just
  lost, a new sign-in would not help yet. Stricter than the order in the plan, never more open.
- **A removal by an administrator is a loss.** Such a removal writes only `admin_audit_log`, so the
  facts read that table too (`user.totp_reset`, `user.passkey_removed`). Without it a removal by
  support would have opened the weaker factor at once.
- **`emailSince`**: `0` if verified with the account, else the time of verification, `null` if never.
  No route changes an address today.
- **Memory sessions carry `createdAt`** (repository.ts); Postgres already did.
- A remaining settled passkey still counts after another one was removed. The loss rule guards the
  step down to a weaker kind of factor.

## Migration order

010 is below the existing 013. The migrator applies every file that is not yet recorded, so both
ways work, and `upgrade.pg.test.ts` proves it: a database that already has 013 takes 010 (refused
with 55P03 while `accounts` is locked, nothing left behind, repeatable, old rows unchanged), and a
new database that takes every file in order ends with the same schema.

## Checks

| Check | Result |
|---|---|
| `factors.test.ts` | 131 passed; `factors.ts` 100 % statements, branches, functions and lines |
| `memory-reset-store.test.ts`, `reset-migration.test.ts` | 20 and 12 passed |
| `DAYFLOW_TEST_SLOT=1 pnpm test:relay:database` with `reset-store.pg.test.ts`, `upgrade.pg.test.ts` | 36 passed (27 and 9). First run: 1 failed, a test that compared wall clocks; the case now compares the age of the sign-in |
| `pnpm lint`, `pnpm typecheck`, `pnpm boundaries`, `pnpm test:relay` | all exit 0 |
