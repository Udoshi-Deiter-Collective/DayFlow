import type { ActionDescriptor } from '../types.js';

/**
 * Why popover and overlay actions (05-22, BOARD-03/04, D-14/D-15). `why:explain` opens the
 * per-Watch Why popover (the cluster's Why button, or the focused Watch from the palette).
 * `why:overlay-latch` is the `W` key: the board-wide overlay, latched until W or Escape. Holding
 * `?` shows the same overlay only while the key is down; that gesture has no registry row because
 * it cannot be run from a button or the palette (the latch is its one-step equivalent).
 */
export const WHY_ACTIONS = [
  {
    id: 'why:explain',
    label: 'Why is this here?',
    group: 'why',
    needsTarget: true,
    keywords: ['explain', 'reason', 'placement', 'score'],
  },
  {
    id: 'why:overlay-latch',
    label: 'Show why for the whole board',
    group: 'why',
    keys: 'W',
    needsTarget: false,
    keywords: ['explain', 'order', 'rank', 'score', 'overlay'],
  },
  {
    id: 'why:overlay-close',
    label: 'Hide the why overlay',
    group: 'why',
    needsTarget: false,
    keywords: ['explain', 'overlay', 'close'],
  },
] as const satisfies readonly ActionDescriptor[];

export type WhyActionId = (typeof WHY_ACTIONS)[number]['id'];
