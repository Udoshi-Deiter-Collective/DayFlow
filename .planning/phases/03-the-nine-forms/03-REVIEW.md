---
phase: 03-the-nine-forms
reviewed: 2026-12-16T08:38:50Z
depth: standard
files_reviewed: 57
files_reviewed_list:
  - apps/web/e2e/gallery-a11y.spec.ts
  - apps/web/e2e/gallery-visual.spec.ts
  - apps/web/package.json
  - apps/web/src/App.tsx
  - apps/web/src/gallery/builders.ts
  - apps/web/src/gallery/cvd-filter.test.ts
  - apps/web/src/gallery/cvd-filter.ts
  - apps/web/src/gallery/fixtures.ts
  - apps/web/src/gallery/FormCard.tsx
  - apps/web/src/gallery/FormRenderer.tsx
  - apps/web/src/gallery/gallery.css
  - apps/web/src/gallery/Gallery.tsx
  - apps/web/src/gallery/LivePreview.tsx
  - apps/web/src/gallery/TableTwinView.tsx
  - apps/web/src/gallery/twin-fallback.ts
  - apps/web/src/sentinel/ThemeSwitcher.tsx
  - apps/web/src/theme/ThemeProvider.tsx
  - apps/web/src/theme/useTheme.ts
  - apps/web/tsconfig.json
  - biome.json
  - docs/forms-matrix-policy.md
  - packages/forms/package.json
  - packages/forms/src/degrade/ladder.ts
  - packages/forms/src/format/age.ts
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
  - tools/grit/comparator-required.grit
  - tools/grit/fixtures/comparator-required.fixture.ts
  - tsconfig.json
findings:
  critical: 1
  warning: 5
  info: 6
  total: 12
status: issues_found
---

# Phase 3: Code Review Report

**Reviewed:** 2026-12-16T08:38:50Z
**Depth:** standard
**Files Reviewed:** 57
**Status:** issues_found

## Summary

Reviewed the nine-forms package (`packages/forms`), the gallery surface (`apps/web/src/gallery`,
theme provider, e2e specs), the matrix policy doc, and the Biome/GritQL gate wiring. The alpha demo
surface (`apps/web/public/alpha/**`) was excluded per scope.

The architectural discipline is genuinely strong and verified, not just asserted: all ten builders
are pure functions of `(input, tier, theme, display)` with no ambient clock or entropy anywhere in
the package; every tree color is a `--wh-*` token NAME; the comparator requirement is structural
(`QuantitativeInput`) with a GritQL backstop against `undefined`/`as any`/`as unknown as` escape
hatches (and the meta-test `comparator-gate.test.ts` exists as the fixture doc claims); the visual
spec implements exactly the 229-baseline matrix the policy doc sanctions; the CVD matrix is
recovered from culori rather than hand-typed and is cross-checked against culori's own output; no
`any`, no default exports, no raw-HTML sinks in the renderer.

However, inspecting the committed visual baselines against the builder geometry exposed a critical
rendering defect the pixel gate has now *codified*: right-edge-positioned text is clipped by the SVG
viewBox because the tree/renderer has no text-anchor support, so the bullet's value reads "42"
instead of "420" and status-list actions read "Re"/"Pa" — and the flow form's fifth legend row falls
entirely outside its fixed-height box. Additional warnings: `compact()` corrupts fractional inputs
("12,.27") on the live-preview path, the package `tableTwin` fabricates a hardcoded 99% confidence,
the gallery renders divergent fallback twins while the tested `TWIN_PROJECTORS` registry is dead
code (and two fallback twins are not lossless), the arc-meter track/fill collide at low fill
fractions, and the bullet's overflow tone defaults wrong for higher-is-better scales.

## Critical Issues

### CR-01: Form faces clip data text — the wrong number is displayed, and the visual baselines have pinned the defect

**File:** `packages/forms/src/forms/bullet.ts:88-95`, `packages/forms/src/forms/status-list.ts:44-63`, `packages/forms/src/forms/flow.ts:18,65-75`, `packages/forms/src/tree/node.ts:80-94`, `apps/web/src/gallery/FormRenderer.tsx:121-133`
**Issue:** Three confirmed manifestations, verified against the committed baselines in
`apps/web/e2e/__screenshots__/visual/`:

