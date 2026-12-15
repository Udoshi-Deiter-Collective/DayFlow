import { CATEGORICAL_DARK, withAccent } from '../palette/categorical.js';
import { DIVERGING_MIDPOINT_DARK } from '../palette/diverging.js';
import type { Theme } from '../types.js';

/**
 * A cooler, higher-contrast dark surface. Slot 1 moves to a different *validated step in the same
 * hue family* (`#4a93ea`), keeping slot ordering intact while making the four-surface validation
 * non-trivial.
 *
 * Measured ink contrast on its own surfaces (chart / page): primary 16.70 / 18.51,
 * secondary 9.32 / 10.33, muted 4.99 / 5.53.
 */
export const carbonDark: Theme = {
  id: 'carbon-dark',
  label: 'Carbon',
  mode: 'dark',
  surface: { chart: '#17181a', page: '#0a0b0c' },
  ink: { primary: '#f7f8f8', secondary: '#b9bcc0', muted: '#85888c' },
  chrome: { gridline: '#2a2c2f', baseline: '#3a3d41' },
  accent: '#4a93ea',
  categorical: withAccent(CATEGORICAL_DARK, '#4a93ea'),
  divergingMidpoint: DIVERGING_MIDPOINT_DARK,
  radiusPx: 14,
};
