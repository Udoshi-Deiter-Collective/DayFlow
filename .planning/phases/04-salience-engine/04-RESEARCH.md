# Phase 4: Salience Engine - Research

**Researched:** 2026-12-16
**Domain:** Pure-TS deterministic scoring/layout/tuning engine + SQLite store migration v3, inside an existing zero-dep monorepo
**Confidence:** HIGH

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions

**Core salience & damping (consumed from `docs/ENGINE.md` & PRD §7):**
- **D-01: Pure functional pipeline in `packages/core`.** Modules `salience/`, `layout/`, `rules/`, and `tuning/` have zero runtime dependencies, zero DOM/Node/I/O, and receive `Clock`/`Rng` explicitly. Existing GritQL rule `tools/grit/no-ambient-clock.grit` covers all of `packages/core/**`.
- **D-02: Global v1 weights are configuration (`SalienceProfile`), not magic constants.** Global defaults: `wD=0.30, wH=0.26, wA=0.14, wV=0.10, wF=0.12, wN=0.08, wQ=0.18`. Every effective weight is `base + clamp(offset, -0.08, +0.08)`.
- **D-03: Anti-filter-bubble floor is a hard invariant.** When `|z| > 2.5` OR `alertTier ∈ {'T0', 'T1'}`, `Affinity` negative contribution is floored at `0`. Enforced by both unit and `fast-check` property tests.
- **D-04: Never skip damping on tick overrun.** If tick duration exceeds 16 ms budget, the scheduler increases the tick interval rather than bypassing hysteresis/dwell/move budgets.

**User tuning & Loop 1 background adaptation (from `docs/antigravity/USER-TUNING-AND-AI-ADAPTATION-PLAN.md`):**
- **D-05: Behavior & engine tuning only — zero antigravity visual leakage.** All visual chrome from `docs/antigravity/` (accent dots, OLED/slate surfaces, neon glows, blur overlays, looping motion, fake SNR, random ticker) is excluded. WidgetHub applies root `DESIGN.md` to all surfaces (ADR-0013).
- **D-06: L1 plain-language sliders compile deterministically to bounded offsets.**
  - *Surprises ↔ Deadlines* (`s ∈ [-1, +1]`): `ΔwD = -0.06·s`, `ΔwH = +0.06·s` (clamped `±0.08`).
  - *Breaking ↔ Evergreen* (`halfLifeHours ∈ [24, 168]`, default `72`): sets Quietude denominator `Q = min(1, hoursSinceChange / halfLifeHours)` and nudges `ΔwN = clamp(+0.04·(72 - h)/48, -0.04, +0.04)`.
  - *Quiet ↔ Complete* (`q ∈ [-1, +1]`): `ΔwQ = -0.06·q` (clamped `±0.08`) and display floor `0.16 - 0.04·q` (clamped `[0.12, 0.22]`).
- **D-07: User-locked knobs & immutable `TuningLedger`.** Any knob in `profile.lockedKnobs` is immune to Loop 1 deterministic calibration (and M3 Loop 2 AI proposals). Every tuning change writes an immutable `TuningLedgerEntry` with exact diffs and 1-click rollback.
- **D-08: Loop 1 calibrator is replay-gated and offline.** Runs post-Day-14 (`≥ 10` hero verdicts) inside the worker on idle boundaries; proposes a bounded weight nudge (`≤ ±0.03` per step, cumulative `≤ ±0.08`) ONLY when local replay improves hero precision by `≥ +0.03` with zero T0/T1 anomaly recall regression. Also detects repeated manual preset switches (`≥ 4` times in 7 days at similar local hours) to suggest chronotype windows.
- **D-09: Declarative cross-domain recipes (`packages/core/src/rules/`).** Solves PRD §2.1 F2 (no cross-domain synthesis) via pure rule evaluation. Priority boosts are bounded (`≤ 0.15`), named in the Why decomposition, and never mutate external systems without confirmation.
- **D-10: Strict allowlist `WH-TUNE-v1` codec & store migration v3.** `encodeTuningCode`/`decodeTuningCode` serializes ONLY tuning preferences and clamped offsets — stripping source IDs, URLs, keys, and signals. Store migration v3 (`packages/store/src/schema/v3.ts`) adds `tuning_profile`, `tuning_ledger`, `tuning_proposal`, `muted_topic`, `action_recipe`, and `attention_session` with pre-migration backup + rollback (SIG-04).

### Claude's Discretion
- Exact greedy bin-packing heuristic details for C3 (no orphan rows) across 12/8/4/2/1 breakpoints while preserving C1/C2/C4/C5/C6.
- Worker message envelope ergonomics between main thread, DB worker, and engine worker (aligned with PRD Appendix C.2).
- Exact coordinate-search step schedule and tie-breaking inside `calibrator.ts` (must remain strictly deterministic under fixed `Clock`/`Rng`).
- Exact SQLite column indexing and JSON serialization conventions in `packages/store/src/schema/v3.ts`.

