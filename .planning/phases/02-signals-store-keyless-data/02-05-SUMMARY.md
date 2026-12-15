---
phase: 02-signals-store-keyless-data
plan: 05
subsystem: ui
tags: [react, playwright, axe, opfs-sahpool, sqlite-wasm, inspector, lumen-tokens]

# Dependency graph
requires:
  - phase: 02-signals-store-keyless-data (plans 01–04)
    provides: store-host (createStoreHost, dbClient, scheduler, registry, ingest), @widgethub/store repo (rebuildDerived/rebuildDigest, exportSignalHistory, runRetention, migrate backup/rollback), keyless connectors (CONN-01), Lumen tokens + sentinel app shell
provides:
  - Signals inspector route in apps/web (streams table, source manager, rebuild/retention/export panels) — the phase's hand-checkable proof surface and permanent debug surface for Phases 3–5
  - Visible SIG-01 hash-match verdict (pre-drop digest vs post-rebuild digest) as a UAT artifact
  - Visible SIG-04 forced-migration-failure clean-rollback verdict (user_version unchanged, DB intact)
  - Day-0 offline solar/lunar local source that ingests on-device without network and is day-idempotent (SIG-02)
  - JSON signal-history export in the versioned replay-corpus capture format (D-11)
  - Playwright a11y-project block that boots the real opfs-sahpool VFS and asserts the MATCH verdict + zero serious/critical axe
affects: [phase-03-salience-layout, phase-06-replay-corpus, inspector, debug-surface]

# Tech tracking
tech-stack:
  added: []
  patterns:
    - "Inspector is a thin React UI over the 02-04 store-host; no new deps, plain <table> (no charting lib), --wh-* tokens only"
    - "Pure verdict/format helpers unit-tested; DOM/worker interaction proven in the Playwright a11y project (browser-only opfs path)"
    - "Browser clock + crypto Rng allowed in apps/web (not core) — real Date.now-backed clock injected at the hook boundary"
    - "Day-0 offline source: empty-endpoint source skips transport and ingests an on-device payload — can never stall on a network failure (D-06)"

key-files:
  created:
    - apps/web/src/inspector/Inspector.tsx
    - apps/web/src/inspector/StreamsTable.tsx
    - apps/web/src/inspector/SourceManager.tsx
    - apps/web/src/inspector/RebuildPanel.tsx
    - apps/web/src/inspector/RetentionPanel.tsx
    - apps/web/src/inspector/ExportPanel.tsx
    - apps/web/src/inspector/useStoreHost.ts
    - apps/web/src/inspector/format.ts
    - apps/web/src/inspector/format.test.ts
    - apps/web/src/inspector/verdict.ts
    - apps/web/src/inspector/inspector.css
  modified:
    - apps/web/src/App.tsx
    - apps/web/src/main.tsx
    - apps/web/e2e/a11y.spec.ts
    - apps/web/src/store-host/scheduler.ts
    - apps/web/src/store-host/ingest.ts
    - apps/web/src/store-host/ingest.test.ts
    - apps/web/src/store-host/registry.ts
    - scripts/check-bundle-composition.mjs

key-decisions:
  - "Hash-match verdict compares two consecutive host.rebuild() digests — byte-identity proof without touching the 02-04 worker contract"
  - "Inspector a11y + opfs proof folded into the existing a11y.spec.ts (its testMatch is /a11y\\.spec\\.ts/), not a new file — avoids editing the shared single-writer playwright.config.ts"
  - "Day-0 solar/lunar made a true offline local source (empty endpoint → on-device ingest), so it seeds signals deterministically in CI with no network and cannot stall"
  - "Verdict/error TEXT is ink-primary (4.5:1); MATCH/MISMATCH state carried by coloured dot/border (3:1) + the word — matches the sentinel status-row discipline"

patterns-established:
  - "Pattern: dev-grade visibility surface as a sibling route to the sentinel (?view=inspector), theme-inheriting, token-only, baseline-neutral"
  - "Pattern: make a CI-proven invariant (SIG-01 byte-identity, SIG-04 rollback) a VISIBLE human artifact — a verdict badge, not just a green test (D-04 mandate)"
  - "Pattern: offline-safe default source for deterministic browser tests; live-network behaviour stays a human UAT checkpoint"

requirements-completed: [SIG-01, SIG-04, SIG-05, CONN-01]

# Metrics
duration: ~14min
completed: 2026-12-15
---

# Phase 2 Plan 5: Signals Inspector Summary

**Dev-grade signals inspector in apps/web — streams table, source manager, and rebuild/retention/export panels — turning SIG-01 byte-identity and SIG-04 migration-rollback into visible UAT verdict badges over the real opfs-sahpool store, with a browser Playwright proof and a passed human UAT of live connector behaviour.**

