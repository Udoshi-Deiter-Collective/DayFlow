/**
 * Flow / stream (DESIGN.md §"The nine forms" row 7) — "Where did it go?"
 *
 * Stacked allocation bar with stable per-entity categorical slots (max 7 classes, then Other),
 * 2px surface gaps, header total readout, and a spacious color-dotted legend (identity marks
 * beside ink labels per DESIGN.md §2).
 */

import { compact } from '../format/compact.js';
import type { CircleNode, FormNode, RectNode, TextNode } from '../tree/node.js';
import { type FormBuilder, MARK } from './builder.js';
import { applyDisplayState, displayFooterHeight } from './display.js';
import { CAT, INK } from './tokens.js';
import type { FlowInput } from './types.js';

const BOX_WIDTH = 280;
const BAR = { x: 12, y: 28, width: 256, height: 22 } as const;
const LEGEND_PITCH = 18;
const MAX_CLASSES = 7;
const OTHER_SLOT = 7;

const catToken = (slot: number): string => {
  const index = Math.max(0, Math.min(CAT.length - 1, slot));
  return CAT[index] as string;
};

export const flow: FormBuilder<FlowInput> = (input, _tier, _theme, display) => {
  const ordered = input.classes.slice().sort((a, b) => a.slot - b.slot);
  const head = ordered.slice(0, MAX_CLASSES);
  const tail = ordered.slice(MAX_CLASSES);
  const otherAmount = tail.reduce((sum, c) => sum + c.amount, 0);

  const segments: readonly { name: string; amount: number; slot: number }[] =
    tail.length > 0 ? [...head, { name: 'Other', amount: otherAmount, slot: OTHER_SLOT }] : head;

  const total = segments.reduce((sum, c) => sum + c.amount, 0) || 1;
  const footerH = displayFooterHeight(display);

  const children: FormNode[] = [];
  let cursorX = BAR.x;
  for (const seg of segments) {
    const w = (seg.amount / total) * BAR.width;
    const rect: RectNode = {
      kind: 'rect',
      x: cursorX,
      y: BAR.y,
      width: Math.max(0, w - MARK.separation),
      height: BAR.height,
      radius: 3,
      fill: catToken(seg.slot),
    };
    children.push(rect);
    cursorX += w;
  }

  // Color-dotted legend: identity circle mark beside ink text (never value-colored text).
  const legendStartY = BAR.y + BAR.height + 20;
  segments.forEach((seg, i) => {
    const rowY = legendStartY + i * LEGEND_PITCH;
    const pct = Math.round((seg.amount / total) * 100);
    const dot: CircleNode = {
      kind: 'circle',
      cx: BAR.x + 5,
      cy: rowY - 4,
      r: 4,
      fill: catToken(seg.slot),
    };
    const labelNode: TextNode = {
      kind: 'text',
      content: `${seg.name} ${compact(seg.amount)}`,
      x: BAR.x + 16,
      y: rowY,
      variant: 'legend',
      fill: INK.primary,
    };
    const shareNode: TextNode = {
      kind: 'text',
      content: `${pct}%`,
      x: BAR.x + BAR.width,
      y: rowY,
      variant: 'axis',
      fill: INK.secondary,
      anchor: 'end',
    };
    children.push(dot, labelNode, shareNode);
  });

  const title: TextNode = {
    kind: 'text',
    content: input.label,
    x: BAR.x,
    y: 18,
    variant: 'label',
    fill: INK.secondary,
  };
  const totalNode: TextNode = {
    kind: 'text',
    content: compact(total),
    x: BAR.x + BAR.width,
    y: 18,
    variant: 'value',
    fill: INK.primary,
    anchor: 'end',
  };
  children.push(title, totalNode);

  const legendBottom =
    segments.length > 0 ? legendStartY + (segments.length - 1) * LEGEND_PITCH : BAR.y + BAR.height;
  const baseHeight = legendBottom + 12;
  const boxHeight = baseHeight + footerH;

  const root: FormNode = { kind: 'group', children };
  const treeRoot = applyDisplayState(root, display, {
    chipX: BAR.x,
    chipBaseY: baseHeight + 10,
  });

  return {
    formId: 'flow',
    width: BOX_WIDTH,
    height: boxHeight,
    root: treeRoot,
    ariaLabel: `${input.label}: ${segments.length} classes`,
  };
};
