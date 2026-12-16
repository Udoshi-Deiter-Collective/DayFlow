---
phase: 04-salience-engine
plan: 03
subsystem: tuning
tags: [tuning, salience, codec, sqlite, migration, fast-check, tdd]

# Dependency graph
requires:
  - phase: 04-salience-engine (04-01, Wave 1)
    provides: SalienceProfile + V1_GLOBAL_WEIGHTS (the base the resolver offsets)
  - phase: 02-signals-store-keyless-data
    provides: canonicalJson, createUlidFactory, the Db port + migration runner (backup/rollback), serialize idiom
provides:
  - "packages/core/src/tuning/ contract: TuningProfile + bounded ±0.08 SalienceWeightOffsets + 12-member LockableKnobKey + recipe/trigger/ledger types + BUILT_IN_PRESETS"
  - "resolveSalienceWeights(base, tuning) → ResolvedWeights { profile, quietudeHalfLifeHours, displayFloor, dwellTicks, moveBudgetPerHour } — the sole ±0.08 clamp authority"
  - "Three D-06 L1 slider compilers (Surprises↔Deadlines, Breaking↔Evergreen, Quiet↔Complete)"
  - "Immutable append-only TuningLedger: diffProfiles, makeLedgerEntry (injected ULID), applyRollback (1-click, immutable)"
  - "WH-TUNE-v1 codec: encodeTuningCode (allowlist + PII strip) / decodeTuningCode (length-capped, clamping, never-throws)"
  - "Store migration v3: six additive tuning tables + typed parameterized repo (profile/ledger/muted_topic)"
affects: [04-04, 04-05, 05-board-ui-control-surface]

# Tech tracking
tech-stack:
  added: []
  patterns:
    - "Hard ±0.08 clamp as the single resolver authority (filter-bubble safety, T-04-09)"
    - "Shareable codec = prefix + canonicalJson (no banned base64 globals); allowlist encode + defensive hand-rolled-guard decode returning a typed DecodeResult (never throws)"
    - "Append-only ledger: rollback mints a NEW entry with revertedByEntryId, never mutates"
    - "ISO-8601 TEXT timestamps for tuning rows (signal store stays epoch-ms INTEGER); JSON-as-TEXT columns via JSON.stringify of the typed core objects"

key-files:
  created:
    - packages/core/src/tuning/types.ts
    - packages/core/src/tuning/resolve.ts
    - packages/core/src/tuning/sliders.ts
    - packages/core/src/tuning/ledger.ts
    - packages/core/src/tuning/codec.ts
    - packages/core/src/tuning/index.ts
    - packages/store/src/schema/v3.ts
    - packages/store/src/repo/tuning.ts
  modified:
    - packages/core/src/index.ts
    - packages/store/src/schema/index.ts
    - packages/store/src/migrations/list.ts
    - packages/store/src/index.ts
    - packages/store/src/__tests__/migration.test.ts

key-decisions:
  - "WH-TUNE-v1 payload = WH-TUNE-v1: + canonicalJson(allowlisted) — base64 rejected because btoa/atob are DOM/Node globals banned in core (ADR-0001); requirement is PII-strip + determinism, not opacity"
  - "clampOffset normalizes negative zero (+ 0) so offsets stay canonical for ledger-diff equality and byte-stable JSON"
  - "Forced-failure migration test uses version 4 (not 3) because real v3 now exists — proves rollback of a NEW migration on top of the live v3 tuning tables"
  - "TuningLedgerEntry.createdAt is a caller-supplied ISO string (injected Clock), never read from the ambient clock inside core (ENG-06)"

patterns-established:
  - "Pattern: untrusted-string → core decoder returns { ok:false, reason } typed result, validated with hand-rolled isRecord/isFiniteNumber guards (signals/guards.ts idiom), clamp-on-decode, length cap, unknown-field reject"
  - "Pattern: tuning store rows carry ISO-8601 TEXT timestamps end-to-end (no lossy epoch conversion) and JSON sub-objects as TEXT"

requirements-completed: [TUNE-01]

# Metrics
duration: 17min
completed: 2026-12-16
---

# Phase 4 Plan 03: User-Tuning Contract & Store Migration v3 Summary

**The `packages/core/src/tuning/` contract — bounded ±0.08 salience offsets, three D-06 L1 sliders, an immutable append-only ledger with 1-click rollback, the PII-stripped WH-TUNE-v1 codec — plus the six-table additive SQLite migration v3 with a proven byte-identical rollback.**

## Performance

- **Duration:** ~17 min
- **Started:** 2026-12-16T18:14:00Z (approx, first context read)
- **Completed:** 2026-12-16T18:31:48Z
- **Tasks:** 3 (2 TDD, 1 standard)
- **Files modified:** 19 (13 created, 6 modified)

## Accomplishments

