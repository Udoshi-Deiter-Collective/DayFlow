import type { ActionDescriptor } from '../types.js';

/** Navigation and shell actions that already exist in the 5.1 workspace (NavMenu, shell, views). */
export const NAV_ACTIONS = [
  { id: 'view:overview', label: 'Go to Overview', group: 'nav', needsTarget: false },
  { id: 'view:orbit', label: 'Open fullscreen Orbit', group: 'nav', needsTarget: false },
  { id: 'view:watches', label: 'Go to Watches', group: 'nav', needsTarget: false },
  { id: 'view:saved', label: 'Go to Saved', group: 'nav', needsTarget: false },
  {
    id: 'catalog:open',
    label: 'Browse interests',
    group: 'nav',
    needsTarget: false,
    keywords: ['catalog', 'add'],
  },
  { id: 'search:open', label: 'Search', group: 'nav', keys: '/', needsTarget: false },
  {
    id: 'glance:toggle',
    label: 'Ask Glance',
    group: 'nav',
    keys: 'G',
    needsTarget: false,
    keywords: ['assistant', 'ai'],
  },
  { id: 'kiosk:toggle', label: 'Toggle kiosk mode', group: 'nav', needsTarget: false },
  { id: 'account:open', label: 'Account & devices', group: 'nav', needsTarget: false },
  {
    id: 'appearance:toggle',
    label: 'Switch light/dark',
    group: 'nav',
    needsTarget: false,
    keywords: ['theme', 'appearance'],
  },
  { id: 'auth:sign-in', label: 'Sign in', group: 'nav', needsTarget: false },
  { id: 'auth:sign-out', label: 'Sign out', group: 'nav', needsTarget: false },
  { id: 'feeds:refresh', label: 'Refresh live feeds', group: 'nav', needsTarget: false },
  {
    id: 'location:open',
    label: 'Change location',
    group: 'nav',
    needsTarget: false,
    keywords: ['city'],
  },
  { id: 'scenarios:open', label: 'Edit scenarios', group: 'nav', needsTarget: false },
  { id: 'brief:open', label: 'Open daily brief', group: 'nav', needsTarget: false },
  { id: 'digest:export', label: 'Export saved digest', group: 'nav', needsTarget: false },
] as const satisfies readonly ActionDescriptor[];

export type NavActionId = (typeof NAV_ACTIONS)[number]['id'];
