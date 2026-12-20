import { describe, expect, it } from 'vitest';
import {
  createTickCadence,
  IDLE_AFTER_MS,
  INGEST_DEBOUNCE_MS,
  TICK_HIDDEN_MS,
  TICK_IDLE_MS,
  TICK_VISIBLE_MS,
} from './cadence';

interface Timer {
  readonly id: number;
  readonly fn: () => void;
  readonly dueAt: number;
  cleared: boolean;
}

/** Deterministic timers + clock: `advance` fires due timers in order and lets their promises settle. */
const harness = (opts: { durations?: number[]; fail?: boolean } = {}) => {
  let t = 1_000_000;
  let nextId = 1;
  const timers: Timer[] = [];
  const runs: number[] = [];
  let hidden = false;
  let lastActivity = t;
  const durations = [...(opts.durations ?? [])];

  const flush = async (): Promise<void> => {
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
  };

  const cadence = createTickCadence({
    run: async () => {
      runs.push(t);
      if (opts.fail === true) throw new Error('boom');
      return durations.shift() ?? 10;
    },
    now: () => t,
    setTimer: (fn, ms) => {
      const timer: Timer = { id: nextId, fn, dueAt: t + ms, cleared: false };
      nextId += 1;
      timers.push(timer);
      return timer.id;
    },
    clearTimer: (h) => {
      const timer = timers.find((x) => x.id === h);
      if (timer !== undefined) timer.cleared = true;
    },
    isHidden: () => hidden,
    lastActivityAt: () => lastActivity,
  });

  const live = (): Timer[] => timers.filter((x) => !x.cleared);

  const advance = async (ms: number): Promise<void> => {
    const end = t + ms;
    for (;;) {
      const due = live()
        .filter((x) => x.dueAt <= end)
        .sort((a, b) => a.dueAt - b.dueAt)[0];
      if (due === undefined) break;
      t = Math.max(t, due.dueAt);
      due.cleared = true;
      due.fn();
      await flush();
    }
    t = end;
  };

  return {
    cadence,
    runs,
    live,
    advance,
    flush,
    now: () => t,
    setHidden: (v: boolean) => {
      hidden = v;
    },
    touch: () => {
      lastActivity = t;
    },
  };
};

