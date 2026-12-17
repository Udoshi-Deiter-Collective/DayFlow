/**
 * The UNIFORM confidence & staleness treatment (FORM-05, DESIGN.md §"Confidence & staleness").
 *
 * The four treatments are applied ONCE here, not reinvented per form (Pitfall 6: stale treatment is
 * not an afterthought). Every builder reserves a dedicated non-overlapping footer band using
 * `displayFooterHeight(display)` and wraps its root with `applyDisplayState(root, display)`:
 *
 *   - stale       → dims to 0.6 AND appends an "as of <age>" chip in the footer band
 *   - forecast    → (builder dashes its data mark; this helper appends the "forecast" chip)
 *   - error       → dims to 0.6 AND appends a "last updated <age>" chip (superseding duplicate stale chip)
 *   - provisional → (builder dots its envelope; this helper appends the "provisional" chip)
 */

import type { DisplayState } from '../staleness/display-state.js';
import type { FormNode, GroupNode, TextNode } from '../tree/node.js';
import { INK } from './tokens.js';

/** The opacity a stale / errored form dims to (DESIGN.md: "60% opacity"). */
export const STALE_OPACITY = 0.6;

/** Line pitch for chips rendered in the dedicated non-overlapping footer band. */
export const CHIP_LINE_HEIGHT = 16;

/** A chip text node wearing secondary ink so it clears 4.5:1 across all six themes. */
const chip = (
  content: string,
  x: number,
  y: number,
  anchor?: 'start' | 'middle' | 'end',
): TextNode => ({
  kind: 'text',
  content,
  x,
  y,
  variant: 'chip',
  fill: INK.secondary,
  ...(anchor !== undefined ? { anchor } : {}),
});

/**
 * Whether this display state demands the dimming treatment (stale OR source error). Both keep the
 * last-known value visible at 60% opacity so the reader cannot mistake it for live.
 */
export const isDimmed = (display: DisplayState): boolean =>
  display.staleness === 'stale' || display.error;

/** Ordered status/provenance chip strings for a given display state. */
export const displayChipLabels = (display: DisplayState): readonly string[] => {
  const labels: string[] = [];
  if (display.error && display.ageLabel !== null) {
    labels.push(`last updated ${display.ageLabel}`);
  } else if (display.staleness === 'stale' && display.ageLabel !== null) {
    labels.push(`as of ${display.ageLabel}`);
  }
  if (display.forecast) {
    labels.push('forecast');
  }
  if (display.provisional) {
    labels.push('provisional');
  }
  return labels;
};

/**
 * Extra vertical height (px) required below the form's content to host the display-state footer
 * chips without colliding with chart marks or labels. Returns 0 in normal/current state.
 */
export const displayFooterHeight = (display: DisplayState): number => {
  const count = displayChipLabels(display).length;
  return count === 0 ? 0 : count * CHIP_LINE_HEIGHT + 4;
};

/**
 * Wrap a form's root node with the display-state treatment. Chips step DOWNWARD from `chipBaseY`
 * inside the reserved footer band so they never collide with values, sparklines, or axes above.
 */
export const applyDisplayState = (
  root: FormNode,
  display: DisplayState,
  layout: {
    readonly chipX: number;
    readonly chipBaseY: number;
    readonly chipStep?: number;
    readonly chipAnchor?: 'start' | 'middle' | 'end';
  },
): GroupNode => {
  const children: FormNode[] = [root];
  const step = layout.chipStep ?? CHIP_LINE_HEIGHT;
  const labels = displayChipLabels(display);

  labels.forEach((label, slot) => {
    children.push(chip(label, layout.chipX, layout.chipBaseY + slot * step, layout.chipAnchor));
  });

  return isDimmed(display)
    ? { kind: 'group', children, opacity: STALE_OPACITY }
    : { kind: 'group', children };
};
