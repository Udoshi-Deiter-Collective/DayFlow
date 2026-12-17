/**
 * Status list (DESIGN.md §"The nine forms" row 9) — "What needs attention?"
 *
 * Up to five rows pairing a severity dot, mandatory icon glyph, label, tabular value, and optional
 * action cue in clean, non-overlapping columns with subtle row dividers.
 */

import type { CircleNode, FormNode, LineNode, TextNode } from '../tree/node.js';
import type { FormBuilder } from './builder.js';
import { applyDisplayState, displayFooterHeight } from './display.js';
import { CHROME, INK, STATUS, STATUS_ICON, type StatusTone } from './tokens.js';
import type { StatusListInput } from './types.js';

const BOX_WIDTH = 328;
const ROW_HEIGHT = 32;
const MAX_ROWS = 5;
const PAD = 12;

const statusRow = (
  row: StatusListInput['rows'][number],
  y: number,
  drawDivider: boolean,
): readonly FormNode[] => {
  const tone = row.status as StatusTone;
  const nodes: FormNode[] = [];

  if (drawDivider) {
    const divider: LineNode = {
      kind: 'line',
      x1: PAD,
      y1: y - ROW_HEIGHT / 2,
      x2: BOX_WIDTH - PAD,
      y2: y - ROW_HEIGHT / 2,
      stroke: CHROME.gridline,
      strokeWidth: 1,
    };
    nodes.push(divider);
  }

  const dot: CircleNode = { kind: 'circle', cx: PAD + 6, cy: y, r: 5, fill: STATUS[tone] };
  const icon: TextNode = {
    kind: 'text',
    content: STATUS_ICON[tone],
    x: PAD + 19,
    y: y + 4,
    variant: 'axis',
    fill: INK.secondary,
  };
  const label: TextNode = {
    kind: 'text',
    content: row.label,
    x: PAD + 34,
    y: y + 4,
    variant: 'label',
    fill: INK.primary,
  };
  nodes.push(dot, icon, label);

  if (row.value !== undefined) {
    nodes.push({
      kind: 'text',
      content: row.value,
      x: row.action !== undefined ? BOX_WIDTH - PAD - 56 : BOX_WIDTH - PAD,
      y: y + 4,
      variant: 'value',
      fill: INK.primary,
      anchor: 'end',
    });
  }
  if (row.action !== undefined) {
    nodes.push({
      kind: 'text',
      content: row.action,
      x: BOX_WIDTH - PAD,
      y: y + 4,
      variant: 'chip',
      fill: INK.secondary,
      anchor: 'end',
    });
  }
  return nodes;
};

export const statusList: FormBuilder<StatusListInput> = (input, _tier, _theme, display) => {
  const visible = input.rows.slice(0, MAX_ROWS);
  const overflow = input.rows.length - visible.length;
  const footerH = displayFooterHeight(display);

  const children: FormNode[] = [];
  visible.forEach((row, i) => {
    children.push(...statusRow(row, PAD + 16 + i * ROW_HEIGHT, i > 0));
  });

  const rowsRendered = visible.length;
  if (overflow > 0) {
    const expand: TextNode = {
      kind: 'text',
      content: `+${overflow} more`,
      x: PAD,
      y: PAD + 16 + rowsRendered * ROW_HEIGHT + 4,
      variant: 'chip',
      fill: INK.secondary,
    };
    children.push(expand);
  }

  const totalRows = rowsRendered + (overflow > 0 ? 1 : 0);
  const baseHeight = PAD * 2 + totalRows * ROW_HEIGHT;
  const height = baseHeight + footerH;

  const root: FormNode = { kind: 'group', children };
  const treeRoot = applyDisplayState(root, display, {
    chipX: PAD,
    chipBaseY: baseHeight + 10,
  });

  return {
    formId: 'status-list',
    width: BOX_WIDTH,
    height,
    root: treeRoot,
    ariaLabel: `${input.rows.length} items need attention`,
  };
};
