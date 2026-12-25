import type { Readable } from './contract.js';

export interface Observable<T> extends Readable<T> {
  /** Keeps the old snapshot if nothing changed. */
  set(next: T): void;
}

/** Snapshots are plain data, so their text tells whether they are equal. */
export const isSameData = (a: unknown, b: unknown): boolean =>
  a === b || JSON.stringify(a) === JSON.stringify(b);

export function createObservable<T>(initial: T): Observable<T> {
  let snapshot = initial;
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    set: (next) => {
      if (isSameData(snapshot, next)) return;
      snapshot = next;
      for (const listener of [...listeners]) listener();
    },
  };
}
