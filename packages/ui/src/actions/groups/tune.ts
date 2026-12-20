import type { ActionDescriptor } from '../types.js';

/** Tune actions that exist today. 05-18 / 05-24 / 05-26 add drawer, studio, bandwidth, horizon. */
export const TUNE_ACTIONS = [
  { id: 'tune:open', label: 'Open Tune board', group: 'tune', keys: 'T', needsTarget: false },
  {
    id: 'tune:preset-orient',
    label: 'Preset: Orient',
    group: 'tune',
    needsTarget: false,
    keywords: ['tune'],
  },
  {
    id: 'tune:preset-focus',
    label: 'Preset: Focus',
    group: 'tune',
    needsTarget: false,
    keywords: ['tune'],
  },
  {
    id: 'tune:preset-essential',
    label: 'Preset: Essential only',
    group: 'tune',
    needsTarget: false,
    keywords: ['tune'],
  },
  {
    id: 'tune:export-code',
    label: 'Copy DF-TUNE-v1 code',
    group: 'tune',
    needsTarget: false,
    keywords: ['tune', 'share', 'export'],
  },
  {
    id: 'tune:import-code',
    label: 'Import DF-TUNE-v1 code',
    group: 'tune',
    needsTarget: false,
    keywords: ['tune', 'paste'],
  },
] as const satisfies readonly ActionDescriptor[];

export type TuneActionId = (typeof TUNE_ACTIONS)[number]['id'];
