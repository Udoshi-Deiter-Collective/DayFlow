---
phase: 02-signals-store-keyless-data
plan: 02
subsystem: database
tags: [sqlite, node-sqlite, migrations, append-only, retention, byte-identical-rebuild, idempotent-upsert]

# Dependency graph
requires:
  - phase: 02-01
    provides: "@widgethub/core — Signal envelope, canonicalJson/contentHash, Clock/Rng ports, ULID, deriveMetricSamples, computeBaselines, DEFAULT_METRIC_DEFS"
  - phase: 02-01
    provides: "packages/store scaffold (package.json, tsconfig, vitest.config) + @sqlite.org/sqlite-wasm dependency + ADR-0012"
provides:
  - "Append-only signal store: PRD §14.1 DDL verbatim (signal + source + metric_sample + baseline), partial unique index + 3 secondary indexes"
  - "Db port (exec/prepare/pragma/exportFile/importDb) with a node:sqlite impl for tests; transport-free, browser-port-compatible"
  - "Forward-only migrations with pre-migration VACUUM-INTO backup and clean importDb rollback (SIG-04)"
  - "Idempotent insert via ON CONFLICT ... WHERE upstream_id IS NOT NULL DO NOTHING (SIG-02)"
  - "Byte-identical drop+rebuild of metric_sample/baseline from signal, canonical digest (SIG-01) + rebuildDigest for the D-04 hash-match verdict"
  - "observedAt/ingestedAt split queries: signalsByObservedWindow (analytics) + signalsSinceIngested (diff ribbon) (SIG-03)"
  - "Per-class retention + incremental GC + 35d→hourly rollup preserving baseline fidelity (SIG-05)"
  - "Versioned full-envelope signal-history JSON export (D-11 replay-corpus capture format)"
affects: [02-04-store-host, 02-05-inspector, 03-forms, 04-salience-engine, 06-instrumentation-replay-corpus]

# Tech tracking
tech-stack:
  added: []  # @sqlite.org/sqlite-wasm declared in 02-01; tests use the Node 22 built-in node:sqlite (zero new dep)
  patterns:
    - "Db port abstraction: one synchronous SQLite surface both the browser persistent-VFS path and node:sqlite implement, so migration/insert/rebuild/retention code is identical across platforms"
    - "exportFile/importDb as a genuine bytes round-trip (VACUUM INTO image) — rollback restores real pre-migration bytes, not a soft snapshot"
    - "canonicalJson at the serialization boundary + computed_at-excluded digest = order-independent byte-identical rebuild"
    - "expires_at stamped at insert from ttlSeconds/class so GC is an index scan, not a per-row classify"

key-files:
  created:
    - "packages/store/src/db.ts — Db port + openNodeDb (node:sqlite, VACUUM-INTO backup/rollback)"
    - "packages/store/src/schema/v1.ts — V1_SQL (PRD §14.1 verbatim) + DERIVED_SQL (cache-only recreate)"
    - "packages/store/src/serialize.ts — Signal<->row, canonicalJson, money-integer enforcement, ISO<->epoch-ms"
    - "packages/store/src/migrations/run.ts — migrate() with backup + rollback + MigrationError"
    - "packages/store/src/repo/insert.ts — idempotent insert + expires_at stamp"
    - "packages/store/src/repo/query.ts — observedAt/ingestedAt split read paths"
    - "packages/store/src/repo/rebuild.ts — rebuildDerived + rebuildDigest"
    - "packages/store/src/repo/retention.ts — classFor, RETENTION_DAYS, runRetention, rollupHighCadence"
    - "packages/store/src/repo/export.ts — exportSignalHistory (D-11)"
  modified:
    - "packages/store/src/index.ts — public surface (openNodeDb deliberately NOT re-exported)"
    - "packages/store/tsconfig.json — types: [\"node\"] for the node:sqlite test-path impl"

