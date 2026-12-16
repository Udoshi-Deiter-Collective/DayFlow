---
phase: 03-the-nine-forms
plan: 01
subsystem: forms
tags: [typescript, form-tree, svg-primitives, degradation-ladder, gritql, biome, comparator, display-state, pure-functions]

# Dependency graph
requires:
  - phase: 01-foundation
    provides: pnpm/turbo monorepo, tsconfig.base (strict + exactOptionalPropertyTypes), biome config, no-ambient-clock GritQL plugin pattern, --wh-* token manifest
  - phase: 02-signals-store
    provides: "@widgethub/core Clock/SignalValue/Unit types, apps/web inspector format.ts (formatAge basis)"
provides:
  - "@widgethub/forms scaffolded workspace package (zero third-party runtime deps)"
  - "Closed FormId union — nine forms + hero; pie/donut/dual-axis structurally absent (FORM-03)"
  - "Serializable token-colored FormNode/FormTree schema (SVG primitives, no React/DOM)"
  - "ComparatorSpec + QuantitativeInput with REQUIRED comparator; per-form input types (FORM-02)"
  - "Pure deterministic degradation ladder(formId, tier) terminating at stat-tile (FORM-04)"
  - "Pure computeDisplayState from injected nowMs — staleness/forecast/provisional/error (FORM-05)"
  - "compact() auto-compact number formatter (1,284 / 12.9K / $4.2M)"
  - "formatAge ported in-package (no apps/ dependency)"
  - "comparator-required GritQL backstop registered in biome.json scoped to packages/forms/**"
affects: [03-02-form-builders, 03-03-gallery-renderer, 05-salience-placement, 08-widget-sdk-manifest]

# Tech tracking
tech-stack:
  added: []  # zero runtime deps added; fast-check (already a root devDep) used for ladder property tests
  patterns:
    - "Structural comparator requirement: QuantitativeInput base with REQUIRED comparator; non-quantitative forms simply do not extend it (never a shared optional)"
    - "Dual-gate enforcement: tsc catches omission, GritQL catches comparator:undefined + casts"
    - "Token-name-only colors on the form tree (no raw hex); renderer resolves to var(--wh-*)"
    - "Injected nowMs for all time-dependent computation (no ambient clock); strict >2x-cadence staleness boundary"
    - "GritQL meta-test: stage a probe inside the plugin's include scope, shell out to biome check, assert the diagnostic fires, clean up"

key-files:
  created:
    - packages/forms/package.json
    - packages/forms/tsconfig.json
    - packages/forms/tsconfig.test.json
    - packages/forms/vitest.config.ts
    - packages/forms/src/index.ts
    - packages/forms/src/tree/form-ids.ts
    - packages/forms/src/tree/node.ts
    - packages/forms/src/forms/types.ts
    - packages/forms/src/degrade/ladder.ts
    - packages/forms/src/staleness/display-state.ts
    - packages/forms/src/format/age.ts
    - packages/forms/src/format/compact.ts
    - tools/grit/comparator-required.grit
    - tools/grit/fixtures/comparator-required.fixture.ts
  modified:
    - tsconfig.json
    - biome.json
    - pnpm-lock.yaml

key-decisions:
  - "LadderStep union includes 'hero' (LADDERS.hero top rung); the plan's verbatim LadderStep list omitted it — added so the verbatim LADDERS table typechecks (Rule 1 auto-fix)"
  - "Dropped the static comparator:undefined @ts-expect-error test: the GritQL plugin correctly lint-errors that exact literal inside packages/forms, so the proof moved entirely to the GritQL meta-test; tsc still proves the omission case"
  - "compact() compaction threshold is |n|>=10,000 (so 1,284 stays full, 12,900 -> 12.9K) per the spec examples; locale-pinned en-US grouping hand-rolled (no Intl ambient locale read)"

patterns-established:
  - "Pure-TS forms foundation mirrors packages/tokens scaffold exactly (name/exports/scripts/tsconfigs/vitest project)"
  - "Per-plan single-writer ownership of shared config (root tsconfig references + biome.json plugins) — this plan owns the phase's edits"

