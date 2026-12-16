/**
 * Layout-solver contract (ENGINE.md Stage 5). Type-only — `const` tables plus the placement shapes
 * the solver fills. This is the single source of truth for the five size tiers (score cutoffs,
 * 12-col span, row span, max count) and the five responsive breakpoints.
 *
 * The salience order IS the DOM/accessibility traversal order (C2 / WH-120): `Layout.order` is the
 * score-sorted widget-id list, and every breakpoint lays those same widgets out visually. A11y
 * traversal follows `order`, never the visual grid position.
 */

import type { SizeTier } from '../salience/types.js';

/**
 * One tier's placement spec. `minScore` is the inclusive score cutoff to reach this tier; `colSpan12`
 * and `rowSpan` are the tile footprint on the canonical 12-column grid; `maxCount` caps how many
 * widgets may occupy the tier (`null` = unbounded, used only by the shelved tier).
 */
export interface TierSpec {
  readonly tier: SizeTier;
  readonly minScore: number;
  readonly colSpan12: number;
  readonly rowSpan: number;
  readonly maxCount: number | null;
}

/**
 * The five tiers, highest-first, verbatim from ENGINE.md Stage 5:
 *   hero     S>=0.82, 6x2, max 1
 *   primary  0.58–0.82, 4x2, max 4
 *   standard 0.34–0.58, 3x2, max 8
 *   compact  0.16–0.34, 2x1, max 12
 *   shelved  <0.16, calm shelf, unbounded
 */
export const TIER_SPECS: readonly TierSpec[] = [
  { tier: 'hero', minScore: 0.82, colSpan12: 6, rowSpan: 2, maxCount: 1 },
  { tier: 'primary', minScore: 0.58, colSpan12: 4, rowSpan: 2, maxCount: 4 },
  { tier: 'standard', minScore: 0.34, colSpan12: 3, rowSpan: 2, maxCount: 8 },
  { tier: 'compact', minScore: 0.16, colSpan12: 2, rowSpan: 1, maxCount: 12 },
  { tier: 'shelved', minScore: 0, colSpan12: 2, rowSpan: 1, maxCount: null },
];

/**
 * A responsive breakpoint: the grid column count active at or above `minWidthPx`. The 2-col and
 * 1-col rows share `minWidthPx: 0` because the 1-col form is the OS-widget surface, selected by
 * context rather than viewport width (ENGINE.md Stage 5).
 */
export interface Breakpoint {
  readonly cols: 12 | 8 | 4 | 2 | 1;
  readonly minWidthPx: number;
}

/** The five breakpoints, verbatim from ENGINE.md Stage 5 (widest-first). */
export const BREAKPOINTS: readonly Breakpoint[] = [
  { cols: 12, minWidthPx: 1280 },
  { cols: 8, minWidthPx: 768 },
  { cols: 4, minWidthPx: 480 },
  { cols: 2, minWidthPx: 0 },
  { cols: 1, minWidthPx: 0 },
];

/** A widget placed on the grid: its tile origin (col,row, zero-based) and footprint, at one breakpoint. */
export interface PlacedWidget {
  readonly widgetId: string;
  readonly tier: SizeTier;
  readonly col: number;
  readonly row: number;
  readonly colSpan: number;
  readonly rowSpan: number;
}

/** The solved grid for one breakpoint: its column count and the placements that fill it. */
export interface BreakpointLayout {
  readonly cols: 12 | 8 | 4 | 2 | 1;
  readonly placements: readonly PlacedWidget[];
}

/**
 * The full layout result. `order` is the salience order = DOM/a11y traversal order (C2); `heroId` is
 * the single hero widget the eleven-second glance lands on; `byBreakpoint` holds one solved grid per
 * responsive breakpoint.
 */
export interface Layout {
  readonly order: readonly string[];
  readonly heroId: string;
  readonly byBreakpoint: readonly BreakpointLayout[];
}
