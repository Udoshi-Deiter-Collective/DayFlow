---
phase: 03-the-nine-forms
reviewed: 2026-12-17T01:44:10Z
depth: standard
files_reviewed: 61
files_reviewed_list:
  - apps/web/e2e/gallery-a11y.spec.ts
  - apps/web/e2e/gallery-render-size.a11y.spec.ts
  - apps/web/e2e/gallery-visual.spec.ts
  - apps/web/package.json
  - apps/web/src/App.tsx
  - apps/web/src/gallery/builders.ts
  - apps/web/src/gallery/cvd-filter.test.ts
  - apps/web/src/gallery/cvd-filter.ts
  - apps/web/src/gallery/fixtures.ts
  - apps/web/src/gallery/FormCard.tsx
  - apps/web/src/gallery/FormRenderer.test.ts
  - apps/web/src/gallery/FormRenderer.tsx
  - apps/web/src/gallery/gallery.css
  - apps/web/src/gallery/Gallery.tsx
  - apps/web/src/gallery/LivePreview.tsx
  - apps/web/src/gallery/TableTwinView.tsx
  - apps/web/src/sentinel/ThemeSwitcher.tsx
  - apps/web/src/theme/ThemeProvider.tsx
  - apps/web/src/theme/useTheme.ts
  - apps/web/tsconfig.json
  - biome.json
  - docs/forms-matrix-policy.md
  - packages/forms/package.json
  - packages/forms/src/degrade/ladder.ts
  - packages/forms/src/format/age.ts
  - packages/forms/src/format/compact.test.ts
  - packages/forms/src/format/compact.ts
  - packages/forms/src/format/value.ts
  - packages/forms/src/forms/arc-meter.test.ts
  - packages/forms/src/forms/arc-meter.ts
  - packages/forms/src/forms/baseline-band.test.ts
  - packages/forms/src/forms/baseline-band.ts
  - packages/forms/src/forms/builder.ts
  - packages/forms/src/forms/bullet.ts
  - packages/forms/src/forms/display.ts
  - packages/forms/src/forms/flow.ts
  - packages/forms/src/forms/forms.test.ts
  - packages/forms/src/forms/heat-grid.ts
  - packages/forms/src/forms/hero.ts
  - packages/forms/src/forms/horizon-strip.ts
  - packages/forms/src/forms/sparkline.ts
  - packages/forms/src/forms/stat-tile.test.ts
  - packages/forms/src/forms/stat-tile.ts
  - packages/forms/src/forms/status-list.ts
  - packages/forms/src/forms/tokens.ts
  - packages/forms/src/forms/tree-walk.ts
  - packages/forms/src/forms/types.ts
  - packages/forms/src/index.ts
  - packages/forms/src/staleness/display-state.ts
  - packages/forms/src/tree/form-ids.ts
  - packages/forms/src/tree/node.ts
  - packages/forms/src/twin/table-twin.test.ts
  - packages/forms/src/twin/table-twin.ts
  - packages/forms/tsconfig.json
  - packages/forms/tsconfig.test.json
  - packages/forms/vitest.config.ts
  - packages/tokens/generated/themes.css
  - packages/tokens/src/themes/foundation.ts
  - tools/grit/comparator-required.grit
  - tools/grit/fixtures/comparator-required.fixture.ts
  - tsconfig.json
findings:
  critical: 0
  warning: 4
  info: 9
  total: 13
status: issues_found
---

# Phase 3: Code Review Report

**Reviewed:** 2026-12-17T01:44:10Z
**Depth:** standard
**Files Reviewed:** 61
**Status:** issues_found

## Summary

Re-review of the full phase-3 surface at the final HEAD (`4c22665`, after the round-4 producer
commit `b4f3aba` and the 343-baseline re-bless `bd5b861`). Two listed files carry uncommitted
Phase-5 working-tree drift (`apps/web/src/sentinel/ThemeSwitcher.tsx`, root `tsconfig.json`); both
were reviewed as committed at HEAD via `git show`, and neither has committed-code findings.

The core constraints hold cleanly across all 61 files:

- **Determinism:** zero `Date.now()` / `Math.random()` / `new Date()` anywhere in
  `packages/forms/src` (grep-verified); all time flows through injected `nowMs` / `FIXED_NOW_MS`.
- **Comparator gate (FORM-02):** `comparator` is structurally required on `QuantitativeInput`
  (`packages/forms/src/forms/types.ts:41`); the GritQL plugin covers the `undefined` / `as any` /
  `as unknown as` escape hatches, is scoped to `packages/forms/**` in `biome.json:51`, and the only
  `as any` in the package is a staged string literal inside the gate's own meta-test.
