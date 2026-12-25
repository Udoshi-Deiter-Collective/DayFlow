---
phase: 03-encrypted-client-core
plan: 01
subsystem: security
tags: [messenger, matrix, synapse, keys, matrix-js-sdk]

requires:
  - phase: 02-12
    provides: "The policy module in its final form for Phase 2, device_messages.py included"
provides:
  - "An empty entry in the answer to /keys/query for every person whose keys are hidden"
  - "A live test that counts the key queries of the real SDK"
affects: [03-02, 03-04, 03-05]

tech-stack:
  added: ["matrix-js-sdk 45.4.0 (root dev dependency, exact)"]
  patterns:
    - "Live tests with the real SDK: createClient with a counting fetch function, through the test proxy"

key-files:
  created:
    - services/relay/integration/key-queries.itest.ts
  modified:
    - deploy/synapse/dayflow_policy/lookups.py
    - deploy/synapse/dayflow_policy/tests/test_lookups.py
    - deploy/synapse/dayflow_policy/README.md
    - services/relay/integration/strangers.itest.ts
    - package.json
    - pnpm-lock.yaml

key-decisions:
  - "The live test covers history `shared` beside `joined`, because only `shared` shows the fault with an open invitation"

requirements-completed: []

completed: 2026-12-24
---

# Phase 3 Plan 01: Bounded Key Queries Summary

**The module now names every hidden person with an empty entry, so the SDK sends 1 to 2 key queries in 20 seconds where it sent about 14,500**

## Start condition

| | |
|---|---|
| `CHECK_MERGE` | `c08a0f0` (first commit of the identity check `f833529`; tip of what was merged `8dea324`) |
| `PHASE_BASE` | `c08a0f0`, as the orchestrator set it. The start was `f83c88a`, which adds only a change to STATE.md |
| `02-11-SUMMARY.md` | Exists |
| Working tree | Clean |

Sizes after a build from an empty `dist`, without the build cache:

| File | Bytes | gzip (Node `gzipSync`, as in `check-perf-budgets.mjs`) | gzip shown by Vite |
|---|---|---|---|
| `main-kQp53AJC.js` | 289,295 | **91,450** | 92.48 kB |
| `chunk-WorkspaceApp-CkRwCdRu.js` | 210,970 | **64,060** | 64.65 kB |

## Commits

1. **Task 1: An empty entry for every hidden person** - `b490f5e`
2. **Task 2: Count the key queries of the real SDK** - `b88e513`

## Counts: key queries of one client in 20 seconds

| Situation | Without the fix | With it |
|---|---|---|
| Open invitation, history `shared` | 14,496 and 14,454 (two runs) | 2 |
| Open invitation, history `joined` | 1 | 1 |
| Ben has a new device and leaves before Ann's query is answered | 14,649 | 2 |
| By hand only: Ann reopens her client with its stored keys after Ben has left | 12,211 | 3 |

The first three are in the test. The fourth ran once on each side with `fake-indexeddb` 6.2.9 from a temporary folder and is not in the repository.

## Evidence

| Check | Result |
|---|---|
| New unit cases on the old module | 2 of 145 failed |
| `strangers.itest.ts` on the old module | 4 of 16 failed |
| `key-queries.itest.ts` on the old module | 2 of 3 failed; the third, history `joined`, never had the fault |
| `strangers`, `to-device`, `to-device-guard` and `key-queries` with the fix | 60 of 60 passed, the case by hand included |
| `lint`, `typecheck`, `boundaries`, `security:deps` | Exit 0 |
| `pnpm test:relay` | 1376 passed, 261 skipped (they need a database) |
| Python tests | 22 and 145 passed (22 and 144 before) |
| `pnpm test:messenger:integration` in full, on `b88e513` | Exit 0; 666 live tests in 28 files, none skipped (663 in 27 before) |

`key-queries.itest.ts` also has two real SDK clients exchange a message in both directions. So `device_messages.py` passes on the room keys that the SDK sends.

## Changed older assertions

All became stricter. None was removed.

| Where | Old | New |
|---|---|---|
| `test_lookups.py`, query with a stranger | No entry for the stranger | `{}` for the stranger, no signing keys in the answer |
| `strangers.itest.ts`, stranger | The answer equals the one for an unknown name | Both equal the same fixed answer, apart from the name |
| `strangers.itest.ts`, before sharing a room, invited, and after leaving | No devices in the answer | The whole answer equals the fixed one |

`to-device.itest.ts` and `to-device-guard.itest.ts` ask for no keys and are unchanged.

## Deviations

1. **The two situations of the plan do not show the fault as described.** With history `joined`, the SDK does not ask about someone who is only invited. And a client that already knows Ben's keys has nothing to ask when he leaves (0 queries, on the old module too). The test therefore also uses history `shared`, and lets Ben leave while a query about him is on its way. Both cases fail without the fix.
2. **Counting starts before the room is made, or before the query about Ben,** not at the first sync afterwards. That is stricter, with the same limit of 5.
3. **MSG-160 and MSG-163 are not marked as complete.** This plan covers only a part of them.
4. **The test uses the proxy, not Synapse directly,** so that the SDK meets the path list we ship.

## New packages

17, all through `matrix-js-sdk`, all under MIT or Apache-2.0. None has a `preinstall`, `install` or `postinstall` script. `content-type` 3.1.1 has a `prepare` script (`ts-scripts install && npm run build`). That one is for its authors: it does not run when the package comes from the registry. `security:deps` passes unchanged, because it checks runtime dependencies only.

## For plan 03-02 and later

- **`content-type` must go into `onlyBuiltDependencies` with a review note** as soon as `matrix-js-sdk` becomes a runtime dependency, or `security:deps` fails.
- `key-queries.itest.ts` also imports `matrix-js-sdk/lib/logger.js` (type only). The boundary rule must allow that in this one file.
- Delete `apps/web/dist` before measuring sizes. It held a second, older `main-*.js` from an earlier build.
- 03-04: the `logger` option does not silence the SDK. Its global logger still wrote room and event IDs to the console, so D-09 needs both.
- 03-05: with history `joined` the client does not ask for an invited person's keys. It does after the person joins.
- Not touched: the rules for a block in a shared group (D-30, D-45 and D-56 of Phase 2).

## Self-Check: PASSED

## Correction by the orchestrator: a newer base

After this plan, `main` (125b2b5, the new version notice) was merged as `95beb3c`. It adds to the initial bundle for reasons that are not the messenger's. For all size limits (D-37) and for comparing older tests, `PHASE_BASE` is therefore `95beb3c`, with `main` 93,582 bytes and `WorkspaceApp` 64,067 bytes (gzip, clean build). Gap plan 02-13 comes after it and changes only the relay, the policy module and documents.