1. **Bullet value misreads 10× low.** `bullet.ts` places the value text at
   `x: BOX.width - 16` (224 of a 240-wide viewBox), clearly intending right alignment — but
   `TextNode` has no anchor field and `FormRenderer` never sets `text-anchor`, so SVG's default
   `start` anchor draws the 18px value rightward off the edge.
   `gallery-bullet-standard-lumen-light.png` shows the fixture value **420 rendered as "42"** with
   the trailing digit clipped. For a product whose core loop is "glance at a number," this is a
   displayed-data corruption, not a cosmetic nit.
2. **Status-list actions clipped to fragments.** `status-list.ts` places `value` at
   `BOX_WIDTH - PAD - 60` and `action` at `BOX_WIDTH - PAD` (x=248 of a 260-wide box).
   `gallery-status-list-standard-lumen-light.png` shows **"Renew" rendered as "Re" and "Pay" as
   "Pa"**.
3. **Flow drops its fifth legend row entirely.** `flow.ts` has a fixed `BOX.height` of 96 but
   stacks legend labels at `y = 64 + i*10`; the fifth label lands at y=104, outside the viewBox.
   `gallery-flow-hero-lumen-light.png` shows only Rent/Groceries/Transport/Dining — **"Other 160"
   is invisible**, violating the mandatory-direct-labels rule the file's own comment cites. With
   the 7+Other maximum, four of eight labels would be lost.

Because `--update-snapshots` captured these as the baselines, the FORM-01 "every form renders per
spec" gate now actively *protects* the defect: a fix will fail CI until baselines are regenerated,
and nothing will flag the clipping if it is never fixed.

**Fix:** Add an optional `anchor?: 'start' | 'middle' | 'end'` to `TextNode`, honor it in the
renderer, and use it for right-edge values/actions:

```ts
// tree/node.ts (TextNode)
readonly anchor?: 'start' | 'middle' | 'end';

// FormRenderer.tsx (text case)
<text ... textAnchor={node.anchor}>{node.content}</text>

// bullet.ts
const valueText: TextNode = { ..., x: BOX.width - 16, anchor: 'end', ... };
```

For flow, derive the box height from the segment count
(`height = BAR.y + BAR.height + 16 + segments.length * 10 + chipRoom`) instead of the fixed 96.
Then regenerate the affected baselines inside the pinned Playwright container and re-verify the
229 count against the policy doc.

## Warnings

### WR-01: `compact()` corrupts fractional values — the live arc-meter renders "12,.27"

**File:** `packages/forms/src/format/compact.ts:32-40`, `apps/web/src/gallery/LivePreview.tsx:34-42,66-73`
**Issue:** `groupThousands` assumes an integer: it slices `String(intValue)` into 3-char groups from
the right, so a decimal point is grouped as if it were a digit. Empirically confirmed with the exact
source logic: `compact(12.27)` → `"12,.27"`, `compact(1284.5)` → `"128,4.5"`. This is live-reachable
today: `LivePreview.daylightHours()` rounds to 2 decimal places (e.g. `12.27`) and feeds
`ArcMeterInput.value`, which `arcMeter` passes straight to `compact()` — the live arc-meter face,
its `ariaLabel`, and the fallback twin all render the corrupted string. Nothing in the deterministic
fixture matrix catches it because every fixture value is an integer.
**Fix:** Split the integer and fraction before grouping:

```ts
const groupThousands = (value: number): string => {
  const [int, frac] = String(value).split('.');
  const digits = int ?? '0';
  const parts: string[] = [];
  for (let i = digits.length; i > 0; i -= 3) {
    parts.unshift(digits.slice(Math.max(0, i - 3), i));
  }
  return frac !== undefined ? `${parts.join(',')}.${frac}` : parts.join(',');
};
```

Add unit tests for `compact(12.27)`, `compact(1284.5)`, and a negative fractional value.

### WR-02: `tableTwin` fabricates a hardcoded 99% confidence for every forecast

**File:** `packages/forms/src/twin/table-twin.ts:115`
**Issue:** `if (display.forecast) rows.push(['Confidence', `${formatConfidence(0.99)} (forecast)']);`
— the literal `0.99` is invented. `DisplayState` carries only the boolean `forecast`, not the actual
confidence, so every forecast twin reports "99%" regardless of the real value (the gallery's
forecast fixture uses confidence 0.6, which should read 60%). The twin is the a11y path of record;
printing a fabricated precision number is worse than printing none.
**Fix:** Either carry `confidence: number` on `DisplayState` (set in `computeDisplayState`, where
the real value is available) and render `formatConfidence(display.confidence)`, or drop the row and
rely on the existing `stateInWords` "forecast" note. Do not ship a constant.

### WR-03: `TWIN_PROJECTORS` is dead code — the gallery renders divergent fallback twins, two of which are not lossless

