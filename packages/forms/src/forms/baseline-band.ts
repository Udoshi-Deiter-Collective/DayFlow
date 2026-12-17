/**
 * Baseline band (DESIGN.md §"The nine forms" row 5) — "Is this unusual for me?"
 *
 * Signature WidgetHub form: observed series against a personal-baseline envelope (10% wash,
 * dotted when provisional), paired with an 8px endpoint marker, latest value readout, and
 * explicit personal-range comparator caption.
 */

import { compact } from '../format/compact.js';
import type { CircleNode, FormNode, LineNode, PathNode, TextNode } from '../tree/node.js';
import { type FormBuilder, MARK } from './builder.js';
import { applyDisplayState, displayFooterHeight } from './display.js';
import { ACCENT, CHROME, INK, SURFACE } from './tokens.js';
import type { BaselineBandInput } from './types.js';

const BOX = { width: 260, height: 112 } as const;
const PLOT = { x: 12, y: 30, width: 230, height: 52 } as const;

const comparatorCaption = (input: BaselineBandInput): string => {
  const c = input.comparator;
  const suffix = input.unit ? ` ${input.unit}` : '';
  switch (c.kind) {
    case 'baseline':
      return `${c.label} ${compact(c.envelope[0])}–${compact(c.envelope[1])}${suffix}`;
    case 'target':
      return `${c.label}: ${compact(c.value)}${suffix}`;
    case 'priorPeriod':
      return `vs ${c.period}: ${compact(c.value)}${suffix}`;
    case 'normative':
      return `${c.label} ${compact(c.band[0])}–${compact(c.band[1])}${suffix}`;
  }
};

export const baselineBand: FormBuilder<BaselineBandInput> = (input, _tier, _theme, display) => {
  const series = input.series;
  const envelope = input.envelope;
  const n = Math.max(series.length, envelope.length);
  const footerH = displayFooterHeight(display);
  const height = BOX.height + footerH;

  const allValues = [...series, ...envelope.flatMap((e) => [e.lo, e.hi])];
  const min = Math.min(...allValues);
  const max = Math.max(...allValues);
  const span = max - min || 1;
  const stepX = n > 1 ? PLOT.width / (n - 1) : 0;
  const toX = (i: number): number => PLOT.x + i * stepX;
  const toY = (v: number): number => PLOT.y + PLOT.height - ((v - min) / span) * PLOT.height;

  const children: FormNode[] = [];

  // Subtle solid frame rules (top & bottom bounds of plot) — solid gridlines only.
  const topRule: LineNode = {
    kind: 'line',
    x1: PLOT.x,
    y1: PLOT.y,
    x2: PLOT.x + PLOT.width,
    y2: PLOT.y,
    stroke: CHROME.gridline,
    strokeWidth: 1,
  };
  const bottomRule: LineNode = {
    kind: 'line',
    x1: PLOT.x,
    y1: PLOT.y + PLOT.height,
    x2: PLOT.x + PLOT.width,
    y2: PLOT.y + PLOT.height,
    stroke: CHROME.gridline,
    strokeWidth: 1,
  };
  children.push(topRule, bottomRule);

  // Personal-baseline envelope wash (Path 1 of 2); dotted outline when provisional.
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

  // Observed series line (Path 2 of 2) + 8px endpoint marker with 2px surface separation ring.
  const latestValue = series.length > 0 ? (series[series.length - 1] as number) : 0;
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

    const cx = toX(series.length - 1);
    const cy = toY(latestValue);
    const ring: CircleNode = {
      kind: 'circle',
      cx,
      cy,
      r: MARK.markerRadius + MARK.separation,
      fill: SURFACE.chart,
    };
    const dot: CircleNode = { kind: 'circle', cx, cy, r: MARK.markerRadius, fill: ACCENT };
    children.push(ring, dot);
  }

  const label: TextNode = {
    kind: 'text',
    content: input.label,
    x: PLOT.x,
    y: 18,
    variant: 'label',
    fill: INK.secondary,
  };
  const valueNode: TextNode = {
    kind: 'text',
    content: compact(latestValue),
    x: BOX.width - PLOT.x,
    y: 18,
    variant: 'value',
    fill: INK.primary,
    anchor: 'end',
  };
  const caption: TextNode = {
    kind: 'text',
    content: comparatorCaption(input),
    x: PLOT.x,
    y: 100,
    variant: 'axis',
    fill: INK.secondary,
  };
  children.push(label, valueNode, caption);

  const root: FormNode = { kind: 'group', children };
  const treeRoot = applyDisplayState(root, display, {
    chipX: PLOT.x,
    chipBaseY: BOX.height + 10,
  });

  return {
    formId: 'baseline-band',
    width: BOX.width,
    height,
    root: treeRoot,
    ariaLabel: `${input.label}: today vs personal baseline`,
  };
};
