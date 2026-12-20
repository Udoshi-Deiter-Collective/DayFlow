import { describe, expect, it } from 'vitest';
import { createFeedBridge } from './feedBridge';

interface Timer {
  readonly fn: () => void;
  readonly ms: number;
  cleared: boolean;
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
};

const harness = (ingest: (groups: unknown) => Promise<{ inserted: number }>) => {
  const timers: Timer[] = [];
  const bridge = createFeedBridge({
    ingest,
    setTimer: (fn, ms) => {
      const timer: Timer = { fn, ms, cleared: false };
      timers.push(timer);
      return timer;
    },
    clearTimer: (h) => {
      (h as Timer).cleared = true;
    },
  });
  const live = (): Timer[] => timers.filter((x) => !x.cleared);
  /** Fire every live timer once (the debounce elapsing) and let the ingest settle. */
  const elapse = async (): Promise<void> => {
    for (const timer of live()) {
      timer.cleared = true;
      timer.fn();
    }
    await flush();
  };
  return { bridge, timers, live, elapse };
};

describe('createFeedBridge', () => {
  it('coalesces pushes inside the 2 s window into one ingest of the latest groups', async () => {
    const calls: unknown[] = [];
    const h = harness(async (g) => {
      calls.push(g);
      return { inserted: 1 };
    });
    h.bridge.push({ v: 1 });
    h.bridge.push({ v: 2 });
    expect(h.live()).toHaveLength(1);
    expect(h.live()[0]?.ms).toBe(2_000);
    expect(calls).toEqual([]);
    await h.elapse();
    expect(calls).toEqual([{ v: 2 }]);
  });

  it('fires onIngested once when the ingest inserted something', async () => {
    const h = harness(async () => ({ inserted: 4 }));
    const seen: number[] = [];
    h.bridge.onIngested((n) => seen.push(n));
    h.bridge.push([]);
    h.bridge.push([]);
    await h.elapse();
    expect(seen).toEqual([4]);
  });

  it('stays quiet when nothing new was inserted', async () => {
    const h = harness(async () => ({ inserted: 0 }));
    const seen: number[] = [];
    h.bridge.onIngested((n) => seen.push(n));
    h.bridge.push([]);
    await h.elapse();
    expect(seen).toEqual([]);
  });

  it('reports an ingest rejection through onError and never throws', async () => {
    const h = harness(async () => {
      throw new Error('store offline');
    });
    const errors: string[] = [];
    h.bridge.onError((m) => errors.push(m));
    expect(() => h.bridge.push([])).not.toThrow();
    await h.elapse();
    expect(errors).toEqual(['store offline']);
  });

  it('reports a non-Error rejection as a string', async () => {
    const h = harness(() => Promise.reject('nope'));
    const errors: string[] = [];
    h.bridge.onError((m) => errors.push(m));
    h.bridge.push([]);
    await h.elapse();
    expect(errors).toEqual(['nope']);
  });

  it('a throwing listener does not break the bridge or other listeners', async () => {
    const h = harness(async () => ({ inserted: 1 }));
    const seen: number[] = [];
    h.bridge.onIngested(() => {
      throw new Error('listener bug');
    });
    h.bridge.onIngested((n) => seen.push(n));
    const errors: string[] = [];
    h.bridge.onError((m) => errors.push(m));
    h.bridge.push([]);
    await h.elapse();
    expect(seen).toEqual([1]);
    expect(errors).toEqual(['listener bug']);
  });

  it('keeps one ingest in flight and follows up with the latest push afterwards', async () => {
    const calls: unknown[] = [];
    let release: () => void = () => undefined;
    const h = harness(
      (g) =>
        new Promise((resolve) => {
          calls.push(g);
          release = () => resolve({ inserted: 1 });
        }),
    );
    h.bridge.push('a');
    await h.elapse();
    expect(calls).toEqual(['a']);
    h.bridge.push('b');
    h.bridge.push('c');
    await h.elapse();
    // Still in flight: the debounce elapsed but no second ingest started.
    expect(calls).toEqual(['a']);
    release();
    await flush();
    expect(h.live()).toHaveLength(1);
    await h.elapse();
    expect(calls).toEqual(['a', 'c']);
  });

  it('unsubscribed listeners stop receiving', async () => {
    const h = harness(async () => ({ inserted: 1 }));
    const seen: number[] = [];
    const off = h.bridge.onIngested((n) => seen.push(n));
    off();
    h.bridge.push([]);
    await h.elapse();
    expect(seen).toEqual([]);
  });

  it('dispose() cancels a pending debounce and ignores later pushes', async () => {
    const calls: unknown[] = [];
    const h = harness(async (g) => {
      calls.push(g);
      return { inserted: 1 };
    });
    h.bridge.push('x');
    h.bridge.dispose();
    expect(h.live()).toHaveLength(0);
    h.bridge.push('y');
    expect(h.live()).toHaveLength(0);
    await h.elapse();
    expect(calls).toEqual([]);
  });

  it('dispose() during an in-flight ingest suppresses its callbacks', async () => {
    let release: () => void = () => undefined;
    const h = harness(
      () =>
        new Promise((resolve) => {
          release = () => resolve({ inserted: 2 });
        }),
    );
    const seen: number[] = [];
    h.bridge.onIngested((n) => seen.push(n));
    h.bridge.push([]);
    await h.elapse();
    h.bridge.dispose();
    release();
    await flush();
    expect(seen).toEqual([]);
  });

  it('honours a custom debounce', () => {
    const timers: number[] = [];
    const bridge = createFeedBridge({
      ingest: async () => ({ inserted: 0 }),
      setTimer: (_fn, ms) => {
        timers.push(ms);
        return ms;
      },
      clearTimer: () => undefined,
      debounceMs: 500,
    });
    bridge.push([]);
    expect(timers).toEqual([500]);
  });
});
