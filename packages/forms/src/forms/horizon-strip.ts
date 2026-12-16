/**
 * Horizon strip (DESIGN_SYSTEM.md §"The nine forms" row 6) — "What's coming, and when?"
 *
 * A compressed timeline: a now-marker, proportional event blocks, and horizon-pressure shading (near
 * events are visually heavier). NON-quantitative (an event schedule has no single compared-to
 * measure), so no comparator. `nowMs` arrives on the INPUT (the ambient clock is never read here —
 * determinism, D-06). Event blocks are categorical by slot; the now-marker is a chrome hairline.
 */

import type { FormNode, LineNode, RectNode, TextNode } from '../tree/node.js';
import { type FormBuilder, MARK } from './builder.js';
import { applyDisplayState } from './display.js';
import { CAT, CHROME, INK } from './tokens.js';
import type { HorizonStripInput } from './types.js';

const BOX = { width: 280, height: 72 } as const;
const TRACK = { x: 12, y: 24, width: 256, height: 24 } as const;

export const horizonStrip: FormBuilder<HorizonStripInput> = (input, _tier, _theme, display) => {
  const now = input.nowMs;
  // The window spans from now to the furthest event end (min 1 h so an empty strip still has scale).
  const HOUR = 3_600_000;
  const latest = input.events.reduce((m, e) => Math.max(m, e.endsAt), now + HOUR);
  const windowMs = latest - now || HOUR;
  const toX = (ms: number): number =>
    TRACK.x + (Math.max(0, Math.min(windowMs, ms - now)) / windowMs) * TRACK.width;

  const children: FormNode[] = [];

  // Proportional event blocks; horizon-pressure shading = nearer events render more opaque.
  input.events.forEach((event, i) => {
    const x0 = toX(event.startsAt);
    const x1 = toX(event.endsAt);
    const nearness = 1 - (event.startsAt - now) / windowMs; // 1 = now, 0 = far horizon
    const pressure = 0.4 + 0.6 * Math.max(0, Math.min(1, nearness));
    const block: RectNode = {
      kind: 'rect',
      x: x0,
      y: TRACK.y,
      width: Math.max(2, x1 - x0 - MARK.separation),
      height: TRACK.height,
      // Categorical slot per event (fixed order), opacity carries horizon pressure (recency weight).
      fill: CAT[i % CAT.length] as string,
      opacity: pressure,
    };
    children.push(block);

    const labelNode: TextNode = {
      kind: 'text',
      content: event.label,
      x: x0 + 2,
      y: TRACK.y + TRACK.height + 14,
      variant: 'legend',
      fill: INK.secondary,
    };
    children.push(labelNode);
  });

  // The now-marker: a chrome hairline at x(now) (left edge), solid — never dashed (grid is solid).
  const nowMarker: LineNode = {
    kind: 'line',
    x1: toX(now),
    y1: TRACK.y - 4,
    x2: toX(now),
    y2: TRACK.y + TRACK.height + 4,
    stroke: CHROME.baseline,
    strokeWidth: MARK.lineWidth,
  };
  children.push(nowMarker);

  const title: TextNode = {
    kind: 'text',
    content: 'Upcoming',
    x: TRACK.x,
    y: 16,
    variant: 'label',
    fill: INK.secondary,
  };
  children.push(title);

  const root: FormNode = { kind: 'group', children };
  const treeRoot = applyDisplayState(root, display, { chipX: TRACK.x, chipBaseY: BOX.height - 4 });

  return {
    formId: 'horizon-strip',
    width: BOX.width,
    height: BOX.height,
    root: treeRoot,
    ariaLabel: `${input.events.length} upcoming events`,
  };
};
