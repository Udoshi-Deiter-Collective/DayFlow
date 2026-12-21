/**
 * ADR-0014 freeze store: the single place that decides whether the Orbit's ambient motion may run.
 * Each trigger the ADR lists is a named reason; any surface that owns a trigger (the stage itself,
 * spreads, popovers, the palette, dialogs, the Privacy Curtain) sets its reason on and off here, and
 * the Orbit RAF loop reads `isFrozen()` every frame. Removing a reason from this list needs a new
 * ADR (ADR-0014, "Consequence").
 *
 * Module singleton (there is one Orbit stage per document). The reason list is replaced, never
 * mutated, and only on a real transition, so `getSnapshot` is stable for `useSyncExternalStore`.
 */

import { useSyncExternalStore } from 'react';

export const FREEZE_REASONS = [
  'reduced-motion',
  'keep-still',
  'pointer',
  'focus',
  'spread',
  'why-popover',
  'why-overlay',
  'palette',
  'dialog',
  'privacy',
  'hidden',
] as const;

export type FreezeReason = (typeof FREEZE_REASONS)[number];

type Listener = () => void;

const EMPTY: readonly FreezeReason[] = Object.freeze([]);

let active: readonly FreezeReason[] = EMPTY;
const listeners = new Set<Listener>();

const emit = (): void => {
  for (const fn of [...listeners]) fn();
};

export const motionFreeze = {
  /** Turn one freeze reason on or off; a no-op (and no notification) when nothing changes. */
  set(reason: FreezeReason, on: boolean): void {
    const has = active.includes(reason);
    if (has === on) return;
    const next = on ? [...active, reason] : active.filter((r) => r !== reason);
    // Canonical order, so equal sets read the same whatever order they were raised in.
    active = Object.freeze(FREEZE_REASONS.filter((r) => next.includes(r)));
    emit();
  },
  isFrozen(): boolean {
    return active.length > 0;
  },
  reasons(): readonly FreezeReason[] {
    return active;
  },
  subscribe(fn: Listener): () => void {
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  },
  /** Stable between transitions (same array instance). */
  getSnapshot(): readonly FreezeReason[] {
    return active;
  },
  /** Clear every reason (tests, and a full unmount of the workspace). */
  reset(): void {
    if (active.length === 0) return;
    active = EMPTY;
    emit();
  },
};

const isFrozenSnapshot = (): boolean => motionFreeze.isFrozen();

/** React view of the freeze store: true while any ADR-0014 trigger holds. */
export const useMotionFrozen = (): boolean =>
  useSyncExternalStore(motionFreeze.subscribe, isFrozenSnapshot, isFrozenSnapshot);