### Deferred Ideas (OUT OF SCOPE)
- **Board UI, Tuning Drawer/Studio (`React.lazy`), Privacy Curtain UI, Why Overlay UI** → Phase 5 (`TUNE-03`, `TUNE-04`, `BOARD-01..09`).
- **Alert token-bucket delivery, `N held` quiet-queue chip, Attention Budget UI, Replay-Corpus collection & CI regression runner** → Phase 6 (`ALERT-01..05`, `QUAL-01..04`, `TUNE-05`).
- **Loop 2 Grounded AI Background Tuner (`services/ai`), Morning Audio Digest, Calm Headlines AI rewrite** → M3.
- **OS Context Doorway Triggers (Wi-Fi SSID / OS Focus Mode), Yjs E2EE sync of tuning state, Lazy Web Audio Focus Synth, Ephemeral Capture Tray (`N`)** → M2.
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| ENG-01 | Seven-component score; decomposition sums to the score | §7.2 formula + default weights are fully specified below (HIGH). Existing `robustZ`/`median`/`mad` in `baseline/mad.ts` compute Deviation. Decomposition must sum pre-clamp to within 1e-9 (WH-002 acceptance). |
| ENG-02 | Baselines = rolling median + MAD per cycle segment; `<7` in-segment → provisional | **Already shipped in Phase 2** — `packages/core/src/baseline/compute.ts` (`provisional = n < 7`) and `time/cycle-segments.ts`. Phase 4 consumes it; "rolling" window selection (recency cap) is the only new work. |
| ENG-03 | Damping: hysteresis δ=0.06, 2-tick dwell, ≤3 moves/hr, ≤1 hero/15min, T0 exempt | Five mechanisms fully specified (ENGINE.md §Stage 4, PRD §7.4). Requires a stateful tick-reducer threaded through pure state (prev tier, dwell counters, move-budget window, injected clock). |
| ENG-04 | No reflow while attention on board (pointer/focus/scroll<400ms/foreground<1.5s) | Focus-lock is an input flag on the `tick` message (PRD App. C.2 `focusLocked: boolean`). Engine gates commits; UI computes the boolean in Phase 5. Pending reflows queue. |
| ENG-05 | Exactly one hero, always (C1) | Solver constraint C1: top-ranked widget promoted to hero even at max S=0.4. Greedy bin-packer across 5 tiers / 5 breakpoints, constraints C1–C6. |
| ENG-06 | Byte-identical layout on replay; no ambient Date.now/Math.random | Enforced by existing `no-ambient-clock.grit` (Biome plugin, scoped to `packages/core/**`) + injected `Clock`/`Rng` ports (`time/clock.ts`). Golden-layout test asserts byte-identity. |
| ENG-07 | Pins/mutes/snoozes override unconditionally | Score overrides: `pinned→max(S, PIN_FLOOR)`, `muted→min(S, SHELF_CEILING)`, `snoozed→0 until snoozeUntil`. Property-tested over random score sequences (WH-015). |
| ENG-08 | Affinity cannot suppress >2.5σ anomaly or T1+ alert | D-03 anti-filter-bubble floor. Required `fast-check` property test (WH-012). |
| ENG-09 | Worker tick <16ms p95 for 60 widgets | Pure engine runs in a dedicated worker; `engine-tick-60-widgets-r1` budget already declared in `perf-budgets.json` (deferred, activates Phase 4, 6ms ceiling on R1). Measurement strategy below. |
| ENG-10 | Day-0 cold start renders populated template board from keyless data | Cold-start table (ENGINE.md §Cold start / PRD §7.6): Day 0 = Horizon+Actionability only, template layout. Keyless data already lands via Phase 2 connectors (weather/solar/lunar/holiday). |
| QUAL-03 | ≥95% branch coverage on salience/layout/baseline/rules/tuning; golden-layout green | Coverage gate NOT yet configured (verified — no thresholds in any vitest config). Phase 4 must add per-directory branch thresholds. `fast-check@4.3.0` + `@vitest/coverage-v8@5.1.2` already pinned. |
| TUNE-01 | `tuning/` types, bounded offsets, L1 sliders, lockedKnobs, TuningLedger, WH-TUNE-v1 codec, migration v3 | Full normative contract in `USER-TUNING-AND-AI-ADAPTATION-PLAN.md` §4–5 (type definitions quotable verbatim). Migration v3 extends the shipped v1/v2 pattern. |
| TUNE-02 | Loop 1 calibrator: 21d Affinity EWMA, replay-gated weight calibration, chronotype detector, cross-domain recipes, lockedKnobs + >2.5σ/T1+ immunity | Loop 1 math fully specified (plan §6.1). Deterministic coordinate search over local replay; all state injected. Cross-domain recipe evaluator is a pure `CrossDomainRecipe[]` reducer. |
</phase_requirements>

## Summary

Phase 4 is almost entirely **net-new pure-TS code inside an existing, well-gated monorepo** — not an integration problem. Phases 1 and 2 already shipped the exact substrate this phase extends: the zero-dep `@widgethub/core` package with injected `Clock`/`Rng` ports (`time/clock.ts`), the robust-statistics baseline (`baseline/compute.ts` already emits `provisional = n < 7` per cycle segment — ENG-02 is 80% done), the forward-only SQLite migration runner with pre-migration backup + rollback (`store/migrations/run.ts`, currently at `user_version` 2), and the enforcement gates that make determinism non-optional (GritQL `no-ambient-clock` Biome plugin scoped to `packages/core/**`, dependency-cruiser `core-no-runtime-deps`). The dev toolchain needed for QUAL-03 is already present and pinned: `fast-check@4.3.0` for property tests and `@vitest/coverage-v8@5.1.2` for branch coverage. **No new runtime dependency is required or permitted** (ADR-0001 forbids it; a runtime dep in `core` fails CI).

The two hard engineering problems are (1) **determinism across the float boundary** — the score decomposition must sum to the score within 1e-9 and the layout must be byte-identical on replay and across platforms (Node CI vs. browser worker), which forbids `Math.random` tie-breaks, requires a fixed float-summation order, and requires total-order sorts with an explicit deterministic tiebreak (the codebase already uses `localeCompare` composite keys for exactly this); and (2) **stateful damping modeled as a pure reducer** — hysteresis/dwell/move-budget/focus-lock are inherently stateful, so Phase 4 must thread an explicit immutable `EngineState` through `tick(state, inputs, clock) → {state', layout}` rather than reaching for module-level mutable state, so that replaying the same input sequence reproduces the same output byte-for-byte.

**Primary recommendation:** Build six new pure modules under `packages/core/src/` (`salience/`, `damping/`, `layout/`, `rules/`, `tuning/`, plus an `engine/` orchestrator exposing the pure `tick`), add store migration v3 as a `v3.ts` + `MIGRATIONS` append following the shipped v1/v2 pattern verbatim, host the engine in a *second* dedicated worker mirroring the existing `db-worker.ts`/`db-client.ts` request/response bridge, and gate everything with per-directory ≥95% branch-coverage thresholds in `packages/core/vitest.config.ts` + a `fast-check` property suite for the five hard invariants (offsets ≤±0.08, locked-knob immunity, anti-filter-bubble floor, pin/mute/snooze override, codec PII-strip round-trip).

## Project Constraints (from CLAUDE.md + repo gates)

These are enforced in CI and have the authority of locked decisions. Do not recommend anything that violates them.

- **GSD workflow enforcement** (project CLAUDE.md): no Edit/Write outside a GSD command. Phase 4 work runs through `/gsd-execute-phase`.
- **`packages/core` zero runtime deps** (ADR-0001, `core-no-runtime-deps` dep-cruiser rule, `scripts/check-core-purity.mjs`): a runtime dependency in `core` fails CI. All new engine code is dependency-free TS.
- **No DOM / Node builtins in `core`** (`core-no-node-builtins`, tsconfig `lib: ["ES2022"], types: []`): no `self`, `window`, `crypto`, `fs`. `Date` is allowed (ES2022 lib) but only as pure arithmetic over an argument — never `Date.now()`.
- **No ambient clock/entropy in `core`** (`tools/grit/no-ambient-clock.grit`, Biome plugin): `Date.now()` and `Math.random()` are lint errors in `packages/core/**`. Inject `Clock`/`Rng`.
- **Named exports only; no `any`; immutable updates** (global CLAUDE.md + `biome.json`: `noExplicitAny: error`, `noDefaultExport: error`, `useImportType`, `useConst`, `noUnusedImports/Variables: error`). Use `unknown` + narrow.
- **`exactOptionalPropertyTypes: true`, `noUncheckedIndexedAccess: true`, strict** (tsconfig.base.json): optional fields and array indexing are strict — the tuning plan's types assume this.
- **`npx vite build` is stricter than `tsc --noEmit`** (CLAUDE.md + TESTING.md): `pnpm check` runs both; always verify with both.
- **Money is integer minor units, never REAL** (CLAUDE.md §6.3 / schema v1 `value_minor INTEGER`): any money the engine touches stays integer.
- **Many small files > few large files** (CLAUDE.md coding-style: 200–400 lines typical, 800 max; functions <50 lines): split `salience`, `damping`, `layout`, `tuning` into per-concern files.
- **180 KB gzip web main-bundle ceiling** (`perf-budgets.json` `web-main-bundle-gzip`, hard gate): engine code lives in `core` (not the main bundle until Phase 5 wires it); keep the engine-worker chunk split so it does not inflate `main-*.js`.

## Standard Stack

The "stack" here is the existing repo. No external library is added. Everything below is **already installed and pinned** — the research conclusion is to reuse, not introduce.

