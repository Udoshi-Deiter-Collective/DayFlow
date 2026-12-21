import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createToastQueue,
  MAX_TOASTS,
  PLAIN_TOAST_MS,
  type QueuedToast,
  UNDO_TOAST_MS,
} from './toastQueue';

const realTimers = {
  set: (fn: () => void, ms: number): unknown => setTimeout(fn, ms),
  clear: (h: unknown): void => clearTimeout(h as ReturnType<typeof setTimeout>),
};

const texts = (snap: readonly QueuedToast[]): string[] => snap.map((t) => t.text);

describe('createToastQueue (D-17 undo stack)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('holds up to three undo toasts and evicts the oldest without running its undo', () => {
    const q = createToastQueue(realTimers);
    const runs: string[] = [];
    for (const name of ['a', 'b', 'c']) {
      q.push({
        text: name,
        reason: `r-${name}`,
        action: { label: 'Undo', run: () => runs.push(name) },
      });
    }
    expect(MAX_TOASTS).toBe(3);
    expect(texts(q.getSnapshot())).toEqual(['a', 'b', 'c']);

    q.push({ text: 'd', action: { label: 'Undo', run: () => runs.push('d') } });
    expect(texts(q.getSnapshot())).toEqual(['b', 'c', 'd']);
    expect(runs).toEqual([]);

    // The evicted toast's timer is gone too: nothing fires for it later.
    vi.advanceTimersByTime(UNDO_TOAST_MS + 1);
    expect(runs).toEqual([]);
    expect(q.getSnapshot()).toHaveLength(0);
  });

  it('evicts the oldest plain toast before any undo toast', () => {
    const q = createToastQueue(realTimers);
    q.push({ text: 'undo-1', action: { label: 'Undo', run: () => {} } });
    q.push({ text: 'plain' });
    q.push({ text: 'undo-2', action: { label: 'Undo', run: () => {} } });
    q.push({ text: 'undo-3', action: { label: 'Undo', run: () => {} } });
    expect(texts(q.getSnapshot())).toEqual(['undo-1', 'undo-2', 'undo-3']);
  });

  it('expires each undo toast 30 s after its own push and a plain toast after 4 s', () => {
    const q = createToastQueue(realTimers);
    q.push({ text: 'first', action: { label: 'Undo', run: () => {} } });
    vi.advanceTimersByTime(10_000);
    q.push({ text: 'second', action: { label: 'Undo', run: () => {} } });
    q.push({ text: 'note' });

    vi.advanceTimersByTime(PLAIN_TOAST_MS);
    expect(texts(q.getSnapshot())).toEqual(['first', 'second']);

    vi.advanceTimersByTime(UNDO_TOAST_MS - 10_000 - PLAIN_TOAST_MS);
    expect(texts(q.getSnapshot())).toEqual(['second']);

    vi.advanceTimersByTime(10_000);
    expect(q.getSnapshot()).toHaveLength(0);
  });

  it('honours an explicit duration, and 0 keeps the toast until dismissed', () => {
    const q = createToastQueue(realTimers);
    const sticky = q.push({ text: 'sticky', durationMs: 0 });
    q.push({ text: 'brief', durationMs: 500 });
    vi.advanceTimersByTime(600);
    expect(texts(q.getSnapshot())).toEqual(['sticky']);
    vi.advanceTimersByTime(UNDO_TOAST_MS * 4);
    expect(texts(q.getSnapshot())).toEqual(['sticky']);
    q.dismiss(sticky);
    expect(q.getSnapshot()).toHaveLength(0);
  });

  it('undo(id) runs that action once, removes it and leaves the others on their own timers', () => {
    const q = createToastQueue(realTimers);
    const runs: string[] = [];
    const a = q.push({ text: 'a', action: { label: 'Undo', run: () => runs.push('a') } });
    vi.advanceTimersByTime(20_000);
    q.push({ text: 'b', action: { label: 'Undo', run: () => runs.push('b') } });

    q.undo(a);
    q.undo(a);
    expect(runs).toEqual(['a']);
    expect(texts(q.getSnapshot())).toEqual(['b']);

    // b keeps its full 30 s from its own push.
    vi.advanceTimersByTime(UNDO_TOAST_MS - 1);
    expect(texts(q.getSnapshot())).toEqual(['b']);
    vi.advanceTimersByTime(1);
    expect(q.getSnapshot()).toHaveLength(0);
    expect(runs).toEqual(['a']);
  });

  it('dismiss(id) removes without running; an unknown id is a no-op', () => {
    const q = createToastQueue(realTimers);
    const runs: string[] = [];
    const a = q.push({ text: 'a', action: { label: 'Undo', run: () => runs.push('a') } });
    const before = q.getSnapshot();
    q.dismiss(999);
    q.undo(999);
    expect(q.getSnapshot()).toBe(before);
    q.dismiss(a);
    expect(runs).toEqual([]);
    expect(q.getSnapshot()).toHaveLength(0);
  });

  it('dismissAll() clears every toast without running any undo', () => {
    const q = createToastQueue(realTimers);
    const runs: string[] = [];
    q.push({ text: 'a', action: { label: 'Undo', run: () => runs.push('a') } });
    q.push({ text: 'b' });
    q.dismissAll();
    expect(q.getSnapshot()).toHaveLength(0);
    vi.advanceTimersByTime(UNDO_TOAST_MS);
    expect(runs).toEqual([]);
    const empty = q.getSnapshot();
    q.dismissAll();
    expect(q.getSnapshot()).toBe(empty);
  });

  it('publishes a new frozen snapshot on every change and the same reference otherwise', () => {
    const q = createToastQueue(realTimers);
    const listener = vi.fn();
    const unsubscribe = q.subscribe(listener);
    const empty = q.getSnapshot();
    expect(Object.isFrozen(empty)).toBe(true);
    expect(q.getSnapshot()).toBe(empty);

    q.push({ text: 'a', reason: 'because' });
    const one = q.getSnapshot();
    expect(one).not.toBe(empty);
    expect(Object.isFrozen(one)).toBe(true);
    expect(Object.isFrozen(one[0])).toBe(true);
    expect(one[0]).toMatchObject({ text: 'a', reason: 'because' });
    expect(one[0]?.action).toBeUndefined();
    expect(q.getSnapshot()).toBe(one);
    expect(listener).toHaveBeenCalledTimes(1);

    unsubscribe();
    q.push({ text: 'b' });
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('a failing undo still removes its toast', () => {
    const q = createToastQueue(realTimers);
    const id = q.push({
      text: 'boom',
      action: {
        label: 'Undo',
        run: () => {
          throw new Error('nope');
        },
      },
    });
    expect(() => q.undo(id)).toThrow('nope');
    expect(q.getSnapshot()).toHaveLength(0);
  });
});
