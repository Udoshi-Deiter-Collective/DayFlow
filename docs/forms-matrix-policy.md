# Forms visual-regression matrix policy (D-10)

This document is the **named, written rationale** for the structured pruning of the nine-forms
visual-regression matrix. It is the policy half of the "what CI screenshots is what a human
inspects" contract (D-03); the executable half is `apps/web/e2e/gallery-visual.spec.ts`, which
implements exactly the matrix described here. The spec and this doc MUST agree — the expected
baseline count below is the tripwire for a combinatorial regression (RESEARCH Pitfall 3): if the
spec starts emitting more baselines than this doc sanctions, the count delta is visible in review.

Pruning here follows the same discipline as the palette validator's exemptions: nothing is cut
silently. Every dimension that is *not* fully crossed carries a reason stating why the cut cannot
hide a distinct defect.

## The dimensions

| Dimension | Values | Count |
|-----------|--------|-------|
| Form | stat-tile, bullet, arc-meter, sparkline, baseline-band, horizon-strip, flow, heat-grid, status-list, hero | 10 |
| Size tier | hero, primary, standard, compact, shelved | 5 |
| Theme | lumen-light, lumen-dark, paper-light, carbon-dark, emberline-light, emberline-dark | 6 |
| Data state | normal, forecast, stale, error, provisional | 5 |
| CVD | protanopia, deuteranopia, tritanopia | 3 |
| Reduced motion | reduce (only where motion exists) | 1 |

**Reference tier:** `standard`. It is the mid-point of the degradation ladder — large enough that
every mark (bands, ticks, envelopes, chips) is present and legible, small enough to be representative
of the common board slot. Tier-independent dimensions (data state, CVD) are captured here and only
here.

## The core grid — fully crossed, no pruning

**Form × tier × theme.** `10 × 5 × 6 = 300` baselines.

These three dimensions INTERACT, so none can be collapsed:

- Form shape changes by **tier** — this is the FORM-04 degradation ladder made pixel-visible (a
  `standard` arc-meter is a ring; a `shelved` one degrades to a stat-like glyph). A tier is a
  distinct geometry, not a scale of the same geometry.
- Color changes by **theme** — each of the six themes has its own independently validated palette
  (FORM-07). The same form in `lumen-dark` and `carbon-dark` are different pixels on purpose.

Because the shape (tier) and the color (theme) vary orthogonally and both are load-bearing, the full
`form × tier × theme` cross is captured with no cut. This is the bulk of the matrix and the home of
the FORM-01 "every form renders per spec at every size tier in all six themes" gate.

The Plan-02 named invariants live here as pixels: the **arc track is a lighter step of the same blue
ramp, never gray** (arc-meter columns), and a **forecast is visually distinct from a measurement**
(the forecast data state, below).

## Pruned dimensions — each with its rationale

### Data states → reference tier only, per theme

`normal, forecast, stale, error, provisional` captured on the `standard` tier, per theme.
`5 states × 6 themes = 30` baselines (the `normal` reference specimen overlaps the core grid; the
four non-normal states are the net addition — see the count reconciliation).

**Rationale (tier-independent):** a data state changes a *treatment overlaid on* the mark — stale
dims the whole form to 60 % opacity and adds an age chip; forecast dashes the data line and adds a
"forecast" label; error dims and keeps the last-known value with a "last updated" chip; provisional
dots the envelope. None of these treatments changes with tier: a dashed forecast line is dashed at
`hero` exactly as at `shelved`. Capturing all five states at all five tiers would multiply the
baseline count by five while every added baseline differs from a `standard`-tier capture only in the
form geometry already covered by the core grid. The state treatment is the thing under test, and it
is tier-invariant, so one representative tier proves it. It is captured **per theme** because the
chip/label ink and the dim interact with each theme's surface tokens.

### CVD → reference tier only, per theme

`protanopia, deuteranopia, tritanopia` captured on the `standard` tier, per theme, via a capture-time
`feColorMatrix` (D-11, `cvd-filter.ts`). `3 CVD × 6 themes = 18` baselines.

