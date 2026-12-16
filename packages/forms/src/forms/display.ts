/**
 * The UNIFORM confidence & staleness treatment (FORM-05, DESIGN_SYSTEM.md §"Confidence & staleness").
 *
 * The four treatments are applied ONCE here, not reinvented per form (Pitfall 6: stale treatment is
 * not an afterthought). Every builder wraps its form root with `applyDisplayState(root, display)`:
 *
 *   - stale       → the root group carries opacity 0.6 AND an age-chip text node = display.ageLabel
 *   - forecast    → (the builder dashes its own data line; this helper appends the "forecast" label)
 *   - error       → the root dims to 0.6 AND a "last updated <age>" chip, last-known value kept
 *   - provisional → (the builder dots its own envelope; this helper appends the "provisional" label)
 *
 * The highest-severity defect class in the product is "a stale number renders as if current"
 * (DESIGN_SYSTEM §Confidence & staleness). This helper makes the stale chip + dimming impossible to
 * forget: a stale display ALWAYS gets both. A unit test fails if a stale fixture renders without the
 * chip / without the 60% opacity.
 */

import type { DisplayState } from '../staleness/display-state.js';
import type { FormNode, GroupNode, TextNode } from '../tree/node.js';
import { INK } from './tokens.js';

/** The opacity a stale / errored form dims to (DESIGN_SYSTEM: "60% opacity"). */
export const STALE_OPACITY = 0.6;

/** A chip text node; chips wear the muted ink token (never a data color — §Color rule 2). */
const chip = (content: string, x: number, y: number): TextNode => ({
  kind: 'text',
  content,
  x,
  y,
  variant: 'chip',
  fill: INK.muted,
});

/**
 * Whether this display state demands the dimming treatment (stale OR source error). Both keep the
 * last-known value visible but at 60% opacity so the reader cannot mistake it for live.
 */
export const isDimmed = (display: DisplayState): boolean =>
  display.staleness === 'stale' || display.error;

/**
 * Wrap a form's root node with the display-state treatment. The returned node is ALWAYS a group so
 * the opacity and the appended chips/labels have a single parent (the tree stays serializable data).
 *
 * Chip/label nodes are laid out in a bottom-left stack at `chipX` / `chipBaseY`, stepping up by
 * `chipStep` per chip, so a small form (stat tile) and a large one (hero) place them consistently.
 */
export const applyDisplayState = (
  root: FormNode,
  display: DisplayState,
  layout: { readonly chipX: number; readonly chipBaseY: number; readonly chipStep?: number },
): GroupNode => {
  const children: FormNode[] = [root];
  const step = layout.chipStep ?? 12;
  let slot = 0;
  const nextChipY = (): number => {
    const y = layout.chipBaseY - slot * step;
    slot += 1;
    return y;
  };

  // Stale: a relative age chip ("as of 2 hours ago"). ageLabel is non-null when stale (FORM-05).
  if (display.staleness === 'stale' && display.ageLabel !== null) {
    children.push(chip(`as of ${display.ageLabel}`, layout.chipX, nextChipY()));
  }

  // Source error: a "last updated …" chip; the last-known value node is already in `root` (kept).
  if (display.error && display.ageLabel !== null) {
    children.push(chip(`last updated ${display.ageLabel}`, layout.chipX, nextChipY()));
  }

  // Forecast: an explicit "forecast" label (the builder also dashes/textures the data mark).
  if (display.forecast) {
    children.push(chip('forecast', layout.chipX, nextChipY()));
  }

  // Provisional baseline: an explicit "provisional" label (the builder also dots the envelope).
  if (display.provisional) {
    children.push(chip('provisional', layout.chipX, nextChipY()));
  }

  const group: GroupNode = isDimmed(display)
    ? { kind: 'group', children, opacity: STALE_OPACITY }
    : { kind: 'group', children };
  return group;
};
