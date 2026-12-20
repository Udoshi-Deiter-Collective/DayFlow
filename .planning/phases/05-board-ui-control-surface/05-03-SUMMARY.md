---
phase: 05-board-ui-control-surface
plan: 03
subsystem: store
tags: [sqlite, migration, board-ledger, affinity, aggregates]
requires: []
provides:
  - "store schema v4 (board_action_ledger, interaction_event, app_kv)"
  - "@dayflow/store board repo: appendBoardAction/readBoardActions, appendInteractionEvent/readInteractionEvents, readKv/writeKv, topicVolume, publisherMix, firstLaunchAt, BOARD_ACTION_OPS"
affects:
  - "Phase 5 BoardStore / DB worker (layout history, undo, first-reflow flag)"
  - "core updateAffinity F term (interaction events)"
  - "plan 05-04 (callers pass STREAM_KEYS.feedStory as the streamKey parameter)"
tech-stack:
  added: []
  patterns:
    - "append-only ledger with revert-as-new-row (mirrors v3 tuning_ledger)"
    - "scope column on every row; every read filters by scope"
    - "aggregate reads via json_extract over signal.dimensions, no headline text"
key-files:
  created:
    - packages/store/src/schema/v4.ts
    - packages/store/src/repo/board.ts
    - packages/store/src/repo/board.test.ts
  modified:
    - packages/store/src/migrations/list.ts
    - packages/store/src/__tests__/migration.test.ts
    - packages/store/src/index.ts
decisions:
  - "Validation (reason <= 140 chars, op in BOARD_ACTION_OPS, actor in user|system) throws RangeError before any write"
  - "board.ts uses string concatenation for error messages so the no-template-placeholder grep (T-05-03-01) holds for the whole file"
  - "Existing forced-failure rollback tests moved from a failing v4 to a failing v5; a new v4-specific rollback case runs the real V4 DDL and then throws"
metrics:
  duration: "~5 min"
  completed: 2026-12-20
  tasks: 2
  files: 6
---

# Phase 5 Plan 03: Store v4 Board Ledger & Aggregates Summary

Forward-only store schema v4 adds three tables: an append-only, scoped `board_action_ledger` that keeps layout and action history indefinitely (DF-047, D-17), local `interaction_event` rows for the affinity F term, and a scoped `app_kv` flag table. A typed, fully parameterized repo sits on top of them, along with single-query hourly topic-volume, publisher-mix and first-launch reads.

## What was built

**Task 1: Schema v4, migration and rollback proof**
- `schema/v4.ts` exports `V4_SQL`: `board_action_ledger` (with `reverted_by_entry_id` and index `(scope, created_at)`), `interaction_event` (epoch-ms `at_ms`, index `(scope, at_ms)`), and `app_kv` (PK `(scope, key)`).
- `MIGRATIONS` gains `{ version: 4 }`. v1 to v3 are untouched (`git diff --stat` against the base is empty).
- `migration.test.ts`:
  - A fresh DB now migrates to v4, and the new tables and indexes exist.
  - A v3 DB with `tuning_ledger` and `muted_topic` rows migrates to v4 with those rows intact.
  - New v4 rollback case: the real V4 DDL runs, then the migration throws. The DB comes back at v3 byte-identically (`sameImage`), with no v4 tables.
  - The existing generic forced-failure and `MigrationError` tests now fail at v5 on top of a real v4 store.

**Task 2: Typed board repo**
- `repo/board.ts` exports:
  - `BOARD_ACTION_OPS` (15 ops) and the types `BoardActionOp`, `BoardActor`, `BoardActionEntry`, `StoredInteractionEvent`, `TopicVolumeRow` and `PublisherMixRow`.
  - Functions: `appendBoardAction` (INSERT-only), `readBoardActions` (scoped, newest-first with ties broken by id, limited), `appendInteractionEvent` / `readInteractionEvents` (scoped, ascending, `>= sinceMs`), `readKv` / `writeKv` (upsert), `topicVolume`, `publisherMix` and `firstLaunchAt`.
- The stream key is a parameter, so this plan does not depend on 05-04's `STREAM_KEYS.feedStory`.
- Everything is re-exported from `packages/store/src/index.ts`. Biome's organizeImports placed the block alphabetically before `repo/export`, not next to `repo/tuning`.

