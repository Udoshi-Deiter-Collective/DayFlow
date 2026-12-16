/**
 * Heat grid (DESIGN_SYSTEM.md §"The nine forms" row 8) — "What's the pattern across a cycle?"
 *
 * Day × hour cells, ONE hue light→dark (the SEQUENTIAL blue ramp — magnitude, never a value-ramp on
 * nominal categories, §Form-selection rules). Cells ≥ 10 px with a 2 px SURFACE GAP between them (a
 * gap, never a stroke around a cell — §Marks separation rule). Intensity → a sequential ramp step.
 */

import type { FormNode, RectNode, TextNode } from '../tree/node.js';
import { type FormBuilder, MARK } from './builder.js';
import { applyDisplayState } from './display.js';
import { INK, seqStep } from './tokens.js';
import type { HeatGridInput } from './types.js';

/** Cell pitch = the ≥10 px cell + the 2 px surface gap. */
const CELL = MARK.cellMin;
const PITCH = CELL + MARK.separation;
const ORIGIN = { x: 12, y: 24 } as const;

export const heatGrid: FormBuilder<HeatGridInput> = (input, _tier, _theme, display) => {
  const width = ORIGIN.x * 2 + input.cols * PITCH;
  const height = ORIGIN.y + input.rows * PITCH + 12;

  // Normalize intensity to 0..1 across all cells, then map to ONE sequential hue, light→dark.
  const intensities = input.cells.map((c) => c.intensity);
  const min = intensities.length > 0 ? Math.min(...intensities) : 0;
  const max = intensities.length > 0 ? Math.max(...intensities) : 1;
  const span = max - min || 1;

  const children: FormNode[] = [];
  for (const cell of input.cells) {
    const fraction = (cell.intensity - min) / span;
    const rect: RectNode = {
      kind: 'rect',
      x: ORIGIN.x + cell.col * PITCH,
      y: ORIGIN.y + cell.row * PITCH,
      width: CELL,
      height: CELL,
      // One sequential hue light→dark by magnitude (never a categorical/value-ramp double-encode).
      fill: seqStep(fraction),
      radius: 2,
    };
    children.push(rect);
  }

  const title: TextNode = {
    kind: 'text',
    content: input.label,
    x: ORIGIN.x,
    y: 16,
    variant: 'label',
    fill: INK.secondary,
  };
  children.push(title);

  const root: FormNode = { kind: 'group', children };
  const treeRoot = applyDisplayState(root, display, { chipX: ORIGIN.x, chipBaseY: height - 4 });

  return {
    formId: 'heat-grid',
    width,
    height,
    root: treeRoot,
    ariaLabel: `${input.label}: ${input.rows}×${input.cols} pattern`,
  };
};
