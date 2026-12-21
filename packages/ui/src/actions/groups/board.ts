import type { ActionDescriptor } from '../types.js';

/** Whole-board actions. J/K and Z are the D-19 triage keys (wired by 05-17). */
export const BOARD_ACTIONS = [
  {
    id: 'board:focus-next',
    label: 'Focus next in salience order',
    group: 'board',
    keys: 'J',
    needsTarget: false,
  },
  {
    id: 'board:focus-prev',
    label: 'Focus previous in salience order',
    group: 'board',
    keys: 'K',
    needsTarget: false,
  },
  {
    id: 'board:keep-still',
    label: 'Keep my layout still',
    group: 'board',
    needsTarget: false,
    keywords: ['freeze', 'motion'],
  },
  {
    id: 'board:undo-last',
    label: 'Undo last action',
    group: 'board',
    keys: 'Z',
    needsTarget: false,
    keywords: ['revert'],
  },
] as const satisfies readonly ActionDescriptor[];

export type BoardActionId = (typeof BOARD_ACTIONS)[number]['id'];