- **The ±0.08 clamp is the single safety authority.** `resolveSalienceWeights` applies `base.wX + clampOffset(offset.wX)` for all seven terms; a property test with fast-check `±5.0` inputs proves no resolved offset can ever escape the band (T-04-09 filter-bubble safety). `clampOffset` also canonicalizes negative zero so offsets stay stable for diffs and JSON.
- **Three plain-language L1 sliders compile to exact D-06 bounded offsets:** Surprises↔Deadlines (`ΔwD=-0.06s, ΔwH=+0.06s`), Breaking↔Evergreen (`ΔwN=+0.04·(72-h)/48`, half-life injection), Quiet↔Complete (`ΔwQ=-0.06q`, display floor `0.16-0.04q` ∈ [0.12,0.22]).
- **WH-TUNE-v1 codec strips all PII under fuzzing.** The encoder allowlist emits only activePreset/salienceOffsets(clamped)/intake-minus-gatedSourceIds/attention-minus-privacyCurtain/chronotype; a property test fuzzes populated `gatedSourceIds` + `privacyCurtainActive:true` and asserts none of those strings appear in the output. The decoder caps length (4096), rejects unknown top-level fields, clamps every numeric on decode, and returns a typed `{ok:false}` on any malformed input — never throws (fuzz-proven).
- **Immutable, append-only ledger.** `diffProfiles` produces deterministic path-ordered diffs; `applyRollback` inverts an entry's diffs onto a NEW profile; a revert is recorded as a fresh entry carrying `revertedByEntryId`, never a mutation.
- **Migration v3 adds six additive tuning tables** (tuning_profile, tuning_ledger append-only, tuning_proposal, muted_topic, action_recipe, attention_session) with a forced-failure test proving byte-identical rollback via `sameImage()` (SIG-04). The typed repo reads/writes via parameterized statements only (no `${}` SQL interpolation).

## Task Commits

Each task committed atomically (`--no-verify` per parallel-executor protocol):

1. **Task 1: tuning types, ±0.08 resolver, L1 sliders** — `534cb40` (test RED) → `6d529ab` (feat GREEN)
2. **Task 2: TuningLedger diff/rollback + WH-TUNE-v1 codec** — `0093299` (test RED) → `d883ae0` (feat GREEN)
3. **Task 3: store migration v3 + typed repo + rollback test** — `06090fa` (feat)

_TDD tasks produced test→feat commit pairs; no separate refactor commit was needed._

## Files Created/Modified

- `packages/core/src/tuning/types.ts` — TuningProfile, SalienceWeightOffsets, 12-member LockableKnobKey, recipe/trigger/ledger types (verbatim §4.1/4.2/4.3), BUILT_IN_PRESETS (5)
- `packages/core/src/tuning/resolve.ts` — clampOffset (±0.08) + resolveSalienceWeights → ResolvedWeights
- `packages/core/src/tuning/sliders.ts` — the three D-06 L1 slider compilers
- `packages/core/src/tuning/ledger.ts` — diffProfiles, makeLedgerEntry, applyRollback
- `packages/core/src/tuning/codec.ts` — encodeTuningCode / decodeTuningCode (WH-TUNE-v1)
- `packages/core/src/tuning/index.ts` — tuning barrel
- `packages/core/src/index.ts` — appended tuning barrel in Biome module-path order
- `packages/store/src/schema/v3.ts` — V3_SQL, six additive tables + indexes
- `packages/store/src/schema/index.ts` — export V3_SQL
- `packages/store/src/migrations/list.ts` — append { version: 3 }
- `packages/store/src/repo/tuning.ts` — typed parameterized profile/ledger/muted-topic repo
- `packages/store/src/repo/tuning.test.ts` — round-trip + append-only + expiry tests
- `packages/store/src/__tests__/migration.test.ts` — v3 forward + v4 forced-failure rollback
- `packages/store/src/index.ts` — export the repo/tuning surface

## Interface Handoff (for 04-04 / 04-05)

- **ResolvedWeights shape** (consume in 04-04 damping / 04-05): `{ profile: SalienceProfile; quietudeHalfLifeHours: number; displayFloor: number; dwellTicks: number; moveBudgetPerHour: number }`. 04-04 reads `dwellTicks`/`moveBudgetPerHour` (sensory `still`/`essentialOnlyActive` → dwell 10, still → budget 1; else dwell 2, budget 3); 04-05 reads `profile` + `quietudeHalfLifeHours`. This plan only COMPUTES these flags — it does not implement damping.
- **Codec payload format:** `WH-TUNE-v1:` prefix + `canonicalJson(allowlistedPayload)` (not base64).
- **v3 column names** (04-05 persists calibrator proposals / recipes here): `tuning_proposal(id, created_at, kind, target_knob, payload, evidence, status)`, `action_recipe(id, name, enabled, definition)`, `muted_topic(topic, scope, created_at, expires_at)` PK `(topic, scope)`. `tuning_ledger` is append-only with `reverted_by_entry_id`.

## Decisions Made