## Commits

| Task | Phase | Commit | Message |
|------|-------|--------|---------|
| 1 | RED | d683e2f | test(05-03): add failing v4 migration, preservation and rollback tests |
| 1 | GREEN | a96a4b6 | feat(05-03): add store schema v4 board ledger, interaction events and app_kv |
| 2 | RED | 52631cc | test(05-03): add failing board repo tests for ledger, interactions, kv and aggregates |
| 2 | GREEN | 4a8b8d3 | feat(05-03): add typed board repo for ledger, interactions, kv and aggregates |

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Input validation] Actor validated in appendBoardAction**
- **Found during:** Task 2
- **Issue:** The plan validated only the reason length and the op. `actor` is a closed union (`'user' | 'system'`) but would otherwise be persisted unchecked from untyped callers (for example, over the worker message boundary).
- **Fix:** `appendBoardAction` throws `RangeError` for any other actor. Also exported `BOARD_REASON_MAX_CHARS` and the `BoardActor` type so the UI can enforce the same limit.
- **Files modified:** packages/store/src/repo/board.ts
- **Commit:** 4a8b8d3

**2. [Rule 3 - Blocking] Existing rollback tests used version 4 as the "failing next version"**
- **Found during:** Task 1
- **Issue:** Once a real v4 shipped, the existing forced-failure tests (failing v4 on top of `MIGRATIONS`) would have collided with the shipped v4.
- **Fix:** Those tests now fail at v5 on top of real v4 and assert v4 tables survive. A separate v4 rollback case covers v3 to v4.
- **Files modified:** packages/store/src/__tests__/migration.test.ts
- **Commit:** d683e2f

No files outside `files_modified` were touched.

## Deferred Issues (out of scope, pre-existing)

`pnpm lint` (repo-wide `biome check .`) exits 1 on two errors in files this plan does not touch:
- `apps/web/public/alpha/orbit.js:1300:12`: lint/correctness/noUnusedVariables
- `apps/web/public/alpha/world-atlas.js`: format

Both were present at base 787df6e. Not fixed (scope boundary). I did not write them to deferred-items.md, to avoid a shared-file conflict with the parallel wave agents.

## Threat Model Compliance

- **T-05-03-01 (Tampering):** every statement is bound-parameter. `grep -nE '\$\{' packages/store/src/repo/board.ts` returns nothing.
- **T-05-03-02 (Repudiation):** there is no UPDATE or DELETE on `board_action_ledger` (grep count is 0). A test asserts that a revert is a new row and the original row is unchanged.
- **T-05-03-03 (Information Disclosure):** every ledger, interaction and kv read filters by `scope`, and tests assert other scopes are excluded. The aggregates return only desk, hour, counts and publisher names; no headline text.
- **T-05-03-04 (DoS, accepted):** `readBoardActions` always takes a limit.

## Known Stubs

None.

## Self-Check: PASSED

- Files: schema/v4.ts, repo/board.ts and repo/board.test.ts exist. list.ts, migration.test.ts and index.ts are modified.
- Commits d683e2f, a96a4b6, 52631cc and 4a8b8d3 are all present in `git log`.
- `pnpm test:store`: 8 files, **51 tests passed**. Of these, `migration.test.ts` has 6 and `board.test.ts` has 13.
- `pnpm exec vitest run --project store packages/store/src/__tests__/migration.test.ts`: 6/6 pass.
- `pnpm typecheck` (tsc -b): exit 0.
- `pnpm exec biome check packages/store --diagnostic-level=error`: exit 0. The only infos are useLiteralKeys bracket access, which matches repo/tuning.ts.
- `pnpm lint` (repo-wide): exit 1, caused only by the 2 pre-existing errors listed under Deferred Issues. Store files are clean.
- Acceptance greps all pass: `CREATE TABLE board_action_ledger`, `version: 4`, `export const topicVolume`, `export const appendBoardAction`, and `topicVolume` in index.ts. The UPDATE/DELETE count is 0, there is no `${` in board.ts, and the v1 to v3 schema diff is empty.
