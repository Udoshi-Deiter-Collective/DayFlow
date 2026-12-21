# 05-FIX: Drifting satellite pills must never cover an Orbit node

**Type:** Deviation fix (Rule 1, bug). The orchestrator sanctioned it during Phase 05 execution. It is not a numbered plan.
**Scope:** `apps/web/src/workspace/orbit/orbitLayout.ts` (+ `orbitLayout.test.ts`), `OrbitStageIsland.tsx`, and `apps/web/e2e/workspace-orbit.a11y.spec.ts`. No changes to `orbit-stage.css`, `OrbitCard.tsx`, `OrbitFullscreenView.tsx`, `board/*`, `state/viewPrefs*` or `actions/*` (05-19 owns those).
**Commits:** `dd2df3a` (fix + unit/property tests), `24e552a` (deterministic e2e sweep)

## Symptom

`workspace-orbit.a11y.spec.ts:279` ("drifting satellites never cover an interest node") failed on some runs and passed on others, including on unmodified main builds. 05-18 saw it fail 8/8 on a clean `32027f8` build ten minutes after it had passed. The latest failure on the merged tree:

```
overlaps = ["2×Wikipedia", "solana×Reddit"]
```

This is a real UI defect, not only a flaky test. A satellite pill sat on a focusable node's disc, which is the node's whole target (05-13). That breaks target size and leaves a control obscured (WCAG 2.5.8, 2.4.11).

## Root cause

### Where the phase comes from

`OrbitStageIsland`'s RAF loop adds the frame's `dt` (clamped to 50 ms) to `elapsed` while motion is not frozen. Each pill's angle is `slot angle + elapsed × speed`, with 0.045 rad/s on the outer ring and 0.065 rad/s on the inner one. The phase at any moment is therefore the unfrozen time since the stage mounted.

`installClock` pins `Date.now()` to `FIXED_NOW_MS`, but the fake clock still runs in real time. So the phase the old test sampled was decided by how long the boot took before the engine went `live`. Its 6 samples × 250 ms covered less than 0.1 rad. Overlap windows open and close within seconds: `2×Wikipedia` is present from 0 to 750 ms after the pause and then clear until about 6 s. A fast boot landed inside a window and failed; a slower boot landed outside and passed. That is a function of machine load. I found nothing that ties it to wall-clock time.

### The geometry

05-15 sized both satellite ellipses as at least `SHELF_RING + 64 px` across and `+ 30 px` down. Those constants are half a pill plus half a shelved disc plus a few px. They only hold where a pill sits dead on an axis next to a disc. Just off the axis, the ellipse curves inward while a wide pill (up to 96 px) still spans the disc horizontally.

Measured at the e2e `/orbit` stage (1440×900 viewport, stage 700×690, 23 satellites on two rings, 7 shelved Watches):

- Old radii: inner ring (237, 216), outer ring (308, 255).
- Shelved node `2` sits at (50 %, 23 %), 186 px above the centre. Its disc spans y = −200…−172.
- At the very top, an inner-ring pill spans y = −229…−203, which clears the disc by 3 px. Just 0.2 rad off the top, the pill's centre is at (47, −212). The pill now spans y = −225…−199 and x = 7…87, which overlaps the disc (x = −14…14, y = −200…−172).

The sampled page states show the same thing. At the moment of the e2e pause, the Wikipedia pill's right edge was at x = 336.3 px and node `2`'s left edge at 336.2 px.

### Evidence

All evidence comes from temporary diagnostic specs, deleted before the commits.

1. **Full-period sweep on the pre-fix build.** The fake clock was paused and stepped through 140 s (one outer-ring turn) in 500 ms steps, 280 samples per page. `/orbit` produced 55 distinct node×pill pairs. `/` (stage 672×450) produced 60. Every shelved node was hit: `0`–`4`, `solana`, `weather`. The reported pair `2×Wikipedia` / `solana×Reddit` appears at phase 0.
2. **The new e2e on the pre-fix island** (the fixed `orbitLayout.ts` with the old `OrbitStageIsland.tsx`) failed on both pages. It listed `0ms 2×Wikipedia` and `0ms solana×Reddit` first.

