/**
 * Arc meter (DESIGN.md §"The nine forms" row 3) — "How full, in a bounded range?"
 *
 * A 180–270° arc. The FILL carries severity by stepping along the sequential blue ramp
 * (`--wh-seq-blue-100` … `--wh-seq-blue-700`); the UNFILLED TRACK is a LIGHTER STEP OF THE SAME RAMP
 * (e.g. `--wh-seq-blue-100` when the fill is `--wh-seq-blue-500`), NEVER GRAY — the product's named
 * invariant (CONTEXT.md §Specific Ideas). Only for genuinely bounded quantities. Value text wears
 * primary ink. The ramp steps come from `seqStep` / `seqTrackFor` in tokens.
 */

import { compact } from '../format/compact.js';
import type { ArcNode, FormNode, TextNode } from '../tree/node.js';
import type { FormBuilder } from './builder.js';
import { applyDisplayState } from './display.js';
import { INK, seqFillForArc, seqTrackFor } from './tokens.js';
import type { ArcMeterInput } from './types.js';

const BOX = { width: 160, height: 120 } as const;
const CENTER = { cx: 80, cy: 86 } as const;
const RADIUS = 56;
const THICKNESS = 14;
/** A 240° sweep centered on the top — well within the 180–270° spec. */
const SWEEP = { start: 150, end: 390 } as const; // degrees; 390 wraps to 30 (240° total)

export const arcMeter: FormBuilder<ArcMeterInput> = (input, _tier, _theme, display) => {
  const range = input.max - input.min || 1;
  const fraction = Math.max(0, Math.min(1, (input.value - input.min) / range));
  const totalSweep = SWEEP.end - SWEEP.start;
  const fillEnd = SWEEP.start + fraction * totalSweep;

  // Severity → a step along the SAME sequential ramp; the track is a LIGHTER step of that ramp. The
  // fill is floored at ramp index 1 (seqFillForArc) so the track (fill-2, floored at 0) is always a
  // strictly-lighter step, even at low fractions where raw seqStep would collide with the track (WR-04).
  const fillToken = seqFillForArc(fraction);
  const trackToken = seqTrackFor(fillToken);

  // Unfilled track (drawn first, full sweep) — a lighter sequential step, NEVER a gray/chrome token.
  const track: ArcNode = {
    kind: 'arc',
    cx: CENTER.cx,
    cy: CENTER.cy,
    radius: RADIUS,
    startAngle: SWEEP.start,
    endAngle: SWEEP.end,
    thickness: THICKNESS,
    stroke: trackToken,
  };
  // Filled portion — the severity step, over the track.
  const fill: ArcNode = {
    kind: 'arc',
    cx: CENTER.cx,
    cy: CENTER.cy,
    radius: RADIUS,
    startAngle: SWEEP.start,
    endAngle: fillEnd,
    thickness: THICKNESS,
    stroke: fillToken,
    ...(display.forecast ? { opacity: 0.85 } : {}),
  };

  // Value + label sit AT the box center, so both must be middle-anchored — SVG's 'start' default
  // would draw them rightward from cx, off-center and reaching the viewBox edge (WR-03, CR-01 family).
  const value: TextNode = {
    kind: 'text',
    content: compact(input.value),
    x: CENTER.cx,
    y: CENTER.cy,
    variant: 'value',
    fill: INK.primary,
    anchor: 'middle',
  };
  const label: TextNode = {
    kind: 'text',
    content: input.label,
    x: CENTER.cx,
    y: CENTER.cy + 18,
    variant: 'label',
    fill: INK.secondary,
    anchor: 'middle',
  };

  const children: FormNode[] = [track, fill, value, label];
  const root: FormNode = { kind: 'group', children };
  const treeRoot = applyDisplayState(root, display, { chipX: 8, chipBaseY: BOX.height - 4 });

  return {
    formId: 'arc-meter',
    width: BOX.width,
    height: BOX.height,
    root: treeRoot,
    ariaLabel: `${input.label}: ${compact(input.value)} of ${compact(input.max)}`,
  };
};
