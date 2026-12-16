/**
 * Flow / stream (DESIGN_SYSTEM.md §"The nine forms" row 7) — "Where did the quantity go?"
 *
 * A Sankey-lite / stacked-flow allocation. CATEGORICAL color: each class carries a fixed slot
 * (`--wh-cat-1..7`) assigned to the ENTITY, never cycled, never reassigned by rank. A filter that
 * removes a series must NOT repaint the survivors (§Color rule "Categorical") — so the slot comes
 * from the class's own `slot` field (a stable entity→slot map), not from its position in the current
 * list. Max 7 meaningful classes, then an "Other" bucket (DESIGN_SYSTEM: "Max 7 classes, then Other").
 */

import { compact } from '../format/compact.js';
import type { FormNode, RectNode, TextNode } from '../tree/node.js';
import { type FormBuilder, MARK } from './builder.js';
import { applyDisplayState } from './display.js';
import { CAT, INK } from './tokens.js';
import type { FlowInput } from './types.js';

const BOX_WIDTH = 280;
const BAR = { x: 12, y: 20, width: 256, height: 28 } as const;

/** Max meaningful classes before the tail collapses into one "Other" bucket. */
const MAX_CLASSES = 7;
/** The reserved "Other" slot (the 8th categorical slot — never a real entity's identity). */
const OTHER_SLOT = 7;

/** Pick the categorical token for a 0-based slot index, clamped into the eight-slot ramp. */
const catToken = (slot: number): string => {
  const index = Math.max(0, Math.min(CAT.length - 1, slot));
  return CAT[index] as string;
};

export const flow: FormBuilder<FlowInput> = (input, _tier, _theme, display) => {
  // Cap at 7 meaningful classes; the tail (by slot order, stable) collapses into one "Other" bucket.
  // Sort by the STABLE slot so the stacking order is the entity's fixed order, never by rank.
  const ordered = input.classes.slice().sort((a, b) => a.slot - b.slot);
  const head = ordered.slice(0, MAX_CLASSES);
  const tail = ordered.slice(MAX_CLASSES);
  const otherAmount = tail.reduce((sum, c) => sum + c.amount, 0);

  const segments: readonly { name: string; amount: number; slot: number }[] =
    tail.length > 0 ? [...head, { name: 'Other', amount: otherAmount, slot: OTHER_SLOT }] : head;

  const total = segments.reduce((sum, c) => sum + c.amount, 0) || 1;

  const children: FormNode[] = [];
  let cursorX = BAR.x;
  for (const seg of segments) {
    const w = (seg.amount / total) * BAR.width;
    const rect: RectNode = {
      kind: 'rect',
      x: cursorX,
      // A 2 px surface GAP between touching marks (separation), never a stroke around the segment.
      y: BAR.y,
      width: Math.max(0, w - MARK.separation),
      height: BAR.height,
      // The slot is the ENTITY's own fixed slot — survivors keep their color when a sibling drops.
      fill: catToken(seg.slot),
    };
    children.push(rect);
    cursorX += w;
  }

  // Direct labels are mandatory from the 4th series onward (§Color rule 3); label every segment's
  // identity in ink beside its block (never a value-color on text).
  segments.forEach((seg, i) => {
    const labelNode: TextNode = {
      kind: 'text',
      content: `${seg.name} ${compact(seg.amount)}`,
      x: BAR.x,
      y: BAR.y + BAR.height + 16 + i * 10,
      variant: 'legend',
      fill: INK.secondary,
    };
    children.push(labelNode);
  });

  const title: TextNode = {
    kind: 'text',
    content: input.label,
    x: BAR.x,
    y: 14,
    variant: 'label',
    fill: INK.secondary,
  };
  children.push(title);

  // Derive height from the legend stack so no label falls outside the viewBox (CR-01). The last
  // legend baseline sits at BAR.y + BAR.height + 16 + (segments.length - 1) * 10; leave 16px below
  // it for the age/chip row the display-state treatment stacks from the bottom.
  const legendBottom = BAR.y + BAR.height + 16 + (segments.length - 1) * 10;
  const boxHeight = legendBottom + 16;

  const root: FormNode = { kind: 'group', children };
  const treeRoot = applyDisplayState(root, display, { chipX: BAR.x, chipBaseY: boxHeight - 4 });

  return {
    formId: 'flow',
    width: BOX_WIDTH,
    height: boxHeight,
    root: treeRoot,
    ariaLabel: `${input.label}: ${segments.length} classes`,
  };
};