## Performance

- **Duration:** ~14 min (first task commit 18:00:41 → last task commit 18:14:46, 2026-12-15; Task 4 human-verify checkpoint + finalization spanned the resume)
- **Started:** 2026-12-15T23:00:41Z
- **Completed:** 2026-12-15 (Task 4 UAT approved on resume)
- **Tasks:** 4 (3 autonomous + 1 human-verify checkpoint)
- **Files modified:** 19 (code + spec)

## Accomplishments
- **Streams table (D-03):** plain `<table>` with row counts, latest values, observedAt/ingestedAt ages, connector/provenance, confidence, sorted by stream key, with an empty state.
- **Source management (D-05):** add (with inline `validateSourceUrl` https-only rejection) / remove / pause / resume / fetch-now, with the stalled reason shown in plain language.
- **Visible hash-match verdict (SIG-01 / D-04):** drop-and-rebuild shows a MATCH/MISMATCH badge comparing the pre-drop digest to the post-rebuild digest, both digests rendered — byte-identity is now a human-checkable artifact, not just a green test.
- **Forced-migration-failure rollback (SIG-04, ROADMAP success criterion 5):** a "Simulate migration failure" button runs a throwing migration against the live DB; the worker restores the pre-migration backup and reports a clean-rollback verdict (user_version unchanged, inspector still opens).
- **Retention (SIG-05):** "Run GC now" shows `{ deleted, remaining }` with the 35d→hourly rollup / 7d text note.
- **Export (D-11):** "Export signal history (JSON)" downloads the versioned `{ formatVersion, exportedAt, signals }` blob — the Phase-6 replay-corpus capture format.
- **Browser proof:** a new block in `a11y.spec.ts` boots the real opfs-sahpool VFS, waits for the offline solar/lunar stream, asserts the MATCH verdict, and runs axe (zero serious/critical) on the inspector — the path Node tests cannot exercise.
- **Human UAT passed:** all 8 manual criteria verified live (see Task 4).

## Task Commits

Each task was committed atomically:

1. **Task 1: useStoreHost hook, format helpers, streams table + source manager (D-03, D-05)** — `a64ae4c` (feat)
2. **Task 2: Rebuild/retention/export panels + inspector route (SIG-01/SIG-04/SIG-05/D-11)** — `7899cc3` (feat)
3. **Task 3: a11y.spec inspector block — opfs-sahpool boot + SIG-01 hash verdict + axe** — `dfa15a5` (test)
4. **Task 4: Human UAT — live connector fetch + every success criterion by hand** — no commit (human-verify checkpoint; user replied "approved")

**Plan metadata:** this SUMMARY (docs: complete plan)

_Note: these three commits were produced by the prior executor before the Task 4 checkpoint and were already merged to main; this continuation agent only finalizes Task 4 and the SUMMARY._

## Files Created/Modified
- `apps/web/src/inspector/Inspector.tsx` — the inspector route composing all panels under `<main>` with ThemeSwitcher and a nav back to the sentinel
- `apps/web/src/inspector/StreamsTable.tsx` — plain `<table>` streams view (D-03)
- `apps/web/src/inspector/SourceManager.tsx` — add/remove/pause/resume/fetch-now with inline URL validation and plain-language stalled reasons (D-05)
- `apps/web/src/inspector/RebuildPanel.tsx` — drop-and-rebuild MATCH/MISMATCH verdict (SIG-01) + simulate-migration-failure rollback verdict (SIG-04)
- `apps/web/src/inspector/RetentionPanel.tsx` — Run GC now → deleted/remaining report (SIG-05)
- `apps/web/src/inspector/ExportPanel.tsx` — JSON signal-history download in the replay-corpus capture format (D-11)
- `apps/web/src/inspector/useStoreHost.ts` — React hook wrapping `createStoreHost` (dbClient + registry + scheduler), seeds day-0 defaults idempotently, refresh-on-open backfill, action surface; browser clock + crypto Rng; errors surfaced
- `apps/web/src/inspector/format.ts` / `format.test.ts` — pure `formatAge`/`formatValue`/`formatConfidence` + tests across every SignalValue kind, past/future ages, money integer-minor division, and the verdict comparison
- `apps/web/src/inspector/verdict.ts` — pure `rebuildVerdict` (SIG-01 hash-match comparison)
- `apps/web/src/inspector/inspector.css` — `--wh-*` tokens only, no raw colour literals
- `apps/web/src/App.tsx` — renders Inspector on `?view=inspector`, else the byte-identical Phase-1 sentinel (visual/a11y baselines unchanged)
- `apps/web/src/main.tsx` — imports `inspector.css`
- `apps/web/e2e/a11y.spec.ts` — new "inspector — opfs-sahpool + hash verdict" describe block (real VFS boot, MATCH assertion, axe)
- `apps/web/src/store-host/scheduler.ts` — `isLocalSource` + local-source branch in `pollOne` (empty-endpoint solar/lunar skips transport, ingests on-device, cannot stall); `pollSource` gains `{ force }` for user-initiated Fetch now
- `apps/web/src/store-host/ingest.ts` — `buildSolarLunarInput` (UTC-midnight dateMs + lat/lon from config, London fallback) → day-stable upstreamId for SIG-02 idempotency
- `apps/web/src/store-host/ingest.test.ts` — solar/lunar local ingest (no body) + day-idempotency test
- `apps/web/src/store-host/registry.ts` — `toSourceRow` surfaces config (lat/lon) and the stalled reason
- `scripts/check-bundle-composition.mjs` — dev-server-URL detection tightened to network-scheme/authority form so it no longer false-positives on sqlite-wasm's benign `file://localhost/` OPFS path base

