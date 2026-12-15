---
phase: 02-signals-store-keyless-data
plan: 03
subsystem: connectors
tags: [open-meteo, rss, atom, json-feed, ics, ical.js, fast-xml-parser, nager.date, solar-lunar, ephemeris, normalizer, certification]

# Dependency graph
requires:
  - phase: 02-01
    provides: "@widgethub/core Signal envelope + SignalValue, contentHash/canonicalJson, sunTimes/moonPhase ephemeris, createUlidFactory; @widgethub/connectors package skeleton with fast-xml-parser 5.12.1 + ical.js 2.2.1 deps"
provides:
  - "NormalizeCtx + ConnectorManifest + Normalizer<P> contract (the structural payload -> Signal[] purity boundary)"
  - "certifyConnector + CERTIFICATION_ITEMS — the 16-item DATA_SOURCES.md checklist encoded as an assertable artifact (CONN-02)"
  - "Five keyless normalizers: open-meteo, solar-lunar, rss (RSS 2.0/Atom/JSON-Feed), holidays (nager.date, D-13), ics (ical.js bounded RRULE)"
  - "Six-fixture failure matrix (ok/empty/malformed/rate-limited/late-arrival/skewed-clock) per connector"
  - "buildSignal/signal-builder shared envelope assembler + harness.test-util deterministic NormalizeCtx"
  - "docs/DATA_SOURCES.md Phase 2 certification subsection + nager.date Tier A row"
affects: [02-04-host-transport, 03-salience-engine, 05-widgets, 06-instrumentation-replay-corpus]

# Tech tracking
tech-stack:
  added: [fast-xml-parser@5.12.1, ical.js@2.2.1]
  patterns:
    - "Connector = pure payload -> Signal[]; transport lives in the host (02-04). Purity is structural (the Normalizer<P> signature), not depcruise-caught for the fetch global."
    - "Six-fixture golden-and-failure matrix per connector, forEach-ed in the test; a shared .test-util.ts harness builds a deterministic NormalizeCtx and reads fixtures from disk as the bytes the host fetched."
    - "Manifest-as-certification: each connector declares a ConnectorManifest asserted by certifyConnector; the test asserts .failed is empty."
    - "DoS mitigations live IN the normalizer: processEntities:false (RSS entity expansion) + item cap; 90-day forward window + hard occurrence cap (ICS RRULE)."

key-files:
  created:
    - packages/connectors/src/types.ts
    - packages/connectors/src/certification.ts
    - packages/connectors/src/signal-builder.ts
    - packages/connectors/src/harness.test-util.ts
    - packages/connectors/src/open-meteo/{normalize,manifest,index}.ts
    - packages/connectors/src/solar-lunar/{normalize,manifest,index}.ts
    - packages/connectors/src/rss/{normalize,manifest,index}.ts
    - packages/connectors/src/holidays/{normalize,manifest,index}.ts
    - packages/connectors/src/ics/{normalize,manifest,index}.ts
    - "30 __fixtures__/*.json (5 connectors x 6 fixtures)"
  modified:
    - packages/connectors/src/index.ts
    - packages/connectors/tsconfig.json
    - packages/connectors/tsconfig.test.json
    - docs/DATA_SOURCES.md

key-decisions:
  - "Open-Meteo timestamps parsed against the payload's declared utc_offset_seconds, never the machine's local timezone — determinism + correct forecast/observation classification (auto-fix)."
  - "Shared test harness lives in a .test-util.ts file (excluded from build, not matched by vitest's *.test.ts include) rather than a bare .ts that would ship into the build with a node:fs import."
  - "RSS/ICS fixtures wrap the raw feed/calendar string in a { body } JSON envelope so the six-fixture convention stays uniform while the normalizer still parses the host-fetched bytes."

patterns-established:
  - "Pattern 1: payload -> Signal[] structural purity — every normalizer takes already-fetched bytes/objects; no fetch/socket/fs anywhere in packages/connectors/src."
  - "Pattern 2: observedAt honesty — forecast validity / event start / publish / holiday date; forecasts carry confidence<1 + future observedAt so they never look like measurements."
  - "Pattern 3: idempotent upsert key — stable guid/UID when present, deterministic core contentHash fallback otherwise."

