---
phase: 03-encrypted-client-core
plan: 11
subsystem: security
tags: [messenger, synapse, module, identity, live-test]
provides: ["guard_identity in the Synapse module", "stub mode allow_reset", "integration/identity.ts (keys, settled owner, permission, trace)", "integration/identity-reset.itest.ts"]
affects: [03-12, 03-13, 03-15, 03-16]
key-files:
  created: [deploy/synapse/dayflow_policy/identity.py, deploy/synapse/dayflow_policy/tests/test_identity.py, services/relay/integration/identity.ts, services/relay/integration/identity-reset.itest.ts]
  modified: [deploy/synapse/dayflow_policy/__init__.py, README.md, tests/test_policy.py, deploy/synapse/testing/policy_stub.py, services/relay/integration/support.ts, mail-sink.ts, real-relay.ts, policy.itest.ts]
requirements-completed: []
completed: 2026-12-25
---

# Phase 3 Plan 11: Synapse Replaces an Identity Only with the Relay's Yes

**The upload of identity keys is decided inside Synapse's own upload method, under a lock per user: a first setup and an identical repeat pass, everything else needs a clear yes of the relay within 2 seconds, and silence is a no**

## The guard (`identity.py`, called from `DayFlowPolicy.__init__`)
- `check_cross_signing_setup` answers `(False, False)`, so interactive authentication is skipped, and
  `upload_signing_keys_for_user` is the guard. Both are replaced together after all four methods were
  checked; if one is missing or changed, Synapse does not start.
- A stored identity that cannot be read is refused without a question. It never counts as "none".
- No clear yes: 403 `M_FORBIDDEN` "The identity keys cannot be replaced.", the key is remembered as
  refused for 10 minutes (at most 8 per user) and `refused` is reported until the relay recorded it.
- After the upload: `replaced`. An error of the upload with the old key still stored: `refused`;
  any other state: no report, so the relay's email says that nobody can tell yet.
- The stub answers `replace_identity` with no in every mode but `allow_reset`.

## Live, with the shipped relay (`identity-reset.itest.ts`, 7 cases; master key before → after)
| Case | Answer | Key |
|---|---|---|
| Permission tied to the new key | 200; the identical body again 200 | old → new; one mark, one email, audit `messenger.restarted` |
| The used permission, the old key again | 403 | new → new |
| A stolen Matrix token alone; any `auth` object | 403, 4xx | old → old |
| Permission tied to another key; of another account; after 10 minutes | 403 | old → old; no mark, no "started again" email |
| Keys with a signature Synapse rejects | 400 | old → old; `voided`, no mark, email "nothing was changed" |
| The relay's yes held for 3 s | 403 in under 3 s | old → old; `voided`; repeated after 5 s: 403 |
| Relay stopped; relay killed during the question | 403 | old → old; refused again with the relay back; a new key and check: 200 |
| Synapse killed between the yes and its report | none | `used`, mark stays, one email "We can't say yet" |
| Mail sink away while the permission is used | 200 | the email arrives when it is back |

`policy.itest.ts` now makes Synapse itself ask `replace_identity` and `identity_outcome` and compares
all 10 shapes with `policy-requests.json`; no other stub mode and no answer but a clear yes replaces.

## Changed since the cut-off run
`identity.ts` takes each authenticator code once (the relay refuses a repeat for 90 s) and waits for
the next 30-second step when all three were used. That was the one failure of 33 in the earlier run.

**Open:**
- The passkey method in a real browser is plan 12. The whole live suite was not run (lane limit).
- `identity_outcome` still answers `recorded: true` when the report changes nothing; the module only
  stops repeating on it.

**Checks:** slot 1: `identity-reset.itest.ts` + `policy.itest.ts`, 33 passed, exit 0, 253 s, no
container left. Python in the pinned image, by hand as the script does: 24 and 186 passed.
`pnpm lint`, `pnpm typecheck`: exit 0. Commits `95469ce` (module), `2e70644` (live tests).
