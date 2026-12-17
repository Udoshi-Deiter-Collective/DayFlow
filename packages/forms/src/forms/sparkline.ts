/**
 * Sparkline / sparkband (DESIGN.md §"The nine forms" row 4) — "Which way is it moving?"
 *
 * A 2px round-cap line with an 8px endpoint marker (2px surface separation ring), an optional 10%
 * interquartile envelope wash, subtle solid baseline rule, and crisp header/comparator readouts.
 */

import { compact } from '../format/compact.js';
import type { CircleNode, FormNode, LineNode, PathNode, RectNode, TextNode } from '../tree/node.js';
import { type FormBuilder, MARK } from './builder.js';
import { applyDisplayState, displayFooterHeight } from './display.js';
import { ACCENT, CHROME, INK, SURFACE } from './tokens.js';
import type { SparklineInput } from './types.js';

const BOX = { width: 240, height: 96 } as const;
const PLOT = { x: 12, y: 30, width: 210, height: 40 } as const;

const comparatorCaption = (input: SparklineInput): string => {
  const c = input.comparator;
  switch (c.kind) {
    case 'baseline':
      return `${c.label} ${compact(c.envelope[0])}–${compact(c.envelope[1])}`;
    case 'target':
      return `${c.label}: ${compact(c.value)}`;
    case 'priorPeriod':
      return `vs ${c.period}: ${compact(c.value)}`;
    case 'normative':
      return `${c.label} ${compact(c.band[0])}–${compact(c.band[1])}`;
  }
};

export const sparkline: FormBuilder<SparklineInput> = (input, _tier, _theme, display) => {
  const series = input.series;
  const n = series.length;
  const footerH = displayFooterHeight(display);
  const height = BOX.height + footerH;
  const all = input.band !== undefined ? [...series, input.band[0], input.band[1]] : series;
  const min = Math.min(...all);
  const max = Math.max(...all);
  const span = max - min || 1;
  const stepX = n > 1 ? PLOT.width / (n - 1) : 0;
  const toX = (i: number): number => PLOT.x + i * stepX;
  const toY = (v: number): number => PLOT.y + PLOT.height - ((v - min) / span) * PLOT.height;

  const children: FormNode[] = [];

  // Subtle solid baseline hairline (never dashed — gridlines are always solid).
  const baselineRule: LineNode = {
    kind: 'line',
    x1: PLOT.x,
    y1: PLOT.y + PLOT.height,
    x2: PLOT.x + PLOT.width,
    y2: PLOT.y + PLOT.height,
    stroke: CHROME.gridline,
    strokeWidth: 1,
  };
  children.push(baselineRule);

  // Sparkband: interquartile envelope at 10% opacity behind the series line.
  if (input.band !== undefined) {
    const [lo, hi] = input.band;
    const yHi = toY(hi);
    const yLo = toY(lo);
    const wash: RectNode = {
      kind: 'rect',
      x: PLOT.x,
      y: Math.min(yHi, yLo),
      width: PLOT.width,
      height: Math.abs(yLo - yHi),
      fill: ACCENT,
      opacity: MARK.washOpacity,
    };
    children.push(wash);
  }

  // 2px data line, round caps, dashed for forecasts.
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

  // 8px end marker with a 2px surface separation ring.
  const lastValue = n > 0 ? (series[n - 1] as number) : 0;
  if (n > 0) {
    const cx = toX(n - 1);
    const cy = toY(lastValue);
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
  const latestNode: TextNode = {
    kind: 'text',
    content: compact(lastValue),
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
    y: 86,
    variant: 'axis',
    fill: INK.secondary,
  };
  children.push(label, latestNode, caption);

  const root: FormNode = { kind: 'group', children };
  const treeRoot = applyDisplayState(root, display, {
    chipX: PLOT.x,
    chipBaseY: BOX.height + 10,
  });

  return {
    formId: 'sparkline',
    width: BOX.width,
    height,
    root: treeRoot,
    ariaLabel: `${input.label}: latest ${lastValue}`,
  };
};