requirements-completed: [FORM-02, FORM-03, FORM-04, FORM-05]

# Metrics
duration: 11min
completed: 2026-12-16
---

# Phase 3 Plan 01: Nine-Forms Foundation Summary

**Scaffolded `@widgethub/forms` (zero runtime deps) with the closed nine-form + hero `FormId` union, a serializable token-colored `FormNode`/`FormTree` SVG-primitive schema, the structurally-required comparator input contracts, the pure deterministic degradation ladder, the injected-clock display-state function, and the auto-compact formatter — plus the comparator GritQL backstop scoped to `packages/forms/**`.**

## Performance

- **Duration:** 11 min
- **Started:** 2026-12-16T07:29:58Z
- **Completed:** 2026-12-16T07:41Z
- **Tasks:** 4 of 4
- **Files modified:** 21 (18 created, 3 modified)

## Accomplishments

- **FORM-03 enforced structurally:** `FORM_IDS` is a 10-member tuple (nine forms + hero); pie/donut/dual-axis are absent from the union and cannot be named — a `@ts-expect-error` proves `const x: FormId = 'pie'` fails to compile.
- **FORM-02 enforced two ways:** `comparator` is a REQUIRED field on `QuantitativeInput` (tsc rejects omission — a compiling `@ts-expect-error` is the proof) and a GritQL backstop catches `comparator: undefined` / `as any` / `as unknown as` escape hatches inside `packages/forms/**` (a meta-test shells out to `biome check` and asserts the diagnostic fires).
- **FORM-04 degradation ladder:** `ladder(formId, tier)` is pure and total, mapping five size tiers to a clamped depth into each form's `LADDERS` rungs; terminal is `stat-tile` for every form except `status-list` (`count-and-severity-dot`). fast-check properties assert membership and monotone non-increasing legibility.
- **FORM-05 display-state:** `computeDisplayState` derives `staleness`/`forecast`/`provisional`/`error`/`ageLabel` from an injected `nowMs` (never the ambient clock), with a strict `>2x` cadence staleness boundary.
- 35 unit tests green; `tsc -b` green; all plan files lint-clean (no new errors vs baseline).

## Task Commits

1. **Task 1: Scaffold packages/forms + wire shared config** - `2363039` (chore)
2. **Task 2: Closed FormId union + form-tree schema + comparator-required types** - `bf7bbf7` (feat)
3. **Task 3: Degradation ladder + display-state + compact formatter** - `b570611` (feat)
4. **Task 4: Comparator GritQL backstop scoped to packages/forms/\*\*** - `ec3ffa4` (feat)

_Note: Tasks 2 and 3 were TDD; implementation + tests landed in one commit each since the type/behavior contracts were specified exactly in the plan._

## Exported Type Surface (Plans 02/03 build against this — no exploration needed)

From `@widgethub/forms` (`packages/forms/src/index.ts`):