- **Closed form union (ADR-0009):** `FORM_IDS` contains exactly the nine forms + hero; no
  pie/donut/dual-axis is reachable.
- **Token-colored SVG:** every fill/stroke in every builder is a `--df-*` token name; the renderer
  resolves via `var()`; all token families the builders use exist in every theme block of
  `packages/tokens/generated/themes.css` (including the new `--df-space-container-max`).
- **Strictness/exports:** `tsconfig.base.json` has `strict` + `noUncheckedIndexedAccess` +
  `exactOptionalPropertyTypes`; no default exports outside the biome-exempted config files; no
  debug artifacts, no hardcoded secrets, no injection surfaces (the persisted theme is validated
  against `THEME_IDS` before use — the T-03-10 guard holds).
- **Matrix policy ↔ spec agreement:** `gallery-visual.spec.ts` emits exactly 300 + 24 + 18 + 1 =
  343 baselines with collision-free snapshot names, matching `docs/forms-matrix-policy.md`.

No critical issues. Four warnings (one real logic flaw in the horizon-strip label-lane algorithm,
one committed-code dependency on uncommitted Phase-5 CSS, one incomplete comparator caption on the
heat grid, one latent formatter edge case) and nine informational items.

## Warnings

### WR-01: Horizon-strip lane-1 collision tracker is written but never read — clustered labels can overlap

**File:** `packages/forms/src/forms/horizon-strip.ts:47-78`
**Issue:** The two-lane label stagger only consults `laneRight[0]` when assigning a lane
(`const lane = leftEdge >= (laneRight[0] as number) + 6 ? 0 : 1;` at line 76). `laneRight[1]` is
updated at line 77 but never read — a dead store. Any two (or more) events whose labels both fail
the lane-0 clearance test are all dropped into lane 1 at the same `labelY`, so their labels overlap
horizontally on dense horizons (e.g. three events starting within the same hour with
moderate-length labels). The module header promises "collision-free staggered labels", and the
cross-form collision test in `forms.test.ts` only exercises three well-spread events, so it never
trips this. Additionally, the algorithm assumes events arrive sorted by `startsAt` (the lane
cursors only grow rightward), but `horizonStrip` never sorts `input.events`, so unsorted input
degrades lane assignment further.
**Fix:**
```ts
const ordered = input.events.slice().sort((a, b) => a.startsAt - b.startsAt);
// ...
// Consult BOTH lane cursors; prefer lane 0, fall back to a clear lane 1, else truncate/elide.
const lane0Clear = leftEdge >= (laneRight[0] as number) + 6;
const lane1Clear = leftEdge >= (laneRight[1] as number) + 6;
const lane = lane0Clear ? 0 : lane1Clear ? 1 : 0;
laneRight[lane] = Math.max(laneRight[lane] as number, rightEdge);
```
Add a regression case to `forms.test.ts` with 3+ events clustered inside one hour.

### WR-02: FormCard state badges reference CSS classes that do not exist at HEAD (defined only in uncommitted Phase-5 `ui/shell.css`)

**File:** `apps/web/src/gallery/FormCard.tsx:23-29, 112`
**Issue:** `STATE_BADGE_TONE` maps every data state to `df-badge--neutral|info|warning|error|brand`
and the card renders `` <span className={`df-badge ${...}`}> ``. At HEAD,
`git grep "df-badge" HEAD -- '**/*.css'` finds **no definitions** — the only definitions live in
the untracked Phase-5 file `apps/web/src/ui/shell.css`, which is not imported by any committed
module either. Every gallery specimen's state badge therefore renders as a completely unstyled
inline span, contradicting the component's own doc-comment ("clean Emberline metadata badges").
Consequence: the 343 freshly re-blessed visual baselines (`bd5b861`) encode the *unstyled* badge
rendering, which guarantees another full-matrix re-bless the moment Phase 5 lands and styles these
classes — exactly the baseline churn the matrix policy exists to control.
**Fix:** Either (a) add the `.df-badge` / `.df-badge--*` rules to `gallery.css` now (phase-3 owns
its own chrome; the needed `--df-ui-*-container` token pairs already exist), or (b) drop the badge
classes from `FormCard.tsx` until Phase 5 ships its shell CSS — but do not leave committed markup
pointing at CSS that exists only in an uncommitted worktree.

