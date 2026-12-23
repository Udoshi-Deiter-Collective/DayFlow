/** A request, from anywhere in the app, to open one item in a Hub tab. */

import { useSyncExternalStore } from 'react';

export interface FocusRequest {
  readonly id: string | null;
  /** Grows with each request, so asking for the same item twice opens it twice. */
  readonly seq: number;
}

export interface FocusRequests {
  focus(id: string): void;
  /** Called once the item is open, so returning to the Hub later does not open it again. */
  consume(): void;
  useFocus(): FocusRequest;
}

export const createFocusRequests = (): FocusRequests => {
  let current: FocusRequest = { id: null, seq: 0 };
  const listeners = new Set<() => void>();
  const set = (next: FocusRequest): void => {
    current = next;
    for (const fn of [...listeners]) fn();
  };
  const subscribe = (fn: () => void): (() => void) => {
    listeners.add(fn);
    return () => listeners.delete(fn);
  };
  return {
    focus: (id) => set({ id, seq: current.seq + 1 }),
    consume: () => {
      if (current.id !== null) set({ ...current, id: null });
    },
    useFocus: () => useSyncExternalStore(subscribe, () => current),
  };
};
