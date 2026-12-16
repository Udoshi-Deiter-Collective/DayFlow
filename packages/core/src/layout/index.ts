// layout/ — the ENGINE.md Stage-5 layout contract + solver: the five size-tier specs, the five
// responsive breakpoints, the placement/Layout shapes, and the greedy bin-packer that enforces C1–C6
// across all breakpoints from ONE salience ordering. The salience order is the DOM/a11y order (C2);
// the top-ranked widget is always the hero (C1). Named exports only.

export { colsForWidth, scaleSpan } from './breakpoints.js';
export type { PinnedCoord } from './solve.js';
export { solveLayout } from './solve.js';
export { classifyTier, specForTier, tierCap } from './tiers.js';
export type { Breakpoint, BreakpointLayout, Layout, PlacedWidget, TierSpec } from './types.js';
export { BREAKPOINTS, TIER_SPECS } from './types.js';