### WR-03: Heat grid renders no comparator caption for `target` / `priorPeriod` comparator kinds

**File:** `packages/forms/src/forms/heat-grid.ts:102-112`
**Issue:** Every other quantitative builder captions all four `ComparatorSpec` kinds
(`bullet.ts:21-34`, `arc-meter.ts:28-40`, `sparkline.ts:18-30`, `baseline-band.ts:19-32`,
`hero.ts:15-27`, and stat-tile via `comparatorPeriod`). The heat grid only emits comparator text
for `baseline` and `normative` kinds — and even then only the bare `label`, not the band values. A
heat grid constructed with a `target` or `priorPeriod` comparator (both legal per `HeatGridInput`)
shows no "compared to what?" anywhere on its face, silently weakening the FORM-02 visual intent for
two of the four comparator kinds. The gallery fixture happens to use `baseline`, so no test or
baseline catches it.
**Fix:**
```ts
// heat-grid.ts — handle all four kinds like the other builders:
const comparatorCaption = (c: ComparatorSpec): string => {
  switch (c.kind) {
    case 'baseline':    return c.label;
    case 'normative':   return c.label;
    case 'target':      return `${c.label}: ${compact(c.value)}`;
    case 'priorPeriod': return `vs ${c.period}`;
  }
};
children.push({ kind: 'text', content: comparatorCaption(input.comparator), /* x/y/anchor as today */ });
```

### WR-04: `compact()` corrupts sub-micro magnitudes and NaN (scientific-notation strings reach the grouping loop)

**File:** `packages/forms/src/format/compact.ts:32-45`
**Issue:** `groupThousands` splits `String(value)` on `'.'` and comma-groups the "integer" part.
For `0 < |n| < 1e-6` JavaScript stringifies in scientific notation (`String(1e-7) === '1e-7'`), so
the grouping loop emits `"1,e-7"`; `compact(NaN)` returns `"NaN"` and `compact(Infinity)` returns
`"Infinity"` unflagged. No current producer feeds such values (the live daylight path rounds to two
decimals), but `compact` is the shared display formatter for every form face, and `LivePreview`
feeds it store-derived numbers — this is a latent render-correctness gap of the same family as the
fixed `'12,.27'` defect (WR-01 of the previous round).
**Fix:**
```ts
export const compact = (n: number, opts?: CompactOptions): string => {
  if (!Number.isFinite(n)) return '—'; // or throw in dev: fail loudly on non-finite input
  const abs = Math.abs(n);
  const body = abs > 0 && abs < 1e-6
    ? abs.toFixed(6).replace(/0+$/, '')
    : compactMagnitude(abs);
  // ...
};
```
Add test cases for `compact(1e-7)` and `compact(Number.NaN)`.

## Info

### IN-01: gallery.css ↔ Gallery.tsx markup drift — dead selectors and unstyled class names

**File:** `apps/web/src/gallery/gallery.css:15-77, 89-99` and `apps/web/src/gallery/Gallery.tsx:81-92`
**Issue:** `gallery.css` defines `.gallery-filters*` (lines 15-50), `.gallery-filter-btn*`
(52-77, plus the reduced-motion block at 350) and `.gallery-section__head` /
`.gallery-section__head > h2` (89-99) — none of which match any committed markup (there is no
filter bar, and the section `<h2>` is a direct child of `.gallery-section`, so the h2 rule never
applies and section headings paint at browser defaults). Conversely, `Gallery.tsx` emits
`gallery__lede`, `gallery-header`, and `gallery-nav` class names that no stylesheet defines.
**Fix:** Delete the dead filter-bar/`__head` rules (or re-wrap the h2 in a `gallery-section__head`
div if that styling was intended), and either style or drop the three unstyled class names.

### IN-02: Inconsistent minus glyph in stat-tile delta formatting

**File:** `packages/forms/src/forms/stat-tile.ts:18-23`
**Issue:** `formatDelta` uses the Unicode minus `'−'` (U+2212) for `|delta| ≥ 1000` but falls back
to `signed()` (ASCII `'-'` via `String(delta)`) below 1000, and `compact()` itself emits ASCII
`'-'`. A board can show `−1,204` and `-999` side by side.
**Fix:** Pick one glyph — e.g. `const sign = delta > 0 ? '+' : '−';` and build both branches from
it (or use ASCII everywhere to match `compact`).

### IN-03: Horizon-strip renders a phantom 8 px block for fully-past events and miscounts "upcoming"

