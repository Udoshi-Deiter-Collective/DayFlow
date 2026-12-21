import type { ActionDescriptor } from '../types.js';

/**
 * Tune actions. 05-18 adds the TUNE-03 knobs that change engine inputs: reading depth, the
 * Time-Horizon Lens, Drop Cap, per-desk Source Faucets and Essential only. 05-24 adds the L0 quick
 * popover (`tune:quick`, D-10, Shift+T) beside the L1 drawer and L2 studio; 05-26 adds the Studio's
 * Sensory Governor, the rapid-triage switch and the unified History card.
 */
export const TUNE_ACTIONS = [
  { id: 'tune:open', label: 'Open Tune board', group: 'tune', keys: 'T', needsTarget: false },
  {
    id: 'tune:quick',
    label: 'Quick tune',
    group: 'tune',
    keys: 'Shift+T',
    needsTarget: false,
    keywords: ['tune', 'preset', 'depth', 'lens', 'faucet', 'drop cap', 'popover'],
  },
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
  {
    id: 'tune:depth-30s',
    label: 'Reading depth: 30 seconds',
    group: 'tune',
    needsTarget: false,
    keywords: ['tune', 'bandwidth', 'orient', 'quick'],
  },
  {
    id: 'tune:depth-2m',
    label: 'Reading depth: 2 minutes',
    group: 'tune',
    needsTarget: false,
    keywords: ['tune', 'bandwidth', 'brief'],
  },
  {
    id: 'tune:depth-10m',
    label: 'Reading depth: 10 minutes',
    group: 'tune',
    needsTarget: false,
    keywords: ['tune', 'bandwidth', 'deep'],
  },
  {
    id: 'tune:horizon-intraday',
    label: 'Time lens: today vs past week',
    group: 'tune',
    needsTarget: false,
    keywords: ['tune', 'horizon', 'intraday', 'compare'],
  },
  {
    id: 'tune:horizon-30d',
    label: 'Time lens: vs last month',
    group: 'tune',
    needsTarget: false,
    keywords: ['tune', 'horizon', 'baseline', 'compare'],
  },
  {
    id: 'tune:horizon-long',
    label: 'Time lens: last three months',
    group: 'tune',
    needsTarget: false,
    keywords: ['tune', 'horizon', 'long', 'compare'],
  },
  {
    id: 'tune:dropcap-3',
    label: 'Show up to 3 items',
    group: 'tune',
    needsTarget: false,
    keywords: ['tune', 'drop cap', 'limit'],
  },
  {
    id: 'tune:dropcap-5',
    label: 'Show up to 5 items',
    group: 'tune',
    needsTarget: false,
    keywords: ['tune', 'drop cap', 'limit'],
  },
  {
    id: 'tune:dropcap-10',
    label: 'Show up to 10 items',
    group: 'tune',
    needsTarget: false,
    keywords: ['tune', 'drop cap', 'limit'],
  },
  {
    id: 'tune:dropcap-all',
    label: 'Show every item',
    group: 'tune',
    needsTarget: false,
    keywords: ['tune', 'drop cap', 'all'],
  },
  {
    id: 'tune:faucet-toggle',
    label: 'Open or close this source',
    group: 'tune',
    needsTarget: true,
    keywords: ['tune', 'faucet', 'source', 'pause', 'desk'],
  },
  {
    id: 'tune:essential-toggle',
    label: 'Essential only on/off',
    group: 'tune',
    needsTarget: false,
    keywords: ['tune', 'essential', 'quiet'],
  },
  // 05-26: the L2 Studio's Sensory Governor, rapid-triage switch and the unified History card.
  {
    id: 'tune:sensory-standard',
    label: 'Sensory: standard',
    group: 'tune',
    needsTarget: false,
    keywords: ['tune', 'sensory', 'motion', 'layout', 'move'],
  },
  {
    id: 'tune:sensory-still',
    label: 'Sensory: still',
    group: 'tune',
    needsTarget: false,
    keywords: ['tune', 'sensory', 'still', 'calm', 'keep layout', 'freeze'],
  },
  {
    id: 'tune:sensory-texture',
    label: 'Sensory: texture first',
    group: 'tune',
    needsTarget: false,
    keywords: ['tune', 'sensory', 'texture', 'fewer animations'],
  },
  {
    id: 'tune:triage-toggle',
    label: 'Rapid keyboard triage on/off',
    group: 'tune',
    needsTarget: false,
    keywords: ['tune', 'keyboard', 'single key', 'shortcuts', 'j', 'k', 'triage'],
  },
  {
    id: 'tune:history-open',
    label: 'Open tuning and board history',
    group: 'tune',
    needsTarget: false,
    keywords: ['history', 'ledger', 'undo', 'changes', 'reorder', 'log'],
  },
] as const satisfies readonly ActionDescriptor[];

export type TuneActionId = (typeof TUNE_ACTIONS)[number]['id'];
