/**
 * The workspace toast queue (D-17, BOARD-05): a pure, timer-injected stack of up to three toasts,
 * each with its own expiry, so a second board action never steals the first one's 30 s undo.
 *
 * - Undo toasts live 30 s from their own push; plain toasts 4 s; `durationMs` overrides (0 = sticky).
 * - At capacity the oldest plain toast is evicted first, then the oldest undo toast. An evicted
 *   toast's undo is never run (T-05-14-03: a flood cannot trigger reverts).
 * - `getSnapshot()` returns a frozen array that only changes identity when the queue changes, so it
 *   is safe for `useSyncExternalStore`.
 */

export const MAX_TOASTS = 3;
export const UNDO_TOAST_MS = 30_000;
export const PLAIN_TOAST_MS = 4_000;

export interface QueuedToastAction {
  readonly label: string;
  readonly run: () => void;
}

export interface QueuedToast {
  readonly id: number;
  readonly text: string;
  readonly reason?: string;
  readonly action?: QueuedToastAction;
}

export interface ToastInput {
  readonly text: string;
  readonly reason?: string;
  readonly action?: QueuedToastAction;
  /** Overrides the default lifetime; 0 keeps the toast until it is dismissed. */
  readonly durationMs?: number;
}

export interface ToastTimers {
  readonly set: (fn: () => void, ms: number) => unknown;
  readonly clear: (handle: unknown) => void;
}

export interface ToastQueue {
  push(toast: ToastInput): number;
  /** Run the toast's action once and remove it. Unknown or already-removed ids are ignored. */
  undo(id: number): void;
  /** Remove the toast without running its action. */
  dismiss(id: number): void;
  dismissAll(): void;
  subscribe(listener: () => void): () => void;
  getSnapshot(): readonly QueuedToast[];
}

interface Slot {
  readonly toast: QueuedToast;
  readonly handle: unknown;
}

export const createToastQueue = (timers: ToastTimers): ToastQueue => {
  let nextId = 1;
  let slots: readonly Slot[] = [];
  let snapshot: readonly QueuedToast[] = Object.freeze([]);
  const listeners = new Set<() => void>();

  const publish = (next: readonly Slot[]): void => {
    slots = next;
    snapshot = Object.freeze(next.map((s) => s.toast));
    for (const fn of [...listeners]) fn();
  };

  const release = (slot: Slot): void => {
    if (slot.handle !== null) timers.clear(slot.handle);
  };

  const remove = (id: number): Slot | null => {
    const slot = slots.find((s) => s.toast.id === id);
    if (slot === undefined) return null;
    release(slot);
    publish(slots.filter((s) => s !== slot));
    return slot;
  };

  const evictionIndex = (current: readonly Slot[]): number => {
    const plain = current.findIndex((s) => s.toast.action === undefined);
    return plain === -1 ? 0 : plain;
  };

  return {
    push: (input) => {
      const id = nextId++;
      const toast: QueuedToast = Object.freeze({
        id,
        text: input.text,
        ...(input.reason !== undefined ? { reason: input.reason } : {}),
        ...(input.action !== undefined ? { action: input.action } : {}),
      });
      const duration =
        input.durationMs ?? (input.action !== undefined ? UNDO_TOAST_MS : PLAIN_TOAST_MS);
      const handle = duration > 0 ? timers.set(() => remove(id), duration) : null;

      let kept = slots;
      while (kept.length >= MAX_TOASTS) {
        const drop = evictionIndex(kept);
        const evicted = kept[drop];
        if (evicted !== undefined) release(evicted);
        kept = kept.filter((_, i) => i !== drop);
      }
      publish([...kept, { toast, handle }]);
      return id;
    },
    undo: (id) => {
      const slot = remove(id);
      slot?.toast.action?.run();
    },
    dismiss: (id) => {
      remove(id);
    },
    dismissAll: () => {
      if (slots.length === 0) return;
      for (const slot of slots) release(slot);
      publish([]);
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => snapshot,
  };
};