**File:** `packages/forms/src/forms/horizon-strip.ts:52-53, 155`
**Issue:** An event with `endsAt < nowMs` maps to `x0 === x1 === TRACK.x`, so
`blockW = Math.max(8, -2) = 8` paints a phantom block pinned at the Now marker. The ariaLabel
`` `${input.events.length} upcoming events` `` counts past events too, and reads "1 upcoming
events" for a single event.
**Fix:** Filter `events.filter((e) => e.endsAt > now)` before rendering/counting, and pluralize:
`` `${n} upcoming event${n === 1 ? '' : 's'}` ``.

### IN-04: Stale geometry math in the flow-height test comment

**File:** `packages/forms/src/forms/forms.test.ts:316-318`
**Issue:** The comment derives the 5th legend baseline as `20 + 28 + 16 + 4*10 = 104`, but the
current constants (`BAR.y=28`, `BAR.height=22`, legend start `+20`, `LEGEND_PITCH=18`) put it at
`70 + 4*18 = 142`. The assertion (`height > 104`) still passes but no longer pins what the comment
claims.
**Fix:** Update the comment and tighten the bound to `expect(tree.height).toBeGreaterThan(142)`.

### IN-05: Unnecessary type assertion in status-list

**File:** `packages/forms/src/forms/status-list.ts:24`
**Issue:** `const tone = row.status as StatusTone;` — `row.status` is already exactly the
`'good' | 'warning' | 'serious' | 'critical'` union that `StatusTone` names; the assertion is a
no-op that weakens the no-cast discipline the comparator gate enforces elsewhere in the package.
**Fix:** `const tone: StatusTone = row.status;`

### IN-06: UMD-global `React.KeyboardEvent` type reference instead of a named type import

**File:** `apps/web/src/gallery/FormCard.tsx:92`
**Issue:** `(e: React.KeyboardEvent<HTMLButtonElement>)` resolves through the `@types/react` UMD
global namespace — the file otherwise uses named imports only (`import { type JSX, ... } from
'react'`). It compiles, but is inconsistent with the project's named-import convention.
**Fix:** `import { type KeyboardEvent, ... } from 'react';` and type the handler as
`KeyboardEvent<HTMLButtonElement>`.

### IN-07: LivePreview duplicates its empty-state JSX; live arc-meter face drops the non-`%` unit

**File:** `apps/web/src/gallery/LivePreview.tsx:55-61, 94-99` and `packages/forms/src/forms/arc-meter.ts:23-26`
**Issue:** The identical "No sky.daylight signal yet" paragraph (with the same
`data-testid="live-empty"`) is copy-pasted in two branches. Separately, `formatArcValue` only
appends the unit when it is `'%'`, so the live daylight arc paints "12.27" with no "h" on the face
(the twin carries the unit, so this is not a losslessness violation — a face-polish gap).
**Fix:** Extract a shared `EmptyState` element and reuse it. In `formatArcValue`, render any unit:
`input.unit ? (input.unit === '%' ? `${num}%` : `${num} ${input.unit}`) : num`.

### IN-08: `signed()` / `signedDelta()` duplicate the same one-liner across modules

**File:** `packages/forms/src/forms/builder.ts:54` and `packages/forms/src/twin/table-twin.ts:65`
**Issue:** Identical signed-delta formatters exist in both modules; if the sign convention ever
changes (see IN-02), face and twin can drift apart.
**Fix:** Have `table-twin.ts` import `signed` from `../forms/builder.js` (it already imports from
`../forms/types.js`).

### IN-09: `apps/web/e2e/**` is typechecked by no tsconfig project

**File:** `apps/web/tsconfig.json:20` (include: `src/**` only) and root `tsconfig.json`
**Issue:** No tsconfig in the solution covers `apps/web/e2e/*.spec.ts`, so `pnpm typecheck`
(`tsc -b`) never sees the three gallery specs — including the cross-boundary import of
`../src/gallery/cvd-filter.js` and the in-page CVD-injection code. Playwright transpiles without
typechecking, so a type error there surfaces only at e2e runtime. This pattern predates phase 3
(`a11y.spec.ts`, `visual.spec.ts`), but the phase added substantially more typed logic to it.
**Fix:** Add an `apps/web/tsconfig.e2e.json` (`include: ["e2e/**/*.ts"]`, `types: ["node"]`,
referencing `./tsconfig.json`) and list it in the root solution references.

---

_Reviewed: 2026-12-17T01:44:10Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_
