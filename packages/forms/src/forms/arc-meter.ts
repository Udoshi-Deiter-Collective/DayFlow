/**
 * Arc meter (DESIGN.md §"The nine forms" row 3) — "How full is it?"
 *
 * A 240° sweep (180–270° spec). The fill steps along the sequential blue ramp and the unfilled
 * track is a strictly lighter step of that SAME ramp (never gray). Value, label, and range caption
 * are cleanly centered with dedicated clearance from the arc tips and status footer.
 */

import { compact } from '../format/compact.js';
import type { ArcNode, FormNode, TextNode } from '../tree/node.js';
import type { FormBuilder } from './builder.js';
import { applyDisplayState, displayFooterHeight } from './display.js';
import { INK, seqFillForArc, seqTrackFor } from './tokens.js';
import type { ArcMeterInput } from './types.js';

const BOX = { width: 184, height: 140 } as const;
const CENTER = { cx: 92, cy: 76 } as const;
const RADIUS = 54;
const THICKNESS = 12;
/** A 240° sweep centered on the top (180–270° spec). */
const SWEEP = { start: 150, end: 390 } as const;

const formatArcValue = (input: ArcMeterInput): string => {
  const num = compact(input.value);
  return input.unit === '%' ? `${num}%` : num;
};

const comparatorCaption = (input: ArcMeterInput): string => {
  const c = input.comparator;
  switch (c.kind) {
    case 'normative':
      return `${c.label} ${compact(c.band[0])}–${compact(c.band[1])}`;
    case 'target':
      return `${c.label} ${compact(c.value)}`;
    case 'baseline':
      return `${c.label} ${compact(c.envelope[0])}–${compact(c.envelope[1])}`;
    case 'priorPeriod':
      return `vs ${c.period}: ${compact(c.value)}`;
  }
};

export const arcMeter: FormBuilder<ArcMeterInput> = (input, _tier, _theme, display) => {
  const range = input.max - input.min || 1;
  const fraction = Math.max(0, Math.min(1, (input.value - input.min) / range));
  const totalSweep = SWEEP.end - SWEEP.start;
  const fillEnd = SWEEP.start + fraction * totalSweep;
  const footerH = displayFooterHeight(display);
  const height = BOX.height + footerH;

  // Unfilled track is a strictly lighter step of the same sequential blue ramp (WR-04).
  const fillToken = seqFillForArc(fraction);
  const trackToken = seqTrackFor(fillToken);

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

  const value: TextNode = {
    kind: 'text',
    content: formatArcValue(input),
    x: CENTER.cx,
    y: CENTER.cy - 2,
    variant: 'value',
    fill: INK.primary,
    anchor: 'middle',
  };
  const label: TextNode = {
    kind: 'text',
    content: input.label,
    x: CENTER.cx,
    y: CENTER.cy + 16,
    variant: 'label',
    fill: INK.secondary,
    anchor: 'middle',
  };
  // Arc tips end at y = 76 + 54*sin(30°) + 6 = 109; placing the comparator caption at y = 130
  // leaves clean separation below the arc with zero collision.
  const caption: TextNode = {
    kind: 'text',
    content: comparatorCaption(input),
    x: CENTER.cx,
    y: 130,
    variant: 'axis',
    fill: INK.secondary,
    anchor: 'middle',
  };

  const children: FormNode[] = [track, fill, value, label, caption];
  const root: FormNode = { kind: 'group', children };
  const treeRoot = applyDisplayState(root, display, {
    chipX: CENTER.cx,
    chipBaseY: BOX.height + 10,
    chipAnchor: 'middle',
  });

  return {
    formId: 'arc-meter',
    width: BOX.width,
    height,
    root: treeRoot,
    ariaLabel: `${input.label}: ${compact(input.value)} of ${compact(input.max)}`,
  };
};