### Core (already present, reuse directly)
| Module / Tool | Version | Purpose | Why standard |
|---------------|---------|---------|--------------|
| `@widgethub/core` (internal) | workspace | Host all new engine modules | ADR-0001 zero-dep pure TS; already contains `baseline/`, `time/`, `metrics/`, `signals/` [VERIFIED: packages/core/src/index.ts] |
| `time/clock.ts` `Clock`/`Rng` (internal) | workspace | Inject time + entropy (mulberry32 `seededRng`, `fixedClock`, `createUlidFactory`) | ENG-06 determinism; already lint-enforced [VERIFIED: packages/core/src/time/clock.ts] |
| `baseline/` (internal) | workspace | `computeBaselines`, `median`, `mad`, `robustZ`, `quantile` — Deviation term + provisional flag | ENG-02 ships here already [VERIFIED: packages/core/src/baseline/compute.ts, mad.ts] |
| `@widgethub/store` (internal) | workspace | Migration v3 target; `migrate()` runner with backup/rollback | SIG-04 pattern proven on v1/v2 [VERIFIED: packages/store/src/migrations/run.ts] |
| `fast-check` | 4.3.0 | Property-based tests for the five hard invariants (QUAL-03) | Already a devDependency; used in `packages/forms` ladder test [VERIFIED: package.json, packages/forms/src/degrade/ladder.test.ts] |
| `@vitest/coverage-v8` | 5.1.2 | Branch-coverage measurement for the ≥95% gate | Already pinned; `provider: 'v8'` already in `vitest.config.ts` [VERIFIED: package.json, vitest.config.ts] |
| `vitest` | 5.1.2 | Unit/property test runner (`pnpm test:core --project core`) | Already the runner [VERIFIED: packages/core/vitest.config.ts] |
| Vite worker idiom | vite 8.4.3 | `new Worker(new URL('./engine-worker.ts', import.meta.url), { type: 'module' })` | Exact pattern already shipped for the DB worker [VERIFIED: apps/web/src/store-host/db-client.ts:51] |

### Supporting (already present)
| Module / Tool | Version | Purpose | When to use |
|---------------|---------|---------|-------------|
| `tools/grit/no-ambient-clock.grit` | — | Biome GritQL rule banning `Date.now()`/`Math.random()` in `core` | Automatically covers new `salience/`/`layout/`/`tuning/` (glob `packages/core/**`) [VERIFIED: biome.json:50] |
| `node:sqlite` `DatabaseSync` | Node 22.22.1 | Store migration v3 round-trip tests (no new dep) | `packages/store/src/__tests__/migration.test.ts` extends to v3 [VERIFIED: packages/store/src/db.ts] |
| `createUlidFactory` (internal) | workspace | Deterministic ULID for `TuningLedgerEntry.id` / `TuningProposal.id` from injected ports | Ledger/proposal IDs (plan §4.3) [VERIFIED: packages/core/src/index.ts:44] |

### Alternatives Considered
| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| Hand-rolled float-stable score sum | `big.js` / decimal lib | VIOLATES ADR-0001 (runtime dep in core). The 1e-9 tolerance (WH-002) is met with ordered f64 addition in a fixed term order; a decimal lib is unnecessary and forbidden. [CITED: ADR-0001] |
| mulberry32 `seededRng` (existing) | `crypto.getRandomValues` | `crypto` is a Node/DOM builtin — banned in core. mulberry32 is deterministic and already the chosen entropy port (comment: "adequate for jitter and tie-breaks"). [VERIFIED: time/clock.ts:24] |
| Reducer-threaded `EngineState` | Class with private mutable fields | Mutable instance state defeats replay determinism and the immutability rule (CLAUDE.md coding-style). A pure `tick(state, inputs) → {state', out}` is replay-safe and the codebase idiom. [ASSUMED] |
| `fast-check@4.3.0` (pinned) | bump to `4.11.0` (latest) | Optional. 4.3.0 is already present and sufficient for the invariant properties. A bump touches `pnpm-lock.yaml` (single-writer rule) with no required feature gain. [VERIFIED: npm view fast-check version → 4.11.0] |

**Installation:** None. All dependencies are present. Phase 4 adds only internal source files and (optionally) per-directory coverage thresholds to an existing config.

**Version verification (2026-12-16):** `npm view fast-check version` → `4.11.0` (installed: 4.3.0, sufficient). `npm view @vitest/coverage-v8 version` → `5.1.2` (installed: 5.1.2, current). `npm view vitest version` → `5.1.2` (installed: 5.1.2, current).

## Architecture Patterns

### Recommended Project Structure
New modules under `packages/core/src/`, mirroring the existing per-concern layout (`signals/`, `baseline/`, `time/`). Each directory gets an `index.ts` barrel re-exported from `packages/core/src/index.ts` in Biome-sorted module order.

```
packages/core/src/
├── salience/            # Stage 3 — the seven-term score (ENG-01)
│   ├── components.ts    #   Deviation, Horizon, Actionability, Volatility, Affinity, Novelty, Quietude — each [0,1]
│   ├── score.ts         #   scoreWidget(inputs, effectiveWeights, clock) → { score, decomposition[] }
│   ├── overrides.ts     #   pin floor / mute ceiling / snooze-to-zero (ENG-07) + anti-filter-bubble floor (ENG-08, D-03)
│   └── index.ts
├── damping/             # Stage 4 — stabilization (ENG-03, ENG-04, D-04)
│   ├── state.ts         #   immutable EngineState: prev tiers, dwell counters, move-budget ring, hero-change timestamp
│   ├── hysteresis.ts    #   δ=0.06 promote/demote band
│   ├── dwell.ts         #   2-tick (10 when still/essential-only) dwell; T0 immediate-promote exception
│   ├── budget.ts        #   ≤3 moves/board/hr, ≤1 hero/15min, T0 exempt+uncharged
│   └── index.ts
├── layout/              # Stage 5 — the greedy bin-packer (ENG-05)
│   ├── tiers.ts         #   5 size tiers + thresholds (config, not constants)
│   ├── breakpoints.ts   #   12/8/4/2/1-col specs
│   ├── solve.ts         #   constraints C1–C6; C1 always-a-hero
│   └── index.ts
├── rules/               # Cross-domain recipes (TUNE-02, D-09)
│   ├── recipes.ts       #   pure CrossDomainRecipe[] evaluator, bounded ≤0.15 boost
│   └── index.ts
├── tuning/              # TUNE-01 + Loop 1 (TUNE-02)
│   ├── types.ts         #   TuningProfile, SalienceWeightOffsets, LockableKnobKey, presets (verbatim from plan §4.1)
│   ├── resolve.ts       #   resolveSalienceWeights(base, tuning): ±0.08 clamp, halfLife injection, muted ceiling, still/essential damping overrides
│   ├── sliders.ts       #   L1 plain-language slider compilation (D-06)
│   ├── calibrator.ts    #   Loop 1: Affinity EWMA (21d), replay-gated coordinate search, chronotype detector, lockedKnob + >2.5σ/T1+ immunity
│   ├── ledger.ts        #   immutable diff generator + rollback reducer
│   ├── codec.ts         #   WH-TUNE-v1 encode/decode, strict allowlist, PII strip, clamp-on-decode
│   └── index.ts
└── engine/              # The pure tick orchestrator (ENG-09 worker contract)
    ├── tick.ts          #   tick(state, { signals, profile, tuning, focusLocked, now }) → { state', layout, decompositions }
    └── index.ts

packages/store/src/
├── schema/v3.ts         # tuning_profile, tuning_ledger, tuning_proposal, muted_topic, action_recipe, attention_session (D-10)
├── migrations/list.ts   # APPEND { version: 3, up: db => db.exec(V3_SQL) } — never edit v1/v2
└── repo/tuning.ts        # typed read/write for the v3 tables

apps/web/src/engine-host/ # Phase 4 may stub; Phase 5 wires to board. Mirror store-host/ structure.
├── engine-worker.ts     # dedicated worker; imports pure tick from @widgethub/core
└── engine-client.ts     # main-thread request/response bridge (copy db-client.ts idiom)
```

