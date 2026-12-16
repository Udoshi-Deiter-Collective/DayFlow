/**
 * Responsive breakpoint helpers for the Stage-5 solver (ENGINE.md Stage 5). The solver runs per
 * breakpoint from the SAME ordering, so priority is identical across devices and only the packing
 * differs. Pure, zero-dep, deterministic.
 */

import { BREAKPOINTS, type Breakpoint } from './types.js';

/**
 * The active grid column count for a viewport width. Walk BREAKPOINTS widest-first and return the
 * first whose `minWidthPx` the width meets. The 2-col and 1-col rows both sit at `minWidthPx: 0`;
 * 2-col wins the width test because it appears first, and the 1-col form is the OS-widget surface
 * selected by context (never by width), so this helper never returns 1 from a width.
 */
export const colsForWidth = (widthPx: number): 12 | 8 | 4 | 2 | 1 => {
  for (const bp of BREAKPOINTS) {
    if (bp.cols === 1) {
      continue; // 1-col is context-selected (OS widget), not width-selected.
    }
    if (widthPx >= bp.minWidthPx) {
      return bp.cols;
    }
  }
  return 2;
};

/**
 * Scale a canonical 12-column span onto a narrower grid. A tile that spans `colSpan12` of 12 columns
 * takes the proportional share of `cols`, rounded up, then clamped to the grid width so a tile never
 * exceeds the row, with a floor of one column so nothing collapses to zero. Examples: a hero 6/12 →
 * 4/8, 2/4, 1/2, 1/1; a full-width 12/12 → 8/8, 2/2, 1/1.
 */
export const scaleSpan = (colSpan12: number, cols: 12 | 8 | 4 | 2 | 1): number => {
  const scaled = Math.ceil((colSpan12 / 12) * cols);
  return Math.max(1, Math.min(cols, scaled));
};

export type { Breakpoint };
/** Re-export the breakpoint list for consumers that solve against all five. */
export { BREAKPOINTS };
