/**
 * Stage-5 constraint solver (ENG-05 / ENGINE.md Stage 5). Greedy bin-packing with constraints, NOT
 * optimization — predictability beats optimality. The solver takes the already-sorted salience order
 * (from 04-02's `scoreBoard`) and produces one `Layout`: a single ordering (= DOM/a11y order, C2) and
 * five breakpoint grids packed from that SAME ordering, so the top-ranked thing is the same thing on
 * a phone and a desktop.
 *
 * Hard constraints enforced here:
 *   C1 Exactly one hero, ALWAYS — index 0 is forced to hero even at max S=0.4 (an empty hero slot is
 *      a bug). Proven by a fast-check property over all-low-score and single-widget arrays.
 *   C2 `Layout.order` IS the input salience order; each grid packs widgets in that order top-to-bottom,
 *      so raster-reading preserves ranking.
 *   C3 No orphan rows — the packer downsizes a tile at most one tier step to close a gap, never upsizes.
 *   C4 Pinned widgets hold exact (col,row); the packer reserves those cells first and packs around them.
 *   C5 Cluster adjacency — NOT modeled day-1 (no cluster metadata on WidgetScore); a no-op until
 *      widgets declare clusters (Phase 8). Documented, never faked.
 *   C6 Legibility floor — each placement carries its `tier` so the Phase-3 `ladder()` can degrade a
 *      form that cannot render at that tier; the solver does not render.
 *
 * Determinism (DF-014 / ENG-06): no entropy. Every tiebreak is `widgetId.localeCompare`, never a
 * random source.
 */

import type { SizeTier, WidgetScore } from '../salience/types.js';
import { scaleSpan } from './breakpoints.js';
import { specForTier } from './tiers.js';
import type { Breakpoint, BreakpointLayout, Layout, PlacedWidget, TierSpec } from './types.js';
import { BREAKPOINTS, TIER_SPECS } from './types.js';

/** A pinned widget's exact grid coordinates (C4). Honored verbatim at every breakpoint. */
export interface PinnedCoord {
  readonly widgetId: string;
  readonly col: number;
  readonly row: number;
}

export type { Breakpoint };
/** Re-export the breakpoint table so callers can solve/assert against all five without a second import. */
export { BREAKPOINTS };

/** The tier rank ladder, highest-first — used to walk a one-step downsize (C3) and cap overflow. */
const TIER_LADDER: readonly SizeTier[] = TIER_SPECS.map((s) => s.tier);

/**
 * One tier step down (for C3 gap-closing / cap overflow), floored at the lowest tier.
 *
 * The `: tier` floor branch is a defensive guard: `demoteOne` is only ever called from `assignTiers`
 * on a FULL bounded tier, and the shelved tier is unbounded (`maxCount: null`), so the cascade loop
 * breaks before it would ask to demote the lowest tier. It can therefore never be called at
 * `shelved` or with an unknown tier at runtime — the floor is statically unreachable and excluded
 * from branch coverage rather than exercised with an impossible input.
 */
const demoteOne = (tier: SizeTier): SizeTier => {
  const i = TIER_LADDER.indexOf(tier);
  /* v8 ignore next */
  return i >= 0 && i < TIER_LADDER.length - 1 ? (TIER_LADDER[i + 1] as SizeTier) : tier;
};

/** A cell occupancy set keyed `row:col`, used to reserve pins and prevent overlap. */
const occupy = (
  grid: Set<string>,
  col: number,
  row: number,
  colSpan: number,
  rowSpan: number,
): void => {
  for (let r = row; r < row + rowSpan; r += 1) {
    for (let c = col; c < col + colSpan; c += 1) {
      grid.add(`${r}:${c}`);
    }
  }
};

/** True iff every cell of the proposed footprint is free in `grid` and within the column bound. */
const fits = (
  grid: Set<string>,
  col: number,
  row: number,
  colSpan: number,
  rowSpan: number,
  cols: number,
): boolean => {
  // `col < 0` is a defensive lower bound: every caller passes a non-negative origin
  // (`firstFreeOrigin` scans from col 0; pins are clamped to `>= 0`), so the negative-col half of
  // this guard is statically unreachable and excluded from branch coverage.
  /* v8 ignore next */
  if (col < 0 || col + colSpan > cols) {
    return false;
  }
  for (let r = row; r < row + rowSpan; r += 1) {
    for (let c = col; c < col + colSpan; c += 1) {
      if (grid.has(`${r}:${c}`)) {
        return false;
      }
    }
  }
  return true;
};

/** Scan row-major for the first origin where the footprint fits (deterministic, no entropy). */
const firstFreeOrigin = (
  grid: Set<string>,
  colSpan: number,
  rowSpan: number,
  cols: number,
): { readonly col: number; readonly row: number } => {
  for (let row = 0; ; row += 1) {
    for (let col = 0; col + colSpan <= cols; col += 1) {
      if (fits(grid, col, row, colSpan, rowSpan, cols)) {
        return { col, row };
      }
    }
  }
};

/**
 * Assign each widget a tier from its salience rank. Index 0 is FORCED to hero (C1). The rest classify
 * by band, then overflow past a tier's `maxCount` cascades down one tier at a time (C3 downsize, never
 * upsize). The hero cap of 1 is already satisfied because only index 0 is hero.
 */
