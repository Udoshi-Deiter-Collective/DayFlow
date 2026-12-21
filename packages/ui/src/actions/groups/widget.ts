import type { ActionDescriptor } from '../types.js';

/**
 * Actions on the focused Watch (needsTarget). 05-16 adds snooze/shelve/private and their
 * inverses; 05-20 adds `widget:resume` (the calm shelf's way back for a paused Watch); 05-21 adds
 * `widget:open`. Pin has no single key: PRD §9.7's `P` belongs to the Privacy
 * Curtain (TUNE-04). `S`, `X` and `M` are the D-19 triage keys (wired by 05-17).
 */
export const WIDGET_ACTIONS = [
  { id: 'widget:pin', label: 'Pin or unpin focused watch', group: 'widget', needsTarget: true },
  {
    id: 'topic:mute24h',
    label: 'Mute focused topic for 24 hours',
    group: 'widget',
    keys: 'M',
    needsTarget: true,
  },
  { id: 'topic:unmute', label: 'Unmute focused topic', group: 'widget', needsTarget: true },
  {
    id: 'widget:snooze',
    label: 'Snooze focused watch for 4 hours',
    group: 'widget',
    keys: 'S',
    needsTarget: true,
    keywords: ['later', 'hide'],
  },
  { id: 'widget:unsnooze', label: 'Wake focused watch', group: 'widget', needsTarget: true },
  {
    id: 'widget:shelve',
    label: 'Shelve focused watch',
    group: 'widget',
    keys: 'X',
    needsTarget: true,
    keywords: ['calm', 'shelf', 'dismiss'],
  },
  {
    id: 'widget:unshelve',
    label: 'Return watch from the shelf',
    group: 'widget',
    needsTarget: true,
    keywords: ['restore'],
  },
  {
    id: 'widget:private',
    label: 'Mark focused watch private',
    group: 'widget',
    needsTarget: true,
    keywords: ['hide', 'redact'],
  },
  { id: 'widget:unprivate', label: 'Unmark private', group: 'widget', needsTarget: true },
  {
    id: 'widget:resume',
    label: 'Resume paused watch',
    group: 'widget',
    needsTarget: true,
    keywords: ['unpause', 'restore', 'shelf'],
  },
  {
    // Enter on a focused tile, node or In-orbit row opens the spread (D-04, D-13); the key is the
    // element's own activation, not a global shortcut.
    id: 'widget:open',
    label: 'Open focused watch',
    group: 'widget',
    keys: 'Enter',
    needsTarget: true,
    keywords: ['spread', 'details', 'expand', 'why', 'history'],
  },
] as const satisfies readonly ActionDescriptor[];

export type WidgetActionId = (typeof WIDGET_ACTIONS)[number]['id'];
