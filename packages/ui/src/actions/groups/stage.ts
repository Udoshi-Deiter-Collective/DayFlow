import type { ActionDescriptor } from '../types.js';

/**
 * Stage actions (D-30): the Orbit card's two faces, the Spatial Orbit and the salience grid. The
 * Overview card and `/orbit` share one persisted choice. Owned by plan 05-19.
 */
export const STAGE_ACTIONS = [
  {
    id: 'stage:toggle-view',
    label: 'Switch between Orbit and Grid',
    group: 'stage',
    needsTarget: false,
    keywords: ['view', 'board', 'layout', 'globe'],
  },
  {
    id: 'stage:show-orbit',
    label: 'Show Orbit',
    group: 'stage',
    needsTarget: false,
    keywords: ['view', 'globe', 'spatial'],
  },
  {
    id: 'stage:show-grid',
    label: 'Show Grid',
    group: 'stage',
    needsTarget: false,
    keywords: ['view', 'board', 'tiles', 'layout'],
  },
] as const satisfies readonly ActionDescriptor[];

export type StageActionId = (typeof STAGE_ACTIONS)[number]['id'];