```typescript
// tree/form-ids
export const FORM_IDS: readonly [
  'stat-tile','bullet','arc-meter','sparkline','baseline-band',
  'horizon-strip','flow','heat-grid','status-list','hero',
];
export type FormId = (typeof FORM_IDS)[number];

// tree/node — serializable SVG-primitive form tree (colors are --wh-* token NAMES, never hex)
export type TokenColor = string;                 // a `--wh-*` token name
export type TextVariant = 'value' | 'label' | 'axis' | 'legend' | 'chip';
export interface GroupNode  { kind: 'group';  children: readonly FormNode[]; transform?: string }
export interface RectNode   { kind: 'rect';   x,y,width,height: number; fill: TokenColor; radius?: number; opacity?: number }
export interface LineNode   { kind: 'line';   x1,y1,x2,y2: number; stroke: TokenColor; strokeWidth: number; dashed?: boolean; opacity?: number }
export interface PathNode   { kind: 'path';   d: string; stroke?: TokenColor; strokeWidth?: number; fill?: TokenColor; dashed?: boolean; opacity?: number }
export interface CircleNode { kind: 'circle'; cx,cy,r: number; fill: TokenColor; opacity?: number }
export interface TextNode   { kind: 'text';   content: string; x,y: number; variant: TextVariant; fill?: TokenColor }
export interface ArcNode    { kind: 'arc';    cx,cy,radius,startAngle,endAngle,thickness: number; stroke: TokenColor; opacity?: number }
export type FormNode = GroupNode | RectNode | LineNode | PathNode | CircleNode | TextNode | ArcNode;
export interface FormTree { formId: FormId; width: number; height: number; root: FormNode; ariaLabel: string }
// NOTE: every field is readonly; the tree is pure data — JSON.parse(JSON.stringify(tree)) deep-equals it.

// forms/types — comparator REQUIRED on every quantitative form (FORM-02)
export type ComparatorSpec =
  | { kind: 'target'; value: number; label: string }
  | { kind: 'baseline'; envelope: readonly [number, number]; label: string }
  | { kind: 'priorPeriod'; value: number; period: string }
  | { kind: 'normative'; band: readonly [number, number]; label: string };
export interface QuantitativeInput { comparator: ComparatorSpec; label: string; unit?: Unit | null }
// Quantitative (extend QuantitativeInput): StatTileInput, BulletInput, ArcMeterInput, SparklineInput,
//   BaselineBandInput, FlowInput, HeatGridInput, HeroInput
// Non-quantitative (NO comparator): StatusListInput, HorizonStripInput

// degrade/ladder (FORM-04)
export type SizeTier = 'hero' | 'primary' | 'standard' | 'compact' | 'shelved';
export const SIZE_TIERS: readonly SizeTier[];
export type LadderStep = 'hero'|'flow'|'stacked-bar'|'top3-status-list'|'stat-tile'|'baseline-band'
  |'sparkband'|'sparkline'|'heat-grid'|'row-of-7-cells'|'horizon-strip'|'next-event-countdown'
  |'arc-meter'|'bullet'|'status-list'|'count-and-severity-dot';
export const LADDERS: Record<FormId, readonly LadderStep[]>;
export const ladder: (formId: FormId, tier: SizeTier) => LadderStep;

// staleness/display-state (FORM-05)
export const PROVISIONAL_OBS_THRESHOLD = 7;
export interface DisplayState { staleness: 'current'|'stale'; forecast: boolean; provisional: boolean; error: boolean; ageLabel: string | null }
export interface DisplayStateArgs { observedAtMs: number; cadenceMs: number; confidence: number; inSegmentObs: number; nowMs: number; sourceError?: boolean }
export const computeDisplayState: (args: DisplayStateArgs) => DisplayState;

// format
export interface CompactOptions { currency?: string }
export const compact: (n: number, opts?: CompactOptions) => string;   // 1,284 / 12.9K / $4.2M
export const formatAge: (epochMs: number, nowMs: number) => string;   // "2 minutes ago" / "in 4 hours" / "just now"
```

### Ladder tier→index mapping (FORM-04)

`ladder(formId, tier)` indexes `LADDERS[formId]` by `TIER_DEPTH[tier]`, clamped to the last rung:

| Tier | Depth index | Behavior |
|------|-------------|----------|
| `hero` | 0 | full form |
| `primary` | 1 | one rung down |
| `standard` | 2 | two rungs down |
| `compact` | 3 | three rungs down |
| `shelved` | +Infinity | always the terminal rung |

Index is `Math.min(depth, lastIndex)`, so short ladders (e.g. `stat-tile` = single rung) degrade gracefully and the terminal (`stat-tile`, or `count-and-severity-dot` for `status-list`) is reached at `shelved`.

### DisplayState contract (FORM-05)

- `staleness: 'stale'` iff `nowMs - observedAtMs > 2 * cadenceMs` (STRICTLY greater; exactly 2x is still current).
- `forecast` iff `confidence < 1`.
- `provisional` iff `inSegmentObs < 7` (`PROVISIONAL_OBS_THRESHOLD`).
- `error` iff `sourceError` (last-known value still shown).
- `ageLabel` is non-null (via `formatAge`) when stale OR on source error; null otherwise.

### biome.json plugin registration

