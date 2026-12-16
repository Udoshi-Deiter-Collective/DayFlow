/**
 * Bullet (DESIGN.md §"The nine forms" row 2) — "Am I on pace against a target?"
 *
 * The DEFAULT form for any goal; replaces speedometer gauges entirely. An actual bar + a target tick
 * + 2–3 qualitative bands. The bar is ≤ 24 px thick with a 4 px rounded data-end and is SQUARE at
 * the baseline; the bands are a sequential wash behind it; the target is a hairline tick, not a
 * second bar. Text (label/value) wears ink tokens only.
 */

import { compact } from '../format/compact.js';
import type { FormNode, LineNode, RectNode, TextNode } from '../tree/node.js';
import { type FormBuilder, MARK } from './builder.js';
import { applyDisplayState } from './display.js';
import { INK, STATUS, type StatusTone, seqStep } from './tokens.js';
import type { BulletInput } from './types.js';

const BOX = { width: 240, height: 64 } as const;
const TRACK = { x: 16, y: 34, width: 208, height: 18 } as const;

/** Band tones map to the reserved status ramp (good/warning/serious), paired with the value label. */
const bandFill = (tone: 'good' | 'warning' | 'serious'): StatusTone => tone;

export const bullet: FormBuilder<BulletInput> = (input, _tier, _theme, display) => {
  const max = input.max || 1;
  const toX = (value: number): number =>
    TRACK.x + (Math.max(0, Math.min(max, value)) / max) * TRACK.width;

  const children: FormNode[] = [];

  // Qualitative bands behind the bar: a light sequential wash segmented by `upTo` (never a value-
  // ramp on nominal categories — these are ordered severity bands, sequential by design).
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
      opacity: MARK.washOpacity * 3,
    };
    children.push(rect);
    lastUpTo = band.upTo;
  });

  // The actual bar: ≤ 24 px thick, 4 px rounded data-end, SQUARE at the baseline (left edge). The
  // status tone comes from the band the actual falls in (state pairs with the value text below).
  // An actual ABOVE every band (e.g. savings better than the best band) wears the LAST band's tone —
  // defaulting to 'serious' would encode a lower-is-better assumption the BulletInput contract
  // doesn't express (WR-04). 'serious' remains only the degenerate no-bands fallback.
  const actualTone: 'good' | 'warning' | 'serious' =
    input.bands.find((b) => input.actual <= b.upTo)?.tone ??
    input.bands[input.bands.length - 1]?.tone ??
    'serious';
  const barHeight = Math.min(MARK.barMaxThickness, TRACK.height);
  const bar: RectNode = {
    kind: 'rect',
    x: TRACK.x,
    y: TRACK.y + (TRACK.height - barHeight) / 2,
    width: Math.max(0, toX(input.actual) - TRACK.x),
    height: barHeight,
    fill: STATUS[bandFill(actualTone)],
    radius: MARK.dataEndRadius,
  };
  children.push(bar);

  // The target tick: a chrome hairline, never a second bar (DESIGN.md §Marks: one baseline).
  if (input.comparator.kind === 'target') {
    const tx = toX(input.comparator.value);
    const tick: LineNode = {
      kind: 'line',
      x1: tx,
      y1: TRACK.y - 4,
      x2: tx,
      y2: TRACK.y + TRACK.height + 4,
      stroke: INK.primary,
      strokeWidth: MARK.lineWidth,
    };
    children.push(tick);
  }

  const label: TextNode = {
    kind: 'text',
    content: input.label,
    x: 16,
    y: 20,
    variant: 'label',
    fill: INK.secondary,
  };
  const valueText: TextNode = {
    kind: 'text',
    content: compact(input.actual),
    x: BOX.width - 16,
    y: 20,
    variant: 'value',
    fill: INK.primary,
    anchor: 'end',
  };
  children.push(label, valueText);

  const root: FormNode = { kind: 'group', children };
  const treeRoot = applyDisplayState(root, display, { chipX: 16, chipBaseY: BOX.height - 4 });

  return {
    formId: 'bullet',
    width: BOX.width,
    height: BOX.height,
    root: treeRoot,
    ariaLabel: `${input.label}: ${compact(input.actual)} of ${compact(max)}`,
  };
};
