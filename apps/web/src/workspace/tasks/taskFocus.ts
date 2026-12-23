/** A request, from anywhere in the app, to open one task in the Hub's Tasks tab. */

import { useSyncExternalStore } from 'react';

export interface TaskFocus {
  readonly id: string | null;
  /** Grows with each request, so asking for the same task twice opens it twice. */
  readonly seq: number;
}

let current: TaskFocus = { id: null, seq: 0 };
const listeners = new Set<() => void>();
const set = (next: TaskFocus): void => {
  current = next;
  for (const fn of [...listeners]) fn();
};

export const focusTask = (id: string): void => set({ id, seq: current.seq + 1 });

/** Called once the task is open, so returning to the Hub later does not open it again. */
export const consumeTaskFocus = (): void => {
  if (current.id !== null) set({ ...current, id: null });
};

export const useTaskFocus = (): TaskFocus =>
  useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => current,
  );
