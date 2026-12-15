import { CATEGORICAL_LIGHT, withAccent } from '../palette/categorical.js';
import { DIVERGING_MIDPOINT_LIGHT } from '../palette/diverging.js';
import type { Theme } from '../types.js';

/**
 * A warmer light surface. Slot 1 moves to a different *validated step in the same hue family*
 * (`#1f66bd`), keeping slot ordering - the colorblind-safety mechanism - intact while making the
 * four-surface validation non-trivial.
 *
 * Measured ink contrast on its own surfaces (chart / page): primary 17.79 / 16.72,
 * secondary 7.56 / 7.11, muted 3.44 / 3.24.
 */
export const paperLight: Theme = {
  id: 'paper-light',
  label: 'Paper',
  mode: 'light',
  surface: { chart: '#faf7f0', page: '#f4f0e6' },
  ink: { primary: '#121008', secondary: '#54503f', muted: '#8a8577' },
  chrome: { gridline: '#e6e0d0', baseline: '#c8c2ae' },
  accent: '#1f66bd',
  categorical: withAccent(CATEGORICAL_LIGHT, '#1f66bd'),
  divergingMidpoint: DIVERGING_MIDPOINT_LIGHT,
  radiusPx: 10,
};