## Fix

### `orbitLayout.ts`: pure satellite geometry

- `clearEllipse(preferred, nodes, pill)`: a pill centred at p overlaps node box N exactly when p is inside N grown by the pill's half-extents (a Minkowski sum, still an axis-aligned box). The pill centre runs along the ellipse, so it is enough for every grown box, plus a 4 px margin, to lie inside the ellipse. The ellipse is symmetric and a box is convex, so only each box's farthest corner needs checking. This returns the smallest uniform scale-up that achieves that.
- `fitEllipse` (internal): uniform scaling is correct, but it is a poor fit when the node shelf is tall and the satellite ellipse is wide. Candidates run along the clearance boundary: each half-width is paired with the least half-height that clears every corner, from the narrowest feasible width up to the uniform scale-up. The winner is chosen in two steps:
  1. Keep the ring it drives inside the stage, or as little outside it as possible.
  2. Among those, grow least from the preferred radii.

  A preferred ellipse that already clears is returned unchanged.
- `satelliteRings(input)`: the preferred radii are the 05-15 stage-derived ones (`min(0.44·w, 300|365)`, etc., including the arranged factors). The inner ring is fitted first. The outer ring is then `max(preferred, inner + stagger)`. It encloses the inner ring, so it clears every node too. The stagger is the designed one, except vertically, where it is capped at one pill height + `SATELLITE_RING_AIR_PX` (10 px).
- `satellitePoint(index, count, elapsedSec, rings, moving)`: the existing ring split, stagger and drift, moved out of the RAF loop unchanged.
- `satelliteSlotPeriodMs(count)`: the time after which every pill has reached its neighbour's starting slot on both rings. `SATELLITE_DRIFT` and `SATELLITE_PERIOD_MS` are exported so the e2e and the tests share one source.

### `OrbitStageIsland.tsx`

On each frame, before any write, the island reads:
- every `.df-orb-node` box (the disc, per 05-13);
- the widest and tallest pill (`offsetWidth` and `offsetHeight`, which the drift transform does not affect).

It then places pills with `satelliteRings` and `satellitePoint`. Measuring live means clearance follows the real CSS sizes, font loading, stage size, tier mix and shelf contents. The old `SAT_CLEAR_X/Y` constants and the `SHELF_RING` import are removed.

### Rejected first attempt: uniform scale-up of each ring on its own

It removed every disc overlap. But on `/orbit` it pulled the inner ring to (278, 224), within about 30 px of the outer ring. An axe `target-size` sweep (70 phases over 140 s) then found pills crowding each other:

| Variant | `/orbit` phases with a target-size violation | `/` phases with a target-size violation |
| --- | --- | --- |
| Pre-fix | 0 / 70 | 0 / 70 |
| Uniform scale-up per ring | **43 / 70** (Chase×PayPal, Coinbase×Feedly, …) | **17 / 70** |
| Final fit (stagger preserved) | 0 / 70 | 0 / 70 |

That regression is why the outer ring now keeps its stagger outside the inner ring, and why the e2e also runs axe `target-size` during the sweep.

### What is preserved

- Engine order, the docked hero, tier sizes and the shelf ring: `placeOrbitNodes` is untouched.
- ADR-0014 freeze: `elapsed` and the `moving` rule are unchanged.
- 05-13's rule that the clickable box is the disc: that box is exactly what is measured.
- Satellites keep their preferred 05-15 radii whenever no node is in the way (unit tested).

### Resulting radii (e2e fixture, 23 pills ≤ 96 px)

| Stage | Before: inner / outer | After: inner / outer |
| --- | --- | --- |
| `/orbit` 700×690 | (237, 216) / (308, 255) | (237, 293) / (308, 329) |
| `/` 672×450 | (228, 152) / (296, 198) | (235, 186) / (303, 222) |