**File:** `apps/web/src/gallery/builders.ts:135-149`, `apps/web/src/gallery/FormCard.tsx:46-58`, `apps/web/src/gallery/twin-fallback.ts:141-155,171-193`
**Issue:** `builders.ts` wires `TWIN_PROJECTORS` to the package's tested `tableTwin`, but a
repo-wide search confirms nothing consumes it — `FormCard.resolveTwin` and `LivePreview` import the
`twin-fallback.ts` projectors directly. So the twin implementation that is unit-tested for
losslessness (`table-twin.test.ts`) is not the one users and the e2e a11y proof actually see, and
the two implementations have already diverged:
- `heatGridTwin` (fallback) is self-described "lossless-but-summarised" — peak-per-row only — while
  the package twin lists every cell. D-08 ("no value reachable only through a chart") is a hard
  requirement, and the rendered path violates it for heat-grid.
- `horizonStripTwin` (fallback) drops `endsAt` entirely: event duration is encoded in the SVG as
  block width but is unreachable in the rendered twin. It also prints a negative "Starts in"
  (e.g. "-30 min") for in-progress events.
- Captions/content differ ("What needs me" vs "Needs attention"; flow share % present only in the
  package twin), so a later switch-over will churn baselines and a11y snapshots.
**Fix:** Point `FormCard.resolveTwin` at `TWIN_PROJECTORS` (keeping the fallback only as the
explicit `undefined`-entry floor the registry was designed for), or delete `TWIN_PROJECTORS` and
make the fallbacks lossless (full cell list for heat-grid; start/end/duration for horizon-strip).
One twin implementation must be both the tested one and the rendered one.

### WR-04: Arc-meter track and fill collide at low fill fractions — the named invariant breaks exactly at extreme values

**File:** `packages/forms/src/forms/tokens.ts:104-108`, `packages/forms/src/forms/arc-meter.ts:31-57`
**Issue:** `seqTrackFor` computes `Math.max(0, fillIndex - 2)`. When `seqStep(fraction)` resolves to
index 0 (`fraction < ~0.083`, e.g. battery at 5/100), the track is `--wh-seq-blue-100` and the fill
is also `--wh-seq-blue-100` — identical tokens, so the filled portion is indistinguishable from the
track and the meter reads as empty-with-no-fill. This violates the product's named invariant ("the
track is a LIGHTER step of the same ramp" — it is the *same* step here), precisely at the low
extreme where the reading matters most. The invariant test only exercises value 60, so it never
sees the collision.
**Fix:** Floor the *fill*, not just the track: e.g. `seqStep` for the arc fill should never return
index 0 when a track exists (`const fillIndex = Math.max(1, …)` for the arc-meter path), or
`seqTrackFor` should guarantee separation by construction and the builder should bump the fill one
step when `fill === track`. Extend `arc-meter.test.ts` with a `value: 5` case asserting
`track !== fill`.

### WR-05: Bullet overflow tone defaults to 'serious' — wrong for higher-is-better scales, including the project's own fixture

**File:** `packages/forms/src/forms/bullet.ts:51-52`
**Issue:** `input.bands.find((b) => input.actual <= b.upTo)?.tone ?? 'serious'` assumes exceeding
every band is bad. Band order is caller-defined; for the gallery's own "Monthly savings" fixture
(serious ≤300, warning ≤500, good ≤600), an actual of 700 — *better than the best band* — would
paint the bar `--wh-status-serious` (red). The default encodes a lower-is-better assumption the
type contract doesn't express.
**Fix:** Fall back to the tone of the *last* band (the band containing `max`) rather than a
hardcoded `'serious'`:

```ts
const actualTone =
  input.bands.find((b) => input.actual <= b.upTo)?.tone ??
  input.bands[input.bands.length - 1]?.tone ??
  'serious';
```

Add a test with actual > max on a good-at-top band scale.

## Info

### IN-01: `TokenColor = string` — the token-name rule is not structurally enforced, and index casts mask `noUncheckedIndexedAccess`

