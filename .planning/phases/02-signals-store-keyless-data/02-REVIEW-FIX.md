---
phase: 02-signals-store-keyless-data
fixed_at: 2026-12-16T04:47:46Z
review_path: .planning/phases/02-signals-store-keyless-data/02-REVIEW.md
iteration: 1
findings_in_scope: 12
fixed: 12
skipped: 0
status: all_fixed
---

# Phase 2: Code Review Fix Report

**Fixed at:** 2026-12-16T04:47:46Z
**Source review:** .planning/phases/02-signals-store-keyless-data/02-REVIEW.md
**Iteration:** 1

**Summary:**
- Findings in scope: 12 (1 Critical + 11 Warnings; the 11 Info findings are out of scope for `fix_scope: critical_warning`)
- Fixed: 12
- Skipped: 0

**Gates at completion:** `pnpm -s typecheck` clean, `pnpm -s test` 336/336 passing (36 files), `pnpm -s boundaries` clean (149 modules, no violations). `pnpm -s lint` still fails only on the pre-existing `suppressions/unused` errors in the seven `vitest.config.ts` files (documented in deferred-items.md; untouched — all fix-commit files are clean at `--diagnostic-level=warn`).

## Fixed Issues

### CR-01: ICS recurrence expansion CPU-unbounded for past-DTSTART RRULEs (T-02-13 DoS)

**Files modified:** `packages/connectors/src/ics/normalize.ts`, `packages/connectors/src/ics/normalize.test.ts`, `packages/connectors/src/ics/__fixtures__/iteration-bomb.json`
**Commit:** 77895ff
**Applied fix:** Added a total-iterator-step cap counting skipped pre-window occurrences (not just emitted ones), so a `FREQ=SECONDLY` rule with a 1970 DTSTART can no longer spin millions of `iterator.next()` calls on the main thread. Added an iteration-bomb fixture test asserting bounded normalization.

### WR-01: Stream-key contract mismatch — dead metrics and dead rollup

**Files modified:** `packages/core/src/signals/stream-keys.ts` (new single source of truth), `packages/core/src/metrics/derive.ts`, `packages/core/src/index.ts`, `packages/core/src/signals/index.ts`, `packages/core/src/metrics/index.ts`, all five connector manifests/normalizers, `packages/connectors/src/metric-wiring.test.ts` (new), `packages/store/src/repo/retention.ts`, store test fixtures
**Commit:** 32202fc
**Applied fix:** Stream keys are single-sourced (`STREAM_KEYS` / `HIGH_CADENCE_STREAM_KEYS` in core), consumed by connector manifests, `DEFAULT_METRIC_DEFS`, and the retention/rollup classifier — the keys connectors emit and the keys metrics/rollup read can no longer drift. Added an integration test running each real normalizer's `ok` fixture through `deriveMetricSamples(DEFAULT_METRIC_DEFS)` asserting non-empty samples per declared metric.

### WR-02: Open-Meteo first-write-wins makes the earliest forecast the permanent hourly record

**Files modified:** `packages/connectors/src/open-meteo/normalize.ts`, `packages/connectors/src/open-meteo/normalize.test.ts`, `packages/core/src/metrics/derive.ts`, `packages/core/src/metrics/derive.test.ts`
**Commit:** 0c03d16
**Applied fix:** The hourly upstream id now encodes the phase (forecast vs observation) and the location (lat/lon), so an observation can coexist with and supersede the forecast for the same hour, and two locations under one source cannot collide. `deriveMetricSamples` explicitly prefers the max-confidence signal per (stream, observedAt) slot, so baselines are built from the best available fact, not the stalest forecast.

### WR-03: `contentHash` space-join + 8-bit code-unit folding collides distinct signals

**Files modified:** `packages/core/src/signals/hash.ts`, `packages/core/src/signals/hash.test.ts`
**Commit:** a12d400
**Applied fix:** Field separation now uses an explicit NUL separator (matching the documented contract) and the hash mixes full code units instead of `& 0xff` folding, closing both the `['a b','c'] === ['a','b c']` boundary collision and the non-Latin-1 collision class. Tests assert boundary significance and non-ASCII discrimination. Done pre-corpus, so the hash break has no migration cost.

### WR-04: Rollup collapsed rows inside the 35-day window; delete+insert not transactional

