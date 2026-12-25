---
phase: 03-encrypted-client-core
plan: 16
subsystem: security
tags: [messenger, synapse, module, first-setup, live-test]
provides: ["recoverySetup in replace_identity (module and contract)", "check_columns (private_api.py)", "tests/records.py", "live helpers recoverySetup, deleteRecoverySetup, setupRows (integration/identity.ts)"]
affects: [03-18, 03-29]
key-files:
  created: [deploy/synapse/dayflow_policy/tests/records.py]
  modified: [deploy/synapse/dayflow_policy/identity.py, private_api.py, README.md, tests/test_identity.py, tests/test_policy.py, deploy/synapse/contract/policy-requests.json, services/relay/src/messenger/policy-identity-route.test.ts, services/relay/integration/identity.ts, identity-reset.itest.ts, policy.itest.ts]
requirements-completed: []
completed: 2026-12-25
---

# Phase 3 Plan 16: Synapse Says Whether There Ever Was a Recovery Setup

**With every `replace_identity` the module sends what Synapse's own tables hold: `exists`, `never`
or `unknown`. A setup that was deleted still counts, so the exception for an interrupted first
setup rests on records that a stolen session cannot change. The module still fails closed.**

## What the module does
- Under the person's lock, before the question: one read through `run_db_interaction`.
  `exists` for any row in `account_data` whose type begins with `m.secret_storage.`,
  `m.cross_signing.` or `m.megolm_backup.`, also emptied, or any row in `e2e_room_keys_versions`,
  also marked deleted. `never` only if both were read and empty. An error, a missing table or
  column, an odd answer or more than 1 second: `unknown`. A late answer changes nothing.
- It writes nothing (the test sees two `SELECT 1` statements). No read without a question.
- Synapse does not start if the columns that are read are missing: one connection of its own at
  the start (`make_conn`), before the guard replaces anything.
- The contract entry has `"recoverySetup": "never"`; the module's and the relay's tests read it. The
  relay still takes a question without the field as `unknown` (an older module refuses first setups).

## Read in the source of 1.167.1 (the pinned image)
`remove_account_data_for_user` sets `content = '{}'`, `delete_e2e_room_keys_version` sets `deleted = 1`;
both keep the row. Rows go only through `purge_account_data_for_user` and
`bulk_delete_backup_keys_and_versions_for_user`, called when an account is deactivated. No way of a
signed-in person removes them, so the plan's stop condition did not apply (README: read again at upgrades).

## Live (slot 1, `identity-reset.itest.ts` + `policy.itest.ts`: exit 0, 36 passed)
Rows of one test person each, without any user ID (one secret alone, also emptied: `exists` too):
| | `account_data` (setup types) | `e2e_room_keys_versions` | module says |
|---|---|---|---|
| identity keys and nothing after them | 0 rows | 0 rows | `never` |
| complete setup | 6 rows, 0 emptied | 1 row, 0 marked deleted | `exists` |
| the same, deleted with a plain Matrix token | 6 rows, 6 emptied | 1 row, 1 marked deleted | `exists` |
| an empty backup, created and deleted | 0 rows | 1 row, 1 marked deleted | `exists` |

- Whole way with the shipped relay: keys and nothing after them, a check by email, upload allowed
  without a wait. A deleted complete setup, one secret, or an empty backup: 403 with the one text,
  the old master key still stored, permission void, no mark, `firstSetupRefused: true`, and the
  choice is the normal one (`after_wait` by email).
- The shape of `replace_identity` as Synapse sends it equals the contract (`policy.itest.ts`).

**Deviations and open points:**
- `m.megolm_backup.` is read too, beyond the plan's two prefixes: the fourth secret alone would
  otherwise count as `never`. It can only make the answer stricter.
- The reading has 1 second of its own. `policy_stub.py` needed no change: it records the questions.

**Checks:** Python in the pinned image: `tests` 24, `dayflow_policy/tests` 195 passed (186 before).
`pnpm lint`, `typecheck`: exit 0; `pnpm test:relay`: exit 0, 1959 passed. Commits `6b79ea2`, `778f2ca`.
