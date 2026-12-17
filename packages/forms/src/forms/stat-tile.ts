/**
 * Stat tile (DESIGN.md §"The nine forms" row 1) — "Where is it now?"
 *
 * Terminal degradation form: legible at 2×1 (148 × 72 px on compact/shelved) and generous at
 * standard/primary/hero tiers. Label (secondary ink) · value (proportional figures, primary ink) ·
 * signed delta vs. a named comparison · optional 12-pt sparkline tucked into a dedicated right-hand
 * plot box so it never touches the value or delta text.
 */

import { compact } from '../format/compact.js';
import type { CircleNode, FormNode, TextNode } from '../tree/node.js';
import { comparatorPeriod, type FormBuilder, MARK, STAT_TILE_BOX, signed } from './builder.js';
import { applyDisplayState, displayFooterHeight } from './display.js';
import { ACCENT, INK, SURFACE } from './tokens.js';
import type { StatTileInput } from './types.js';

/** Format a signed delta with comma grouping while keeping leading +/- signs explicit. */
const formatDelta = (delta: number): string => {
  if (delta === 0) return '0';
  const sign = delta > 0 ? '+' : '−';
  const abs = Math.abs(delta);
  return abs >= 1000 ? `${sign}${compact(abs)}` : signed(delta);
};

/** Optional sparkline sub-node placed in a dedicated upper-right box with an endpoint dot. */
const sparklineNodes = (
  series: readonly number[],
  box: { readonly x: number; readonly y: number; readonly width: number; readonly height: number },
  dashed: boolean,
  showEndpoint: boolean,
): readonly FormNode[] => {
  const n = series.length;
  const min = Math.min(...series);
  const max = Math.max(...series);
  const span = max - min || 1;
  const stepX = n > 1 ? box.width / (n - 1) : 0;
  const toX = (i: number): number => box.x + i * stepX;
  const toY = (v: number): number => box.y + box.height - ((v - min) / span) * box.height;
  const d = series
    .map((v, i) => `${i === 0 ? 'M' : 'L'}${toX(i).toFixed(1)} ${toY(v).toFixed(1)}`)
    .join(' ');
  const nodes: FormNode[] = [
    {
      kind: 'path',
      d,
      stroke: ACCENT,
      strokeWidth: MARK.lineWidth,
      ...(dashed ? { dashed: true } : {}),
    },
  ];
  if (showEndpoint && n > 0) {
    const cx = toX(n - 1);
    const cy = toY(series[n - 1] as number);
    const ring: CircleNode = { kind: 'circle', cx, cy, r: 4.5, fill: SURFACE.chart };
    const dot: CircleNode = { kind: 'circle', cx, cy, r: 3, fill: ACCENT };
    nodes.push(ring, dot);
  }
  return nodes;
};

export const statTile: FormBuilder<StatTileInput> = (input, tier, _theme, display) => {
  const isTight = tier === 'shelved' || tier === 'compact';
  const width = isTight ? STAT_TILE_BOX.width : 224;
  const baseHeight = isTight ? STAT_TILE_BOX.height : 88;
  const footerH = displayFooterHeight(display);
  const height = baseHeight + footerH;
  const padX = isTight ? 10 : 14;
  const valueText = compact(input.value);

  const label: TextNode = {
    kind: 'text',
    content: input.label,
    x: padX,
    y: isTight ? 17 : 20,
    variant: 'label',
    fill: INK.secondary,
  };
  const value: TextNode = {
    kind: 'text',
    content: valueText,
    x: padX,
    y: isTight ? 42 : 48,
    variant: 'value',
    fill: INK.primary,
  };

  const children: FormNode[] = [label, value];

  if (input.delta !== undefined) {
    const period = comparatorPeriod(input.comparator);
    children.push({
      kind: 'text',
      content: `${formatDelta(input.delta)} ${period}`,
      x: padX,
      y: isTight ? 61 : 72,
      variant: 'label',
      fill: INK.secondary,
    });
  }

  if (input.sparkline !== undefined && input.sparkline.length > 0) {
    // Dedicated upper-right plot area beside value, completely clear of the full-width delta row below.
    const sparkBox = isTight
      ? { x: 96, y: 20, width: 42, height: 22 }
      : { x: 132, y: 20, width: 76, height: 30 };
    children.push(...sparklineNodes(input.sparkline, sparkBox, display.forecast, !isTight));
  }

  const root: FormNode = { kind: 'group', children };
  const treeRoot = applyDisplayState(root, display, {
    chipX: padX,
    chipBaseY: baseHeight + 12,
  });

  return {
    formId: 'stat-tile',
    width,
    height,
    root: treeRoot,
    ariaLabel: `${input.label}: ${valueText}`,
  };
};