**Files modified:** `packages/store/src/repo/retention.ts`, `packages/store/src/__tests__/retention.test.ts`
**Commit:** 38193c3
**Applied fix:** The rollup cutoff is aligned down to the hour and the `observed_at < alignedCutoff` predicate is repeated on the bucket scan, the median read, and the DELETE, so the straddling bucket is never collapsed and no row younger than 35 days is ever aggregated. Each bucket's delete+insert now runs in its own `BEGIN`/`COMMIT` with rollback on throw, and `rolledUp` counts actual DELETE changes. Test added for the straddling-bucket case.

### WR-05: Browser `importDb` left the open sqlite handle stale and discarded the pool's promise

**Files modified:** `packages/store/src/db.ts`, `packages/store/src/migrations/run.ts`, `apps/web/src/store-host/db-worker.ts`, `packages/store/src/__tests__/helpers.ts`, `packages/store/src/__tests__/migration.test.ts`, `packages/store/src/__tests__/idempotent.test.ts`, `packages/store/src/__tests__/corruption.test.ts`, `packages/store/src/__tests__/late-arrival.test.ts`, `packages/store/src/__tests__/rebuild.test.ts`, `packages/store/src/__tests__/retention.test.ts`
**Commit:** 8d57229
**Applied fix:** Completed the in-flight port-contract change: `Db.importDb` is now `Promise<void>` on both ports. The worker owns a mutable handle (mirroring `openNodeDb`) and its `importDb` closes the live `OpfsSAHPoolDatabase`, awaits `pool.importDb`, and reopens before resolving — no statement ever runs against a stale page cache or half-imported image. `migrate()` is async and AWAITS the rollback import before throwing `MigrationError`; the worker awaits `migrate` in boot and in `simulate-migration-failure`, and awaits `importDb` in `import-backup`. All callers/tests updated (`openStore` is async; rollback assertions use `rejects.toThrowError`).

### WR-06: Seed dedup by connector+endpoint resurrected removed/replaced defaults

**Files modified:** `apps/web/src/store-host/default-sources.ts`, `apps/web/src/store-host/registry.ts`, `apps/web/src/store-host/scheduler.ts`, `apps/web/src/store-host/scheduler.test.ts`, `apps/web/src/store-host/ingest.test.ts`, `apps/web/src/inspector/useStoreHost.ts`
**Commit:** e88fe0a
**Applied fix:** `seedDefaultSources` now dedupes on the documented stable `defaultKey` (always persisted into config — including the RSS default, which previously had none), with a connector+endpoint fallback for legacy/user rows. User removal survives re-seeding via a tombstone: `registry.removeSource` flips a default (config carries `defaultKey`) to `status: 'removed'` instead of deleting it; the scheduler skips `removed` rows (new `skipped-removed` outcome) and the inspector filters them from display. User-added sources still hard-delete (FK cascade). Tombstoned defaults' already-ingested signals age out through normal retention. Tests cover defaultKey persistence and non-resurrection even when the tombstoned row's endpoint changed.

### WR-07: Panel action errors were unhandled rejections; a crashed worker hung every pending request

**Files modified:** `apps/web/src/store-host/db-client.ts`, `apps/web/src/store-host/db-client.test.ts` (new), `apps/web/src/inspector/useStoreHost.ts`, `apps/web/src/inspector/RebuildPanel.tsx`, `apps/web/src/inspector/RetentionPanel.tsx`, `apps/web/src/inspector/ExportPanel.tsx`, `apps/web/src/inspector/SourceManager.tsx`
**Commit:** fb02404
**Applied fix:** `createDbClient` registers `onerror`/`onmessageerror` that reject every pending promise (and clear the map, so post-crash requests are independent). The hook exposes `reportError(message)`; every `void`-invoked panel handler (`onRebuild`, `onSimulate`, `onRunGc`, `onExport`, `onAdd`, `onFetchNow`) now catches and routes into the visible error state, and the hook's fire-and-forget `removeSource`/`pauseSource`/`resumeSource` catch internally. Five new db-client unit tests cover crash rejection, empty-message fallback, messageerror, and post-crash independence.

### WR-08: `geocodeCity` threw on a non-JSON 200 response

**Files modified:** `apps/web/src/store-host/ingest.ts`, `apps/web/src/store-host/ingest.test.ts`
**Commit:** d229429
**Applied fix:** `await response.json()` is wrapped in try/catch returning `[]`, honoring the documented "returns []" failure contract for captive-portal/proxy 200s. Test added with a `text/html` 200 body.

### WR-09: `assertSourceSql` was a substring check, not a guard

