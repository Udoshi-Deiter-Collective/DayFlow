/**
 * Stat tile (DESIGN_SYSTEM.md §"The nine forms" row 1) — "What is this now, and is it moving?"
 *
 * The degradation-ladder TERMINAL: legible at 2×1 (≈ 148 × 72 px). Label (sentence case, secondary
 * ink) · value (PROPORTIONAL figures, primary ink, auto-compacted) · signed delta vs. a NAMED period
 * · optional 12-pt sparkline sub-node. Text wears ink tokens only (§Color rule 2); identity comes
 * from the colored sparkline mark beside the number, never from the number's color.
 */

import { compact } from '../format/compact.js';
import type { FormNode, PathNode, TextNode } from '../tree/node.js';
import { comparatorPeriod, type FormBuilder, MARK, STAT_TILE_BOX, signed } from './builder.js';
import { applyDisplayState } from './display.js';
import { ACCENT, INK } from './tokens.js';
import type { StatTileInput } from './types.js';

/** A 12-point sparkline sub-node (the accent hue) scaled into the tile's bottom strip. */
const sparklineNode = (
  series: readonly number[],
  box: { readonly x: number; readonly y: number; readonly width: number; readonly height: number },
  dashed: boolean,
): PathNode => {
  const n = series.length;
  const min = Math.min(...series);
  const max = Math.max(...series);
  const span = max - min || 1;
  const stepX = n > 1 ? box.width / (n - 1) : 0;
  const d = series
    .map((v, i) => {
      const px = box.x + i * stepX;
      const py = box.y + box.height - ((v - min) / span) * box.height;
      return `${i === 0 ? 'M' : 'L'}${px.toFixed(1)} ${py.toFixed(1)}`;
    })
    .join(' ');
  return {
    kind: 'path',
    d,
    stroke: ACCENT,
    strokeWidth: MARK.lineWidth,
    ...(dashed ? { dashed: true } : {}),
  };
};

export const statTile: FormBuilder<StatTileInput> = (input, _tier, _theme, display) => {
  const { width, height } = STAT_TILE_BOX;
  const valueText = compact(input.value);

  const label: TextNode = {
    kind: 'text',
    content: input.label,
    x: 12,
    y: 20,
    variant: 'label',
    fill: INK.secondary,
  };
  const value: TextNode = {
    kind: 'text',
    content: valueText,
    x: 12,
    y: 46,
    variant: 'value',
    fill: INK.primary,
  };

  const children: FormNode[] = [label, value];

  if (input.delta !== undefined) {
    const period = comparatorPeriod(input.comparator);
    children.push({
      kind: 'text',
      content: `${signed(input.delta)} ${period}`,
      x: 12,
      y: 62,
      variant: 'label',
      fill: INK.secondary,
    });
  }

  if (input.sparkline !== undefined && input.sparkline.length > 0) {
    children.push(
      sparklineNode(input.sparkline, { x: 86, y: 40, width: 52, height: 22 }, display.forecast),
    );
  }

  const root: FormNode = { kind: 'group', children };
  const treeRoot = applyDisplayState(root, display, { chipX: 12, chipBaseY: height - 4 });

  return {
    formId: 'stat-tile',
    width,
    height,
    root: treeRoot,
    ariaLabel: `${input.label}: ${valueText}`,
  };
};