See frontmatter `key-decisions`. Headline: the codec deliberately avoids base64 (banned DOM/Node globals in core) in favor of prefix + canonicalJson; the forced-failure migration test moved to `version: 4` because real v3 now exists.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Negative-zero offset normalization in clampOffset**
- **Found during:** Task 1 (GREEN — two slider neutrality tests failed on `-0` vs `+0`)
- **Issue:** `-0.06 * 0 === -0` in IEEE 754; `clampOffset(-0)` returned `-0`, which `Object.is`-based equality (`toBe(0)`) rejects. A `-0` offset is a latent defect class for the ledger diff (`before !== after` false-positives) and byte-stable JSON.
- **Fix:** Added a trailing `+ 0` in `clampOffset` to canonicalize `-0 → +0`.
- **Files modified:** packages/core/src/tuning/resolve.ts
- **Verification:** Both slider neutrality tests pass; property tests still hold.
- **Committed in:** 6d529ab (Task 1 GREEN)

**2. [Rule 1 - Bug] Decoder could not build onto a readonly Partial<TuningProfile>**
- **Found during:** Task 2 (`tsc -b` after GREEN — TS2540 "Cannot assign to read-only property" ×5)
- **Issue:** `Partial<TuningProfile>` inherits `readonly`, so incremental property assignment in `decodeTuningCode` failed the strict build (vitest/esbuild had masked it by stripping types).
- **Fix:** Assemble into a mutable staging object, then return it as `{ profile: staged }`; fields are present-or-absent (exactOptionalPropertyTypes-safe).
- **Files modified:** packages/core/src/tuning/codec.ts
- **Verification:** `tsc -b --force` exits 0; all 144 core tests pass.
- **Committed in:** d883ae0 (Task 2 GREEN)

**3. [Rule 3 - Blocking] Forced-failure migration test collided with the new real v3**
- **Found during:** Task 3 (the shipped `migration.test.ts` injected a `version: 3` throwing migration — now a duplicate of the real v3 being added)
- **Issue:** `[...MIGRATIONS, ...failing]` would carry two `version: 3` entries, breaking the rollback assertion.
- **Fix:** Moved the forced-failure injection to `version: 4` (rollback target now v3), and asserted the v3 tuning tables survive the rollback — a STRONGER SIG-04 proof than the original.
- **Files modified:** packages/store/src/__tests__/migration.test.ts
- **Verification:** Store suite + `tsc -b` pass; byte-identical rollback via `sameImage()` holds.
- **Committed in:** 06090fa (Task 3)

---

**Total deviations:** 3 auto-fixed (2 bug, 1 blocking). **Impact:** All necessary for correctness/strict-build/determinism. No scope creep; the v4 test change strengthens the SIG-04 proof.

## Issues Encountered

- **Worktree branch base was wrong on entry.** The worktree branch was created from `286aa575` (an older GitHub-init merge), not the intended `15c5ed22` (04-01 tip, which is a *descendant* of 286aa575). The initial `git reset --soft` left the index carrying 286aa575's tree (a large spurious staged diff). Corrected with `git reset --hard 15c5ed22`, which restored a clean, correct base where v2 + the 04-01 interfaces all exist. No work was lost (no files created yet at that point).
- **Worktree had no `node_modules`.** Ran `pnpm install --frozen-lockfile` in the worktree (pnpm's content-addressable store makes this fast and isolated); vitest/tsc/fast-check then resolved cleanly.
- **Pre-existing repo lint/typecheck noise (OUT OF SCOPE, logged in `deferred-items.md`):** 2 Biome `format` errors in `packages/connectors` test files and ~15 `apps/web` typecheck errors (`@widgethub/forms` resolution + `implicitly any` + `fast-xml-parser`). None are files 04-03 touched; `@widgethub/core` and `@widgethub/store` each typecheck clean in isolation and all their tests pass.

## Known Stubs

None — every delivered module is fully wired and tested. The `tuning_proposal`/`action_recipe` tables are intentionally write-ready surfaces for 04-05's calibrator (their repo read paths land with their consumer), documented in the Interface Handoff above; this is planned sequencing, not a stub blocking TUNE-01.

## Deferred Issues

None from 04-03's own work (no task hit the 3-fix limit). Out-of-scope pre-existing repo lint/typecheck items are recorded in `.planning/phases/04-salience-engine/deferred-items.md`.

## Next Phase Readiness

- **TUNE-01 complete.** 04-04 (Stage-4 damping) can consume `ResolvedWeights.dwellTicks`/`moveBudgetPerHour`; 04-05 (calibrator) can consume `resolveSalienceWeights` and persist proposals/recipes into the v3 `tuning_proposal`/`action_recipe` tables.
- **Parallel-wave note:** 04-02 (`packages/core/src/salience/` scorer) ran concurrently; file sets were disjoint (this plan only touched `tuning/` + `store/`). The shared `packages/core/src/index.ts` barrel append was additive at the end of the file.

## Self-Check: PASSED

- All 8 created source files present on disk (tuning/{types,resolve,sliders,ledger,codec,index}.ts, store/schema/v3.ts, store/repo/tuning.ts).
- All 5 task commits present: 534cb40, 6d529ab, 0093299, d883ae0, 06090fa.
- Core suite 144/144 green; store suite green (incl. 9 new tuning repo tests + updated v3 migration tests); core-purity OK (zero runtime deps); `@widgethub/core` and `@widgethub/store` tsc -b --force both exit 0.

---
*Phase: 04-salience-engine*
*Completed: 2026-12-16*