**File:** `packages/forms/src/tree/node.ts:18`, `packages/forms/src/forms/flow.ts:29`, `packages/forms/src/forms/horizon-strip.ts:44`, `packages/forms/src/forms/status-list.ts:23`
**Issue:** `TokenColor` is a bare `string`, so a raw hex typechecks fine and only runtime tests
catch it. A template-literal type makes the project rule compile-time:
`` export type TokenColor = `--wh-${string}`; ``. Relatedly, `CAT[index] as string` /
`CAT[i % CAT.length] as string` casts discard the `undefined` that `noUncheckedIndexedAccess`
surfaces instead of narrowing (the indices are provably in range, but `as TokenColor` after the
template-literal change — or a small `at()`-with-fallback helper — keeps the guard honest). The
`row.status as StatusTone` cast in status-list is a no-op (the types are already identical) and can
be deleted.
**Fix:** Adopt the template-literal `TokenColor`; remove the no-op cast.

### IN-02: Stale + error produces duplicate age chips, and the SVG chip stack disagrees with the twin's wording

**File:** `packages/forms/src/forms/display.ts:63-71`, `packages/forms/src/twin/table-twin.ts:76-86`
**Issue:** When a source error coexists with staleness (the gallery's `error` fixture: observed 2
days ago, 1h cadence → both true), `applyDisplayState` renders *both* "as of 2 days ago" and
"last updated 2 days ago" chips. `stateInWords` in the twin gives error precedence (`else if`), so
the rendered face and its twin describe the same state differently.
**Fix:** Mirror the twin's precedence in `applyDisplayState`: emit the "last updated …" chip when
`display.error`, else the "as of …" chip when stale.

### IN-03: Fallback twin delta formatting diverges from the package (`−` vs `-`, `+0` vs `0`)

**File:** `apps/web/src/gallery/twin-fallback.ts:68-71`, `packages/forms/src/forms/builder.ts:54`, `packages/forms/src/twin/table-twin.ts:65`
**Issue:** `statTileTwin` renders negative deltas with Unicode minus U+2212 and renders zero as
"+0"; the package's `signed`/`signedDelta` use ASCII "-" and render zero as "0". Harmless today,
but it means twin text assertions and baselines will churn whenever WR-03 is resolved.
**Fix:** Reuse the package's `signed()` (it is exported) instead of reimplementing the sign logic.

### IN-04: `formatValue` can emit a double ellipsis for pre-truncated long text

**File:** `packages/forms/src/format/value.ts:57`
**Issue:** `value.truncated ? `${truncate(value.v)}…` : truncate(value.v)` — `truncate()` already
appends "…" when the content exceeds 80 chars, so a source-truncated string longer than 80 chars
renders "……".
**Fix:** `const base = truncate(value.v); return value.truncated && !base.endsWith('…') ? `${base}…` : base;`
(and keep the inspector copy in sync, per the module's verbatim-port contract).

### IN-05: `culori` is a phantom dependency of apps/web, imported from under `src/`

**File:** `apps/web/src/gallery/cvd-filter.ts:32-33`, `apps/web/package.json:22-28`
**Issue:** `cvd-filter.ts` imports `culori`, which is declared only in the workspace root's
devDependencies (and in `packages/tokens`) — not in `apps/web/package.json`. It resolves today via
root-level hoisting, but that is pnpm-layout luck, not a contract. Additionally, the module's
"nothing here ships in the product bundle" guarantee rests solely on tree-shaking: the file lives in
`src/gallery/` next to product modules, and one accidental import from app code would silently pull
a color-science library (and a runtime CVD transform, "a defect" by the file's own definition) into
the bundle.
**Fix:** Declare `culori` (and `@types/culori`) in `apps/web` devDependencies, or move
`cvd-filter.ts` + its unit test under `apps/web/e2e/` where its only consumer lives — the latter
also makes the zero-runtime-cost claim structural.

### IN-06: Comment/code mismatches: horizon-strip "categorical by slot" is actually by array index; bullet "chrome hairline" tick is ink-primary

**File:** `packages/forms/src/forms/horizon-strip.ts:7,44`, `packages/forms/src/forms/bullet.ts:65-75`
**Issue:** (a) The horizon-strip header says "Event blocks are categorical by slot", but the fill is
`CAT[i % CAT.length]` — list position, not a stable entity slot (events have no slot field, so
removing an event repaints its successors — the exact repaint the flow builder's §Categorical rule
forbids for entities). If index coloring is intentional for transient events, say so in the comment;
otherwise add a slot to the event input. (b) The bullet target-tick comment says "a chrome
hairline", but the stroke is `INK.primary` at 2px. Either use `CHROME.baseline` or fix the comment —
whichever the DESIGN_SYSTEM actually specifies — since the visual matrix will pin whichever one
ships.
**Fix:** Align comment and code in both places; prefer deciding against DESIGN_SYSTEM.md before
baselines accumulate.

---

_Reviewed: 2026-12-16T08:38:50Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_
