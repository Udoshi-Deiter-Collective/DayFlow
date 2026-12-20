import type { Theme, ThemeMode } from '../types.js';
import { rounded, ui } from './foundation.js';
import { lumenDark } from './lumen-dark.js';
import { lumenLight } from './lumen-light.js';

export function emberline(mode: ThemeMode): Theme {
  const c = ui[mode];
  return {
    ...(mode === 'light' ? lumenLight : lumenDark),
    mode,
    id: `emberline-${mode}`,
    label: mode === 'light' ? 'Emberline Light' : 'Emberline Dark',
    surface: { chart: c.surface, page: c.background },
    ink: {
      primary: c['on-surface'],
      secondary: c['on-surface-variant'],
      muted: c['on-surface-disabled'],
    },
    chrome: { gridline: c['outline-variant'], baseline: c['surface-container-high'] },
    radiusPx: Number.parseInt(rounded.xl, 10),
  };
}