**Rationale (tier-independent, theme-dependent):** CVD simulation is a pure color transform applied
to the rendered pixels. It does not depend on form geometry, so it is tier-independent — one
reference tier suffices. It MUST run **per theme** because each theme ships its own validated
categorical palette, and the whole point of the CVD capture is to confirm that palette's separation
survives a dichromat's vision (the texture/label identity channels remain legible). The filter is
injected at screenshot time only (zero product-runtime cost); the authoritative numeric CVD gate
remains the OKLab palette validator from Phase 1 (this capture is the texture/label complement to
that numeric separation check — dual coverage, T-03-16).

**ADR-0011 exemption:** the slot-4 / slot-5 tritanopia pair (yellow `#eda100` / magenta `#e87ba4`)
separates below the ΔE ≥ 8 floor (7.5 light / 6.06 dark) and carries the single recorded, dated
exemption in `packages/tokens/palette-exemptions.json`; rule-5 texture and mandatory direct labels
supply the non-color identity channel for that one pair. **Any other** CVD failure, on any other
pair or future theme, fails globally — the exemption is scoped to exactly that `ruleId + themeId +
subject` and is not a licence to weaken the gate.

### Reduced motion → one reference specimen only

`reduce` captured on exactly one reference specimen (`stat-tile` / `standard` / `normal`), in the
default theme. `1` baseline.

**Rationale (no form motion exists):** the nine forms are static SVG — there is no animation, no
transition, no looping anywhere in a form's rendered tree (the forms are pure data, D-05). The only
motion in the whole gallery is a 150 ms `background-color` transition on the flip-toggle button's
hover state, which (a) is chrome, not a form, (b) only fires on `:hover`, which a full-page
screenshot never triggers, and (c) is already frozen by the Playwright config's
`animations: 'disabled'`. A static specimen cannot differ between `no-preference` and `reduce`, so
capturing reduced-motion across the matrix would produce pure duplicate baselines. We keep exactly
**one** reduced-motion capture as a live tripwire: if a future form ever introduces motion, this
single baseline makes the reduced-motion obligation visible rather than silently unenforced.

## Expected baseline count

| Group | Formula | Baselines |
|-------|---------|-----------|
| Core grid (form × tier × theme) | 10 × 5 × 6 | 300 |
| Data states, net of the `normal` reference overlap (4 non-normal × theme) | 4 × 6 | 24 |
| CVD (3 × theme) | 3 × 6 | 18 |
| Reduced motion (one reference specimen) | 1 | 1 |
| **Total** | | **343** |

The `normal` state on the `standard` tier is part of the core grid, so the data-state group adds
only the four non-normal states per theme (24). A screenshot count other than **343**
after a spec change is a structural signal: either coverage was lost (a form/tier/theme/state/CVD
dropped) or the combinatorial explosion this policy exists to prevent has crept back in. Reconcile
the spec with this table before updating baselines.

## Generation

Baselines are generated INSIDE the pinned `mcr.microsoft.com/playwright:v1.66.0-noble` container
(host font rendering drifts sub-pixel and would false-fail or false-pass CI — T-03-14). The shared
`playwright.config.ts` is never edited; the `gallery-visual.spec.ts` file is picked up by the
existing `visual` project's unanchored `testMatch` regex. See `03-04-SUMMARY.md` for the exact
container command and the measured bundle headroom.

### Baseline dimensions

On **2026-12-16** all 343 gallery baselines were globally re-blessed (every PNG changed, count
unchanged at 343; the 12 `token-sheet-*` sentinels stayed byte-identical) inside the pinned
container, moving the specimens from the Emberline-era uniform card (~255×286) to **content-sized
cards** — `displayFooterHeight` state-chip footer bands, `roundedEnd` data-end bars, and
`--wh-space-container-max: 100%`. This matrix pins PIXELS, not fixed dimensions; the full-PNG diff
in that commit is the intentional content-sized re-bless (per the [SU] Option-A ruling), not churn.