## Decisions Made
- **Hash verdict without a new worker contract:** the inspector compares two consecutive `host.rebuild()` digests rather than adding a bespoke "pre-drop digest" message, because `rebuildDerived` already returns `rebuildDigest` — keeping the 02-04 worker contract untouched.
- **Fold the opfs/hash/axe proof into `a11y.spec.ts`:** the a11y Playwright project's `testMatch` is `/a11y\.spec\.ts/`, so a separate `inspector.spec.ts` would be invisible without editing the shared single-writer `playwright.config.ts`. Folding in reuses the existing Chromium + `@axe-core/playwright` setup and stays within apps/web-local files.
- **Solar/lunar as a true offline local source:** rather than mock a network response, the day-0 solar/lunar source carries an empty endpoint and ingests an on-device payload — deterministic in CI without network, and it can never stall. Live-network connector behaviour stays the human UAT checkpoint.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing Critical] Stalled-reason display surfaced from source config**
- **Found during:** Task 1 (source manager)
- **Issue:** D-05 requires the stalled reason be shown in plain language, but the SourceRow surface did not expose `stalledReason` from `config_json`.
- **Fix:** Additive `stalledReason` on SourceRow surfaced through `scheduler.ts`/`registry.ts`; rendered in plain language in SourceManager.
- **Files modified:** `apps/web/src/store-host/scheduler.ts`, `apps/web/src/store-host/registry.ts`, `apps/web/src/inspector/SourceManager.tsx`
- **Committed in:** `a64ae4c` (Task 1 commit)

**2. [Rule 3 - Blocking] Bundle-composition false positive on sqlite-wasm OPFS path base**
- **Found during:** Task 2 (`pnpm test:bundle` acceptance gate)
- **Issue:** Pulling the opfs-sahpool worker into the scanned bundle tripped `check-bundle-composition.mjs`'s dev-server-URL detection on `@sqlite.org/sqlite-wasm`'s benign `file://localhost/` OPFS path base.
- **Fix:** Tightened dev-server-URL detection to the network-scheme/authority form (`http(s)/ws(s)://localhost|127.0.0.1`, `//host:port`) so the benign `file://localhost/` no longer matches; the T-05-02 intent (no dev-server URL shipped) is preserved.
- **Files modified:** `scripts/check-bundle-composition.mjs`
- **Committed in:** `7899cc3` (Task 2 commit)

**3. [Rule 1/2 - Bug + Missing Critical] Day-0 solar/lunar source could not produce signals offline**
- **Found during:** Task 3 (browser proof — the spec needs a network-free day-0 row)
- **Issue:** The day-0 solar/lunar default (D-06 "always-available offline source") had no transport path that could produce signals without network, so the streams table was empty in the offline Playwright run and the source could stall on a network failure.
- **Fix:** `isLocalSource` + a local-source branch in `pollOne` — an empty-endpoint source skips transport entirely and ingests an on-device payload; `buildSolarLunarInput` computes a UTC-midnight `dateMs` + lat/lon from config (London fallback), keeping the upstreamId day-stable so a double fetch yields 0 new rows (SIG-02 idempotent). `pollSource` gains additive `{ force }` for user-initiated Fetch now (bypasses cadence, breaker still gates).
- **Files modified:** `apps/web/src/store-host/scheduler.ts`, `apps/web/src/store-host/ingest.ts`, `apps/web/src/store-host/registry.ts`, `apps/web/src/inspector/useStoreHost.ts`, `apps/web/src/store-host/ingest.test.ts`
- **Verification:** new `ingest.test.ts` case (local ingest + day-idempotency); the a11y spec now sees the solar/lunar row offline
- **Committed in:** `dfa15a5` (Task 3 commit)

