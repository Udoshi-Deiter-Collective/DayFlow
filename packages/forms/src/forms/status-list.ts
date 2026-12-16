/**
 * Status list (DESIGN_SYSTEM.md §"The nine forms" row 9) — "What needs me?"
 *
 * ≤ 5 rows: status dot + icon + label + value + action chip. Overflow becomes a count-and-expand
 * row. The status color ALWAYS ships with an ICON and a TEXT LABEL so state never rides on hue alone
 * (§Color rule "Status"). NON-quantitative — no comparator. Its terminal degradation step is
 * count-and-severity-dot (not a stat tile).
 */

import type { CircleNode, FormNode, TextNode } from '../tree/node.js';
import type { FormBuilder } from './builder.js';
import { applyDisplayState } from './display.js';
import { INK, STATUS, STATUS_ICON, type StatusTone } from './tokens.js';
import type { StatusListInput } from './types.js';

const BOX_WIDTH = 260;
const ROW_HEIGHT = 28;
const MAX_ROWS = 5;
const PAD = 12;

/** One status row: a colored severity dot + the mandatory glyph + the label + optional value/action. */
const statusRow = (row: StatusListInput['rows'][number], y: number): readonly FormNode[] => {
  const tone = row.status as StatusTone;
  const dot: CircleNode = { kind: 'circle', cx: PAD + 6, cy: y, r: 6, fill: STATUS[tone] };
  // The mandatory glyph (icon) paired with the dot — state never rides on hue alone. The glyph is
  // ink-colored text so it reads as a shape, not a second color channel.
  const icon: TextNode = {
    kind: 'text',
    content: STATUS_ICON[tone],
    x: PAD + 18,
    y: y + 4,
    variant: 'label',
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
  const nodes: FormNode[] = [dot, icon, label];
  if (row.value !== undefined) {
    nodes.push({
      kind: 'text',
      content: row.value,
      x: BOX_WIDTH - PAD - 60,
      y: y + 4,
      variant: 'value',
      fill: INK.secondary,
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

  const children: FormNode[] = [];
  visible.forEach((row, i) => {
    children.push(...statusRow(row, PAD + 16 + i * ROW_HEIGHT));
  });

  // Overflow → a count-and-expand row ("+3 more") rather than a 6th row (DESIGN_SYSTEM: "Overflow
  // becomes count-and-expand").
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
  const height = PAD * 2 + totalRows * ROW_HEIGHT;

  const root: FormNode = { kind: 'group', children };
  const treeRoot = applyDisplayState(root, display, { chipX: PAD, chipBaseY: height - 4 });

  return {
    formId: 'status-list',
    width: BOX_WIDTH,
    height,
    root: treeRoot,
    ariaLabel: `${input.rows.length} items need attention`,
  };
};
