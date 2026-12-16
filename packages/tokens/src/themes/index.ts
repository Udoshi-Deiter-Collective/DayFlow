import type { Theme, ThemeId } from '../types.js';
import { carbonDark } from './carbon-dark.js';
import { emberline } from './emberline.js';
import { lumenDark } from './lumen-dark.js';
import { lumenLight } from './lumen-light.js';
import { paperLight } from './paper-light.js';

/** The six-theme registry consumed by the validator (plan 04) and by apps/web (plan 05). */
export const THEMES = {
  'lumen-light': lumenLight,
  'lumen-dark': lumenDark,
  'paper-light': paperLight,
  'carbon-dark': carbonDark,
  'emberline-light': emberline('light'),
  'emberline-dark': emberline('dark'),
} as const satisfies Record<ThemeId, Theme>;

/** The explicit ordered tuple of theme ids. The emitter iterates this, never `Object.keys`. */
export const THEME_IDS = [
  'lumen-light',
  'lumen-dark',
  'paper-light',
  'carbon-dark',
  'emberline-light',
  'emberline-dark',
] as const satisfies readonly ThemeId[];
