import { describe, expect, it, vi } from 'vitest';
import { createShelfFocusStore, SHELF_FOCUS_TTL_MS } from './shelfFocus';

describe('shelf focus requests (board:shelf-show)', () => {
  it('has nothing pending at rest', () => {
    const store = createShelfFocusStore();
    expect(store.pending(0)).toBe(false);
    expect(store.take(0)).toBe(false);
    expect(store.getSnapshot()).toBe(0);
  });

  it('a request is taken exactly once', () => {
    const store = createShelfFocusStore();
    store.request(1_000);
    expect(store.pending(1_000)).toBe(true);
    expect(store.take(1_100)).toBe(true);
    expect(store.take(1_100)).toBe(false);
    expect(store.pending(1_100)).toBe(false);
  });

  it('expires after the TTL so a late mount never steals focus', () => {
    const store = createShelfFocusStore();
    store.request(0);
    expect(store.pending(SHELF_FOCUS_TTL_MS)).toBe(true);
    expect(store.take(SHELF_FOCUS_TTL_MS + 1)).toBe(false);
  });

  it('a newer request after a take is pending again', () => {
    const store = createShelfFocusStore(100);
    store.request(0);
    store.take(10);
    store.request(20);
    expect(store.take(30)).toBe(true);
  });

  it('notifies subscribers and bumps the snapshot; unsubscribe stops it', () => {
    const store = createShelfFocusStore();
    const listener = vi.fn();
    const off = store.subscribe(listener);
    store.request(0);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(store.getSnapshot()).toBe(1);
    off();
    store.request(1);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(store.getSnapshot()).toBe(2);
  });
});
