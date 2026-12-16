---
phase: 03-the-nine-forms
reviewed: 2026-12-16T12:32:40Z
depth: standard
files_reviewed: 18
files_reviewed_list:
  - apps/web/src/gallery/FormCard.tsx
  - apps/web/src/gallery/FormRenderer.tsx
  - apps/web/src/gallery/LivePreview.tsx
  - packages/forms/src/format/compact.test.ts
  - packages/forms/src/format/compact.ts
  - packages/forms/src/forms/arc-meter.test.ts
  - packages/forms/src/forms/arc-meter.ts
  - packages/forms/src/forms/baseline-band.test.ts
  - packages/forms/src/forms/bullet.ts
  - packages/forms/src/forms/flow.ts
  - packages/forms/src/forms/forms.test.ts
  - packages/forms/src/forms/stat-tile.test.ts
  - packages/forms/src/forms/status-list.ts
  - packages/forms/src/forms/tokens.ts
  - packages/forms/src/staleness/display-state.ts
  - packages/forms/src/tree/node.ts
  - packages/forms/src/twin/table-twin.test.ts
  - packages/forms/src/twin/table-twin.ts
findings:
  critical: 0
  warning: 4
  info: 5
  total: 9
status: issues_found
---

# Phase 3: Code Review Report (Gap-Closure Re-Review)

**Reviewed:** 2026-12-16T12:32:40Z
**Depth:** standard
**Files Reviewed:** 18
**Status:** issues_found

## Summary

Re-reviewed the 18 files changed by the Phase-3 gap-closure plans (03-06 render fixes, 03-07 twin
rewiring + real confidence, 03-08 baseline regen), as they exist on disk after the concurrent
Emberline commit (`cd49fc5`). The five targeted prior findings — CR-01, WR-01, WR-02, WR-03,
WR-04 — are all **genuinely fixed**, with regression tests pinning each fix (end-anchor assertions,
fraction-safe `compact()` cases, the `value: 5` arc-meter collision case, the real-confidence twin
test asserting "never 99%"). The twin-fallback module is deleted and `FormCard`/`LivePreview` now
render the unit-tested package `tableTwin` through `TWIN_PROJECTORS` — the single-twin requirement
(D-08) is structurally restored. The Emberline commit's touches to these files are cosmetic
(DESIGN_SYSTEM → DESIGN.md comment references) plus the theme-matrix baseline expansion; no
regression was introduced to the reviewed logic. No security issues: the renderer still has no
raw-HTML sink, text flows only through React children, and the only computed attribute (`d`) is
built from numeric fields.

Four fresh warnings, all in the same render-fidelity/losslessness families as the prior findings:
the hero figure's 48/64 px `fontSize` is silently dropped by the renderer (an explicit contract
conflict between three files' doc comments); the now-rendered package twin drops the status-list
`action` field, which is otherwise reachable only inside a `role="img"` SVG; the arc-meter's
center-positioned value/label never got the CR-01 anchor treatment and render start-anchored from
the box center; and prior WR-05 (bullet overflow tone) remains unfixed.

## Prior Findings Resolution