describe('createTickCadence', () => {
  it('names the cadence constants', () => {
    expect(TICK_VISIBLE_MS).toBe(30_000);
    expect(TICK_IDLE_MS).toBe(60_000);
    expect(TICK_HIDDEN_MS).toBe(300_000);
    expect(INGEST_DEBOUNCE_MS).toBe(2_000);
    expect(IDLE_AFTER_MS).toBe(120_000);
  });

  it('ticks at once on start, then every 30 s while visible and active', async () => {
    const h = harness();
    const t0 = h.now();
    h.cadence.start();
    await h.advance(0);
    expect(h.runs).toEqual([t0]);
    h.touch();
    expect(h.cadence.currentIntervalMs()).toBe(30_000);
    expect(h.live()[0]?.dueAt).toBe(t0 + 30_000);
    await h.advance(30_000);
    expect(h.runs).toEqual([t0, t0 + 30_000]);
  });

  it('start() twice does not double-schedule', async () => {
    const h = harness();
    h.cadence.start();
    h.cadence.start();
    await h.advance(0);
    expect(h.runs).toHaveLength(1);
  });

  it('slows to 60 s after 120 s idle and 300 s when hidden', async () => {
    const h = harness();
    h.cadence.start();
    await h.advance(0);
    await h.advance(IDLE_AFTER_MS + 1);
    expect(h.cadence.currentIntervalMs()).toBe(60_000);
    h.setHidden(true);
    expect(h.cadence.currentIntervalMs()).toBe(300_000);
  });

  it('schedules the next tick by the state at completion time', async () => {
    const h = harness();
    h.setHidden(true);
    h.cadence.start();
    await h.advance(0);
    const t1 = h.now();
    expect(h.live()[0]?.dueAt).toBe(t1 + 300_000);
  });

  it('doubles the interval after an overrun and resets after a fast tick', async () => {
    // First tick takes 20 s (> 50% of 30 s), second 20 s (< 50% of 60 s), third 5 s.
    const h = harness({ durations: [20_000, 20_000, 5_000] });
    h.cadence.start();
    await h.advance(0);
    h.touch();
    expect(h.cadence.currentIntervalMs()).toBe(60_000);
    await h.advance(60_000);
    h.touch();
    expect(h.cadence.currentIntervalMs()).toBe(30_000);
  });

  it('caps the backoff at 300 s', async () => {
    const h = harness({ durations: [1e9, 1e9, 1e9, 1e9, 1e9, 1e9] });
    h.cadence.start();
    for (let i = 0; i < 6; i += 1) {
      h.touch();
      await h.advance(h.cadence.currentIntervalMs());
    }
    h.touch();
    expect(h.cadence.currentIntervalMs()).toBe(300_000);
  });

  it('treats a rejected run as an overrun and keeps ticking', async () => {
    const h = harness({ fail: true });
    h.cadence.start();
    await h.advance(0);
    h.touch();
    expect(h.cadence.currentIntervalMs()).toBe(60_000);
    await h.advance(60_000);
    expect(h.runs).toHaveLength(2);
  });

  it('requestSoon() runs one extra tick no earlier than 2 s after the last one', async () => {
    const h = harness();
    h.cadence.start();
    await h.advance(0);
    const last = h.now();
    await h.advance(500);
    h.cadence.requestSoon();
    h.cadence.requestSoon();
    h.cadence.requestSoon();
    await h.advance(1_499);
    expect(h.runs).toHaveLength(1);
    await h.advance(1);
    expect(h.runs).toEqual([last, last + 2_000]);
    // The regular rhythm resumes from the extra tick, with nothing else queued.
    expect(h.live()).toHaveLength(1);
    expect(h.live()[0]?.dueAt).toBe(last + 2_000 + h.cadence.currentIntervalMs());
  });

  it('requestSoon() long after the last tick runs at once', async () => {
    const h = harness();
    h.cadence.start();
    await h.advance(0);
    await h.advance(10_000);
    const at = h.now();
    h.cadence.requestSoon();
    await h.advance(0);
    expect(h.runs.at(-1)).toBe(at);
  });

  it('requestSoon() pulls the next tick forward without adding a second timer', async () => {
    const h = harness();
    h.cadence.start();
    await h.advance(0);
    await h.advance(29_000);
    h.cadence.requestSoon();
    expect(h.live()).toHaveLength(1);
    expect(h.live()[0]?.dueAt).toBe(h.now());
    await h.advance(1_000);
    expect(h.runs).toHaveLength(2);
  });

  it('requestSoon() during an in-flight tick queues one follow-up 2 s after it ends', async () => {
    let release: (d: number) => void = () => undefined;
    let t = 0;
    const timers: { fn: () => void; ms: number; cleared: boolean }[] = [];
    let runs = 0;
    const cadence = createTickCadence({
      run: () => {
        runs += 1;
        return new Promise<number>((r) => {
          release = r;
        });
      },
      now: () => t,
      setTimer: (fn, ms) => {
        const timer = { fn, ms, cleared: false };
        timers.push(timer);
        return timer;
      },
      clearTimer: (handle) => {
        (handle as { cleared: boolean }).cleared = true;
      },
      isHidden: () => false,
      lastActivityAt: () => t,
    });
    cadence.start();
    const first = timers[0];
    if (first === undefined) throw new Error('start() scheduled nothing');
    first.cleared = true;
    first.fn();
    expect(runs).toBe(1);
    cadence.requestSoon();
    cadence.requestSoon();
    t = 700;
    release(10);
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
    const pending = timers.filter((x) => !x.cleared);
    expect(pending.map((x) => x.ms)).toEqual([INGEST_DEBOUNCE_MS]);
  });

  it('stop() clears timers and an in-flight tick does not reschedule', async () => {
    const h = harness();
    h.cadence.start();
    await h.advance(0);
    h.cadence.stop();
    expect(h.live()).toHaveLength(0);
    h.cadence.requestSoon();
    expect(h.live()).toHaveLength(0);
    await h.advance(600_000);
    expect(h.runs).toHaveLength(1);
  });

  it('can be restarted after stop()', async () => {
    const h = harness();
    h.cadence.start();
    await h.advance(0);
    h.cadence.stop();
    h.cadence.start();
    await h.advance(0);
    expect(h.runs).toHaveLength(2);
  });
});
