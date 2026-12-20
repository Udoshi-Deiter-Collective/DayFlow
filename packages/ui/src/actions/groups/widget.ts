import type { ActionDescriptor } from '../types.js';

/**
 * Actions on the focused Watch (needsTarget). 05-16 adds snooze/shelve/mute; 05-21 adds
 * `widget:open`. Pin has no single key: PRD §9.7's `P` belongs to the Privacy Curtain (TUNE-04).
 */
export const WIDGET_ACTIONS = [
  { id: 'widget:pin', label: 'Pin or unpin focused watch', group: 'widget', needsTarget: true },
  {
    id: 'topic:mute24h',
    label: 'Mute focused topic for 24 hours',
    group: 'widget',
    needsTarget: true,
  },
  { id: 'topic:unmute', label: 'Unmute focused topic', group: 'widget', needsTarget: true },
] as const satisfies readonly ActionDescriptor[];

export type WidgetActionId = (typeof WIDGET_ACTIONS)[number]['id'];