### Pattern 1: Pure tick as a state reducer (the core determinism pattern)
**What:** Stage 4 damping is stateful (dwell counters, move-budget windows, previous tiers). Model all of it as an explicit immutable `EngineState` threaded through a pure function. Never module-level mutable state — that breaks replay.
**When to use:** The entire score→damp→solve pipeline per tick.
**Example:**
```typescript
// Pattern (shape inferred from PRD App. C.2 + ENGINE.md Stage 4; concrete types are Phase-4 work)
export interface EngineState {
  readonly tierByWidget: ReadonlyMap<string, SizeTier>;
  readonly dwellByWidget: ReadonlyMap<string, number>;     // consecutive ticks a pending change has held
  readonly moveTimestamps: readonly number[];              // epoch-ms of committed moves in the trailing hour
  readonly lastHeroChangeAt: number;                       // epoch-ms, for the ≤1/15min rule
}

export const tick = (
  state: EngineState,
  inputs: { signals: readonly Signal[]; profile: SalienceProfile; tuning: TuningProfile;
            focusLocked: boolean; now: number; rng: Rng },
): { state: EngineState; layout: Layout; decompositions: readonly ScoreDecomposition[] } => {
  // 1. score (pure) 2. apply overrides + anti-filter-bubble floor
  // 3. damp against `state` (hysteresis/dwell/budget) 4. gate on focusLocked 5. solve per breakpoint
  // Returns a NEW state — never mutates `state`.
};
```
**Determinism rules baked in:** every number comes from `inputs` or `state`; the only entropy is `inputs.rng` (mulberry32); `now` is passed, never read.

### Pattern 2: Float-stable, totally-ordered output (byte-identical layout)
**What:** ENG-06/WH-014 require byte-identical output for identical input, in Node CI and the browser worker. Two hazards: non-associative f64 addition and unstable sort tiebreaks.
**When to use:** The score sum and every sort that feeds the layout.
**How:**
- Sum the seven terms in a **fixed documented order** (D, H, A, V, F, N, −Q) so the f64 rounding is identical everywhere. The 1e-9 decomposition-sum tolerance (WH-002) is comfortably met by ordered addition.
- Every sort has a **total-order comparator with an explicit tiebreak**, never a float-only compare that leaves ties to engine order. The codebase already does this: `a.metric.localeCompare(b.metric) || a.observedAt - b.observedAt || a.signalId.localeCompare(b.signalId)` [VERIFIED: metrics/derive.ts:105]. Salience sort tiebreak on a stable id (`widgetId.localeCompare`), never on `rng`.
- `robustZ` already guards divide-by-zero (`madv === 0 → 0`) to avoid NaN/Infinity poisoning the sum [VERIFIED: baseline/mad.ts:31].

### Pattern 3: Append-only forward migration (store v3)
**What:** Migration v3 follows the shipped v1/v2 pattern exactly: a `V3_SQL` string in a new `schema/v3.ts`, re-exported from `schema/index.ts`, and a `{ version: 3, up }` object APPENDED to `MIGRATIONS` in `migrations/list.ts`. Never edit a shipped migration.
**When to use:** All six new tuning tables (D-10).
**Example:**
```typescript
// packages/store/src/migrations/list.ts — APPEND, do not edit v1/v2
export const MIGRATIONS: readonly Migration[] = [
  { version: 1, up: (db) => db.exec(V1_SQL) },
  { version: 2, up: (db) => db.exec(V2_SQL) },
  { version: 3, up: (db) => db.exec(V3_SQL) },   // NEW: tuning tables
];
```
The runner (`migrate()`) already takes a pre-migration `exportFile()` backup and reloads it via `importDb()` on any throw, leaving `user_version` unchanged — SIG-04 is satisfied for free [VERIFIED: migrations/run.ts:46-67]. The v3 migration test extends `__tests__/migration.test.ts` with a forced-failure case at v3.

### Pattern 4: Worker request/response bridge (reuse the DB-worker idiom)
**What:** The engine runs in its own dedicated worker (ENG-09). The DB worker already defines the exact pattern: `{ id, type, payload }` in, `{ id, result } | { id, error }` out, correlated by a monotonic `id` on the main thread.
**When to use:** The engine-worker ↔ engine-client bridge. Message types follow PRD App. C.2 (`init`/`signals`/`tick`/`intent`/`lens`/`scrub`/`explain` → `layout`/`metrics`/`alerts`/`why`/`health`).
**Note:** The DB worker uses a real wall clock (`workerClock: () => Date.now()`) because it is persistence, not the pure engine [VERIFIED: db-worker.ts:114]. The **engine** worker must instead pass `now` from each `tick` message into the pure `tick()` — the worker boundary is where real time enters, and it enters as an argument, preserving `core` purity.

### Anti-Patterns to Avoid
- **Module-level mutable damping state** (`let dwellCount` at file scope): defeats replay and parallel test isolation. Thread `EngineState`.
- **`Math.random()` tie-breaks in the solver or calibrator coordinate search**: lint error in core AND a determinism break. Use `inputs.rng` (mulberry32) only where a tiebreak genuinely needs entropy; prefer a deterministic id tiebreak.
- **Reading `Date.now()` for "hours since change" / dwell / budget windows**: all time is the `now` argument. GritQL will reject it anyway.
- **Floating-point money or REAL currency in any engine math**: integer minor units only (schema v1 / CLAUDE.md).
- **Editing shipped migrations v1/v2 to "fit" v3**: forward-only; append only.
- **Letting the engine chunk leak into `main-*.js`**: keep it a worker chunk; the 180 KB gzip gate is hard.
- **A class-based engine with injected clock in the constructor**: still carries mutable state across ticks. Prefer the pure reducer.

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Robust median + MAD + robust-z + quantile | A new stats module | `@widgethub/core` `baseline/mad.ts` | Already shipped, tested, immutable (copies before sort), divide-by-zero guarded [VERIFIED] |
| Per-(metric, segment) baselines + provisional flag | New baseline logic | `computeBaselines` in `baseline/compute.ts` | ENG-02 already done here; `provisional = n < 7` is the normative rule |
| Deterministic PRNG for tiebreaks/jitter | A custom RNG | `seededRng` (mulberry32) in `time/clock.ts` | Already the chosen `Rng` port; lint-blessed |
| Sortable unique ids for ledger/proposals | `crypto.randomUUID` (banned) or ad-hoc | `createUlidFactory(clock, rng)` | Monotonic, sortable, pure, from injected ports [VERIFIED: index.ts:44] |
| SQLite migration backup/rollback | New rollback code | `migrate()` runner | Takes a real bytes backup, reloads on throw, proven on v1/v2 [VERIFIED] |
| Worker request/response correlation | New messaging layer | Copy `db-client.ts`/`db-worker.ts` | Proven `{id,type,payload}`↔`{id,result|error}` bridge |
| Cycle-segment key derivation | New hour/dow logic | `segmentKey` in `time/cycle-segments.ts` | UTC, pure, exhaustiveness-guarded |
| Canonical JSON for codec/hashing | `JSON.stringify` with key-order hope | `canonicalJson` in `signals/hash.ts` | Deterministic key ordering (used for content hash); reuse for WH-TUNE-v1 stability if a stable string is needed |

