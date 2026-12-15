import type { Hex } from '../types.js';

/** Status (fixed, never themed). A theme cannot recolor these - DESIGN_SYSTEM.md. */
export const STATUS = {
  good: '#0ca30c',
  warning: '#fab219',
  serious: '#ec835a',
  critical: '#d03b3b',
} as const satisfies Record<string, Hex>;

export type StatusToken = keyof typeof STATUS;