```json
"plugins": [
  { "path": "./tools/grit/no-ambient-clock.grit", "includes": ["packages/core/**"] },
  { "path": "./tools/grit/comparator-required.grit", "includes": ["packages/forms/**"] }
]
```

The comparator plugin fires on `comparator: undefined`, `… as any`, and `… as unknown as …` inside `packages/forms/**`. Because it scopes to `packages/forms/**`, any test file in that tree that intentionally writes `comparator: undefined` will trip it — Plan 02/03 should construct typed `*Input` values, never cast.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] `LadderStep` union missing `'hero'`**
- **Found during:** Task 3 (typecheck RED)
- **Issue:** The plan's verbatim `LadderStep` union listed 15 steps but `LADDERS.hero = ['hero', 'stat-tile']` references a `'hero'` rung, so `tsc` errored `Type '"hero"' is not assignable to type 'LadderStep'`.
- **Fix:** Added `'hero'` to the `LadderStep` union (it is a legitimate ladder rung — the hero form's top step).
- **Files modified:** `packages/forms/src/degrade/ladder.ts`
- **Commit:** `b570611`

**2. [Rule 3 - Blocking] Static `comparator: undefined` test conflicts with the GritQL gate**
- **Found during:** Task 4 (lint)
- **Issue:** Task 2's comparator-gate test included a static `const bad: QuantitativeInput = { comparator: undefined, ... }` (with `@ts-expect-error`) to prove the undefined case. The Task 4 GritQL plugin — scoped to `packages/forms/**` — correctly flags that exact literal as a lint error, breaking `pnpm lint` on a committed file.
- **Fix:** Removed the static `comparator: undefined` test block; its proof is fully carried by the Task 4 GritQL meta-test (which stages the same literal and asserts the plugin fires). The type-level omission proof (`{ label: 'Steps' }` with no comparator key) is retained — that case `tsc` catches and the plugin does NOT flag.
- **Files modified:** `packages/forms/src/forms/comparator-gate.test.ts`
- **Commit:** `ec3ffa4`

Minor style auto-fixes (biome formatter line-collapse, `Math.min` over a clamp ternary) were applied inline during each task and are not tracked as functional deviations.

## Deferred Issues

Pre-existing lint errors inherited from the `657a648` "baseline in-flight alpha WIP" commit — 2 Biome formatter errors in `packages/connectors/src/ics/normalize.test.ts` and `open-meteo/normalize.test.ts`, plus ~48 warnings across `apps/web/alpha-*` / `scripts/package-web-alpha.mjs` / sentinel CSS — are OUT OF SCOPE (not in this plan's `files_modified`, not caused by these changes). Logged in `.planning/phases/03-the-nine-forms/deferred-items.md`. Full-repo `pnpm lint` error count is unchanged (still exactly 2) — this plan added zero new errors.

## Known Stubs

None. Every exported type and function is fully implemented with unit coverage; no placeholder data, no empty-array-to-UI stubs. (The one "placeholder" string in `form-ids.ts` is a comment documenting that banned forms deliberately get NO placeholder.)

## Verification Results

- `pnpm typecheck` (`tsc -b`): green — resolves the new `packages/forms` project references including `tsconfig.test`.
- `pnpm exec vitest run --project forms`: 35 passed (form-ids, comparator-gate incl. GritQL meta-test, ladder incl. fast-check properties, display-state, compact).
- FORM-03: `grep` confirms pie/donut/dual-axis absent from `FORM_IDS`; `@ts-expect-error` proves they cannot be named.
- FORM-02: required `comparator` field (grep) + compiling `@ts-expect-error` (omission) + GritQL meta-test (undefined/casts).
- Zero non-workspace runtime deps in `packages/forms/package.json` (`@widgethub/core`, `@widgethub/tokens` only).
- `packages/forms/**`, `biome.json`, and the GritQL fixture lint clean (exit 0; only the known `vitest.config.ts` unused-suppression warning that mirrors the committed `packages/tokens` baseline).

## Self-Check: PASSED

All 16 created files verified present on disk; all 4 task commits (`2363039`, `bf7bbf7`, `b570611`, `ec3ffa4`) verified in git history.