key-decisions:
  - "node:sqlite (Node 22 built-in) is the test driver — zero new dependency, zero build-script surface, empty onlyBuiltDependencies allowlist preserved (RESEARCH Pitfall 2 / A3)"
  - "SIG-04 image comparison masks SQLite volatile header counters (file-change-counter 24-27, schema-cookie 40-43, version-valid-for 92-95) — a CREATE-then-ROLLBACK bumps the schema cookie even though the schema is identical, so a naive byte compare is wrong"
  - "Partial-index ON CONFLICT must repeat the WHERE upstream_id IS NOT NULL predicate — SQLite will not match a partial unique index from the column list alone"
  - "rebuild digest EXCLUDES baseline.computed_at (injected-clock wall-time) so the digest is about derived values, not when they were computed"
  - "high-cadence aging is a rollup (replace raw rows with a median hourly aggregate), NOT a delete — only text/low-cadence get a delete-on-expiry expires_at stamp"
  - "text kind stores content in value_text AND the full kind in value_json so `truncated` round-trips with full envelope fidelity (D-11)"

patterns-established:
  - "Transport-free store package: node:sqlite/node:fs allowed (not HTTP); no fetch/OPFS/Worker — the host owns transport (02-04). openNodeDb not re-exported keeps the public surface browser-safe"
  - "Derived tables are caches recovered by drop+rebuild, never patched (corruption recovery == rebuildDerived)"

requirements-completed: [SIG-01, SIG-02, SIG-03, SIG-04, SIG-05]

# Metrics
duration: 16min
completed: 2026-12-15
---

# Phase 2 Plan 02: Signal Store Summary

**Append-only SQLite signal store with VACUUM-INTO backup/rollback migrations, idempotent upsert, byte-identical derived-table rebuild, observedAt/ingestedAt time-honesty, and per-class retention with a 35-day→hourly rollup — all tested on Node 22's built-in `node:sqlite`.**

## Performance

- **Duration:** ~16 min
- **Started:** 2026-12-15T22:12:57Z
- **Completed:** 2026-12-15T22:29Z
- **Tasks:** 3
- **Files modified:** 20 (18 created, 2 modified)

## Accomplishments

- **The append-only `signal` table is the sole source of truth** — PRD §14.1 DDL reproduced verbatim (epoch-ms INTEGER timestamps, money as `value_minor`+`value_ccy` never REAL, the partial unique index + three secondary indexes), with `metric_sample`/`baseline` as rebuildable caches.
- **Migrations back up and roll back against real bytes (SIG-04)** — `exportFile()` takes a `VACUUM INTO` image before any schema change; a migration that throws reloads the exact pre-migration bytes via `importDb()`, leaving the store at the pre-migration `user_version` with no partial schema. Proven by a forced-failure test that masks only SQLite's volatile header counters.
- **Idempotent ingest (SIG-02)** — re-inserting the same `(source_id, stream_key, upstream_id)` adds zero rows; null-`upstream_id` signals always insert (excluded from the partial index).
- **Byte-identical rebuild (SIG-01)** — `rebuildDerived` drops+recomputes from `signal` via the real D-01 core math (`deriveMetricSamples`+`computeBaselines`); two rebuilds yield an equal digest, independent of insertion order and of `computed_at`. `rebuildDigest` powers the inspector's D-04 hash-match verdict.
- **Late-arrival correctness (SIG-03)** — a 48h-late signal produces a baseline identical to on-time arrival (analytics window on `observed_at`), while `signalsSinceIngested` surfaces it as newly arrived (`ingested_at`); a forecast row (confidence<1, future `observedAt`) lands in its own future segment, never contaminating the present.
- **Per-class retention + incremental GC + rollup (SIG-05)** — text 7d, low-cadence 400d, high-cadence 35d-raw-then-hourly-rollup; `runRetention` is `batchSize`-bounded and reports `{deleted, remaining}`; `rollupHighCadence` collapses raw rows to a median hourly aggregate preserving the baseline; no inline VACUUM.
- **D-11 replay-corpus capture format** — versioned, full-envelope `exportSignalHistory` documented as the Phase-6 runner's input contract.

## Task Commits

Each task was committed atomically:

1. **Task 1: Schema v1, Db port, migrations, idempotent insert, serialization** — `d3811ad` (feat)
2. **Task 2: Byte-identical rebuild, late-arrival queries, JSON export** — `eaf0a6c` (feat)
3. **Task 3: Retention/GC with 35d→hourly rollup, corruption recovery** — `2c8de92` (feat)

