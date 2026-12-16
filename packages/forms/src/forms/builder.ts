/**
 * The common builder signature + the mark-spec geometry constants (DESIGN_SYSTEM.md §Marks, §Type).
 *
 * Every form is a PURE function `(input, tier, theme, display) => FormTree`. No builder reads the
 * ambient wall clock or any entropy source: the display state is computed upstream (Plan 01) from an
 * injected `nowMs`, so the whole package is replay-deterministic (ENG-06 / D-06). The determinism
 * GritQL guard enforces this by banning the ambient-clock and entropy calls in builder source.
 */

import type { ThemeId } from '@widgethub/tokens';
import type { SizeTier } from '../degrade/ladder.js';
import type { DisplayState } from '../staleness/display-state.js';
import type { FormTree } from '../tree/node.js';
import type { ComparatorSpec } from './types.js';

export type { ThemeId };

/** The pure builder contract shared by all ten renderables. */
export type FormBuilder<Input> = (
  input: Input,
  tier: SizeTier,
  theme: ThemeId,
  display: DisplayState,
) => FormTree;

/** DESIGN_SYSTEM §Marks mark-spec constants, in the tree's unit-less coordinate space (px-mapped). */
export const MARK = {
  /** Bar / column: ≤ 24 px thick (cap it, leave air). */
  barMaxThickness: 24,
  /** 4 px rounded data-end (square at the baseline is handled per-bar). */
  dataEndRadius: 4,
  /** Line: 2 px, round join and cap. */
  lineWidth: 2,
  /** Marker / end-dot: ≥ 8 px diameter (r ≥ 4). */
  markerRadius: 4,
  /** A 2 px surface-color gap between touching marks / ring on overlapping markers. */
  separation: 2,
  /** Heat-grid cells ≥ 10 px with a 2 px surface gap. */
  cellMin: 10,
  /** Area fill wash opacity: series hue at ~10% — a wash, never a saturated block. */
  washOpacity: 0.1,
} as const;

/** DESIGN_SYSTEM §Type: the hero figure scale — 48 px or 64 px (the two-size hero scale). */
export const HERO_SCALE = { base: 48, large: 64 } as const;

/** The stat-tile terminal legibility box (≈ 148 × 72 px, DESIGN_SYSTEM §degradation ladder). */
export const STAT_TILE_BOX = { width: 148, height: 72 } as const;

/**
 * Render a signed delta as a leading-sign string ("+12" / "-3" / "0"). The caller names the period
 * separately (DESIGN_SYSTEM: "signed delta vs. a NAMED period").
 */
export const signed = (delta: number): string => (delta > 0 ? `+${delta}` : String(delta));

/**
 * The named period/benchmark a comparator describes, for the signed-delta label and the twin:
 *   - target     → "vs target"
 *   - baseline   → "vs baseline"
 *   - priorPeriod→ "vs <period>" (e.g. "vs last week")
 *   - normative  → "vs typical"
 * Every quantitative form names its comparison (DESIGN_SYSTEM: "signed delta vs. a NAMED period").
 */
export const comparatorPeriod = (comparator: ComparatorSpec): string => {
  switch (comparator.kind) {
    case 'target':
      return 'vs target';
    case 'baseline':
      return 'vs baseline';
    case 'priorPeriod':
      return `vs ${comparator.period}`;
    case 'normative':
      return 'vs typical';
  }
};
