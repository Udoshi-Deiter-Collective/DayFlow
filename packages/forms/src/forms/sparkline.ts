/**
 * Sparkline / sparkband (DESIGN_SYSTEM.md §"The nine forms" row 4) — "What's the shape of the
 * recent past?"
 *
 * A 2 px line with round caps and an end marker ≥ 8 px (r ≥ 4) carrying a 2 px SURFACE RING (a ring,
 * never a stroke drawn around the mark — §Marks separation rule). The sparkband variant adds the
 * baseline IQR envelope as a ~10%-opacity wash behind the line. Forecast series dash the data line.
 */

import type { CircleNode, FormNode, PathNode, RectNode } from '../tree/node.js';
import { type FormBuilder, MARK } from './builder.js';
import { applyDisplayState } from './display.js';
import { ACCENT, SURFACE } from './tokens.js';
import type { SparklineInput } from './types.js';

const BOX = { width: 200, height: 64 } as const;
const PLOT = { x: 8, y: 10, width: 184, height: 40 } as const;

export const sparkline: FormBuilder<SparklineInput> = (input, _tier, _theme, display) => {
  const series = input.series;
  const n = series.length;
  const min = Math.min(...series);
  const max = Math.max(...series);
  const span = max - min || 1;
  const stepX = n > 1 ? PLOT.width / (n - 1) : 0;
  const toX = (i: number): number => PLOT.x + i * stepX;
  const toY = (v: number): number => PLOT.y + PLOT.height - ((v - min) / span) * PLOT.height;

  const children: FormNode[] = [];

  // Sparkband: the baseline IQR [lo, hi] as a ~10%-opacity wash behind the line (a wash, not a block).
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

  // The 2 px data line, round caps (the renderer sets linecap=round for every LineNode/PathNode).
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

  // The end marker: a surface RING (a slightly larger surface-colored disc) UNDER the accent dot, so
  // the separation reads as a gap, never as a stroke around the mark (§Marks separation rule).
  if (n > 0) {
    const lastIndex = n - 1;
    const cx = toX(lastIndex);
    const lastValue = series[lastIndex] as number;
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

  const root: FormNode = { kind: 'group', children };
  const treeRoot = applyDisplayState(root, display, { chipX: 8, chipBaseY: BOX.height - 4 });

  const lastValue = n > 0 ? (series[n - 1] as number) : 0;
  return {
    formId: 'sparkline',
    width: BOX.width,
    height: BOX.height,
    root: treeRoot,
    ariaLabel: `${input.label}: latest ${lastValue}`,
  };
};
