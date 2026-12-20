import type { ActionDescriptor } from '../types.js';

/** Whole-board actions. 05-16 extends this group (Why overlay, latch, grid view). */
export const BOARD_ACTIONS = [
  {
    id: 'board:focus-next',
    label: 'Focus next in salience order',
    group: 'board',
    needsTarget: false,
  },
  {
    id: 'board:focus-prev',
    label: 'Focus previous in salience order',
    group: 'board',
    needsTarget: false,
  },
  {
    id: 'board:keep-still',
    label: 'Keep my layout still',
    group: 'board',
    needsTarget: false,
    keywords: ['freeze', 'motion'],
  },
] as const satisfies readonly ActionDescriptor[];

export type BoardActionId = (typeof BOARD_ACTIONS)[number]['id'];