requirements-completed: [CONN-01, CONN-02]

# Metrics
duration: 16min
completed: 2026-12-15
---

# Phase 2 Plan 03: Keyless Connectors Summary

**Five pure keyless normalizers (Open-Meteo, solar/lunar, RSS/Atom/JSON-Feed, nager.date holidays, ICS via ical.js) plus a 16-item certification harness — each shipping a six-fixture failure matrix, forecast/observedAt honesty, idempotency keys, and in-normalizer DoS caps.**

## Performance

- **Duration:** 16 min
- **Started:** 2026-12-15T22:12:44Z
- **Completed:** 2026-12-15T22:28:39Z
- **Tasks:** 3
- **Files modified:** 59 (vs base: 48 created source/fixture files + 4 modified + doc)

## Accomplishments
- Connector contract (`NormalizeCtx`, `ConnectorManifest`, `Normalizer<P>`) that makes `payload → Signal[]` the hard, structural purity boundary — no transport anywhere in `packages/connectors/src`.
- `certifyConnector` encodes the DATA_SOURCES.md certification checklist (16 items) as an assertable artifact; every connector self-certifies in its own test.
- Five normalizers, each passing all six fixtures (ok / empty / malformed / rate-limited / late-arrival / skewed-clock): Open-Meteo (forecast honesty, no-ETag budget cadence), solar/lunar (zero-network day-0 source over core ephemeris), RSS/Atom/JSON-Feed (entity expansion disabled), nager.date holidays (D-13 day-0 default), ICS (ical.js, bounded 90-day RRULE expansion).
- `docs/DATA_SOURCES.md` records all five connectors' license/attribution/rate-budget/retention/conditional-request/upstream-id facts, plus the new nager.date Tier A row.
- 84 tests green; `pnpm boundaries`, `pnpm typecheck`, `pnpm exec vitest run --project connectors` all pass.

## Task Commits

Each task was committed atomically:

1. **Task 1: Contract, certification harness, Open-Meteo + solar/lunar** - `4c7acc6` (feat)
2. **Task 2: RSS/Atom (fast-xml-parser) + nager.date holidays** - `b5757b7` (feat)
3. **Task 3: ICS (ical.js, bounded RRULE) + DATA_SOURCES certification** - `0a6eff2` (feat)

## Files Created/Modified
- `packages/connectors/src/types.ts` — NormalizeCtx + ConnectorManifest + Normalizer<P> contract.
- `packages/connectors/src/certification.ts` — CERTIFICATION_ITEMS (16) + certifyConnector manifest validator.
- `packages/connectors/src/signal-builder.ts` — shared pure Signal-envelope assembler + ISO/number helpers.
- `packages/connectors/src/harness.test-util.ts` — deterministic NormalizeCtx + fixture loader + the six fixture names.
- `packages/connectors/src/{open-meteo,solar-lunar,rss,holidays,ics}/` — normalizer + manifest + index + six `__fixtures__/*.json` + test each.
- `packages/connectors/src/index.ts` — re-exports the contract, certification, and all five connectors.
- `packages/connectors/tsconfig.json` / `tsconfig.test.json` — exclude/include the `.test-util.ts` helper from build/tests.
- `docs/DATA_SOURCES.md` — Phase 2 connector certification subsection + nager.date (D-13) Tier A row.

