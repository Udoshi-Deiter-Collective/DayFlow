import type { Theme, ThemeId } from '../types.js';
import { carbonDark } from './carbon-dark.js';
import { lumenDark } from './lumen-dark.js';
import { lumenLight } from './lumen-light.js';
import { paperLight } from './paper-light.js';

/** The four-theme registry consumed by the validator (plan 04) and by apps/web (plan 05). */
export const THEMES = {
  'lumen-light': lumenLight,
  'lumen-dark': lumenDark,
  'paper-light': paperLight,
  'carbon-dark': carbonDark,
} as const satisfies Record<ThemeId, Theme>;

/** The explicit ordered tuple of theme ids. The emitter iterates this, never `Object.keys`. */
export const THEME_IDS = [
  'lumen-light',
  'lumen-dark',
  'paper-light',
  'carbon-dark',
] as const satisfies readonly ThemeId[];