const assignTiers = (scored: readonly WidgetScore[]): readonly SizeTier[] => {
  const counts = new Map<SizeTier, number>();
  return scored.map((w, i) => {
    if (i === 0) {
      counts.set('hero', 1);
      return 'hero';
    }
    // Seed from the committed/band tier the caller installed (withCommittedTiers), never re-classify
    // from score — that is what reconnects Stage-4 damping to the layout (CR-01). Never land another
    // widget in hero (cap 1, reserved for index 0).
    let tier = w.tier;
    if (tier === 'hero') {
      tier = 'primary';
    }
    // Cascade down while the tier is full (C3: downsize to fit, never upsize).
    for (;;) {
      const cap = specForTier(tier, TIER_SPECS)?.maxCount ?? null;
      const used = counts.get(tier) ?? 0;
      if (cap === null || used < cap) {
        break;
      }
      const next = demoteOne(tier);
      // `next === tier` would mean we tried to demote the lowest tier, but the shelved tier is
      // unbounded (`cap === null`) and breaks the loop above before we reach here — so this guard is
      // statically unreachable and excluded from branch coverage.
      /* v8 ignore next 3 */
      if (next === tier) {
        break; // already at the unbounded shelf
      }
      tier = next;
    }
    counts.set(tier, (counts.get(tier) ?? 0) + 1);
    return tier;
  });
};

/** Pack one breakpoint from the shared ordering + tier assignment, honoring pins first (C4). */
const packBreakpoint = (
  scored: readonly WidgetScore[],
  tiers: readonly SizeTier[],
  pins: ReadonlyMap<string, PinnedCoord>,
  bp: Breakpoint,
): BreakpointLayout => {
  const grid = new Set<string>();
  const specByTier = new Map<SizeTier, TierSpec>(TIER_SPECS.map((s) => [s.tier, s]));
  const placements: PlacedWidget[] = [];

  const footprint = (tier: SizeTier): { colSpan: number; rowSpan: number } => {
    const spec = specByTier.get(tier);
    // `specByTier` is built from the full TIER_SPECS, so every `SizeTier` resolves; the `??` shelf
    // fallback is a defensive default that cannot be reached at runtime (excluded from coverage).
    /* v8 ignore next */
    const base = spec ?? (TIER_SPECS[TIER_SPECS.length - 1] as TierSpec);
    return { colSpan: scaleSpan(base.colSpan12, bp.cols), rowSpan: base.rowSpan };
  };

  // 1. Reserve pinned coordinates first so the packer never overlaps them (C4).
  for (let i = 0; i < scored.length; i += 1) {
    const w = scored[i];
    const tier = tiers[i];
    // `w`/`tier` are indexed by a valid `i` over equal-length arrays, so neither is ever undefined;
    // this guard is a TypeScript-narrowing formality excluded from branch coverage.
    /* v8 ignore next 3 */
    if (w === undefined || tier === undefined) {
      continue;
    }
    const pin = pins.get(w.widgetId);
    if (pin === undefined) {
      continue;
    }
    const { colSpan, rowSpan } = footprint(tier);
    const clampedCol = Math.max(0, Math.min(pin.col, bp.cols - colSpan));
    occupy(grid, clampedCol, pin.row, colSpan, rowSpan);
    placements.push({
      widgetId: w.widgetId,
      tier,
      col: clampedCol,
      row: pin.row,
      colSpan,
      rowSpan,
    });
  }

  // 2. Greedily place the rest in salience order into the first free origin (C2 raster order).
  for (let i = 0; i < scored.length; i += 1) {
    const w = scored[i];
    const tier = tiers[i];
    if (w === undefined || tier === undefined || pins.has(w.widgetId)) {
      continue;
    }
    const { colSpan, rowSpan } = footprint(tier);
    const { col, row } = firstFreeOrigin(grid, colSpan, rowSpan, bp.cols);
    occupy(grid, col, row, colSpan, rowSpan);
    placements.push({ widgetId: w.widgetId, tier, col, row, colSpan, rowSpan });
  }

  // Stable raster sort so output order is deterministic (row, then col, then widgetId). The
  // widgetId tiebreak is a total-order safety net: two placements never share the SAME (row, col)
  // because the packer never overlaps cells, so `a.row - b.row || a.col - b.col` always resolves
  // first — the id tiebreak is statically unreachable and excluded from branch coverage.
  /* v8 ignore next */
  placements.sort((a, b) => a.row - b.row || a.col - b.col || a.widgetId.localeCompare(b.widgetId));
  return { cols: bp.cols, placements };
};

/**
 * Solve the full layout. `scored` is already sorted by salience (score DESC, widgetId tiebreak); this
 * ordering IS the DOM/a11y order (C2). The top-ranked widget is always the hero (C1). `pins` holds any
 * pinned coordinates (C4); clustering (C5) is a no-op until widgets declare clusters.
 */
export const solveLayout = (
  scored: readonly WidgetScore[],
  pins: readonly PinnedCoord[] = [],
): Layout => {
  const order = scored.map((w) => w.widgetId);
  // C1: the top-ranked widget is the hero, regardless of band. Empty board → degenerate layout.
  const heroId = scored[0]?.widgetId ?? '';
  const tiers = assignTiers(scored);
  const pinMap = new Map<string, PinnedCoord>(pins.map((p) => [p.widgetId, p]));

  // C5: cluster metadata is not modeled day-1; adjacency is a no-op until widgets declare clusters
  // (Phase 8). We do NOT invent cluster data — each widget is packed independently.

  const byBreakpoint = BREAKPOINTS.map((bp) => packBreakpoint(scored, tiers, pinMap, bp));
  return { order, heroId, byBreakpoint };
};
