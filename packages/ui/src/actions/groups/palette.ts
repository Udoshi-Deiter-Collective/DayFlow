import type { ActionDescriptor } from '../types.js';

/**
 * Command-palette actions (D-18, BOARD-07). `palette:open` is the ⌘K / Ctrl+K chord, shown as
 * "Ctrl K" off Apple platforms. `palette:toggle-single-keys` is the WCAG 2.1.4 switch for every
 * single-character shortcut; the palette itself stays reachable through the chord.
 */
export const PALETTE_ACTIONS = [
  {
    id: 'palette:open',
    label: 'Open command palette',
    group: 'palette',
    keys: '⌘K',
    needsTarget: false,
    keywords: ['commands', 'actions', 'search'],
  },
  {
    id: 'palette:toggle-single-keys',
    label: 'Turn single-key shortcuts on or off',
    group: 'palette',
    needsTarget: false,
    keywords: ['keyboard', 'hotkeys', 'accessibility', 'character keys'],
  },
] as const satisfies readonly ActionDescriptor[];

export type PaletteActionId = (typeof PALETTE_ACTIONS)[number]['id'];