_TDD note: implementation and tests were committed together per task; all three waves kept the store vitest project and `tsc -b`/boundaries green before commit._

## Files Created/Modified

- `packages/store/src/db.ts` — `Db` port (exec/prepare/pragma/exportFile/importDb/close) + `openNodeDb` using `node:sqlite`; `exportFile` = `VACUUM INTO` → bytes, `importDb` = write temp file → reopen → swap handle
- `packages/store/src/schema/v1.ts` — `V1_SQL` (PRD §14.1 signal DDL verbatim + source/metric_sample/baseline) and `DERIVED_SQL` (cache-only recreate for rebuild/recovery)
- `packages/store/src/schema/index.ts` — schema re-exports
- `packages/store/src/serialize.ts` — `signalToRow`/`rowToSignal` via `canonicalJson`; money-integer enforcement; ISO↔epoch-ms; `SIGNAL_COLUMNS`/`rowToParams`
- `packages/store/src/migrations/list.ts` — `MIGRATIONS` (v1 runs `V1_SQL`)
- `packages/store/src/migrations/run.ts` — `migrate()` (backup → per-version BEGIN/COMMIT → rollback+importDb on throw) + `MigrationError`
- `packages/store/src/repo/insert.ts` — `insertSignals` (ON CONFLICT DO NOTHING, stamps `expires_at`)
- `packages/store/src/repo/query.ts` — `signalsByObservedWindow` (analytics) + `signalsSinceIngested` (diff ribbon)
- `packages/store/src/repo/rebuild.ts` — `rebuildDerived` + `rebuildDigest` (computed_at-excluded canonical digest)
- `packages/store/src/repo/retention.ts` — `classFor`, `RETENTION_DAYS`, `expiresAtFor`, `runRetention`, `rollupHighCadence`
- `packages/store/src/repo/export.ts` — `exportSignalHistory` (D-11 versioned capture format)
- `packages/store/src/index.ts` — public surface; `openNodeDb` intentionally not re-exported (keeps `node:sqlite` out of the browser bundle path)
- `packages/store/src/__tests__/{helpers,migration,idempotent,rebuild,late-arrival,retention,corruption}.test.ts` — the six TESTING.md store rows + helpers
- `packages/store/tsconfig.json` — `types: ["node"]` so the `node:sqlite` test-path impl type-checks in the main build

## Decisions Made

- **node:sqlite as the test driver** — avoids `better-sqlite3`'s native build script, preserving the empty `onlyBuiltDependencies` allowlist (RESEARCH Pitfall 2 / A3). Verified in this session: `VACUUM INTO` yields a complete image including `user_version`; `DatabaseSync` has no `.serialize()` in 22.22.1 (matching the planner's note); `node:sqlite` loads without the `--experimental-sqlite` flag (warning only).
- **SIG-04 byte-identity masks SQLite volatile header counters** — the file-change-counter (24-27), schema-cookie (40-43), and version-valid-for (92-95) bump on any write/reopen. A failed `CREATE…ROLLBACK` migration increments the schema cookie even though the logical schema is identical, so the rollback proof compares every data page + every other header byte, masking exactly those three fields.
- **Partial-index ON CONFLICT needs its predicate** — `ON CONFLICT(source_id, stream_key, upstream_id) WHERE upstream_id IS NOT NULL DO NOTHING`; SQLite rejects the plain column-list target against a partial unique index.
- **high-cadence ages by rollup, not deletion** — `expires_at` is stamped only for the delete-on-expiry classes (text, low-cadence); high-cadence 35d-aging is handled by `rollupHighCadence`, and `derived` is indefinite.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] `tsconfig.json` needed `types: ["node"]`**
- **Found during:** Task 1 (Db port)
- **Issue:** The main store build excluded only `*.test.ts` and had `types: []`, so `db.ts` (which legitimately imports `node:sqlite`/`node:fs`/`node:os`/`node:crypto` for the Node test-path impl the plan mandates) would not type-check.
- **Fix:** Set `types: ["node"]` on `packages/store/tsconfig.json`. `openNodeDb` is deliberately not re-exported from `index.ts`, so `node:sqlite` never reaches the browser bundle path — the package stays transport-free for consumers.
- **Files modified:** packages/store/tsconfig.json
- **Verification:** `tsc -b` exit 0; `pnpm boundaries` clean; no `fetch`/OPFS transport in source.
- **Committed in:** d3811ad (Task 1 commit)

