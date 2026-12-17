/**
 * Heat grid (DESIGN.md §"The nine forms" row 8) — "When does it repeat?"
 *
 * Day × hour intensity cells on ONE sequential blue hue, cells ≥ 10px with 2px surface gaps,
 * quiet day/hour micro-labels, and an explicit comparison caption.
 */

import type { FormNode, RectNode, TextNode } from '../tree/node.js';
import { type FormBuilder, MARK } from './builder.js';
import { applyDisplayState, displayFooterHeight } from './display.js';
import { INK, seqStep } from './tokens.js';
import type { HeatGridInput } from './types.js';

const CELL = MARK.cellMin;
const PITCH = CELL + MARK.separation;
const DAY_LABELS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'] as const;

export const heatGrid: FormBuilder<HeatGridInput> = (input, _tier, _theme, display) => {
  const showDays = input.rows === 7;
  const showHours = input.cols === 24;
  const originX = showDays ? 26 : 12;
  const originY = 28;
  const gridWidth = input.cols * PITCH - MARK.separation;
  const gridHeight = input.rows * PITCH - MARK.separation;
  const width = Math.max(180, originX + gridWidth + 12);
  const baseHeight = originY + gridHeight + (showHours ? 22 : 12);
  const footerH = displayFooterHeight(display);
  const height = baseHeight + footerH;

  const intensities = input.cells.map((c) => c.intensity);
  const min = intensities.length > 0 ? Math.min(...intensities) : 0;
  const max = intensities.length > 0 ? Math.max(...intensities) : 1;
  const span = max - min || 1;

  const children: FormNode[] = [];
  for (const cell of input.cells) {
    const fraction = (cell.intensity - min) / span;
    const rect: RectNode = {
      kind: 'rect',
      x: originX + cell.col * PITCH,
      y: originY + cell.row * PITCH,
      width: CELL,
      height: CELL,
      fill: seqStep(fraction),
      radius: 2,
    };
    children.push(rect);
  }

  if (showDays) {
    for (const rowIdx of [0, 2, 4, 6]) {
      const dayText: TextNode = {
        kind: 'text',
        content: DAY_LABELS[rowIdx] as string,
        x: originX - 6,
        y: originY + rowIdx * PITCH + CELL - 1,
        variant: 'axis',
        fill: INK.secondary,
        anchor: 'end',
      };
      children.push(dayText);
    }
  }

  if (showHours) {
    const ticks: readonly { col: number; label: string; anchor: 'start' | 'middle' | 'end' }[] = [
      { col: 0, label: '0h', anchor: 'start' },
      { col: 6, label: '6h', anchor: 'middle' },
      { col: 12, label: '12h', anchor: 'middle' },
      { col: 18, label: '18h', anchor: 'middle' },
      { col: 23, label: '23h', anchor: 'end' },
    ];
    for (const tick of ticks) {
      const x =
        tick.anchor === 'end'
          ? originX + tick.col * PITCH + CELL
          : tick.anchor === 'middle'
            ? originX + tick.col * PITCH + CELL / 2
            : originX + tick.col * PITCH;
      children.push({
        kind: 'text',
        content: tick.label,
        x,
        y: originY + gridHeight + 14,
        variant: 'axis',
        fill: INK.secondary,
        anchor: tick.anchor,
      });
    }
  }

  const title: TextNode = {
    kind: 'text',
    content: input.label,
    x: 12,
    y: 18,
    variant: 'label',
    fill: INK.secondary,
  };
  children.push(title);

  if (input.comparator.kind === 'baseline' || input.comparator.kind === 'normative') {
    children.push({
      kind: 'text',
      content: input.comparator.label,
      x: width - 12,
      y: 18,
      variant: 'axis',
      fill: INK.secondary,
      anchor: 'end',
    });
  }

  const root: FormNode = { kind: 'group', children };
  const treeRoot = applyDisplayState(root, display, {
    chipX: 12,
    chipBaseY: baseHeight + 10,
  });

  return {
    formId: 'heat-grid',
    width,
    height,
    root: treeRoot,
    ariaLabel: `${input.label}: ${input.rows}×${input.cols} pattern`,
  };
};
