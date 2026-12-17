/**
 * Horizon strip (DESIGN.md §"The nine forms" row 6) — "What happens next?"
 *
 * A compressed timeline with a solid baseline rail, Now marker, proportional event blocks with
 * time-pressure opacity shading, and collision-free staggered labels that stay inside the viewBox.
 */

import type { FormNode, LineNode, RectNode, TextNode } from '../tree/node.js';
import { type FormBuilder, MARK } from './builder.js';
import { applyDisplayState, displayFooterHeight } from './display.js';
import { CAT, CHROME, INK } from './tokens.js';
import type { HorizonStripInput } from './types.js';

const BOX = { width: 296, height: 96 } as const;
const TRACK = { x: 12, y: 28, width: 272, height: 22 } as const;
const HOUR = 3_600_000;

const formatWindowSpan = (windowMs: number): string => {
  const hrs = Math.max(1, Math.round(windowMs / HOUR));
  return hrs >= 48 ? `Next ${Math.round(hrs / 24)}d` : `Next ${hrs}h`;
};

export const horizonStrip: FormBuilder<HorizonStripInput> = (input, _tier, _theme, display) => {
  const now = input.nowMs;
  const latest = input.events.reduce((m, e) => Math.max(m, e.endsAt), now + HOUR);
  const windowMs = latest - now || HOUR;
  const footerH = displayFooterHeight(display);
  const height = BOX.height + footerH;
  const toX = (ms: number): number =>
    TRACK.x + (Math.max(0, Math.min(windowMs, ms - now)) / windowMs) * TRACK.width;

  const children: FormNode[] = [];

  // Subtle solid timeline track (LineNode keeps rect count strictly equal to event count).
  const rail: LineNode = {
    kind: 'line',
    x1: TRACK.x,
    y1: TRACK.y + TRACK.height / 2,
    x2: TRACK.x + TRACK.width,
    y2: TRACK.y + TRACK.height / 2,
    stroke: CHROME.gridline,
    strokeWidth: 2,
  };
  children.push(rail);

  // Two-row label lane tracker prevents horizontal text collisions on dense horizons.
  const laneRight = [TRACK.x + 26, TRACK.x]; // lane 0 reserves room for the "Now" tick label

  input.events.forEach((event, i) => {
    const x0 = toX(event.startsAt);
    const x1 = toX(event.endsAt);
    const blockW = Math.max(8, x1 - x0 - MARK.separation);
    const clampedX = Math.min(x0, TRACK.x + TRACK.width - blockW);
    const nearness = 1 - (event.startsAt - now) / windowMs;
    const pressure = 0.45 + 0.55 * Math.max(0, Math.min(1, nearness));

    const block: RectNode = {
      kind: 'rect',
      x: clampedX,
      y: TRACK.y,
      width: blockW,
      height: TRACK.height,
      radius: 4,
      fill: CAT[i % CAT.length] as string,
      opacity: pressure,
    };
    children.push(block);

    const estW = event.label.length * 6.2 + 4;
    const nearRightEdge = clampedX + estW > TRACK.x + TRACK.width;
    const anchor: 'start' | 'end' = nearRightEdge ? 'end' : 'start';
    const labelX = nearRightEdge ? Math.min(TRACK.x + TRACK.width, clampedX + blockW) : clampedX;
    const leftEdge = anchor === 'end' ? labelX - estW : labelX;
    const rightEdge = anchor === 'end' ? labelX : labelX + estW;

    const lane = leftEdge >= (laneRight[0] as number) + 6 ? 0 : 1;
    laneRight[lane] = Math.max(laneRight[lane] as number, rightEdge);
    const labelY = lane === 0 ? TRACK.y + TRACK.height + 18 : TRACK.y + TRACK.height + 34;

    if (lane === 1) {
      const leaderX = Math.min(TRACK.x + TRACK.width - 2, clampedX + blockW / 2);
      const leader: LineNode = {
        kind: 'line',
        x1: leaderX,
        y1: TRACK.y + TRACK.height + 2,
        x2: leaderX,
        y2: labelY - 11,
        stroke: CHROME.gridline,
        strokeWidth: 1,
      };
      children.push(leader);
    }

    const labelNode: TextNode = {
      kind: 'text',
      content: event.label,
      x: labelX,
      y: labelY,
      variant: 'legend',
      fill: INK.secondary,
      anchor,
    };
    children.push(labelNode);
  });

  // Solid Now marker on the left edge + crisp Now caption.
  const nowX = toX(now);
  const nowMarker: LineNode = {
    kind: 'line',
    x1: nowX,
    y1: TRACK.y - 4,
    x2: nowX,
    y2: TRACK.y + TRACK.height + 4,
    stroke: CHROME.baseline,
    strokeWidth: MARK.lineWidth,
  };
  const nowLabel: TextNode = {
    kind: 'text',
    content: 'Now',
    x: TRACK.x,
    y: TRACK.y + TRACK.height + 18,
    variant: 'axis',
    fill: INK.secondary,
  };
  const title: TextNode = {
    kind: 'text',
    content: 'Upcoming',
    x: TRACK.x,
    y: 16,
    variant: 'label',
    fill: INK.secondary,
  };
  const spanLabel: TextNode = {
    kind: 'text',
    content: formatWindowSpan(windowMs),
    x: TRACK.x + TRACK.width,
    y: 16,
    variant: 'axis',
    fill: INK.secondary,
    anchor: 'end',
  };
  children.push(nowMarker, nowLabel, title, spanLabel);

  const root: FormNode = { kind: 'group', children };
  const treeRoot = applyDisplayState(root, display, {
    chipX: TRACK.x,
    chipBaseY: BOX.height + 10,
  });

  return {
    formId: 'horizon-strip',
    width: BOX.width,
    height,
    root: treeRoot,
    ariaLabel: `${input.events.length} upcoming events`,
  };
};
