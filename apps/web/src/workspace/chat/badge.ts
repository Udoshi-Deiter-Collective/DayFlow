/** Unread messages, for the button in the top bar. Small: every start of the app loads it. */
let count = 0;
const listeners = new Set<() => void>();

export const chatBadge = {
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  getSnapshot: (): number => count,
  set(next: number): void {
    if (next === count) return;
    count = next;
    for (const listener of listeners) listener();
  },
};
