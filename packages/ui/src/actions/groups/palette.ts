import type { ActionDescriptor } from '../types.js';

/** Command-palette actions (palette:open on Ctrl/⌘K). Empty until plan 05-17 adds the feature it names; that plan owns this file. */
export const PALETTE_ACTIONS = [] as const satisfies readonly ActionDescriptor[];

export type PaletteActionId = (typeof PALETTE_ACTIONS)[number]['id'];