On `/orbit` the growth goes into height, where the stage has room. On `/` the stage is tight both ways. The optimum leaves the outer ring's top and bottom pills up to about 11 px past the stage box, into the panel's head and foot gap, and about 0.1 px clear of the footer row at the exact bottom phase. Axe `target-size` stays clean at every sampled phase. Before the fix, pills already ran past the stage's sides (Khan Academy, Google Docs). That is unchanged on `/orbit`.

## Tests

- `orbitLayout.test.ts`: 13 new tests, 32 in the file.
  - fast-check, 400 runs: for any board (0–24 entries of every tier, user-shelved included), any pill widths (44–96 px, 1–30 pills), any stage (320–1600 × 410–1000), fullscreen or not, arranged or not, and any phase in a full period, no pill box overlaps any disc box.
  - A dense deterministic sweep (every 100 ms over 140 s) covers 4 stages × 4 shelf sizes × 5 pill counts.
  - A test reproduces the 05-15 defect with the old shelf-plus-constant bound.
  - Further tests cover the stagger property, slot-period coverage, the preferred radii with no obstacles, axis-aware growth at the `/orbit` geometry, `clearEllipse` (exact tangency, never shrinks), and a zero-size stage that must produce finite radii, not NaN.
- `workspace-orbit.a11y.spec.ts`: the real-time 6-sample test is replaced by two tests, one for `/orbit` and one for `/`.
  - Each pauses Playwright's clock after the engine is live and steps it through one slot period in 250 ms steps (about 12 s of drift for 23 pills).
  - At every step it checks disc×pill overlap. Every 3 s it runs axe `target-size`.
  - It then resumes the clock, because axe schedules timers and a paused clock starves it, and runs the full axe pass.
  - A full 140 s turn would repaint the globe about 8 400 times. It timed out at 150 s under 9 workers, so "every pill at every phase" is left to the property test.

## Verification

The scratch Playwright config used port 4400 (`--strictPort`) with the null reporter and was deleted before committing.

| Run | Before (pre-fix island) | After |
| --- | --- | --- |
| New orbit sweep, `/orbit` and `/` | **2 / 2 failed** (the `/orbit` list starts with `0ms 2×Wikipedia`, `0ms solana×Reddit`) | 2 / 2 passed |
| `workspace-orbit` whole spec, `--repeat-each=10` | — | **90 / 90** (load avg ~31) |
| Full-period diagnostic sweep (140 s, both pages) | 55 + 60 node×pill pairs | 0 overlaps; axe target-size 0 / 70 phases on each page |

Checks run before the commits:

| Check | Result |
| --- | --- |
| `pnpm install --frozen-lockfile` | OK |
| `pnpm typecheck` | exit 0 |
| `pnpm test` | 1463 passed, 1 skipped (baseline 1450 + 13 new) |
| `pnpm check:actions` | clean |
| `pnpm test:core:coverage` | 457 passed |
| `pnpm boundaries` | no violations |
| `pnpm boundaries:core-purity` | OK |
| `pnpm build` (dist deleted first) | OK |
| `pnpm test:perf` | passed |
| `pnpm test:bundle` | clean |
| `biome check . --diagnostic-level=error` | only the 2 existing errors (`public/alpha/orbit.js`, `public/alpha/world-atlas.js`) |
| Playwright a11y project | 88 / 88 passed |
| Playwright visual project | 361 / 361 passed. No baseline renders the workspace Orbit stage (token sheet and gallery only), so no baselines were updated. |

## Follow-ups (not in scope)

- On the `/` dashboard stage (672×450, 23 satellites, 7 shelved), the outer ring's top and bottom pills now reach up to about 11 px past the stage box. The ring's sides already ran past the stage before this fix. If the panel ever clips at the stage box, or the footer moves up, a shorter stagger or a smaller pill would be needed there. `orbit-stage.css` belongs to this scope, but changing pill sizing was not required for the fix.