## Decisions Made
- **Open-Meteo offset-aware time parsing:** Open-Meteo returns bare `YYYY-MM-DDTHH:mm` strings (no offset) in the requested timezone; `Date.parse` would interpret these as machine-local time, breaking determinism and the forecast-vs-observation split. The normalizer interprets wall-clock fields against the payload's `utc_offset_seconds`.
- **Test harness as `.test-util.ts`:** a plain `.ts` helper that imports `node:fs` would be included in the production build; a `.test.ts` helper would be run as an (empty) vitest suite. The `.test-util.ts` suffix sits in neither — built-excluded, vitest-unmatched, test-only.
- **`{ body }` fixture envelope for RSS/ICS:** keeps the uniform six-`.json`-fixture convention while the normalizer still consumes the raw feed/calendar string the host fetched (and recognizes an `{ error: true }` rate-limited body).

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Open-Meteo timestamp timezone handling**
- **Found during:** Task 1 (Open-Meteo normalizer)
- **Issue:** Open-Meteo emits offset-less `YYYY-MM-DDTHH:mm` datetimes; `Date.parse` treats these as LOCAL time per ECMAScript. On a UTC-5 runner every "past" hourly row shifted +5h and was mis-classified as a forecast — and the connector would produce different `observedAt` on different machines (violating the determinism constraint). The initial test failure surfaced it.
- **Fix:** Added `parseOpenMeteoMs` which, for offset-less strings, interprets the wall-clock fields against the payload's declared `utc_offset_seconds`; strings already carrying `Z`/an offset are parsed as-is.
- **Files modified:** packages/connectors/src/open-meteo/normalize.ts
- **Verification:** The forecast-honesty tests (past rows = observations confidence 1 with past observedAt; future rows = forecasts confidence<1 with future observedAt) pass; deterministic across timezones.
- **Committed in:** 4c7acc6 (Task 1 commit)

---

**Total deviations:** 1 auto-fixed (1 bug).
**Impact on plan:** The fix is essential for correctness and the project's determinism constraint ("no Date.now() ambient reads; byte-identical on replay"). No scope creep — it stayed within Task 1's Open-Meteo normalizer.

## Issues Encountered
- **Dependency dists not materialized in the fresh worktree.** `@widgethub/core` and `@widgethub/tokens` resolve via `dist/index.js` (their `exports` map), which `pnpm install` does not build. Connector tests and `pnpm boundaries` both failed with "Failed to resolve entry for package @widgethub/core" / a spurious `ThemeSwitcher.tsx → @widgethub/tokens` boundary error until the dependency dists were built (`tsc -b`). This is the standard CI ordering (`turbo run build` precedes test/boundaries) — resolved by building `core` + `tokens`. The `ThemeSwitcher` warning was a pre-existing, out-of-scope artifact of the missing dist (file is from Phase 1, untouched here), not a real boundary break.

## User Setup Required
None - all five connectors are keyless; no external service configuration required.

## Next Phase Readiness
- **Ready for 02-04 (host transport):** the host injects `NormalizeCtx` (ULID factory from `createUlidFactory(clock, rng)`, `nowMs`, `fallbackObservedAtMs`, `contentHash`) and supplies conditional requests + backoff + SSRF scheme allowlist + response size/timeout caps. Each connector's `ConnectorManifest` declares cadence, rate budget, and conditional-request posture for the scheduler. Open-Meteo is no-ETag (budget cadence); RSS/ICS/holidays support conditional requests.
- **Ready for Phase 3/5:** real provider signal shapes (scalar/enum/interval/duration/bool/text/ref) across all five SignalValue-emitting connectors give the engine and widgets real data variety (D-02).
- **D-13 honored:** nager.date is the day-0 holiday default (empty-endpoint ICS serves user-supplied URLs only).
- **Concern (perishable):** the CORS-verified default endpoints (Open-Meteo ×3, NASA RSS, nager.date) were verified 2026-12-15 and must be re-measured before release; recorded in DATA_SOURCES.md.

---
*Phase: 02-signals-store-keyless-data*
*Completed: 2026-12-15*

## Self-Check: PASSED

- All 9 key source files + docs/DATA_SOURCES.md + this SUMMARY verified on disk.
- 30 fixtures present (5 connectors × 6 fixtures).
- All 3 task commits (4c7acc6, b5757b7, 0a6eff2) verified in git log.
- `pnpm exec vitest run --project connectors` → 84 passed; `pnpm boundaries` → clean; `pnpm typecheck` → clean.
