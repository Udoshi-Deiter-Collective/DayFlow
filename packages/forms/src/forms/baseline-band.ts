/**
 * Baseline band (DESIGN_SYSTEM.md §"The nine forms" row 5) — "Is today normal?"
 *
 * THE visual signature of the product: the only common form that answers "compared to what?"
 * STRUCTURALLY — a data line against a shaded personal-baseline envelope (a ~10%-opacity wash). When
 * the baseline is provisional (< 7 observations) the envelope is DOTTED and a "provisional" label is
 * present (via the shared display helper). The line wears the accent hue; text wears ink only.
 */

import type { FormNode, PathNode, TextNode } from '../tree/node.js';
import { type FormBuilder, MARK } from './builder.js';
import { applyDisplayState } from './display.js';
import { ACCENT, INK } from './tokens.js';
import type { BaselineBandInput } from './types.js';

const BOX = { width: 240, height: 100 } as const;
const PLOT = { x: 12, y: 12, width: 216, height: 64 } as const;

export const baselineBand: FormBuilder<BaselineBandInput> = (input, _tier, _theme, display) => {
  const series = input.series;
  const envelope = input.envelope;
  const n = Math.max(series.length, envelope.length);

  // A shared value scale across the line and the envelope so "inside/outside normal" reads true.
  const allValues = [...series, ...envelope.flatMap((e) => [e.lo, e.hi])];
  const min = Math.min(...allValues);
  const max = Math.max(...allValues);
  const span = max - min || 1;
  const stepX = n > 1 ? PLOT.width / (n - 1) : 0;
  const toX = (i: number): number => PLOT.x + i * stepX;
  const toY = (v: number): number => PLOT.y + PLOT.height - ((v - min) / span) * PLOT.height;

  const children: FormNode[] = [];

  // The personal-baseline envelope: a closed path wash (hi across, lo back). When the baseline is
  // provisional the envelope outline is DOTTED (dashed stroke) + the shared helper adds the label.
  if (envelope.length > 0) {
    const top = envelope.map(
      (e, i) => `${i === 0 ? 'M' : 'L'}${toX(i).toFixed(1)} ${toY(e.hi).toFixed(1)}`,
    );
    const bottom = envelope
      .slice()
      .reverse()
      .map((e, j) => {
        const i = envelope.length - 1 - j;
        return `L${toX(i).toFixed(1)} ${toY(e.lo).toFixed(1)}`;
      });
    const wash: PathNode = {
      kind: 'path',
      d: `${[...top, ...bottom].join(' ')} Z`,
      fill: ACCENT,
      opacity: MARK.washOpacity,
      ...(display.provisional ? { stroke: ACCENT, strokeWidth: MARK.lineWidth, dashed: true } : {}),
    };
    children.push(wash);
  }

  // The data line: 2 px, the accent hue; forecast dashes the data line.
  if (series.length > 0) {
    const d = series
      .map((v, i) => `${i === 0 ? 'M' : 'L'}${toX(i).toFixed(1)} ${toY(v).toFixed(1)}`)
      .join(' ');
    const line: PathNode = {
      kind: 'path',
      d,
      stroke: ACCENT,
      strokeWidth: MARK.lineWidth,
      ...(display.forecast ? { dashed: true } : {}),
    };
    children.push(line);
  }

  const label: TextNode = {
    kind: 'text',
    content: input.label,
    x: 12,
    y: BOX.height - 8,
    variant: 'label',
    fill: INK.secondary,
  };
  children.push(label);

  const root: FormNode = { kind: 'group', children };
  const treeRoot = applyDisplayState(root, display, { chipX: 12, chipBaseY: PLOT.y + 10 });

  return {
    formId: 'baseline-band',
    width: BOX.width,
    height: BOX.height,
    root: treeRoot,
    ariaLabel: `${input.label}: today vs personal baseline`,
  };
};
