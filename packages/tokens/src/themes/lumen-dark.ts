import { CATEGORICAL_DARK } from '../palette/categorical.js';
import { DIVERGING_MIDPOINT_DARK } from '../palette/diverging.js';
import type { Theme } from '../types.js';

/** The normative default dark surface. Slot-1 accent `#3987e5` is the normative default. */
export const lumenDark: Theme = {
  id: 'lumen-dark',
  label: 'Lumen Dark',
  mode: 'dark',
  surface: { chart: '#1a1a19', page: '#0d0d0d' },
  ink: { primary: '#ffffff', secondary: '#c3c2b7', muted: '#898781' },
  chrome: { gridline: '#2c2c2a', baseline: '#383835' },
  accent: '#3987e5',
  categorical: CATEGORICAL_DARK,
  divergingMidpoint: DIVERGING_MIDPOINT_DARK,
  radiusPx: 12,
};
