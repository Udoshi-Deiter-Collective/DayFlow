// layout/ — the ENGINE.md Stage-5 layout contract: the five size-tier specs, the five responsive
// breakpoints, and the placement/Layout shapes the solver produces. Type-only; the solver lands in
// Wave 3. The salience order is the DOM/a11y order (C2). Named exports only.

export type { Breakpoint, BreakpointLayout, Layout, PlacedWidget, TierSpec } from './types.js';
export { BREAKPOINTS, TIER_SPECS } from './types.js';