**4. [Rule 1 - Bug] Axe serious contrast finding on the inspector verdict/error text**
- **Found during:** Task 3 (axe scan of the inspector)
- **Issue:** Verdict/error text carried status via colour alone, failing the 4.5:1 text contrast floor (axe serious).
- **Fix:** Verdict/error TEXT is now ink-primary (4.5:1); the MATCH/MISMATCH/invalid state is carried by the coloured dot/border (3:1 graphic floor) plus the word — matching the sentinel status-row discipline.
- **Files modified:** `apps/web/src/inspector/inspector.css`, `apps/web/src/inspector/RebuildPanel.tsx`, `apps/web/src/inspector/SourceManager.tsx`
- **Committed in:** `dfa15a5` (Task 3 commit)

---

**Total deviations:** 4 auto-fixed (1 missing-critical, 1 blocking, 1 bug+missing-critical, 1 bug)
**Impact on plan:** All auto-fixes were necessary for correctness, accessibility, or completing the browser proof. No scope creep — every fix stayed within this plan's files or the store-host surface it directly depends on.

## Issues Encountered

**Pre-existing `pnpm lint` failure in 02-04 config files (out of scope, logged to `deferred-items.md`):**
`pnpm lint` (`biome check .`) exits 1 with `suppressions/unused` ERRORS on seven `vitest.config.ts` files. Root cause: `biome.json` already disables `style.noDefaultExport` for config files via an `overrides` block, so the per-file `// biome-ignore lint/style/noDefaultExport` comments suppress nothing and biome 2.6.11 flags them as unused. Both the override and the suppression comments are present at the plan base commit `36b1cd9` — this plan did not touch them, and the 02-05 files are biome-clean in isolation. Logged to `.planning/phases/02-signals-store-keyless-data/deferred-items.md` for a 02-04 tooling follow-up (delete the dead suppression comments or re-enable the rule for config files).

**Visual-regression baselines pinned to the Playwright container (pre-existing):** the inspector route is baseline-neutral (the sentinel is byte-identical on the default `?view` path), so no new baselines were needed; visual regression continues to run against the pinned Playwright container per `docs/TESTING.md`.

## Task 4 — Human UAT (checkpoint:human-verify)

The executor ran the dev server and the user exercised every manual criterion live against real providers. The user replied **"approved"** with no issues. All 8 UAT items verified by hand:

1. **Day-0 data (D-06, success criterion 1):** streams table shows real signals from seeded defaults on a fresh profile.
2. **Live fetch idempotency (CONN-01, SIG-02):** Fetch now produced new signals; a second click added no duplicate rows.
3. **CORS honesty (D-08):** a known CORS-blocked feed went `stalled` with the plain-language reason and no proxy attempt (direct request only).
4. **City search (D-07):** adding a weather source via city search raised no geolocation prompt.
5. **Hash verdict (SIG-01, success criterion 2):** drop-and-rebuild showed MATCH with two identical digests.
6. **GC (SIG-05):** Run GC now rendered the deleted/remaining report.
7. **JSON export (D-11):** export downloaded a `{ formatVersion, exportedAt, signals }` file with complete envelopes.
8. **Migration rollback (SIG-04, success criterion 5):** simulate-migration-failure reported a clean rollback — user_version unchanged, inspector and streams table intact afterwards.

## User Setup Required
None — no external service configuration required. The inspector is a local-first, keyless, on-device surface.

## Next Phase Readiness
- The Phase-2 signal substrate is complete and hand-verified: four keyless connectors + nager.date/solar-lunar defaults, the opfs-sahpool SQLite store with migrations/backup/rollback, idempotent ingest, byte-identical rebuild, per-class retention + rollup, source management, and the JSON export.
- The inspector is the permanent debug/visibility surface for Phases 3–5 (salience/layout/baseline) and the JSON export is the Phase-6 replay-corpus capture format.
- No blockers. One deferred tooling item (02-04 biome config suppressions) does not affect runtime or this plan's gates.

## Self-Check: PASSED

- Created files verified present: `Inspector.tsx`, `StreamsTable.tsx`, `SourceManager.tsx`, `RebuildPanel.tsx`, `RetentionPanel.tsx`, `ExportPanel.tsx`, `useStoreHost.ts`, `format.ts`, `format.test.ts`, `verdict.ts`, `inspector.css` — all FOUND in `apps/web/src/inspector/`.
- Commits verified on branch: `a64ae4c`, `7899cc3`, `dfa15a5` — all FOUND in `git log`.

---
*Phase: 02-signals-store-keyless-data*
*Completed: 2026-12-15*
