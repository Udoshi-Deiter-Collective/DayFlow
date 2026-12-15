import { CATEGORICAL_LIGHT } from '../palette/categorical.js';
import { DIVERGING_MIDPOINT_LIGHT } from '../palette/diverging.js';
import type { Theme } from '../types.js';

/** The normative default light surface. Slot-1 accent `#2a78d6` is the normative default. */
export const lumenLight: Theme = {
  id: 'lumen-light',
  label: 'Lumen Light',
  mode: 'light',
  surface: { chart: '#fcfcfb', page: '#f9f9f7' },
  ink: { primary: '#0b0b0b', secondary: '#52514e', muted: '#898781' },
  chrome: { gridline: '#e1e0d9', baseline: '#c3c2b7' },
  accent: '#2a78d6',
  categorical: CATEGORICAL_LIGHT,
  divergingMidpoint: DIVERGING_MIDPOINT_LIGHT,
  radiusPx: 12,
};