| Prior ID | Finding | Status | Evidence |
|----------|---------|--------|----------|
| CR-01 | Right-edge text clipped / flow legend outside viewBox | **RESOLVED** | `TextNode.anchor` added (`node.ts:92`); renderer emits `textAnchor` (`FormRenderer.tsx:128`); `anchor: 'end'` on bullet value (`bullet.ts:95`) and status-list value/action (`status-list.ts:52,63`); flow height derived from segment count (`flow.ts:90-91`); regression tests in `forms.test.ts:259-295`; baselines regenerated in pinned container (`f01355e`, re-expanded by `cd49fc5`). Caveat: the anchor sweep missed the arc-meter's centered text — see WR-03 below. |
| WR-01 | `compact()` corrupts fractional values ("12,.27") | **RESOLVED** | `groupThousands` splits integer/fraction before grouping (`compact.ts:32-45`); tests for `12.27`, `1284.5`, `-12.27`, `0.5` (`compact.test.ts:45-50`). |
| WR-02 | `tableTwin` fabricates hardcoded 99% confidence | **RESOLVED** | `DisplayState.confidence` carried (`display-state.ts:24,50`); twin renders `formatConfidence(display.confidence)` (`table-twin.ts:115-116`); test asserts the real 0.6 value and "never 99%" (`table-twin.test.ts:200-217`). |
| WR-03 | `TWIN_PROJECTORS` dead code; divergent non-lossless fallback twins | **RESOLVED** | `FormCard.resolveTwin` dispatches through `TWIN_PROJECTORS` (`FormCard.tsx:38-59`); `LivePreview` uses `TWIN_PROJECTORS.arcMeter` (`LivePreview.tsx:88`); `twin-fallback.ts` deleted (`5930d93`). The rendered twin is now the unit-tested one. Caveat: the package twin has its own losslessness gap for status-list actions — see WR-02 below. |
| WR-04 | Arc-meter track/fill token collision at low fractions | **RESOLVED** | `seqFillForArc` floors the fill at ramp index 1 (`tokens.ts:117-122`); arc-meter uses it (`arc-meter.ts:34`); collision test at value 5/100 (`arc-meter.test.ts:62-68`). |
| WR-05 | Bullet overflow tone defaults to 'serious' | **OPEN** | `bullet.ts:52` still reads `?? 'serious'`. Re-raised below as WR-04. |
| IN-01 | `TokenColor = string`; index casts; no-op `as StatusTone` | **OPEN** | `node.ts:18` still bare `string`; `flow.ts:29` `CAT[index] as string`; `status-list.ts:23` no-op cast. Re-raised below as IN-01. |
| IN-02 | Stale+error duplicate chips; face/twin wording divergence | **OPEN** | `display.ts:63-71` still emits both chips; `table-twin.ts:76-86` still gives error precedence. Re-raised below as IN-02 with a new flow-specific consequence. |
| IN-03 | Fallback twin delta formatting divergence | **RESOLVED** | Moot — `twin-fallback.ts` deleted with the WR-03 fix. |
| IN-04 | `formatValue` double ellipsis on pre-truncated text | **OPEN** | `value.ts:57` unchanged (file not in this review's scope; carry forward). |
| IN-05 | `culori` phantom dependency of apps/web | **OPEN** | `cvd-filter.ts:32-33` still imports `culori`; `apps/web/package.json` still does not declare it (file not in this review's scope; carry forward). |
| IN-06 | Comment/code mismatches (horizon-strip slot, bullet tick) | **OPEN** | `horizon-strip.ts:7,43` still index-colored under a "by slot" comment; `bullet.ts:65-75` tick still `INK.primary` under a "chrome hairline" comment. Bullet half re-raised below as IN-05. |

## Warnings

### WR-01: Hero figure renders at 18 px — the renderer silently drops `TextNode.fontSize`

**File:** `apps/web/src/gallery/FormRenderer.tsx:121-134`, `packages/forms/src/tree/node.ts:93-99`, `packages/forms/src/forms/hero.ts:47-57`
**Issue:** Three files make mutually contradictory claims, and the renderer's side wins at runtime:
- `node.ts:93-99` documents `fontSize` as "used ONLY by the hero figure … Keeping it on the node …
  makes the hero's ≥48 px scale first-class, serializable, testable data."
- `hero.ts:48-49` sets `fontSize: figureSize` (48/64) and says "the renderer honors fontSize
  directly rather than deriving it from the type scale."
- `FormRenderer.tsx:52-54` says "the renderer never sets a font size inline" — and the `text` case
  emits `x`, `y`, `className`, `textAnchor`, `fill` but **no `fontSize`**.

The result: the hero figure renders at `.wh-form-text--value`'s CSS size (**18 px**, gallery.css),
not the DESIGN.md §Type 48/64 px scale, and the hero tier (64) is indistinguishable from the other
tiers (48). The `forms.test.ts:53-62` invariant ("hero renders a figure ≥ 48 px at every tier")
passes only at the tree level, giving false confidence — the rendered SVG never honors it. The
hero's own geometry (`y: 28 + figureSize`, comparator at `y: 28 + figureSize + 24`) assumes the
tall figure, so the render also carries a large empty gap where the figure's ascent should be. The
03-08 regenerated baselines have pinned the 18 px hero, so — exactly as with the original CR-01 —
the visual gate now protects the defect. (This is pre-existing, not an Emberline regression:
`git log` shows the renderer never emitted fontSize; but the CR-01 fix added the per-node attribute
plumbing pattern this needs, and the baseline regen was the moment to catch it.)
**Fix:** Emit the override in the renderer's text case, mirroring the `anchor` treatment:

```tsx
<text
  ...
  textAnchor={node.anchor}
  fontSize={node.fontSize}
  fill={node.fill !== undefined ? colorVar(node.fill) : undefined}
>
```

Update the `FormRenderer.tsx:52-54` comment ("never sets a font size inline **except the hero
figure's explicit node override**"), add a render-level assertion (or an e2e check) that the hero
figure's rendered font-size is ≥ 48, and regenerate the hero baselines in the pinned container.

### WR-02: Status-list table twin drops the `action` field — reachable only inside a `role="img"` SVG (D-08)

**File:** `packages/forms/src/twin/table-twin.ts:213-225`, `packages/forms/src/forms/status-list.ts:55-65`
**Issue:** `StatusListInput.rows[].action?: string` (types.ts:116) is rendered on the SVG face as an
end-anchored chip ("Renew"/"Pay", `status-list.ts:55-65`) — but the twin maps each row to only
`[r.status, r.label, r.value ?? '']`. Because `FormRenderer` gives the `<svg>` `role="img"` +
`aria-label`, its internal `<text>` nodes are not exposed to assistive technology — so the action is
now a value "reachable only through a chart," which D-08/FORM-06 names as a hard requirement
violation. This matters more after the 03-07 rewiring: the package twin is now the one rendered
twin, so its gap is the product's gap. Neither `table-twin.test.ts` nor `forms.test.ts` exercises a
row with `action` through the twin (the face-side test at `forms.test.ts:271-283` does, which is how
the asymmetry slipped through).
**Fix:** Add the action column:

```ts
case 'status-list': {
  const rows = input.rows.map((r): readonly string[] => [
    r.status, r.label, r.value ?? '', r.action ?? '',
  ]);
  return {
    caption: 'Needs attention',
    columns: ['Status', 'Item', 'Value', 'Action'],
    rows,
    stateNote: stateInWords(display),
  };
}
```

Extend the status-list twin test with a row carrying `action: 'Renew'` and assert the blob contains
it.

### WR-03: Arc-meter value and label are start-anchored from the box center — the CR-01 anchor sweep missed them

**File:** `packages/forms/src/forms/arc-meter.ts:61-76`
**Issue:** The value text sits at `x: CENTER.cx` (80) and the label at the same x in a 160-wide
viewBox, with no `anchor` — so SVG's `start` default draws both rightward **from the center**. The
value ("72", or the live path's "12.27") renders visibly off-center under the arc, and a label of
moderate length reaches the right edge: the gallery fixture label "Battery health" (~14 chars at the
11 px label size) spans ≈80 px from x=80, touching/overrunning the 160 px viewBox edge, and the live
preview's "Daylight today" does the same. This is the same defect family as CR-01 (positioning
clearly intends centered text; the anchor is missing), and the 03-08 baselines have pinned the
off-center render. The 03-06 fix added `anchor` support and applied it to bullet and status-list
only.
**Fix:** Add `anchor: 'middle'` to both center-positioned text nodes:

```ts
const value: TextNode = { ..., x: CENTER.cx, y: CENTER.cy, anchor: 'middle', ... };
const label: TextNode = { ..., x: CENTER.cx, y: CENTER.cy + 18, anchor: 'middle', ... };
```

Add an arc-meter test asserting `anchor === 'middle'` on both nodes, and regenerate the arc-meter
baselines.

### WR-04: Bullet overflow tone still defaults to 'serious' — wrong for higher-is-better scales (carried from prior WR-05)

**File:** `packages/forms/src/forms/bullet.ts:51-52`
**Issue:** Unchanged from the prior review: `input.bands.find((b) => input.actual <= b.upTo)?.tone
?? 'serious'` paints an actual that exceeds every band — e.g. savings better than the best band —
with `--wh-status-serious` (red). The default encodes a lower-is-better assumption the
`BulletInput` contract doesn't express, and this was explicitly out of the 03-06/03-07 fix scope, so
it remains live.
**Fix:** Fall back to the last band's tone:

```ts
const actualTone: 'good' | 'warning' | 'serious' =
  input.bands.find((b) => input.actual <= b.upTo)?.tone ??
  input.bands[input.bands.length - 1]?.tone ??
  'serious';
```

Add a test with `actual > max` on a good-at-top band scale.

## Info

### IN-01: `TokenColor = string` and index casts persist (carried from prior IN-01)

**File:** `packages/forms/src/tree/node.ts:18`, `packages/forms/src/forms/flow.ts:29`, `packages/forms/src/forms/status-list.ts:23`
**Issue:** `TokenColor` is still a bare `string`, so a raw hex typechecks and only runtime tests
catch it; `CAT[index] as string` (flow) discards the `noUncheckedIndexedAccess` guard instead of
narrowing; `row.status as StatusTone` (status-list) is a no-op cast — `StatusListInput`'s status
union is already exactly `StatusTone`.
**Fix:** `export type TokenColor = `--wh-${string}`;` plus removal of the no-op cast; use a small
in-range helper for the clamped `CAT` indexing.

### IN-02: Multi-chip display states overlap the flow legend — the derived height reserves room for exactly one chip

**File:** `packages/forms/src/forms/flow.ts:88-94`, `packages/forms/src/forms/display.ts:63-81`
**Issue:** The CR-01 fix derives `boxHeight = legendBottom + 16`, which the comment says leaves
"16px below it for the age/chip row" — singular. `applyDisplayState` stacks chips upward by 12 px
per active state, so any TWO-state display (stale + error — which the gallery's `error` fixture
produces, per the still-open prior IN-02 — or forecast + provisional) puts the second chip at
`boxHeight - 16` = exactly the last legend row's baseline. The duplicate stale+error chips from
prior IN-02 and this overlap compound each other.
**Fix:** Resolve prior IN-02's precedence first (emit "last updated …" OR "as of …", mirroring
`stateInWords`); if multi-chip states remain possible, size the reserved bottom band from the
active-state count (`boxHeight = legendBottom + 4 + 12 * chipCount`).

### IN-03: `compact()` corrupts sub-1e-6 values via exponential `String()` notation

**File:** `packages/forms/src/format/compact.ts:32-45`
**Issue:** The WR-01 fix splits on `'.'`, but `String(1e-7)` is `"1e-7"` — no dot — so the grouping
loop treats `e-7` as digit positions: `compact(0.0000001)` → `"1,e-7"`. Not reachable today (the
live daylight path rounds to 2 decimals; fixtures are integers), but the function is the shared
formatter for all stat/hero/twin values, and the failure mode is the same silent-corruption class
WR-01 was.
**Fix:** Guard the sub-threshold branch: if the stringified value contains `e`, fall back to a
non-grouped fixed-notation rendering (e.g. `value.toFixed(…)` with trimmed zeros). Add a
`compact(1e-7)` test.

### IN-04: Horizon-strip twin exposes raw epoch milliseconds as the a11y text

**File:** `packages/forms/src/twin/table-twin.ts:226-238`
**Issue:** Now that the package twin is the rendered twin (03-07), the horizon-strip's lossless path
presents `Starts (epoch ms)` / `Ends (epoch ms)` columns with values like `1700003600000`. It is
technically lossless (and fixed the fallback's dropped `endsAt`), but a screen-reader user hears a
13-digit number — not a usable rendering of "when." The face shows proportional blocks; the twin is
supposed to be the full-fidelity *human* path.
**Fix:** Render relative offsets from `input.nowMs` ("in 1 h", "in 3 h", via a `formatAge`-style
helper) alongside or instead of the raw epochs; keep determinism by deriving only from `nowMs` and
the event fields.

### IN-05: Bullet target-tick comment still says "chrome hairline" while the stroke is `INK.primary` (carried from prior IN-06)

**File:** `packages/forms/src/forms/bullet.ts:65-75`
**Issue:** Unchanged: the comment promises a chrome hairline; the node uses `stroke: INK.primary` at
2 px. The theme-matrix baselines (now 6 themes after Emberline) pin whichever one ships, so deciding
against the canonical design doc before more baselines accumulate keeps the eventual churn small.
The horizon-strip half of prior IN-06 (index-colored blocks under a "by slot" comment) also remains,
in a file outside this review's scope.
**Fix:** Align comment and code per the canonical WidgetHub guide (post-Emberline), then regenerate
the bullet baselines if the token changes.

---

_Reviewed: 2026-12-16T12:32:40Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_
