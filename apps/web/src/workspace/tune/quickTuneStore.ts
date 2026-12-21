/**
 * Open state of the L0 quick-tune popover (D-10). The popover is anchored to the header's Tune
 * button, so the shell renders it; the `tune:quick` handler (⌘K, the button) toggles it from
 * outside the shell. A module singleton, like the shell itself (one header per document); the
 * snapshot is a boolean, so `useSyncExternalStore` needs no cache.
 */

import { useSyncExternalStore } from 'react';

/** The popover panel's id: the header button's `aria-controls`. */
export const QUICK_TUNE_PANEL_ID = 'df-tune-quick';

type Listener = () => void;

let isOpen = false;
const listeners = new Set<Listener>();

const set = (next: boolean): void => {
  if (next === isOpen) return;
  isOpen = next;
  for (const fn of [...listeners]) fn();
};

export const quickTune = {
  open(): void {
    set(true);
  },
  close(): void {
    set(false);
  },
  toggle(): void {
    set(!isOpen);
  },
  isOpen(): boolean {
    return isOpen;
  },
  subscribe(fn: Listener): () => void {
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  },
};

const snapshot = (): boolean => isOpen;
const serverSnapshot = (): boolean => false;

/** Whether the quick-tune popover is open; re-renders on every change. */
export function useQuickTuneOpen(): boolean {
  return useSyncExternalStore(quickTune.subscribe, snapshot, serverSnapshot);
}
