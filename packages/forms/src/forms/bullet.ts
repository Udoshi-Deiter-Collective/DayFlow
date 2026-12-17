/**
 * Bullet (DESIGN.md §"The nine forms" row 2) — "Am I on pace?"
 *
 * Default form for any goal. A nested centered actual bar (square baseline + 4px rounded data end)
 * rides inside 2–3 qualitative bands with a crisp vertical target tick and named target caption.
 */

import { compact } from '../format/compact.js';
import type { FormNode, LineNode, RectNode, TextNode } from '../tree/node.js';
import { type FormBuilder, MARK } from './builder.js';
import { applyDisplayState, displayFooterHeight } from './display.js';
import { INK, STATUS, type StatusTone, seqStep } from './tokens.js';
import type { BulletInput } from './types.js';

const BOX = { width: 264, height: 80 } as const;
const TRACK = { x: 14, y: 32, width: 236, height: 22 } as const;

/** Band tones map to the reserved status ramp (good/warning/serious). */
const bandFill = (tone: 'good' | 'warning' | 'serious'): StatusTone => tone;

const comparatorCaption = (input: BulletInput): string => {
  const c = input.comparator;
  const suffix = input.unit ? ` ${input.unit}` : '';
  switch (c.kind) {
    case 'target':
      return `${c.label}: ${compact(c.value)}${suffix}`;
    case 'baseline':
      return `${c.label}: ${compact(c.envelope[0])}–${compact(c.envelope[1])}${suffix}`;
    case 'priorPeriod':
      return `vs ${c.period}: ${compact(c.value)}${suffix}`;
    case 'normative':
      return `${c.label}: ${compact(c.band[0])}–${compact(c.band[1])}${suffix}`;
  }
};

export const bullet: FormBuilder<BulletInput> = (input, _tier, _theme, display) => {
  const max = input.max || 1;
  const footerH = displayFooterHeight(display);
  const height = BOX.height + footerH;
  const toX = (value: number): number =>
    TRACK.x + (Math.max(0, Math.min(max, value)) / max) * TRACK.width;

  const children: FormNode[] = [];

  // Qualitative bands behind the actual bar: sequential wash separated by 2px surface gaps.
  let lastUpTo = 0;
  input.bands.forEach((band, i) => {
    const x0 = toX(lastUpTo);
    const x1 = toX(band.upTo);
    const rect: RectNode = {
      kind: 'rect',
      x: x0,
      y: TRACK.y,
      width: Math.max(0, x1 - x0 - MARK.separation),
      height: TRACK.height,
      fill: seqStep(i / Math.max(1, input.bands.length - 1)),
      radius: 2,
      opacity: MARK.washOpacity * 2.4,
    };
    children.push(rect);
    lastUpTo = band.upTo;
  });

  // Actual bar: centered and narrower than the qualitative bands so the bands remain legible above
  // and below it, square at the baseline and 4px rounded at the data end (DESIGN.md §4 Marks).
  const actualTone: 'good' | 'warning' | 'serious' =
    input.bands.find((b) => input.actual <= b.upTo)?.tone ??
    input.bands[input.bands.length - 1]?.tone ??
    'serious';
  const barHeight = Math.min(MARK.barMaxThickness, 10);
  const bar: RectNode = {
    kind: 'rect',
    x: TRACK.x,
    y: TRACK.y + (TRACK.height - barHeight) / 2,
    width: Math.max(0, toX(input.actual) - TRACK.x),
    height: barHeight,
    fill: STATUS[bandFill(actualTone)],
    radius: MARK.dataEndRadius,
    roundedEnd: 'right',
  };
  children.push(bar);

  // Target tick: crisp vertical hairline extending 3px above & below the band track.
  if (input.comparator.kind === 'target') {
    const tx = toX(input.comparator.value);
    const tick: LineNode = {
      kind: 'line',
      x1: tx,
      y1: TRACK.y - 3,
      x2: tx,
      y2: TRACK.y + TRACK.height + 3,
      stroke: INK.primary,
      strokeWidth: MARK.lineWidth,
    };
    children.push(tick);
  }

  const label: TextNode = {
    kind: 'text',
    content: input.label,
    x: TRACK.x,
    y: 20,
    variant: 'label',
    fill: INK.secondary,
  };
  const valueText: TextNode = {
    kind: 'text',
    content: compact(input.actual),
    x: TRACK.x + TRACK.width,
    y: 20,
    variant: 'value',
    fill: INK.primary,
    anchor: 'end',
  };
  const targetNote: TextNode = {
    kind: 'text',
    content: comparatorCaption(input),
    x: TRACK.x,
    y: TRACK.y + TRACK.height + 16,
    variant: 'axis',
    fill: INK.secondary,
  };
  children.push(label, valueText, targetNote);

  const root: FormNode = { kind: 'group', children };
  const treeRoot = applyDisplayState(root, display, {
    chipX: TRACK.x,
    chipBaseY: BOX.height + 10,
  });

  return {
    formId: 'bullet',
    width: BOX.width,
    height,
    root: treeRoot,
    ariaLabel: `${input.label}: ${compact(input.actual)} of ${compact(max)}`,
  };
};