**Files modified:** `apps/web/src/store-host/source-sql-guard.ts` (new), `apps/web/src/store-host/source-sql-guard.test.ts` (new), `apps/web/src/store-host/db-worker.ts`
**Commit:** 4ab9253
**Applied fix:** Replaced `/\bsource\b/` with the review's allowlist option: semicolons are rejected outright (sqlite-wasm `exec` runs every statement in a string), and the statement must match one of the exact shapes the registry issues — `SELECT ... FROM source [WHERE|ORDER BY ...]` (anchored so comma-joins and `source_*` lookalikes fail), `INSERT INTO source (`, `UPDATE source SET`, `DELETE FROM source WHERE` (WHERE-less deletes refused). Extracted to its own module so it is unit-testable without loading sqlite-wasm; tests cover every real registry statement passing plus the review's attack strings failing. (The stronger typed-operations redesign was not needed to close the finding.) New files justified: the guard cannot be tested while inlined in the worker module.

### WR-10: Round-trip/export silently nulled `ttlSeconds`, contradicting the D-11 fidelity claim

**Files modified:** `packages/store/src/schema/v2.ts` (new), `packages/store/src/schema/index.ts`, `packages/store/src/migrations/list.ts`, `packages/store/src/serialize.ts`, `packages/store/src/__tests__/migration.test.ts`, `packages/store/src/__tests__/idempotent.test.ts`
**Commit:** d81aebc
**Applied fix:** Took the review's first option: a forward-only v2 migration adds `signal.ttl_seconds INTEGER`; `signalToRow` persists it and `rowToSignal` restores it (pre-v2 rows read back `null`, which is what v1 stored semantically). `expires_at` remains the derived GC stamp. The export's "every field survives a round-trip" claim is now true; a new test asserts full-object equality (`expect(rowToSignal(row)).toEqual(original)`) for a signal with an explicit provider TTL, and the migration test asserts the column exists at `user_version` 2. `formatVersion` stays 1 (additive change; the field previously always exported as `null`).

### WR-11: Holidays endpoint baked the seed-time year in forever (and read the ambient clock at module scope)

**Files modified:** `apps/web/src/store-host/default-sources.ts`, `apps/web/src/store-host/default-sources.test.ts` (new), `apps/web/src/store-host/scheduler.ts`, `apps/web/src/store-host/scheduler.test.ts`, `apps/web/src/store-host/index.ts`, `apps/web/src/store-host/ingest.test.ts`, `apps/web/src/inspector/useStoreHost.ts`
**Commit:** 9fc0b38
**Applied fix:** Took the review's first option (resolve at poll time): new `resolveSourceEndpoint(source, nowMs)` rebuilds the holidays URL from the persisted `country` config and the UTC year of the poll clock; the scheduler gained an optional injected `resolveEndpoint` hook (wired in `createStoreHost`), so the same persisted row fetches `/2027/GB` the moment the clock crosses into 2027 — no re-seed needed, and stale endpoints on existing profiles self-heal. The module-scope `new Date().getUTCFullYear()` is gone: `DEFAULT_SOURCES` became `defaultSourceSpecs(nowMs)` and `seedDefaultSources(registry, nowMs)` takes the caller's injected clock instant. Tests cover spec-year derivation, poll-time rollover across the year boundary, the missing-country fallback, other connectors passing through unchanged, and the scheduler fetching the resolved URL.

## Skipped Issues

None — all 12 in-scope findings were fixed.

## Notes

- **Commits by this fix pass (iteration 1):** 77895ff, 32202fc, 0c03d16, a12d400, 38193c3 (prior fixer session) + 8d57229, e88fe0a, fb02404, d229429, 4ab9253, d81aebc, 9fc0b38 (this session). One atomic commit per finding.
- **Behavioral notes for the verifier:**
  - `migrate()` and `Db.importDb` are now async (WR-05) — any future caller must await them; `openStore` in store test fixtures is async.
  - Removing a curated default now tombstones the `source` row (`status: 'removed'`) instead of deleting it (WR-06); its signals age out via retention rather than cascading.
  - Schema `user_version` is now 2 (WR-10); the SIG-04 simulate-failure affordance poisons at `versionBefore + 1` and is unaffected.
  - The Info findings (IN-01 … IN-11) remain open by scope ruling (`fix_scope: critical_warning`).

---

_Fixed: 2026-12-16T04:47:46Z_
_Fixer: Claude (gsd-code-fixer)_
_Iteration: 1_
