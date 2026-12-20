import type { ActionDescriptor } from '../types.js';

/** Why popover and overlay actions. Empty until plan 05-22 adds the feature it names; that plan owns this file. */
export const WHY_ACTIONS = [] as const satisfies readonly ActionDescriptor[];

export type WhyActionId = (typeof WHY_ACTIONS)[number]['id'];