**Key insight:** Phase 2 deliberately over-built `core` so Phase 4 inherits realistic variety and tested primitives (see `DEFAULT_METRIC_DEFS` comment: "so Phase 3 forms and Phase 4 scoring inherit realistic variety from day one"). The correct Phase-4 instinct is *compose existing primitives*, not reimplement. The only genuinely new math is the six salience components beyond Deviation, the damping reducer, the greedy solver, and the calibrator's coordinate search.

## Common Pitfalls

### Pitfall 1: Non-associative float addition breaks cross-platform golden layout
**What goes wrong:** `wD·D + wH·H + ... − wQ·Q` summed in different orders (or via `reduce` over an unordered map) yields f64 results that differ in the last ULP between V8 builds or input orderings, so the golden-layout test flakes or the Node baseline ≠ browser output.
**Why it happens:** IEEE-754 addition is not associative; `Map` iteration order and unstable sorts leak input order into the sum.
**How to avoid:** Fix the term order (D,H,A,V,F,N,−Q) as a literal sequence; sort widgets with a total-order comparator + id tiebreak before any aggregation; never sum over a `Map` whose insertion order depends on input order.
**Warning signs:** A golden test that passes locally and fails in the pinned container; a decomposition that sums to score±2e-9 instead of ±1e-9.

### Pitfall 2: Hidden statefulness in damping defeats replay
**What goes wrong:** Dwell counters / move-budget windows kept as closure or module state make `tick()` non-idempotent; replaying the same signal history twice gives different layouts (ENG-06 fails).
**Why it happens:** Damping is genuinely stateful and the obvious implementation stashes counters outside the function.
**How to avoid:** `EngineState` is an explicit immutable argument and return value. The golden-replay test runs the same `Signal[]` sequence through `tick` from the same initial `EngineState` twice and asserts byte-identical layouts.
**Warning signs:** Tests that pass in isolation but fail when run after another engine test (shared state); replay#2 ≠ replay#1.

### Pitfall 3: "Rolling" baseline window is unbounded, so late data silently shifts history
**What goes wrong:** ENG-02 says "rolling median + MAD"; `computeBaselines` as shipped consumes *all* provided samples. If Phase 4 feeds the entire history every tick, (a) the window is not actually rolling, and (b) performance degrades. Separately, SIG-03's late-arrival guarantee must hold: a 48h-late signal lands on its `observedAt` segment and must NOT read as a new anomaly.
**Why it happens:** The baseline function is window-agnostic by design (purity); windowing is the caller's job.
**How to avoid:** The engine selects the rolling window (e.g. trailing N days per cycle segment) by `observedAt` before calling `computeBaselines`. Late arrivals already land on their true `observedAt` via `deriveMetricSamples` (windows on `observedAt`, not `ingestedAt`) [VERIFIED: metrics/derive.ts] — preserve that; the Deviation term compares current value against the segment baseline, so a late transaction on its true date is in-distribution, not anomalous. Add the late-arrival test case (TESTING.md required case).
**Warning signs:** Anomaly fires when backfilling historical data; baseline recompute >15ms for one metric / 90 days.

### Pitfall 4: Measuring a <16ms p95 tick deterministically in CI is a trap
**What goes wrong:** Trying to assert wall-clock `<16ms` inside Vitest on a GitHub-hosted runner gives a flaky gate — the runner is not R1 reference hardware, and the number is noisy.
**Why it happens:** Perf is hardware- and load-dependent; the PRD budget is defined on "mid-tier 2023 Android" / R1.
**How to avoid:** `perf-budgets.json` already declares `engine-tick-60-widgets-r1` and `ci-tick-benchmark-r1-r4` as **deferred, activates in Phase 4**, with the explicit note "A GitHub-hosted runner is not R1; activating this requires a self-hosted R1 runner" [VERIFIED: perf-budgets.json]. The Phase-4 deliverable is: (a) a reproducible micro-benchmark harness that produces a p95 number from a 60-widget fixture over N iterations with a fixed seed, reported as an artifact (not a hard CI gate on the hosted runner), and (b) the undroppable budget row stays in the manifest. Keep the gate honest — do not fake an R1 number on a hosted runner. Confirm with the user whether an R1 self-hosted runner exists this milestone or the budget stays reported-only.
**Warning signs:** A perf test that passes/fails depending on CI load; a hard-coded 16ms assertion in a Node test.

### Pitfall 5: `exactOptionalPropertyTypes` + the tuning plan's optional fields
**What goes wrong:** The plan's types have optional fields (`evidenceSummary?`, `proposalId?`, `calendarKeyword?`, `revertedByEntryId?`). Under `exactOptionalPropertyTypes: true`, `{ evidenceSummary: undefined }` is NOT assignable to `{ evidenceSummary?: string }` — you must omit the key, not set it to `undefined`.
**Why it happens:** Strict optionality is on repo-wide (tsconfig.base.json) [VERIFIED].
**How to avoid:** Build optional-bearing objects by conditional spread (`...(x !== undefined ? { k: x } : {})`), never by assigning `undefined`. The store-host code already uses this idiom (`batchSize === undefined ? {} : { batchSize }`) [VERIFIED: db-worker.ts:173].
**Warning signs:** `tsc -b` errors "Type 'undefined' is not assignable" that `vite build` also rejects.

