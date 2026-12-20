import type { ActionDescriptor } from '../types.js';

/** Privacy actions. `P` toggles the Privacy Curtain (TUNE-04 / D-19). 05-25 owns this file. */
export const PRIVACY_ACTIONS = [
  {
    id: 'privacy:curtain',
    label: 'Toggle Privacy Curtain',
    group: 'privacy',
    keys: 'P',
    needsTarget: false,
    keywords: ['hide', 'redact', 'private'],
  },
] as const satisfies readonly ActionDescriptor[];

export type PrivacyActionId = (typeof PRIVACY_ACTIONS)[number]['id'];
