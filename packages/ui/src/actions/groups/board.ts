import type { ActionDescriptor } from '../types.js';

/**
 * Whole-board actions. J/K and Z are the D-19 triage keys (wired by 05-17). `board:shelf-show` is
 * the header's calm shelf chip (D-16, 05-20). `board:undo-reflow` is the "Board updated · Undo"
 * chip after an engine reorder (05-23, BOARD-05 layout undo).
 */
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
  {
    id: 'board:undo-reflow',
    label: 'Undo the last board reorder',
    group: 'board',
    needsTarget: false,
    keywords: ['reorder', 'layout', 'restore', 'moved'],
  },
  {
    id: 'board:shelf-show',
    label: 'Show the calm shelf',
    group: 'board',
    needsTarget: false,
    keywords: ['shelf', 'muted', 'snoozed', 'paused', 'restore', 'hidden'],
  },
] as const satisfies readonly ActionDescriptor[];

export type BoardActionId = (typeof BOARD_ACTIONS)[number]['id'];