**2. [Rule 1 - Bug] SIG-04 image comparison corrected for SQLite volatile headers**
- **Found during:** Task 1 (migration rollback test)
- **Issue:** A naive full-byte compare of pre- vs post-rollback `VACUUM INTO` images failed on a single byte — SQLite's schema-cookie (header 40-43) increments after a `CREATE…ROLLBACK`, even though the rollback restored the correct schema and data.
- **Fix:** Added a `sameImage` helper that masks the three volatile header counter fields and asserts every other byte is identical — the honest SIG-04 proof that the rollback reloaded the real pre-migration image.
- **Files modified:** packages/store/src/__tests__/migration.test.ts
- **Verification:** Rollback test green; `user_version` unchanged; no partial table; pre-migration row intact.
- **Committed in:** d3811ad (Task 1 commit)

**3. [Rule 1 - Bug] Removed an unused import flagged by biome (CI lint gate)**
- **Found during:** Task 3 (retention tests)
- **Issue:** `fixedClock` was imported but unused in `retention.test.ts`; `noUnusedImports` is an error-level lint rule and would fail the `pnpm lint` CI gate.
- **Fix:** Removed the unused import; also replaced a `noNonNullAssertion`-triggering `RETENTION_DAYS['high-cadence']!` with a named constant.
- **Files modified:** packages/store/src/__tests__/retention.test.ts, packages/store/src/repo/retention.ts
- **Verification:** `pnpm lint` exit 0 (0 errors); `tsc -b` exit 0.
- **Committed in:** 2c8de92 (Task 3 commit)

---

**Total deviations:** 3 auto-fixed (1 blocking, 2 bugs)
**Impact on plan:** All three were necessary to make the plan's own acceptance criteria pass (the Node test-path impl, the honest SIG-04 proof, and the lint gate). No scope creep.

## Issues Encountered

- **Pre-existing, out-of-scope:** `suppressions/unused` warnings on all five `vitest.config.ts` files (core, connectors, store, tokens, tools/boundaries). `biome.json` turns `noDefaultExport` **off** for `**/vitest.config.ts` via an override, making the `biome-ignore lint/style/noDefaultExport` suppression comments dead. These files were committed by plan 02-01 (`2187d94`), are unchanged by this plan, and the condition is project-wide. They are **warnings**, not errors — `pnpm lint` exits 0 — so they do not gate. Not fixed here (not this plan's files; a one-line cleanup belongs to the single-writer owner).

## User Setup Required

None - no external service configuration required. All four connectors in this phase are keyless; this plan ships no network code at all (transport lands in the host, 02-04).

## Next Phase Readiness

- **02-04 (store host):** can wrap the browser persistent-VFS onto the `Db` port (same `exportFile`/`importDb` `Uint8Array` contract) and own the Worker + fetch transport. The migration/insert/rebuild/retention code runs unchanged.
- **02-05 (inspector):** `rebuildDigest` (pre-drop) vs `rebuildDerived` (post-rebuild) gives the D-04 hash-match verdict; `signalsByObservedWindow`/`signalsSinceIngested` back the stream table and diff ribbon; `exportSignalHistory` backs the D-11 export button; `runRetention`/`rollupHighCadence` back the run-GC-now trigger.
- **03/04:** forms read `metric_sample`, the engine consumes `baseline`; both are now rebuildable byte-identically from `signal`.
- **No blockers.** All five SIG requirements complete; six TESTING.md store rows green (25 tests).

## Self-Check: PASSED

- All 18 source/test files + SUMMARY.md verified present on disk.
- All three task commits verified in git history: `d3811ad`, `eaf0a6c`, `2c8de92`.
- Full store vitest project green (6 files, 25 tests); `pnpm boundaries`, `tsc -b`, and `pnpm lint` all exit 0; core unregressed (90 tests).

---
*Phase: 02-signals-store-keyless-data*
*Completed: 2026-12-15*