### Pitfall 6: Coverage gate not yet wired — QUAL-03 is a build step, not just tests
**What goes wrong:** Writing tests ≠ enforcing ≥95% branch coverage. There are currently **no coverage thresholds anywhere** [VERIFIED: grep found none]; CI uploads coverage but does not threshold it (TESTING.md: "coverage uploaded, not thresholded — Phase 4/QUAL-03 owns the coverage gate").
**Why it happens:** Phase 1 deliberately deferred the gate to the phase that produces the gated code.
**How to avoid:** Phase 4 adds `coverage.thresholds` with `perFile`/`per-directory` branch ≥95% for `salience`, `layout`, `baseline`, `rules`, `tuning` in `packages/core/vitest.config.ts` (and makes CI's `unit` job fail on breach). Note `baseline` already exists — its branch coverage must reach 95% too, so Phase 4 may need to add branch tests for the existing `mad.ts`/`compute.ts` edge paths (empty set, single element, `madv===0`).
**Warning signs:** Green tests, 70% branch coverage, QUAL-03 unmet at verification.

### Pitfall 7: Snooze/mute "override" interacts with the anti-filter-bubble floor
**What goes wrong:** D-03/ENG-08 says Affinity can't suppress a >2.5σ anomaly or T1+ alert, while ENG-07 says mute/snooze override unconditionally. These can appear to conflict (a muted widget with a 3σ anomaly).
**Why it happens:** Two override layers with different scopes.
**How to avoid:** The spec is precise: the anti-filter-bubble floor applies to **Affinity's negative contribution** (an engine term), while mute/snooze are **explicit user intent** that override the engine (P9). Per ENGINE.md/PRD §7.7 the user's direct manipulation is a hard constraint. The muted-topic ceiling itself carries an explicit carve-out in the plan: "except when a T0 alert is attached" (plan §5.2). Encode precedence as: snooze(=0) and mute(ceiling) are user intent and win over the *score*, but a T0-attached widget is exempt from the mute ceiling. Property-test both invariants together so neither silently regresses.
**Warning signs:** A test asserting the floor passes but a muted 3σ widget never surfaces (or a snoozed widget surfaces) — the precedence order is wrong.

## Code Examples

Verified patterns pulled from the existing codebase that Phase 4 should imitate.

### Deterministic total-order sort with explicit tiebreak (reuse for salience ordering)
```typescript
// Source: packages/core/src/metrics/derive.ts:105 [VERIFIED]
out.sort(
  (a, b) =>
    a.metric.localeCompare(b.metric) ||
    a.observedAt - b.observedAt ||
    a.signalId.localeCompare(b.signalId),
);
// Phase 4 salience ordering: sort by score DESC, tiebreak on widgetId.localeCompare — NEVER on rng.
```

### Immutable robust-z with divide-by-zero guard (the Deviation term)
```typescript
// Source: packages/core/src/baseline/mad.ts:31 [VERIFIED]
export const robustZ = (x: number, med: number, madv: number): number =>
  madv === 0 ? 0 : (x - med) / (MAD_SCALE * madv);
// Deviation(w,t) = min(1, |robustZ(x, median, mad)| / 3.5)  [ENGINE.md §Components]
```

### Injected deterministic entropy (the only randomness allowed in core)
```typescript
// Source: packages/core/src/time/clock.ts:23 [VERIFIED]
export const seededRng = (seed: number): Rng => { /* mulberry32 */ };
// Calibrator coordinate search + any solver jitter take `rng: Rng` as an argument.
```

### Append-only migration + backup/rollback runner (store v3)
```typescript
// Source: packages/store/src/migrations/run.ts:46 [VERIFIED]
const backup = db.exportFile();                 // pre-migration image (SIG-04)
for (const migration of pending) {
  try { db.exec('BEGIN'); migration.up(db); db.pragma('user_version', migration.version); db.exec('COMMIT'); }
  catch (err) { db.exec('ROLLBACK'); await db.importDb(backup); throw new MigrationError(current, migration.version, { cause: err }); }
}
// Phase 4: add { version: 3, up } to MIGRATIONS; the runner handles v3 backup/rollback unchanged.
```

### `exactOptionalPropertyTypes`-safe optional construction
```typescript
// Source idiom: packages/store/src/store-host/db-worker.ts:173 [VERIFIED]
return runRetention(db, workerClock.now(), batchSize === undefined ? {} : { batchSize });
// TuningLedgerEntry with optional fields: spread conditionally, never assign `undefined`.
```

## Runtime State Inventory

Phase 4 is mostly greenfield pure code, but it DOES add a store migration (v3) and a second worker, so a limited inventory applies.

| Category | Items Found | Action Required |
|----------|-------------|------------------|
| Stored data | SQLite store at `user_version` 2 (v1 + v2 `ttl_seconds`). v3 ADDS six tables (`tuning_profile`, `tuning_ledger`, `tuning_proposal`, `muted_topic`, `action_recipe`, `attention_session`); it does NOT alter v1/v2 tables. No existing rows reference tuning. [VERIFIED: migrations/list.ts, schema/v1.ts, schema/v2.ts] | Append migration v3; no data migration of existing rows needed. Existing dev/test DBs auto-migrate forward on next `migrate()` (the runner applies all `version > user_version`). |
| Live service config | None. There is no running external service holding tuning state; the only "service" is the browser-side OPFS SQLite file, migrated in-process. | None — verified: the engine is local-first, signals never leave device this milestone (CLAUDE.md privacy). |
| OS-registered state | None. No systemd/pm2/Task-Scheduler/launchd entries; this is a web PWA monorepo. | None — verified by repo type (apps/web is a Vite PWA; no process registrations). |
| Secrets / env vars | None touched. The engine is keyless; no secret names reference tuning. `.env.example` exists but the engine reads no env (core has `types: []`, no `process`). | None — verified: core cannot read env (dep-cruiser `core-no-node-builtins`). |
| Build artifacts | `apps/web/dist/` is a committed Vite build artifact (DB worker chunk present). A new engine-worker chunk will appear once the host wires it (Phase 5). `.tsbuild/`/`.turbo/` caches will rebuild. | None required in Phase 4 if the engine-host is stubbed/not yet bundled; if wired, rebuild and re-check `web-main-bundle-gzip` so the engine chunk stays OUT of `main-*.js`. |

**The canonical question — after every file is updated, what runtime systems still have old state?** Only the on-disk SQLite `user_version`, which the forward-only runner migrates automatically. Nothing else caches, stores, or registers engine/tuning state out-of-tree.

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| Engine as a stateful class | Pure `tick(state, inputs) → {state', out}` reducer | This repo's ADR-0001 + determinism gate | Replay-safe, testable in Node CI, identical in worker/isolate |
| `Math.random` for jitter/ties | Injected `Rng` (mulberry32) | Phase 1 (`no-ambient-clock.grit`) | Byte-identical replay (ENG-06) |
| `wa-sqlite` (PRD §14.1) | `@sqlite.org/sqlite-wasm` + `opfs-sahpool` | ADR-0012 (Phase 2) | Migration v3 uses the shipped port; no COOP/COEP needed |
| Coverage uploaded, unthresholded | Per-directory ≥95% branch gate (owned by Phase 4) | QUAL-03, this phase | New hard CI gate; existing `baseline/` must also reach 95% branch |

**Deprecated/outdated:**
- PRD §14.1's `wa-sqlite` is superseded by ADR-0012 — do not reintroduce it in the v3 migration.
- The `docs/antigravity/` visual tokens are explicitly rejected (D-05); only the tuning *mechanics* are adopted.

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | Pure `tick(state, inputs) → {state', out}` reducer is the right shape for the stateful damping pipeline (vs. a class) | Architecture Pattern 1 | Low — if a class is chosen it must still carry no hidden mutable cross-tick state; the determinism requirement is the real constraint, and either shape can satisfy it. Planner should lock the shape. |
| A2 | The `<16ms` tick budget is reported-only on the GitHub-hosted runner (no R1 self-hosted runner this milestone) | Pitfall 4 / Environment | Medium — if an R1 runner exists, Phase 4 can hard-gate `engine-tick-60-widgets-r1`. If not, it stays a reported artifact + undroppable manifest row. **Needs user confirmation.** |
| A3 | A second dedicated worker (engine-worker) is correct, separate from the existing db-worker | Architecture Pattern 4 | Low — PRD App. C.2 and ENG-09 both describe the engine running in its own worker; the DB worker is persistence-only. Could be co-hosted but separation matches the spec. |
| A4 | Fixed-order f64 summation meets the 1e-9 decomposition tolerance without a decimal library | Summary / Pitfall 1 | Low — ordered addition of ≤7 terms in [0,1] scaled by weights <1 is well within 1e-9; verified reasoning, not measured. A property test will confirm. |
| A5 | The `rolling` window for baselines is a trailing-time window the engine selects before calling `computeBaselines` (the baseline fn stays window-agnostic) | Pitfall 3 | Low — consistent with the shipped pure baseline design; the exact window length (e.g. 90d) is a config choice the planner/PRD §7.6 should fix. |
| A6 | No existing data migration is needed for v3 (only additive tables) | Runtime State Inventory | Low — verified v1/v2 contain no tuning columns; v3 is purely additive. |

## Open Questions (RESOLVED — 2026-12-16, at planning)

1. **RESOLVED — No.** Verified: all CI jobs run on `ubuntu-latest`; no self-hosted runner exists. Plans ship the recommended posture: seeded reported bench artifact + enforced deterministic op-count proxy gate (04-06 Task 2); hard wall-time gate activates only when an R1 runner exists.
2. **RESOLVED — Per-metric window, 90-day cap, as config** (recommendation adopted; implemented in 04-06 Task 1).
3. **RESOLVED — Yes, fixture seam.** Phase 4 ships calibrator logic + v3 persistence + fixture-driven tests; live verdict feed and `pnpm test:replay` CI gate remain Phase 6 (04-05 Task 3).

Original questions preserved below for provenance:

1. **Is there a self-hosted R1 reference runner this milestone?**
   - What we know: `engine-tick-60-widgets-r1` and `ci-tick-benchmark-r1-r4` are deferred budgets explicitly activating in Phase 4, with the note that a hosted runner is not R1.
   - What's unclear: whether the <16ms (6ms R1) budget becomes a hard gate now or stays a reported artifact.
   - Recommendation: Build a seeded, reproducible micro-benchmark harness that emits a p95 number as a CI artifact regardless; hard-gate only if an R1 runner is confirmed. Flag to user at planning.

2. **Exact rolling-window length for baselines.**
   - What we know: PRD §7.6 cold-start table and "90 days" appears in the baseline-recompute budget. ENG-02 says "rolling."
   - What's unclear: the precise trailing window (90d? per-metric?).
   - Recommendation: Default to a per-metric window with a 90-day cap; make it `SalienceProfile`/`MetricDef` config so it is tunable, not a magic constant (consistent with D-02).

3. **Does the engine need read access to hero-verdict / dwell history for the Loop 1 calibrator in Phase 4, or is that Phase 6?**
   - What we know: TUNE-02 (Loop 1 calibrator, Affinity EWMA, replay-gated calibration) is in Phase 4 scope; but hero-verdict feedback (QUAL-01) and the replay-corpus runner (QUAL-02) are Phase 6, and `attention_session`/verdict capture tables are added by v3 here.
   - What's unclear: whether Phase 4 ships the calibrator *logic* against fixture verdict data (unit-tested) while the live verdict feed and the CI replay gate land in Phase 6.
   - Recommendation: Phase 4 ships the pure calibrator + its v3 persistence tables + fixture-driven tests; the live verdict loop and the `pnpm test:replay` CI gate remain Phase 6 (matches the ROADMAP split and TESTING.md's "replay runner owned by Phase 6"). Confirm the seam at planning.

## Environment Availability

Phase 4 is code/config only (pure TS + an additive SQLite migration). No new external runtime dependency.

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| Node | build/test runtime | ✓ | ≥22.12.0 (repo engines) | — |
| pnpm | workspace | ✓ | 10.28.2 (pinned) | — |
| `fast-check` | QUAL-03 property tests | ✓ | 4.3.0 (installed) | — |
| `@vitest/coverage-v8` | ≥95% branch gate | ✓ | 5.1.2 (installed) | — |
| `node:sqlite` | store v3 migration tests | ✓ | Node 22.22.1 builtin | — |
| self-hosted R1 runner | hard-gating `engine-tick-60-widgets-r1` | ✗ (unconfirmed) | — | Reported-only artifact + undroppable manifest row (current Phase-1 posture) |

**Missing dependencies with no fallback:** None.
**Missing dependencies with fallback:** R1 reference hardware for the hard perf gate → reported-only benchmark artifact (see Open Question 1).

## Validation Architecture

`.planning/config.json` sets `workflow.nyquist_validation: true` (verified) → this section is included. QUAL-03 makes this phase's validation unusually strict.

### Test Framework
| Property | Value |
|----------|-------|
| Framework | Vitest 5.1.2 (unit + property via fast-check 4.3.0) [VERIFIED: package.json] |
| Config file | `packages/core/vitest.config.ts` (project `core`), `packages/store/vitest.config.ts` (project `store`); root `vitest.config.ts` aggregates + sets v8 coverage |
| Quick run command | `pnpm test:core` (`vitest run --project core`) |
| Full suite command | `pnpm test` (all projects) + `pnpm check` (lint + `tsc -b` + `vite build`) |

### Phase Requirements → Test Map
| Req ID | Behavior | Test Type | Automated Command | File Exists? |
|--------|----------|-----------|-------------------|-------------|
| ENG-01 | 7-term decomposition sums to score within 1e-9 | unit + property | `pnpm test:core` → `salience/score.test.ts` | ❌ Wave 0 |
| ENG-02 | rolling median+MAD per segment; `<7` → provisional | unit | `pnpm test:core` → `baseline/compute.test.ts` (extend) | ✅ exists, extend |
| ENG-03 | hysteresis δ=0.06 / 2-tick dwell / ≤3 moves / ≤1 hero / T0 exempt under a synthetic churn storm | unit | `pnpm test:core` → `damping/*.test.ts` | ❌ Wave 0 |
| ENG-04 | no reflow commits while focusLocked | unit | `pnpm test:core` → `damping/focus-lock.test.ts` | ❌ Wave 0 |
| ENG-05 | exactly one hero always; C1–C6 hold | unit + property | `pnpm test:core` → `layout/solve.test.ts` | ❌ Wave 0 |
| ENG-06 | replay twice → byte-identical layout; cross-platform golden | golden/property | `pnpm test:core` → `engine/replay.test.ts` + golden fixture | ❌ Wave 0 |
| ENG-07 | pin/mute/snooze override over random score sequences | property | `pnpm test:core` → `salience/overrides.test.ts` | ❌ Wave 0 |
| ENG-08 | >2.5σ / T1+ never suppressed by affinity | property | `pnpm test:core` → `salience/overrides.test.ts` | ❌ Wave 0 |
| ENG-09 | 60-widget tick p95 reproducible benchmark | benchmark (artifact) | `node` micro-bench harness (seeded) | ❌ Wave 0 |
| ENG-10 | Day-0 cold start renders a populated template board | unit | `pnpm test:core` → `engine/cold-start.test.ts` | ❌ Wave 0 |
| QUAL-03 | ≥95% branch on salience/layout/baseline/rules/tuning; golden green | coverage gate | `pnpm test:core` with `coverage.thresholds` | ❌ Wave 0 (thresholds unset) |
| TUNE-01 | offsets ≤±0.08; L1 slider compile; ledger diff/rollback; WH-TUNE-v1 PII-strip round-trip; migration v3 | unit + property | `pnpm test:core` → `tuning/*.test.ts`; `pnpm test:store` → `__tests__/migration.test.ts` | ❌ Wave 0 (store migration test exists, extend) |
| TUNE-02 | lockedKnob immunity; >2.5σ/T1+ floor; 21d EWMA; replay-gated nudge; chronotype detect | property + unit | `pnpm test:core` → `tuning/calibrator.test.ts` | ❌ Wave 0 |

### Sampling Rate
- **Per task commit:** `pnpm test:core` (or `--project store` when touching store) + `pnpm lint` (ambient-clock plugin runs on core).
- **Per wave merge:** `pnpm test` + `pnpm boundaries` + `pnpm typecheck`.
- **Phase gate:** `pnpm check` (tsc + vite build) green, full `pnpm test` green with branch thresholds ≥95% on the five directories, golden-layout test green, boundaries clean.

### Wave 0 Gaps
- [ ] `packages/core/src/salience/*.test.ts` — ENG-01/07/08 (score sum, overrides, anti-filter-bubble floor)
- [ ] `packages/core/src/damping/*.test.ts` — ENG-03/04 (synthetic churn-storm fixtures + injected clock)
- [ ] `packages/core/src/layout/solve.test.ts` — ENG-05 (C1–C6, always-a-hero)
- [ ] `packages/core/src/engine/replay.test.ts` + golden-layout fixture — ENG-06/09/10
- [ ] `packages/core/src/tuning/*.test.ts` — TUNE-01/02 (offsets clamp, sliders, ledger, codec round-trip, calibrator immunity)
- [ ] `packages/core/src/rules/recipes.test.ts` — TUNE-02 cross-domain recipe evaluation
- [ ] Extend `packages/core/src/baseline/compute.test.ts` + `mad.test.ts` — reach 95% branch on existing edge paths (empty/single/`madv===0`)
- [ ] Extend `packages/store/src/__tests__/migration.test.ts` — v3 forward migration + forced-failure rollback
- [ ] `coverage.thresholds` branch ≥95% for salience/layout/baseline/rules/tuning in `packages/core/vitest.config.ts` + wire CI `unit` job to fail on breach
- [ ] Seeded 60-widget benchmark fixture + harness (reported artifact)
- [ ] `shared fixtures` — a 60-widget board fixture + a synthetic churn-storm signal sequence (`packages/core/src/__fixtures__/` or `packages/testkit`)

## Security Domain

`security_enforcement` not explicitly `false` in config → **enabled**. This phase is a pure engine with no network, no DOM, no auth, so most ASVS categories do not apply; the real surfaces are untrusted-input parsing (the WH-TUNE-v1 codec) and privacy (no PII leaves the device / into a shareable code).

### Applicable ASVS Categories
| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | no | No auth surface in the engine |
| V3 Session Management | no | No sessions |
| V4 Access Control | no | Local-first single-user; no server |
| V5 Input Validation | **yes** | Hand-rolled allowlist validator in `tuning/codec.ts` for WH-TUNE-v1: reject unknown fields, reject oversized strings, clamp every numeric on decode, parse defensively (no `JSON.parse` straight into state). Follows the repo's hand-rolled-guard style (`signals/guards.ts`) — no Zod in `core` (runtime dep ban). |
| V6 Cryptography | no | Codec is not encryption; it is a PII-stripped preference string. Never hand-roll crypto — and none is needed here. |
| V8 Data Protection / Privacy | **yes** | WH-TUNE-v1 MUST strip source IDs, URLs, keys, signals, `gatedSourceIds`, `privacyCurtainActive` (D-10, plan §4.3). Property-test the round-trip proves zero PII escapes. |

### Known Threat Patterns for this stack
| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| Malformed/oversized WH-TUNE-v1 string crashes or hijacks parser | Tampering / DoS | Strict allowlist decoder, length caps, clamp-on-decode, reject unknown fields; fuzz with `fast-check` [CITED: plan §9 verification matrix] |
| Shareable code leaks personal data (URLs, balances, source IDs) | Information Disclosure | Allowlist *encoder* (only tuning prefs + clamped offsets); round-trip property test asserts excluded fields never appear [CITED: plan §4.3] |
| Background calibrator drifts the engine into a degenerate/filter-bubble state | Tampering | Hard `±0.08` cumulative clamp, `±0.03`/step, `>2.5σ`/T1+ anti-filter-bubble floor, `lockedKnobs` immunity, immutable `TuningLedger` with rollback — all property-tested [CITED: plan §9] |
| Numeral hallucination (M3 Loop 2) | — | OUT OF SCOPE (M3); the 6-rule post-validator is not Phase 4 work |

## Sources

### Primary (HIGH confidence)
- `packages/core/src/index.ts`, `baseline/compute.ts`, `baseline/mad.ts`, `time/clock.ts`, `time/cycle-segments.ts`, `metrics/derive.ts` — existing engine primitives, determinism ports, provisional-baseline rule
- `packages/store/src/migrations/list.ts`, `migrations/run.ts`, `schema/v1.ts`, `schema/v2.ts`, `db.ts` — migration pattern, SIG-04 backup/rollback, SQLite port
- `apps/web/src/store-host/db-worker.ts`, `db-client.ts` — the worker request/response bridge to copy
- `tools/grit/no-ambient-clock.grit`, `tools/boundary-rules.cjs`, `biome.json`, `tsconfig.base.json`, `packages/core/tsconfig.json` — enforcement gates and strictness
- `perf-budgets.json` — the deferred engine-tick budgets activating in Phase 4
- `docs/ENGINE.md`, `docs/WidgetHub-PRD.md` §7.1–7.8 + Appendix A.1 + Appendix C.2, `docs/TESTING.md`, `docs/adr/README.md` (ADR-0001/0012) — normative engine spec, worker protocol, required test cases
- `docs/antigravity/USER-TUNING-AND-AI-ADAPTATION-PLAN.md` §4–6, §9 — normative tuning types, slider math, Loop 1 calibrator, codec, migration-v3 table list

### Secondary (MEDIUM confidence)
- `npm view fast-check version` → 4.11.0; `npm view @vitest/coverage-v8 version` → 5.1.2; `npm view vitest version` → 5.1.2 (verified 2026-12-16) — confirms installed versions are current/sufficient

### Tertiary (LOW confidence)
- None. All findings are grounded in the repo or normative docs; no unverified web claims were relied on.

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH — everything is in-repo and version-verified; no new dependency.
- Architecture: HIGH — patterns are directly adapted from shipped Phase 1/2 code and normative ENGINE.md/PRD specs; the one open shape choice (reducer vs class, A1) is low-risk.
- Pitfalls: HIGH — float determinism, hidden state, migration append, and coverage-gate gaps are all verified against the actual gates and code.
- Perf gate: MEDIUM — the <16ms measurement strategy depends on whether an R1 runner exists (Open Question 1).

**Research date:** 2026-12-16
**Valid until:** 2027-01-15 (stable — internal monorepo, pinned toolchain; re-verify only if `pnpm-lock.yaml` or the ADRs change)
