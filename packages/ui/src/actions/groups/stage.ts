import type { ActionDescriptor } from '../types.js';

/** Stage/spread actions (Orbit stage, focus spread). Empty until plan 05-19 adds the feature it names; that plan owns this file. */
export const STAGE_ACTIONS = [] as const satisfies readonly ActionDescriptor[];

export type StageActionId = (typeof STAGE_ACTIONS)[number]['id'];
